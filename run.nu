def main [] {
    ^$nu.current-exe --no-config-file build.nu
    let qemu = open cli/qemu.json
    exec ($qemu | first) ...($qemu | skip 1) build/kernel.elf
}
