#!/bin/sh
set -eu
rustc --edition=2021 --test -D warnings machine/lib.rs -o build/machine-tests
build/machine-tests
llvm-mc -triple=aarch64 -filetype=obj machine/exceptions.S -o build/exceptions.o
ld.lld -T kernel.ld build/exceptions.o -o build/exceptions.elf
timeout 10 ./qemu.sh build/exceptions.elf > build/exceptions.log
node --test test/machine.mjs test/worker.mjs test/boot.mjs test/apps.mjs
