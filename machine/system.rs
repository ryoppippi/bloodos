use super::{sign, Fault, Machine, Result, DAIF, NZCV};
use std::num::NonZeroU32;

#[cfg(target_arch = "wasm32")]
#[link(wasm_import_module = "env")]
extern "C" {
    fn tx(byte: u32);
}

const FREQ: u64 = 1_000_000;
const CAPACITY: usize = 1024;
const TIMER: u32 = 1 << 30;

pub(super) struct Devices {
    pub clock: u64,
    pub ticks: u32,
    compare: u64,
    ctl: u64,
    enabled: bool,
    distributor: bool,
    interface: bool,
    pmr: u8,
    priority: u8,
    active: Option<NonZeroU32>,
    uart_mask: u32,
    uart_target: bool,
    uart_enabled: bool,
    input: [u8; CAPACITY],
    head: usize,
    len: usize,
}

impl Devices {
    pub const RESET: Self = Self {
        clock: 0,
        ticks: 0,
        compare: 0,
        ctl: 0,
        enabled: false,
        distributor: false,
        interface: false,
        pmr: 0,
        priority: 0,
        // One non-zero static field would embed all 32 MiB of RAM in the Wasm data segment.
        active: None,
        uart_mask: 0,
        uart_target: false,
        uart_enabled: false,
        input: [0; CAPACITY],
        head: 0,
        len: 0,
    };
    fn pop(&mut self) -> u8 {
        if self.len == 0 {
            return 0;
        }
        let byte = self.input[self.head];
        self.head = (self.head + 1) % CAPACITY;
        self.len -= 1;
        byte
    }
    pub fn receive(&mut self, byte: u8) -> bool {
        if self.len == CAPACITY {
            return false;
        }
        self.input[(self.head + self.len) % CAPACITY] = byte;
        self.len += 1;
        true
    }
    fn expired(&self) -> bool {
        self.ctl & 1 != 0 && self.clock >= self.compare
    }
    fn accepting(&self) -> bool {
        self.distributor && self.interface && self.active.is_none()
    }
    fn armed(&self) -> bool {
        self.accepting() && self.ctl == 1 && self.enabled && self.priority < self.pmr
    }
    fn serial_pending(&self) -> bool {
        self.accepting()
            && self.uart_target
            && self.uart_enabled
            && self.pmr > 0
            && self.uart_mask & 0x10 != 0
            && self.len != 0
    }
    pub fn pending(&self) -> u32 {
        if self.armed() && self.expired() {
            30
        } else if self.serial_pending() {
            33
        } else {
            1023
        }
    }
    pub fn irq(&self) -> bool {
        self.pending() != 1023
    }
    pub fn can_wake(&self) -> bool {
        self.serial_pending() || self.armed()
    }
    pub fn wake(&mut self) -> bool {
        if self.serial_pending() {
            return true;
        }
        if !self.armed() {
            return false;
        }
        self.clock = self.clock.max(self.compare);
        true
    }

