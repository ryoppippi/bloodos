//! Single-core AArch64 interpreter for the BloodOS guest.

mod integer;
mod memory;
mod system;
#[cfg(test)]
mod tests;

use std::cell::RefCell;

const BASE: u64 = 0x4000_0000;
const RAM_SIZE: usize = if cfg!(test) { 64 << 10 } else { 32 << 20 };
const DAIF: u64 = 0x3c0;
const IRQ_MASK: u64 = 0x80;
const NZCV: u64 = 0xf000_0000;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Access {
    Fetch,
    Read,
    Write,
}

#[derive(Debug, PartialEq, Eq)]
enum Fault {
    Unsupported,
    UnsupportedTranslation,
    PcAlignment,
    Abort(Access, u64, u64),
}

type Result<T> = std::result::Result<T, Fault>;

fn sign(x: u64, bits: u32) -> u64 {
    (((x << (64 - bits)) as i64) >> (64 - bits)) as u64
}

fn mask(bits: u32) -> u64 {
    u64::MAX >> (64 - bits)
}

struct Cpu {
    x: [u64; 31],
    sp: [u64; 2],
    pc: u64,
    pstate: u64,
    vbar: u64,
    elr: u64,
    spsr: u64,
    esr: u64,
    far: u64,
    ttbr: u64,
    sctlr: u64,
    tcr: u64,
    mair: u64,
    tpidr_el0: u64,
    tpidr_el1: u64,
    cntkctl: u64,
    instruction: u32,
    stopped: u32,
    waiting: bool,
}

impl Cpu {
    const RESET: Self = Self {
        x: [0; 31],
        sp: [0; 2],
        pc: 0,
        pstate: 0,
        vbar: 0,
        elr: 0,
        spsr: 0,
        esr: 0,
        far: 0,
        ttbr: 0,
        sctlr: 0,
        tcr: 0,
        mair: 0,
        tpidr_el0: 0,
        tpidr_el1: 0,
        cntkctl: 0,
        instruction: 0,
        stopped: 0,
        waiting: false,
    };
    fn user(&self) -> bool {
        self.pstate & 4 == 0
    }

    fn reg(&self, n: u32) -> u64 {
        if n == 31 {
            0
        } else {
            self.x[n as usize]
        }
    }
    fn set(&mut self, n: u32, x: u64) {
        if n != 31 {
            self.x[n as usize] = x;
        }
    }
    fn base(&self, n: u32) -> u64 {
        if n == 31 {
            self.sp[(self.pstate & 1) as usize]
        } else {
            self.reg(n)
        }
    }
    fn set_base(&mut self, n: u32, x: u64) {
        if n == 31 {
            self.sp[(self.pstate & 1) as usize] = x
        } else {
            self.set(n, x)
        }
    }

    fn vector(&mut self, elr: u64, irq: bool) -> u64 {
        let offset = if self.user() {
            0x400
        } else if self.pstate & 1 != 0 {
            0x200
        } else {
            0
        };
        self.elr = elr;
        self.spsr = self.pstate;
        self.pstate = (self.pstate & NZCV) | DAIF | 5;
        self.vbar + offset + if irq { 0x80 } else { 0 }
    }

    fn abort(&mut self, access: Access, va: u64, status: u64) {
        let ec = if access == Access::Fetch { 0x20 } else { 0x24 } + u64::from(!self.user());
        self.esr = ec << 26 | 1 << 25 | u64::from(access == Access::Write) << 6 | status;
        self.far = va;
        self.pc = self.vector(self.pc, false);
    }
}

struct Machine {
    cpu: Cpu,
    devices: system::Devices,
    ram: [u8; RAM_SIZE],
}

impl Machine {
    const NEW: Self = Self {
        cpu: Cpu::RESET,
        devices: system::Devices::RESET,
        ram: [0; RAM_SIZE],
    };
    fn boot(&mut self, entry: u32) {
        self.cpu = Cpu {
            pc: entry as u64,
            pstate: DAIF | 5,
            ..Cpu::RESET
        };
        self.devices = system::Devices::RESET;
    }

