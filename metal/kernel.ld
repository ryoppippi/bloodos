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
}
