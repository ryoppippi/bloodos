#!/bin/sh
set -eu
./build.sh
timeout 5 qemu-system-aarch64 -machine virt,gic-version=2 -cpu cortex-a53 \
    -nodefaults -display none -serial stdio -kernel build/kernel.elf \
    -d int -D build/irq.log > build/serial.log
cat build/serial.log
diff -u - build/serial.log <<'EXPECTED'
Hello from Blood!
Timer IRQ 30: ABABAB
PASS
EXPECTED
awk '
    /Taking exception .*\[IRQ\]/ { irqs++ }
    /from EL0 to EL1/ { returns++ }
    /Exception return from AArch64 EL1 to AArch64 EL0/ { runs++ }
    END {
        if (irqs != 6 || returns != 6 || runs != 6) {
            print "Unexpected exception trace. See build/irq.log" > "/dev/stderr"
            exit 1
        }
    }
' build/irq.log
