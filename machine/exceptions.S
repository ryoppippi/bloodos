.section .text.boot, "ax"
.global _start
_start:
    msr daifset, #15
    adr x0, vectors
    msr vbar_el1, x0
    adr x0, l1
    msr ttbr0_el1, x0
    adr x1, l2
    orr x1, x1, #3
    str x1, [x0]
    ldr x1, =0x40000701
    str x1, [x0, #8]
    adr x0, l2
    adr x1, l3
    orr x1, x1, #3
    str x1, [x0]
    ldr x1, =0x09000405
    str x1, [x0, #576]
    adr x0, l3
    adr x1, user
    add x1, x1, #0x7c3
    str x1, [x0, #8]
    orr x1, x1, #0x40000000000000
    str x1, [x0, #16]
    mov x0, #0x4ff
    msr mair_el1, x0
    ldr x0, =0x80993519
    msr tcr_el1, x0
    dsb ishst
    tlbi vmalle1is
    dsb ish
    isb
    mrs x0, sctlr_el1
    orr x0, x0, #1
    msr sctlr_el1, x0
    isb
    mov x0, #0x1000
    msr elr_el1, x0
    msr spsr_el1, xzr
    eret
.ltorg

.balign 2048
vectors:
    .space 1024
    mrs x0, esr_el1
    mrs x1, elr_el1
    mrs x2, far_el1
    mov x3, #0x09000000
    mov w4, #'S'
    str w4, [x3]
    bl dump
    mov x0, x1
    bl dump
    mov x0, x2
    bl dump
    mov w4, #10
    str w4, [x3]
    cmp x1, #0x2000
    b.eq end
    mov x6, #0x1004
    cmp x1, x6
    b.eq resume
    add x1, x1, #4
    msr elr_el1, x1
resume:
    eret
end:
    ldr w0, =0x84000008
    hvc #0
.ltorg
dump:
    mov w4, #32
    str w4, [x3]
    mov w5, #16
1:
    ror x0, x0, #60
    and w4, w0, #15
    add w6, w4, #'0'
    add w7, w4, #87
    cmp w4, #10
    csel w4, w6, w7, lo
    str w4, [x3]
    subs w5, w5, #1
    b.ne 1b
    ret
.balign 4096
user:
    svc #0
    mov x8, #0x1000
    str w9, [x8]
    mov x8, #0x40000000
    ldr x9, [x8]
    mov x8, #0x3000
    ldr x9, [x8]
    mov x8, #0x8000000000
    ldr x9, [x8]
    mov x8, #-4096
    ldr x9, [x8]
    mov x8, #0x2000
    br x8

.bss
.balign 4096
l1: .space 4096
l2: .space 4096
l3: .space 4096
