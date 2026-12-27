#include "build/abi.h"

.section .text.entry, "ax"
.global _monitor
_monitor:
    mov x19, x1
    mov x20, x2
    mov x0, x19
    mov x1, #0
    bl memset
    mov x0, x19
    mov x1, x20
    adr x2, image
    ldr x3, =image_end - image
    bl board_main
    mov x1, x0
    mov x0, #SYS_EXIT
    svc #0
    brk #0

.global board_read, board_write
board_read:
    mov x1, x0
    mov x0, #SYS_READ
    svc #0
    ret
board_write:
    mov x1, x0
    mov x0, #SYS_WRITE
    svc #0
    ret

.section .rodata.image, "a"
.balign 16
image:
.incbin "build/core.elf"
image_end:
