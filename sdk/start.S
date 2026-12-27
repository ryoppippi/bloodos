.section .text.entry, "ax"
.global _start
_start:
    bl app_main
    and x1, x0, #255
    mov x0, #SYS_EXIT
    svc #0
    brk #0

.global app_read, app_write, app_time, app_yield
app_read:
    mov x0, #SYS_READ
    b call
app_write:
    mov x1, x0
    mov x0, #SYS_WRITE
    b call
app_time:
    mov x0, #SYS_UPTIME_MS
    b call
app_yield:
    mov x0, #SYS_YIELD
call:
    svc #0
    ret
