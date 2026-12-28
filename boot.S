#include "metal/start.S"
#include "metal/arch.S"

.weak embedded_board
.global board_entry
board_entry:
    ldr x0, =embedded_board
    ret

.global zero_page, table_entry, writable_start, enable_mmu, activate_root
.global read_block, copy_block, clear_block
read_block:
    mov x3, x1
    mov x1, x2
    mov x2, x3
copy_block:
    b memcpy
zero_page:
    mov x1, #4096
clear_block:
    mov x2, x1
    mov x1, #0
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

#include "metal/task.S"

.section .user, "a"
.incbin "build/user.bin"
