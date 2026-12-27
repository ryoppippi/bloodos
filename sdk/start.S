.section .text.entry, "ax"
.global _start
_start:
    bl app_main
    brk #0

.global user_call
user_call:
    svc #0
    ret
