#!/bin/sh
set -eu
export BLOOD_CPU=generic

compile_image() {
    name=$1
    entry=$2
    blood build "$entry" --target linux-arm64 --emit ir -o "build/$name-ir"

    # Exclude the hosted runtime so accidental dependencies fail at link time.
    set --
    for module in build/"$name-ir"/*-shard_[0-9]*.ll; do
        object=${module%.ll}.o
        clang --target=aarch64-none-elf -O2 -ffreestanding -mstrict-align -mgeneral-regs-only \
            -Wno-override-module -ffunction-sections -fdata-sections -c "$module" -o "$object"
        set -- "$@" "$object"
    done
    ld.lld -r "$@" -o "build/$name.o"
}

mkdir -p build
compile_image user kernel.user.start
clang --target=aarch64-none-elf -c user.S -o build/entry.o
ld.lld --gc-sections -T user.ld build/entry.o build/user.o -o build/user.elf
llvm-objcopy -O binary build/user.elf build/user.bin

compile_image kernel kernel.start
clang --target=aarch64-none-elf -c boot.S -o build/boot.o
ld.lld --gc-sections -T kernel.ld build/boot.o build/kernel.o -o build/kernel.elf
