.section .text.memset, "ax"
.global memset
memset:
    mov x3, x0
    cmp x2, #16
    b.lo 2f
    tst x0, #7
    b.ne 2f
    and x4, x1, #255
    orr x4, x4, x4, lsl #8
    orr x4, x4, x4, lsl #16
    orr x4, x4, x4, lsl #32
1:  stp x4, x4, [x3], #16
    sub x2, x2, #16
    cmp x2, #16
    b.hs 1b
2:  cbz x2, 4f
3:  strb w1, [x3], #1
    subs x2, x2, #1
    b.ne 3b
4:  ret

.section .text.memmove, "ax"
.global memmove
memmove:
    sub x3, x0, x1
    cmp x3, x2
    b.hs memcpy
    cbz x3, 2f
    add x3, x0, x2
    add x4, x1, x2
1:  ldrb w5, [x4, #-1]!
    strb w5, [x3, #-1]!
    cmp x3, x0
    b.hi 1b
2:  ret

.section .text.memcpy, "ax"
.global memcpy
memcpy:
    mov x3, x0
    cmp x2, #16
    b.lo 2f
    orr x4, x0, x1
    tst x4, #7
    b.ne 2f
1:  ldp x4, x5, [x1], #16
    stp x4, x5, [x3], #16
    sub x2, x2, #16
    cmp x2, #16
    b.hs 1b
2:  cbz x2, 4f
3:  ldrb w4, [x1], #1
    strb w4, [x3], #1
    subs x2, x2, #1
    b.ne 3b
4:  ret

// A bounds or arithmetic failure must never return to the caller.
.section .text.trap, "ax"
.global __blood_trap_integer_overflow, __blood_trap_shift_out_of_bounds
.global __blood_trap_division_by_zero
.global __blood_trap_bounds, __blood_trap_bounds_check
__blood_trap_integer_overflow:
__blood_trap_division_by_zero:
__blood_trap_shift_out_of_bounds:
__blood_trap_bounds:
__blood_trap_bounds_check:
    brk #0xb
