#!/bin/sh
set -eu
./build.sh
timeout 5 qemu-system-aarch64 -machine virt,gic-version=2 -cpu cortex-a53 \
    -m 32M -nodefaults -nic none -no-reboot -display none -serial stdio -kernel build/kernel.elf \
    -d int -D build/irq.log > build/serial.log
cat build/serial.log
diff -u - build/serial.log <<'EXPECTED'
Hello from Blood!
Timer IRQ 30: ABABAB
EL0 kernel read denied
Hello from EL0!
IPC round trip OK
PASS
EXPECTED
awk '
    /Taking exception .*\[IRQ\]/ { irqs++ }
    /Taking exception .*\[SVC\]/ { calls++ }
    /Taking exception .*\[Data Abort\]/ { aborts++ }
    /from EL0 to EL1/ { returns++ }
    /Exception return from AArch64 EL1 to AArch64 EL0/ { runs++ }
    END {
        if (irqs < 6 || calls < 42 || aborts != 1 || returns != irqs + calls + aborts || runs != returns) {
            print "Unexpected exception trace. See build/irq.log" > "/dev/stderr"
            exit 1
        }
    }
' build/irq.log
