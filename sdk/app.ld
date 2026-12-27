ENTRY(_start)
PHDRS {
    code PT_LOAD FLAGS(5);
    data PT_LOAD FLAGS(6);
}
SECTIONS {
    . = 0x40700000;
    .text : { *(.text.entry) *(.text .text.*) } :code
    .rodata : { *(.rodata .rodata.* .blood_blame) } :code
    . = ALIGN(4096);
    .data : { *(.data .data.* .got .got.*) } :data
    .bss : { *(.bss .bss.*) *(COMMON) } :data
    ASSERT(. <= 0x40710000, "Application exceeds 64 KiB")
}
