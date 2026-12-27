.section .text.boot, "ax"
.global _start
_start:
    mrs x0, cntfrq_el0
    mov x1, #4096
    isb
    mrs x2, cntpct_el0
1:  subs x1, x1, #1
    b.ne 1b
    isb
    mrs x3, cntpct_el0
    sub x3, x3, x2
    mov x4, #1000
    mul x3, x3, x4
    udiv x3, x3, x0
    add w3, w3, #'0'
    ldr x4, =0x09000000
    str w3, [x4]
    ldr w0, =0x84000008
    hvc #0
.ltorg
