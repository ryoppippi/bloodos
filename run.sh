#!/bin/sh
set -eu
./build.sh
exec ./qemu.sh build/kernel.elf