    pub fn mmio(&mut self, pa: u64, size: usize, write: Option<u64>) -> Option<u64> {
        if !matches!(size, 1 | 2 | 4) || pa & (size as u64 - 1) != 0 {
            return None;
        }
        if let Some(value) = write {
            let v = value as u32;
            match pa {
                0x0900_0000 => {
                    #[cfg(target_arch = "wasm32")]
                    unsafe {
                        tx(v & 255)
                    }
                }
                0x0900_0038 => self.uart_mask = v,
                0x0800_0820 => self.uart_target = v & (1 << 8) != 0,
                0x0800_0104 => self.uart_enabled |= v & 2 != 0,
                0x0800_0184 => self.uart_enabled &= v & 2 == 0,
                // PL011 drives a level. Clearing pending cannot remove the source.
                0x0800_0284 => {}
                0x0800_0000 => self.distributor = v & 1 != 0,
                0x0800_0100 => self.enabled |= v & TIMER != 0,
                0x0800_0180 => self.enabled &= v & TIMER == 0,
                0x0800_041c..=0x0800_041e if pa + size as u64 > 0x0800_041e => {
                    self.priority = (v >> ((0x0800_041e - pa) * 8)) as u8
                }
                0x0801_0000 => self.interface = v & 1 != 0,
                0x0801_0004 => self.pmr = v as u8,
                0x0801_0010 if self.active.is_some_and(|id| id.get() == v & 1023) => {
                    self.active = None
                }
                _ => return None,
            }
            return Some(0);
        }
        let value = match pa {
            0x0900_0000 => self.pop() as u32,
            0x0900_0018 => {
                0x80 | ((self.len == 0) as u32) << 4 | ((self.len == CAPACITY) as u32) << 6
            }
            0x0900_0038 => self.uart_mask,
            0x0800_0820 => (self.uart_target as u32) << 8,
            0x0800_0104 | 0x0800_0184 => (self.uart_enabled as u32) << 1,
            0x0800_0000 => self.distributor as u32,
            0x0800_0100 | 0x0800_0180 => {
                if self.enabled {
                    TIMER
                } else {
                    0
                }
            }
            0x0800_041c..=0x0800_041e => (self.priority as u32) << ((0x0800_041e - pa) * 8),
            0x0801_0000 => self.interface as u32,
            0x0801_0004 => self.pmr as u32,
            0x0801_000c => {
                let id = self.pending();
                if id != 1023 {
                    self.active = NonZeroU32::new(id);
                }
                id
            }
            _ => return None,
        };
        Some(value as u64 & super::mask(8 * size as u32))
    }
}

