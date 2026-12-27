ENTRY(_start)
SECTIONS {
    . = 0x40080000;
    .text : { *(.text.boot) *(.text .text.*) }
    .rodata : { *(.rodata .rodata.* .blood_blame) }
    . = ALIGN(0x1000);
    __writable_start = .;
    .data : { *(.data .data.*) *(.got .got.*) }
    .bss (NOLOAD) : {
        *(.bss .bss.*) *(COMMON)
        . = ALIGN(16);
        . += 0x20000;
        stack_top = .;
    }
    ASSERT(stack_top < 0x40200000, "Kernel overlaps user image")
    .user 0x40200000 : { KEEP(*(.user)) }
    ASSERT(SIZEOF(.user) <= 0x100000, "User image too large")
    .board 0x40300000 : { KEEP(*(.board)) }
    ASSERT(SIZEOF(.board) <= 0x100000, "Monitor image too large")
}
