use ../test/trace.nu

def checkpoint [first: path] {
    cd $first
    ^./run.sh
}

def main [old: path, first: path] {
    checkpoint $first
    let rust = $old | path join comparison kernel.rs
    let out = 'build/comparison'
    cp ($first | path join build kernel.elf) ($out | path join blood.elf)
    let object = $old | path join rust.o
    ^rustc --edition=2024 --target aarch64-unknown-none-softfloat -C opt-level=2 -C panic=abort --emit=obj $rust -o $object
    ^ld.lld --gc-sections -T ($first | path join kernel.ld) ($first | path join build boot.o) $object -o ($out | path join rust.elf)

    for lang in [blood rust] {
        let image = $out | path join $"($lang).elf"
        let log = $out | path join $"($lang).log"
        let irq = $out | path join $"($lang).irq"
        ^timeout 10 ...(open cli/qemu.json) $image -d int -D $irq out> $log
        ^cmp ($first | path join build serial.log) $log
        let t = trace $irq
        if $t != {
            irqs: 6
            calls: 0
            aborts: 0
            returns: 6
            runs: 6
        } {
            error make {msg: $"Unexpected trace in ($irq) ($t)"}
        }
        print $"($lang) ($t)"
        let symbols = ^llvm-nm --undefined-only $image
        if not ($symbols | is-empty) {
            error make {msg: $"Unresolved symbols in ($image) ($symbols)"}
        }
        ^llvm-size -A $image out> ($out | path join $"($lang).sections")
    }
    ^llvm-size ($out | path join blood.elf) ($out | path join rust.elf)
    ^wc -l ($first | path join src kernel.blood) $rust
    ^blood --version
    ^rustc --version
    print (^clang --version | lines | first)
    print (^qemu-system-aarch64 --version | lines | first)

    ^rustc --edition=2021 --target wasm32-unknown-unknown --crate-type=cdylib -D warnings -O -C strip=symbols ($old | path join machine lib.rs) -o ($old | path join machine.wasm)
}
