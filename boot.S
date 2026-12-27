.section .text.boot, "ax"
.global _start
_start:
    msr daifset, #0xf
    ldr x0, =stack_top
    mov sp, x0
    bl kernel_main
power_off:
    ldr w0, =0x84000008
    hvc #0
1:  wfi
    b 1b
.ltorg

.global mmio_read, mmio_write
mmio_read:
    ldr w0, [x0]
    dmb sy
    ret
mmio_write:
    dmb sy
    str w1, [x0]
    ret
