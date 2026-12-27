#!/bin/sh
set -eu
image=$1
shift
exec qemu-system-aarch64 -no-user-config -machine virt,gic-version=2 -cpu cortex-a53 \
    -m 32M -nodefaults -nic none -no-reboot -monitor none -display none \
    -chardev stdio,id=console,signal=off -serial chardev:console -kernel "$image" "$@"