    fn run(&mut self, budget: u32) -> u32 {
        for _ in 0..budget.min(1_000_000) {
            if self.cpu.stopped != 0 {
                break;
            }
            if self.cpu.waiting {
                if !self.devices.wake() {
                    return 1;
                }
                self.cpu.waiting = false;
            }
            if self.cpu.pstate & IRQ_MASK == 0 && self.devices.irq() {
                self.cpu.pc = self.cpu.vector(self.cpu.pc, true);
                if self.devices.pending() == 30 {
                    self.devices.ticks = self.devices.ticks.wrapping_add(1);
                }
            }
            self.devices.clock = self.devices.clock.wrapping_add(1);
            match self.cycle() {
                Ok(next) => self.cpu.pc = next,
                Err(Fault::Unsupported) if self.cpu.user() => {
                    self.cpu.esr = 1 << 25;
                    self.cpu.pc = self.cpu.vector(self.cpu.pc, false);
                }
                Err(Fault::Unsupported | Fault::UnsupportedTranslation) => self.cpu.stopped = 3,
                Err(Fault::PcAlignment) => {
                    self.cpu.esr = 0x22 << 26 | 1 << 25;
                    self.cpu.far = self.cpu.pc;
                    self.cpu.pc = self.cpu.vector(self.cpu.pc, false);
                }
                Err(Fault::Abort(access, va, status)) => {
                    if access == Access::Fetch
                        && !self.cpu.user()
                        && va == self.cpu.vbar + 0x200
                        && self.cpu.pstate & 1 != 0
                    {
                        self.cpu.stopped = 4;
                    } else {
                        self.cpu.abort(access, va, status);
                    }
                }
            }
        }
        if self.cpu.waiting && !self.devices.can_wake() {
            return 1;
        }
        self.cpu.stopped
    }

    fn cycle(&mut self) -> Result<u64> {
        let pc = self.cpu.pc;
        self.cpu.instruction = 0;
        let i = self.fetch(pc)?;
        self.cpu.instruction = i;
        let next = pc.wrapping_add(4);
        let d = i & 31;
        let n = (i >> 5) & 31;
        let cpu = &mut self.cpu;
        match (i >> 25) & 15 {
            4 | 6 | 12 | 14 => self.transfer(i)?,
            5 | 8 | 9 | 13 => cpu.integer(i)?,
            10 | 11 => {
                let offset = sign(((i >> 5) & 0x7ffff) as u64, 19) << 2;
                match i {
                    _ if i & 0x7c00_0000 == 0x1400_0000 => {
                        if i >> 31 != 0 {
                            cpu.x[30] = next;
                        }
                        return Ok(pc.wrapping_add(sign((i & 0x3ff_ffff) as u64, 26) << 2));
                    }
                    _ if i & 0xff00_0010 == 0x5400_0000 => {
                        if cpu.condition(i & 15) {
                            return Ok(pc.wrapping_add(offset));
                        }
                    }
                    _ if i & 0x7e00_0000 == 0x3400_0000 => {
                        let value = cpu.reg(d) & mask(if i >> 31 == 0 { 32 } else { 64 });
                        if (value != 0) == (i >> 24 & 1 != 0) {
                            return Ok(pc.wrapping_add(offset));
                        }
                    }
                    _ if i & 0x7e00_0000 == 0x3600_0000 => {
                        let bit = (i >> 26 & 32) | (i >> 19 & 31);
                        if (cpu.reg(d) >> bit) & 1 == (i >> 24 & 1) as u64 {
                            return Ok(pc.wrapping_add(sign(((i >> 5) & 0x3fff) as u64, 14) << 2));
                        }
                    }
                    _ if matches!(i & 0xffff_fc1f, 0xd61f_0000 | 0xd63f_0000 | 0xd65f_0000) => {
                        let target = cpu.reg(n);
                        if i & 0x0020_0000 != 0 {
                            cpu.x[30] = next;
                        }
                        return Ok(target);
                    }
                    _ => return self.system(i, next),
                }
            }
            _ => return Err(Fault::Unsupported),
        }
        Ok(next)
    }
}

thread_local! {
    static VM: RefCell<Machine> = const { RefCell::new(Machine::NEW) };
}

#[no_mangle]
pub extern "C" fn ram_ptr() -> u32 {
    VM.with_borrow_mut(|m| m.ram.as_mut_ptr() as u32)
}
#[no_mangle]
pub extern "C" fn boot(entry: u32) {
    VM.with_borrow_mut(|m| m.boot(entry));
}
#[no_mangle]
pub extern "C" fn step(budget: u32) -> u32 {
    VM.with_borrow_mut(|m| m.run(budget))
}
#[no_mangle]
pub extern "C" fn rx(byte: u32) -> u32 {
    VM.with_borrow_mut(|m| m.devices.receive(byte as u8) as u32)
}
#[no_mangle]
pub extern "C" fn pc() -> u32 {
    VM.with_borrow(|m| m.cpu.pc as u32)
}
#[no_mangle]
pub extern "C" fn instruction() -> u32 {
    VM.with_borrow(|m| m.cpu.instruction)
}
#[no_mangle]
pub extern "C" fn ticks() -> u32 {
    VM.with_borrow(|m| m.devices.ticks)
}
#[no_mangle]
pub extern "C" fn el() -> u32 {
    VM.with_borrow(|m| u32::from(!m.cpu.user()))
}
