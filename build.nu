use sdk/compile.nu compile-image

def main [] {
    mkdir build
    ^clang --target=aarch64-none-elf -c runtime.S -o build/runtime.o
    compile-image user kernel.user.start
    ^clang --target=aarch64-none-elf -c user.S -o build/entry.o
    ^ld.lld --gc-sections -z max-page-size=4096 -T user.ld build/entry.o build/user.o build/runtime.o -o build/user.elf
    ^llvm-objcopy -O binary build/user.elf build/user.bin

    compile-image kernel kernel.start
    ^clang --target=aarch64-none-elf -c boot.S -o build/boot.o
    ^ld.lld --gc-sections -z max-page-size=4096 -T kernel.ld build/boot.o build/kernel.o build/runtime.o -o build/kernel.elf
}
