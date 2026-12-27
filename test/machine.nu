use probes.nu

def test-cpu [] {
    cd machine
    ^blood check
    ^blood lint
    ^blood test --engine vm
    ^blood test --engine native
}

def main [] {
    test-cpu
    probes
    ^timeout 10 ...(open cli/qemu.json) build/exceptions.elf out> build/exceptions.log
    ^node --test test/machine.mjs test/worker.mjs test/boot.mjs test/apps.mjs
}
