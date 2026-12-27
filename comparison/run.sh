#!/bin/sh
set -eu

base=ffab10cd4b0a2b11d79d1da31dfa26195c7cc787
root=$(git rev-parse --show-toplevel)
out=$root/build/comparison
mkdir -p "$out"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
git -C "$root" archive "$base" > "$tmp/checkpoint.tar"
tar -xf "$tmp/checkpoint.tar" -C "$tmp"

# Rebuild the immutable Blood checkpoint, including its original trace check.
(cd "$tmp" && ./run.sh)
cp "$tmp/build/kernel.elf" "$out/blood.elf"
rustc --edition=2024 --target aarch64-unknown-none-softfloat \
    -C opt-level=2 -C panic=abort --emit=obj "$root/comparison/kernel.rs" -o "$tmp/rust.o"
ld.lld --gc-sections -T "$tmp/kernel.ld" "$tmp/build/boot.o" "$tmp/rust.o" -o "$out/rust.elf"

for lang in blood rust; do
    image=$out/$lang.elf
    timeout 10 "$root/qemu.sh" "$image" -d int -D "$out/$lang.irq" > "$out/$lang.log"
    cmp "$tmp/build/serial.log" "$out/$lang.log"
    awk '
        /Taking exception .*\[IRQ\]/ { irqs++ }
        /from EL0 to EL1/ { returns++ }
        /Exception return from AArch64 EL1 to AArch64 EL0/ { runs++ }
        END {
            printf "%s   IRQs %d   EL0 returns %d   EL0 entries %d\n", FILENAME, irqs, returns, runs
            if (irqs != 6 || returns != 6 || runs != 6) exit 1
        }
    ' "$out/$lang.irq"
    llvm-nm --undefined-only "$image" > "$out/$lang.undefined"
    test ! -s "$out/$lang.undefined"
    llvm-size -A "$image" > "$out/$lang.sections"
done
llvm-size "$out/blood.elf" "$out/rust.elf"
wc -l "$tmp/src/kernel.blood" "$root/comparison/kernel.rs"
blood --version
rustc --version
clang --version | head -n 1
qemu-system-aarch64 --version | head -n 1
