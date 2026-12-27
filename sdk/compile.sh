#!/bin/sh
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