impl Machine {
    pub(super) fn system(&mut self, i: u32, next: u64) -> Result<u64> {
        let c = &mut self.cpu;
        let dev = &mut self.devices;
        let d = i & 31;
        let v = c.reg(d);
        let imm = ((i >> 8) & 15) as u64;
        match i {
            0xd503_201f | 0xd503_203f => {} // NOP, YIELD
            0xd503_207f if c.user() => {
                c.esr = 0x01 << 26 | 1 << 25 | 0xf << 21;
                return Ok(c.vector(c.pc, false));
            }
            0xd503_207f => c.waiting = true,
            _ if matches!(i & 0xffff_f0ff, 0xd503_309f | 0xd503_30bf | 0xd503_30df) => {}
            _ if i & 0xffe0_001f == 0xd400_0001 => {
                c.esr = 0x15 << 26 | 1 << 25 | ((i >> 5) & 65535) as u64;
                return Ok(c.vector(next, false));
            }
            _ if i & 0xffe0_001f == 0xd420_0000 => {
                c.esr = 0x3c << 26 | 1 << 25 | ((i >> 5) & 65535) as u64;
                return Ok(c.vector(c.pc, false));
            }
            _ if i & !31 == 0xd53b_d040 => c.set(d, c.tpidr_el0),
            _ if i & !31 == 0xd51b_d040 => c.tpidr_el0 = v,
            _ if i & !31 == 0xd53b_4200 => c.set(d, c.pstate & NZCV),
            _ if i & !31 == 0xd51b_4200 => c.pstate = c.pstate & !NZCV | v & NZCV,
            _ if i & !31 == 0xd53b_e000 && (!c.user() || c.cntkctl & 3 != 0) => c.set(d, FREQ),
            _ if i & !31 == 0xd53b_e020 && (!c.user() || c.cntkctl & 1 != 0) => c.set(d, dev.clock),
            _ if i & !31 == 0xd53b_e040 && (!c.user() || c.cntkctl & 2 != 0) => c.set(d, dev.clock),
            _ if c.user()
                && (matches!(
                    i & !31,
                    0xd53b_e000 | 0xd53b_e020 | 0xd53b_e040 | 0xd53b_4220 | 0xd51b_4220
                ) || matches!(i & 0xffff_f0ff, 0xd503_40df | 0xd503_40ff)) =>
            {
                let op0 = i >> 19 & 3;
                // QEMU reports the DAIF immediate fields in reverse order.
                let (op1, op2) = (i >> 16 & 7, i >> 5 & 7);
                let (op1, op2) = if op0 == 0 { (op2, op1) } else { (op1, op2) };
                let crn = i >> 12 & 15;
                let crm = i >> 8 & 15;
                let read = i >> 21 & 1;
                c.esr = 0x18 << 26
                    | 1 << 25
                    | u64::from(
                        op0 << 20 | op2 << 17 | op1 << 14 | crn << 10 | d << 5 | crm << 1 | read,
                    );
                return Ok(c.vector(c.pc, false));
            }
            _ if c.user() => return Err(Fault::Unsupported),
            0xd400_0002 | 0xd400_0003 if c.x[0] as u32 == 0x8400_0008 => c.stopped = 2,
            0xd69f_03e0 if matches!(c.spsr & 31, 0 | 4 | 5) => {
                c.pstate = c.spsr & (NZCV | DAIF | 5);
                return Ok(c.elr);
            }
            _ if i & 0xffff_f0ff == 0xd503_40df => c.pstate |= imm << 6,
            _ if i & 0xffff_f0ff == 0xd503_40ff => c.pstate &= !(imm << 6),
            0xd500_40bf | 0xd500_41bf => c.pstate = c.pstate & !1 | imm,
            // Page walks, instruction fetches and stores all use the same uncached RAM.
            0xd508_871f | 0xd508_831f | 0xd508_751f | 0xd508_711f => {}
            _ if matches!(
                i & !0x41f,
                0xd508_8320 | 0xd508_8340 | 0xd508_8360 | 0xd508_83a0 | 0xd508_83e0
            ) => {}
            _ if matches!(i & !31, 0xd50b_7b20 | 0xd50b_7520) => {}
            _ => match i & !31 {
                0xd538_1000 => c.set(d, c.sctlr),
                0xd518_1000 => c.sctlr = v,
                0xd538_2000 => c.set(d, c.ttbr),
                0xd518_2000 => c.ttbr = v,
                0xd538_2020 => c.set(d, 0),
                0xd518_2020 if v == 0 => {}
                0xd538_2040 => c.set(d, c.tcr),
                0xd518_2040 => c.tcr = v,
                0xd538_4000 => c.set(d, c.spsr),
                0xd518_4000 => c.spsr = v,
                0xd538_4020 => c.set(d, c.elr),
                0xd518_4020 => c.elr = v,
                0xd538_4100 => c.set(d, c.sp[0]),
                0xd518_4100 => c.sp[0] = v,
                0xd538_4200 => c.set(d, c.pstate & 1),
                0xd518_4200 => c.pstate = c.pstate & !1 | v & 1,
                0xd538_4240 => c.set(d, 4),
                0xd538_5200 => c.set(d, c.esr),
                0xd518_5200 => c.esr = v,
                0xd538_6000 => c.set(d, c.far),
                0xd518_6000 => c.far = v,
                0xd538_a200 => c.set(d, c.mair),
                0xd518_a200 => c.mair = v,
                0xd538_c000 => c.set(d, c.vbar),
                0xd518_c000 => c.vbar = v & !2047,
                0xd538_d080 => c.set(d, c.tpidr_el1),
                0xd518_d080 => c.tpidr_el1 = v,
                0xd538_e100 => c.set(d, c.cntkctl),
                0xd518_e100 => c.cntkctl = v,
                0xd53b_4220 => c.set(d, c.pstate & DAIF),
                0xd51b_4220 => c.pstate = c.pstate & !DAIF | v & DAIF,
                0xd53b_e200 => c.set(d, dev.compare.wrapping_sub(dev.clock) & 0xffff_ffff),
                0xd51b_e200 => dev.compare = dev.clock.wrapping_add(sign(v, 32)),
                0xd53b_e220 => c.set(d, dev.ctl | (dev.expired() as u64) << 2),
                0xd51b_e220 => dev.ctl = v & 3,
                0xd53b_e240 => c.set(d, dev.compare),
                0xd51b_e240 => dev.compare = v,
                _ => return Err(Fault::Unsupported),
            },
        }
        Ok(next)
    }
}
