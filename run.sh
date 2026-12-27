#!/bin/sh
set -eu
export BLOOD_CPU=generic

mkdir -p build
blood build kernel.start --target linux-arm64 --emit ir -o build/ir

# Only compile application modules. A dependency on the hosted runtime must fail the link.
set --
for module in build/ir/*-shard_[0-9]*.ll; do
    object=${module%.ll}.o
    clang --target=aarch64-none-elf -O2 -ffreestanding -mstrict-align -mgeneral-regs-only \
        -Wno-override-module -ffunction-sections -fdata-sections -c "$module" -o "$object"
    set -- "$@" "$object"
done
clang --target=aarch64-none-elf -c boot.S -o build/boot.o
ld.lld --gc-sections -T kernel.ld build/boot.o "$@" -o build/kernel.elf

timeout 5 qemu-system-aarch64 -machine virt,gic-version=2 -cpu cortex-a53 \
    -nodefaults -display none -serial stdio -kernel build/kernel.elf
