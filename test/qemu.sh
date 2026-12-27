#!/bin/sh
set -eu
printf 'help\recho hellp\177o\r\nipc\rhalt\r' > build/input.bin
timeout 10 ./qemu.sh build/kernel.elf -d int -D build/irq.log < build/input.bin > build/serial.log
cat build/serial.log
{
    cat <<'EXPECTED'
Hello from Blood!
Timer IRQ 30: ABABAB
EL0 kernel read denied
BloodOS | Type help for commands.
blood> help
help  echo TEXT  ipc  halt
EXPECTED
    printf 'blood> echo hellp\b \bo\n'
    cat <<'EXPECTED'
hello
blood> ipc
IPC round trip OK
blood> halt
PASS
EXPECTED
} | diff -u - build/serial.log
awk '
    /Taking exception .*\[IRQ\]/ { irqs++ }
    /Taking exception .*\[SVC\]/ { calls++ }
    /Taking exception .*\[Data Abort\]/ { aborts++ }
    /from EL0 to EL1/ { returns++ }
    /Exception return from AArch64 EL1 to AArch64 EL0/ { runs++ }
    END {
        if (irqs < 6 || calls < 100 || aborts != 1 || returns != irqs + calls + aborts || runs != returns) {
            print "Unexpected exception trace. See build/irq.log" > "/dev/stderr"
            exit 1
        }
    }
' build/irq.log
