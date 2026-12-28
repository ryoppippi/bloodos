.section .text.boot, "ax"
.global _start
_start:
    msr daifset, #0xf
    ldr x0, =stack_top
    mov sp, x0
    adr x0, vectors
    msr vbar_el1, x0
    // User code must not read the counter or the timer unless a kernel allows it.
    msr cntkctl_el1, xzr
    isb
    bl kernel_main
power_off:
    ldr w0, =0x84000008
    hvc #0
1:  wfi
    b 1b
.ltorg
