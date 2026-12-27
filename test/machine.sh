#!/bin/sh
set -eu
(cd machine && blood check && blood lint && blood test --engine vm && blood test --engine native)
llvm-mc -triple=aarch64 -filetype=obj machine/exceptions.S -o build/exceptions.o
ld.lld -T kernel.ld build/exceptions.o -o build/exceptions.elf
timeout 10 ./qemu.sh build/exceptions.elf > build/exceptions.log
llvm-mc -triple=aarch64 -filetype=obj test/pages.S -o build/pages.o
ld.lld -z max-page-size=4096 -T sdk/app.ld build/pages.o -o build/pages.elf
llvm-mc -triple=aarch64 -filetype=obj test/runtime.S -o build/test-runtime.o
llvm-mc -triple=aarch64 -filetype=obj runtime.S -o build/lib-runtime.o
ld.lld -T kernel.ld build/test-runtime.o build/lib-runtime.o -o build/runtime.elf
node --test test/machine.mjs test/worker.mjs test/boot.mjs test/apps.mjs
