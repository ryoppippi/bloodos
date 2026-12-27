.section .text.entry, "ax"
.global _user
_user:
    bl user_main
    brk #0

.global user_call
user_call:
    svc #0
    ret
