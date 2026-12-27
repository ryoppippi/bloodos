# BloodOS application SDK

Write a single `.blood` file with a public `app` function. From a source checkout the pinned launcher can build it, attach it to a shell or run it once.

```sh
nix run . -- build examples/upper.blood -o upper.elf
printf 'aBc\n' | nix run . -- run --allow Input,Output upper.elf
nix run . -- shell --wasm upper.elf
```

In the shell, try `echo hello | app > greeting` followed by `cat greeting`. The launcher refuses to replace an existing output file.

With Nushell 0.117, Blood 0.0.24, Clang 21 and ld.lld 21 on PATH, the lower-level build script also works from the extracted archive. It writes to the supplied destination, replacing a previous build.

```sh
nu --no-config-file sdk/build.nu examples/hello.blood hello.elf
nu --no-config-file sdk/build.nu examples/upper.blood filter.elf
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

## Two places to check a service

A `needs { Output }` function that calls `read_byte()` fails at compile time, even if the call is in a helper. Try this in the local lab and look for `service_wiring`. For a positive example, see [the greeting](../examples/hello.blood).

A correctly compiled program can also run with fewer services than it declares. Use `--allow Output` with [the uppercase filter](../examples/upper.blood) to see `Input denied` at run time. This check uses the guest syscall dispatcher. It applies to imported binaries as well.

```sh
printf 'abc\n' | node cli/main.mjs run --wasm --allow Output build/upper.elf
```

`run`, `shell` and `serve` accept a comma-separated list of exact service names. Omit the option to grant all four, or use `--allow none` to grant no services. An app can always exit. Withholding `Schedule` denies the voluntary yield call. The scheduler still pre-empts the app. Withholding `Clock` denies the guest uptime call. This provides no guarantee against timing inference.

## Limits

| Resource | Limit |
| --- | --- |
| Source accepted by the CLI / local lab | 64 KiB / 16 KiB |
| ELF file / mapped program | 128 KiB / 64 KiB |
| Load segments / private stack | 4 / 16 KiB |
| Input / output per stage | 4,096 bytes each |
| Time slice / dispatches per stage | 10 ms of guest time / 1,024 |
| Dispatches without stream progress | 64 |

Use static, little-endian AArch64 code and 4 KiB-aligned segments with permissions R, RX or RW. The interpreter supports an integer-only subset. Guest execution does not provide a sandbox for compilation on the host. Compile only trusted sources.
