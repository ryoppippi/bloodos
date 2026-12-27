.section .text.entry, "ax"
.global _user
_user:
    b start
    b counter
    b probe
counter:
    str x0, [sp, #-16]!
    msr tpidr_el0, x0
1:  add x1, x1, #1
    ldr x0, [sp]
    mrs x2, tpidr_el0
    cmp x0, x2
    b.eq 1b
    brk #0
probe:
    ldr x0, [x0]
    brk #0
start:
    bl user_main
    brk #0

.global user_call
user_call:
    svc #0
    ret
