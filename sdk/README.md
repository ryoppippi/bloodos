# BloodOS application SDK

With Blood 0.0.24, Clang 21 and ld.lld 21 on PATH, run these commands from the repository root.

```sh
./sdk/build.sh examples/hello.blood hello.elf
./sdk/build.sh examples/upper.blood upper.elf
```

The script also accepts absolute paths. Relative paths resolve from the caller's directory. It copies one source into a temporary package, prepends `namespace kernel.app` and a blank line, and builds offline without running the app. Diagnostics therefore count two extra lines. Compilation is not a security sandbox.

```blood
pub fn app() -> u8 needs { Output } {
    if print("Hello, BloodOS!\n") { 0 } else { 1 }
}
```

Declare only the services you use. `Input` supplies `read_byte`, `Output` supplies `print` and `write_byte`, `Clock` supplies `uptime_ms` and `Schedule` supplies `yield_now`. The `Syscall` bundle includes all four. The compiler checks these dependencies through helper calls. The kernel separately limits what any ELF can ask for, including hand-written assembly.

Return a status from 0 to 255. Blood reserves `main` for hosted entry points. Use stack storage and literals. The guest provides no heap or hosted standard library.

- `print(message: [u8]) -> bool` accepts a byte slice or text literal and stops at the first failed write.
- `write_byte(byte: u8) -> bool` reports whether stdout accepted the byte.
- `read_byte() -> Option<u8>` returns `.Some(byte)` or `.None` at EOF.
- `uptime_ms() -> u64` reads the guest clock in milliseconds since boot.
- `yield_now()` gives up the current time slice.

The loader supplies a 16-byte-aligned stack. The static AArch64 ELF starts at `0x40700000` and has a 64 KiB address window. The SDK calls `svc #0` with the operation in x0, argument in x1 and extra argument in x2. The result arrives in x0.
