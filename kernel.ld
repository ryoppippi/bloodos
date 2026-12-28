INCLUDE metal/kernel.ld
SECTIONS {
    ASSERT(stack_top < 0x40200000, "Kernel overlaps user image")
    .user 0x40200000 : { KEEP(*(.user)) }
    ASSERT(SIZEOF(.user) <= 0x100000, "User image too large")
    .board 0x40300000 : { KEEP(*(.board)) }
    ASSERT(SIZEOF(.board) <= 0x100000, "Monitor image too large")
}
