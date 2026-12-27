ENTRY(_user)
SECTIONS {
    . = 0x40200000;
    .text : { *(.text.entry) *(.text .text.*) }
    .rodata : { *(.rodata .rodata.* .blood_blame) *(.got .got.*) }
    .data : { *(.data .data.*) *(.bss .bss.*) *(COMMON) }
    ASSERT(SIZEOF(.data) == 0, "User programs must keep mutable state on the stack")
}
