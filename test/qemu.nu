use trace.nu

def main [] {
    let input = ("x\u{0015}help\recho hellp\u{007f}o\r\nipc\ripc 4294967295\rmem\rrun\rmem\rkill 2\r"
        + "write note saved in RAM\rfault\rmem\rkill 3\rmem\rls\rcat note\rrm note\rls\rhalt\r")
    $input | save -f build/input.bin
    open --raw build/input.bin | ^timeout 10 ...(open cli/qemu.json) build/kernel.elf -d int -D build/irq.log out> build/serial.log
    print --no-newline (open --raw build/serial.log)
    open --raw test/serial.txt | str replace --all '\b' "\u{0008}" | ^diff -u - build/serial.log
    let t = trace build/irq.log
    if $t.irqs < 6 or $t.calls < 100 or $t.aborts != 2 or $t.returns != ($t.irqs + $t.calls + $t.aborts) or $t.runs != $t.returns {
        error make {msg: $"Unexpected exception trace in build/irq.log ($t)"}
    }
}
