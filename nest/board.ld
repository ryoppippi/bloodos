ENTRY(_monitor)
SECTIONS {
    . = 0x40300000;
    .text : { *(.text.entry) *(.text .text.*) }
    .rodata : { *(.rodata .rodata.* .blood_blame) *(.got .got.*) }
    .data : { *(.data .data.*) *(.bss .bss.*) *(COMMON) }
    ASSERT(SIZEOF(.data) == 0, "The monitor must not have writable globals")
}
