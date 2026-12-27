#!/bin/sh
set -eu
sdk=$(dirname "$0")
# shellcheck source=sdk/compile.sh
. "$sdk/compile.sh"
compile_image app kernel.app.start
clang --target=aarch64-none-elf -c "$sdk/../runtime.S" -o build/runtime.o
awk '/^pub const (READ|WRITE|EXIT|UPTIME_MS|YIELD):/ {
    sub(/:$/, "", $3)
    print "#define SYS_" $3, $6
}' "$sdk/../src/abi.blood" >build/abi.h
clang --target=aarch64-none-elf -include build/abi.h -c "$sdk/start.S" -o build/start.o
ld.lld -static -s --gc-sections -z max-page-size=4096 -T "$sdk/app.ld" \
    build/start.o build/app.o build/runtime.o -o build/app.elf
if [ "$(wc -c <build/app.elf)" -gt 131072 ]; then
    echo "Application ELF exceeds 128 KiB" >&2
    exit 1
fi
