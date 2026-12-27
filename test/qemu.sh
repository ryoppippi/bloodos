#!/bin/sh
set -eu
{
    printf 'x\025help\recho hellp\177o\r\nipc\ripc 4294967295\rmem\rrun\rmem\rkill 2\r'
    printf 'write note saved in RAM\rfault\rmem\rkill 3\rmem\rls\rcat note\rrm note\rls\rhalt\r'
} > build/input.bin
timeout 10 ./qemu.sh build/kernel.elf -d int -D build/irq.log < build/input.bin > build/serial.log
cat build/serial.log
{
    cat <<'EXPECTED'
Hello from Blood!
Timer IRQ 30: ABABAB
EL0 kernel read denied
BloodOS | Type help for commands.
EXPECTED
    printf 'blood> x\b \bhelp\n'
    cat <<'EXPECTED'
Up / Down    recall a command
ps           list tasks
app          run the loaded ELF
upper lower  change ASCII case
wc [-l|-w|-c] count lines, words, bytes
| < > >>     pipe, read, save, append
             echo hi | upper > note
snapshot     export RAM if enabled
run          start a prime search
kill PID     stop a worker
mem          free 4 KiB pages
ipc [N]      ask PID 2 to echo N
fault        test a kernel read
uptime       guest clock
echo TEXT    print a line
write F TXT  save a RAM file
ls           list RAM files
cat F        read a file
rm F         remove a file
halt         power off
EXPECTED
    printf 'blood> echo hellp\b \bo\n'
    cat <<'EXPECTED'
hello
blood> ipc
PID 2 replied with 42
blood> ipc 4294967295
PID 2 replied with 4294967295
blood> mem
50/64 pages free (4 KiB each)
blood> run
Started primes, PID 3
blood> mem
43/64 pages free (4 KiB each)
blood> kill 2
Protected process.
blood> write note saved in RAM
Saved in RAM.
blood> fault
PID 4 stopped. Kernel read denied.
blood> mem
43/64 pages free (4 KiB each)
blood> kill 3
Stopped PID 3
blood> mem
50/64 pages free (4 KiB each)
blood> ls
note  12 B
blood> cat note
saved in RAM
blood> rm note
blood> ls
No RAM files.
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
        if (irqs < 6 || calls < 100 || aborts != 2 || returns != irqs + calls + aborts || runs != returns) {
            print "Unexpected exception trace. See build/irq.log" > "/dev/stderr"
            exit 1
        }
    }
' build/irq.log
