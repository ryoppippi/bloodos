.section .text.boot, "ax"
.global _start
_start:
    ldr x19, =0x40001000
    ldp x0, x1, [x19]
    ldp x2, x3, [x19, #16]
    cbnz x3, copy
    bl memset
    b done
copy:
    bl memcpy
done:
    str x0, [x19, #32]
    ldr w0, =0x84000008
    hvc #0
.ltorg
