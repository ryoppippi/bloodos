.section .text.memset, "ax"
.global memset
memset:
    mov x3, x0
    cbz x2, 2f
1:  strb w1, [x3], #1
    subs x2, x2, #1
    b.ne 1b
2:  ret

.section .text.memcpy, "ax"
.global memcpy
memcpy:
    mov x3, x0
    cbz x2, 2f
1:  ldrb w4, [x1], #1
    strb w4, [x3], #1
    subs x2, x2, #1
    b.ne 1b
2:  ret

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
