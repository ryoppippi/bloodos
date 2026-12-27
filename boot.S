.section .text.boot, "ax"
.global _start
_start:
    msr daifset, #0xf
    ldr x0, =stack_top
    mov sp, x0
    adr x0, vectors
    msr vbar_el1, x0
    // Time is available to applications only through the Clock service.
    msr cntkctl_el1, xzr
    isb
    bl kernel_main
power_off:
    ldr w0, =0x84000008
    hvc #0
1:  wfi
    b 1b
.ltorg

.global mmio_read, mmio_write, timer_hz, timer_stop, timer_now, idle, fault_address
mmio_read:
    ldr w0, [x0]
    dmb sy
    ret
mmio_write:
    dmb sy
    str w1, [x0]
    ret
timer_hz:
    mrs x0, cntfrq_el0
    ret
timer_now:
    isb
    mrs x0, cntpct_el0
    ret
fault_address:
    mrs x0, far_el1
    ret
idle:
    dsb sy
    wfi
    ret
timer_stop:
    msr cntp_ctl_el0, xzr
    isb
    ret

.weak embedded_board
.global board_entry
board_entry:
    ldr x0, =embedded_board
    ret

.global zero_page, table_entry, writable_start, enable_mmu, activate_root
.global read_block, copy_block
read_block:
    mov x3, x1
    mov x1, x2
    mov x2, x3
copy_block:
    b memcpy
zero_page:
    mov x1, #0
    mov x2, #4096
    b memset
table_entry:
    str x2, [x0, x1, lsl #3]
    ret
writable_start:
    ldr x0, =__writable_start
    ret
enable_mmu:
    ldr x1, =0xff04
    msr mair_el1, x1
    // A 39-bit TTBR0 walk begins at level 1. TTBR1 is disabled.
    ldr x1, =0x80993519
    msr tcr_el1, x1
    dsb sy
    msr ttbr0_el1, x0
    isb
    mrs x1, sctlr_el1
    // User tasks cannot put the board to sleep. Trap WFI to EL1.
    bic x1, x1, #(1 << 16)
    orr x1, x1, #1
    msr sctlr_el1, x1
    isb
    ret
activate_root:
    // All address spaces use ASID 0, so no translation may survive a switch.
    dsb sy
    msr ttbr0_el1, x0
    isb
    tlbi vmalle1
    dsb sy
    isb
    ret
.ltorg

// The exception returns to the caller of run_task on its original EL1 stack.
.macro kernel_regs op
    \op x19, x20, [sp, #16]
    \op x21, x22, [sp, #32]
    \op x23, x24, [sp, #48]
    \op x25, x26, [sp, #64]
    \op x27, x28, [sp, #80]
    \op x29, x30, [sp, #96]
.endm

.macro user_regs op
    \op x0,  x1,  [x30, #0]
    \op x2,  x3,  [x30, #16]
    \op x4,  x5,  [x30, #32]
    \op x6,  x7,  [x30, #48]
    \op x8,  x9,  [x30, #64]
    \op x10, x11, [x30, #80]
    \op x12, x13, [x30, #96]
    \op x14, x15, [x30, #112]
    \op x16, x17, [x30, #128]
    \op x18, x19, [x30, #144]
    \op x20, x21, [x30, #160]
    \op x22, x23, [x30, #176]
    \op x24, x25, [x30, #192]
    \op x26, x27, [x30, #208]
    \op x28, x29, [x30, #224]
.endm

.global run_task
run_task:
    sub sp, sp, #128
    str x0, [sp]
    kernel_regs stp
    mov x30, x0
    ldr x2, [x30, #248]
    ldp x3, x4, [x30, #256]
    ldr x5, [x30, #272]
    msr elr_el1, x2
    msr spsr_el1, x3
    msr sp_el0, x4
    msr tpidr_el0, x5
    dsb sy
    msr cntp_tval_el0, x1
    mov x2, #1
    msr cntp_ctl_el0, x2
    isb
    user_regs ldp
    ldr x30, [x30, #240]
    eret

from_user_sync:
    str x30, [sp, #8]
    mrs x30, esr_el1
    b save_context
from_user_irq:
    str x30, [sp, #8]
    mov x30, #0x100000000
save_context:
    str x30, [sp, #112]
    ldr x30, [sp]
    user_regs stp
    ldr x0, [sp, #8]
    mrs x1, elr_el1
    mrs x2, spsr_el1
    mrs x3, sp_el0
    mrs x4, tpidr_el0
    stp x0, x1, [x30, #240]
    stp x2, x3, [x30, #256]
    str x4, [x30, #272]
    kernel_regs ldp
    ldr x0, [sp, #112]
    add sp, sp, #128
    ret

.balign 2048
vectors:
    .rept 8
    b power_off
    .balign 128
    .endr
    b from_user_sync
    .balign 128
    b from_user_irq
    .balign 128
    .rept 6
    b power_off
    .balign 128
    .endr

.section .user, "a"
.incbin "build/user.bin"
