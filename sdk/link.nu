use compile.nu compile-image

def main [] {
    let sdk = $env.FILE_PWD
    compile-image app kernel.app.start
    ^clang --target=aarch64-none-elf -c ($sdk | path join .. runtime.S) -o build/runtime.o
    open --raw ($sdk | path join .. src abi.blood)
    | lines
    | parse --regex '^pub const (?P<name>READ|WRITE|EXIT|UPTIME_MS|YIELD): u64 = (?P<value>[0-9]+)$'
    | each {|call| $"#define SYS_($call.name) ($call.value)\n" }
    | str join
    | save build/abi.h
    ^clang --target=aarch64-none-elf -include build/abi.h -c ($sdk | path join start.S) -o build/start.o
    ^ld.lld -static -s --gc-sections -z max-page-size=4096 -T ($sdk | path join app.ld) build/start.o build/app.o build/runtime.o -o build/app.elf
    if (ls build/app.elf | first | get size) > 128kib {
        error make {msg: 'Application ELF exceeds 128 KiB'}
    }
}
