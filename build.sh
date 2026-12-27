#!/bin/sh
set -eu
export BLOOD_CPU=generic

compile_image() {
    name=$1
    entry=$2
    blood build "$entry" --target linux-arm64 --emit ir -o "build/$name-ir"

    # The entry module supplies trap site names. Section GC drops its hosted main.
    set --
    for module in build/"$name-ir"/*-shard_[0-9]*.ll build/"$name-ir"/*-entry.ll; do
        object=${module%.ll}.o
        clang --target=aarch64-none-elf -O2 -ffreestanding -mstrict-align -mgeneral-regs-only \
            -Wno-override-module -ffunction-sections -fdata-sections -c "$module" -o "$object"
        set -- "$@" "$object"
    done
    ld.lld -r "$@" -o "build/$name.o"
}

mkdir -p build
clang --target=aarch64-none-elf -c runtime.S -o build/runtime.o
compile_image user kernel.user.start
clang --target=aarch64-none-elf -c user.S -o build/entry.o
ld.lld --gc-sections -z max-page-size=4096 -T user.ld build/entry.o build/user.o build/runtime.o -o build/user.elf
llvm-objcopy -O binary build/user.elf build/user.bin

compile_image kernel kernel.start
clang --target=aarch64-none-elf -c boot.S -o build/boot.o
ld.lld --gc-sections -z max-page-size=4096 -T kernel.ld build/boot.o build/kernel.o build/runtime.o -o build/kernel.elf
