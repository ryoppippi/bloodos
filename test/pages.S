.section .text.entry, "ax"
.global _start
_start:
    mov x0, #7
    svc #0
    cmp x0, #1
    b.eq write_text
    cmp x0, #2
    b.eq fetch_data
    cmp x0, #3
    b.eq fetch_stack
    cmp x0, #4
    b.eq read_boot
    cmp x0, #5
    b.eq read_shared
    cmp x0, #6
    b.eq read_guard
    cmp x0, #7
    b.eq read_physical
    cmp x0, #8
    b.eq read_virtual
    cmp x0, #9
    b.eq wait_irq
    cmp x0, #10
    b.eq read_board
    cmp x0, #11
    b.eq read_pool
    cmp x0, #12
    b.eq read_monitor
    mrs x3, tpidr_el0
    cbnz x3, failed
    mov x3, #0x55000000000000
    msr tpidr_el0, x3
    mov x0, #3
    svc #0
    mrs x4, tpidr_el0
    cmp x3, x4
    b.ne failed
    adr x2, marker
    ldrb w3, [x2]
    cmp w3, #77
    b.ne failed
    strb wzr, [x2]
    adr x2, scratch
    mov x4, #8193
    mov w5, #165
1:  ldrb w3, [x2]
    cbnz w3, failed
    strb w5, [x2], #1
    subs x4, x4, #1
    b.ne 1b
    mov x0, #1
    mov x1, #75
    svc #0
    mov x1, #0
    b exit

write_text:
    adr x2, _start
    strb wzr, [x2]
    b failed
fetch_data:
    adr x2, return_opcode
    blr x2
    b failed
fetch_stack:
    adr x2, return_opcode
    ldr w2, [x2]
    str w2, [sp, #-16]!
    mov x2, sp
    blr x2
    b failed
read_boot:
    mov x2, #0x41000000
    b read
read_shared:
    mov x2, #0x40200000
    b read
read_board:
    mov x2, #0x42000000
    b read
read_pool:
    mov x2, #0x40800000
    b read
read_monitor:
    mov x2, #0x40300000
    b read
read_guard:
    mov x2, #0x40600000
    sub x2, x2, #1
read:
    ldrb w3, [x2]
    b failed
read_physical:
    mrs x3, cntpct_el0
    b failed
read_virtual:
    mrs x3, cntvct_el0
    b failed
wait_irq:
    wfi
failed:
    mov x1, #99
exit:
    mov x0, #2
    svc #0

.data
return_opcode:
    .word 0xd65f03c0
marker:
    .byte 77
.bss
scratch:
    .space 8193
