#![no_std]
#![no_main]

use core::panic::PanicInfo;

const UART: u64 = 0x0900_0000;
const GICD: u64 = 0x0800_0000;
const GICC: u64 = 0x0801_0000;
const TIMER_IRQ: u32 = 30;

#[repr(C)]
#[derive(Default)]
struct Context {
    x: [u64; 31],
    pc: u64,
    pstate: u64,
    sp: u64,
}

unsafe extern "C" {
    fn mmio_read(address: u64) -> u32;
    fn mmio_write(address: u64, value: u32);
    fn task_entry() -> u64;
    fn timer_hz() -> u64;
    fn timer_stop();
    fn run_task(context: &mut Context, ticks: u64);
}

fn counter(label: u8) -> Context {
    let mut context = Context {
        pc: unsafe { task_entry() },
        ..Context::default()
    };
    context.x[0] = label.into();
    context
}

fn put(byte: u8) {
    unsafe {
        while mmio_read(UART + 0x18) & 0x20 != 0 {}
        mmio_write(UART, byte.into());
    }
}

fn write(message: &[u8]) {
    for &byte in message {
        put(byte);
    }
}

fn enable_timer_irq() {
    unsafe {
        mmio_write(GICD + 0x100, 1 << TIMER_IRQ);
        mmio_write(GICD, 1);
        mmio_write(GICC + 4, 0xff);
        mmio_write(GICC, 1);
    }
}

fn run_slice(context: &mut Context, ticks: u64) -> bool {
    let previous = context.x[1];
    unsafe {
        run_task(context, ticks);
        let ack = mmio_read(GICC + 0x0c);
        timer_stop();
        if ack & 0x3ff != TIMER_IRQ {
            return false;
        }
        mmio_write(GICC + 0x10, ack);
    }
    if context.x[1] <= previous {
        return false;
    }
    put(context.x[0] as u8);
    true
}

#[unsafe(no_mangle)]
pub extern "C" fn kernel_main() {
    write(b"Hello from Blood!\n");
    let mut a = counter(b'A');
    let mut b = counter(b'B');
    let ticks = unsafe { timer_hz() } / 100;
    enable_timer_irq();
    write(b"Timer IRQ 30: ");
    for _ in 0..3 {
        if !run_slice(&mut a, ticks) || !run_slice(&mut b, ticks) {
            write(b"FAIL\n");
            return;
        }
    }
    write(b"\nPASS\n");
}

#[panic_handler]
fn panic(_: &PanicInfo) -> ! {
    loop {
        core::hint::spin_loop();
    }
}
