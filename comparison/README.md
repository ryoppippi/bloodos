# Blood and Rust on the same board

**I would keep Blood for this experiment.** It makes the hardware dependencies of each function visible, down to a helper that emits one byte. For a kernel that needs a supported bare-metal target today, Rust has the simpler build.

## What was compared

The unit of comparison is the [first pre-emption checkpoint](https://github.com/x-ryoppippi/bloodos/tree/ffab10cd4b0a2b11d79d1da31dfa26195c7cc787). Both versions initialise the distributor and timer interface, switch between two uncooperative EL0 counters three times each, check the interrupt ID and forward progress, print the same bytes, and power off. Both use the same assembly object, register layout, linker script and QEMU configuration.

Only that checkpoint was implemented twice. The later MMU, page allocator, IPC, ELF loader, pipes, commands and RAM files are Blood code. The [virtual CPU](../machine) that runs the full guest in WebAssembly is also written in Blood. It is outside this comparison.

Run this from a Git checkout containing the checkpoint.

```sh
nix develop .#comparison --command ./comparison/run.sh
nix run .#verify
```

The first script extracts the original commit into a temporary directory, rebuilds it, and links [the Rust version](kernel.rs) with its boot object. It runs both images, checks the output and exception traces, checks for unresolved symbols, and saves the artefacts in `build/comparison/`. A shallow checkout may need the older commit fetched first.

## Observed on Apple silicon

Blood 0.0.24, Rust 1.100.1, Clang/LLD 21.1.8 and QEMU 11.1.2. The Blood IR was compiled with Clang `-O2` and the Rust source with `-C opt-level=2`. Both guests use integer registers only. Sizes are in bytes.

| Measurement | Blood | Rust |
| --- | ---: | ---: |
| Language source lines including whitespace | 73 | 100 |
| Shared assembly / linker script lines | 125 / 14 | 125 / 14 |
| Timer IRQs / EL0 entries / returns | 6 / 6 / 6 | 6 / 6 / 6 |
| Undefined ELF symbols | 0 | 0 |
| `.text` | 5,140 | 4,996 |
| `.rodata` | 34 | 32 |
| `.eh_frame` | 0 | 120 |
| `.data` | 48 | 0 |
| `.bss` | 65,536 | 65,536 |

`llvm-size` groups read-only sections into its text column, giving 5,174 and 5,148 bytes. Including initialised data gives 5,222 and 5,148 bytes, a difference of 74 bytes. The shared boot code and exception-vector padding dominate the images. The line counts also reflect formatting, Rust's explicit panic handler and the way the FFI wrappers are factored. Neither measurement establishes a speed advantage.

The UART output is byte-identical, including the deliberately shared greeting.

```text
Hello from Blood!
Timer IRQ 30: ABABAB
PASS
```

## What helped in Blood

Compare the two versions of the same output loop. Both call a helper that polls a device register before writing a byte.

```blood
priv fn write(message: [u8]) needs { Mmio } {
    for byte in message { put(byte) }
}
```

```rust
fn write(message: &[u8]) {
    for &byte in message {
        put(byte);
    }
}
```

- **Dependencies stay visible through calls.** `put` and `write` declare `needs { Mmio }`. The switch path adds `Cpu`, then `Mmu` in the full kernel. Choosing the next runnable task and allocating frames require none of them. Adding a call to `put(65)` to a function without the service gives `service_wiring`. A Rust wrapper can encapsulate unsafe access and take an explicit device handle, but an ordinary safe call to the wrapper in this example carries no corresponding effect in its type.
- **The same source can be tested without a board.** The scheduler, IPC queues, page ownership, file storage and input editing can run under both Blood test engines. The actual device behaviour still needs QEMU and the browser tests. Rust can also host pure kernel logic in tests.
- **Moves clarify cleanup.** Releasing an address space consumes it. Trying to release that same moved value twice gives `use_after_move`. Rust ownership can express this too. Neither compiler proves that page-table bits or the assembly entry convention are correct.

### What changed once the kernel had applications

The strongest reason to keep Blood is the connection between small, explicit interfaces and executable checks. The [app dispatcher](../src/grants.blood) has `needs { Clock }`. One compiler test adds a timer stop to a function with that exact effect. The compiler rejects it because stopping the timer requires `Cpu`. Another checks that a helper cannot read input with `Output` alone. This catches two different mistakes before an image exists.

The [grant model](../src/grants_model_tests.blood) then asks a different question. Across all 16 explicit masks, does the code that decodes the boot record and classifies a request actually select the expected service? A deliberately added Input grant has to fail the check. The [board tests](../test/apps.mjs) also issue raw instructions that have never passed through Blood's compiler. The kernel must refuse the same calls at run time.

These checks are useful at different levels. An effect signature does not constrain imported machine code. Finite exploration depends on the chosen model. Running two machines checks individual examples. Rust could use capability types, a model checker and the same board tests. We did not build that second stack, so only the pre-emption experiment supports a numerical language comparison.

## What cost more in Blood

- **Target support.** This compiler rejected `aarch64-none-elf` directly. [The build](../sdk/compile.sh) asks for Linux ARM64 LLVM IR, compiles application and entry modules for a freestanding integer-only target, and discards hosted sections. The Rust checkpoint emits an object directly for `aarch64-unknown-none-softfloat` with `#![no_std]`. Both still need the board-specific assembly.
- **Runtime assumptions.** The two Blood entry points use `@c_fn(..., signal_safe: true)`. Reachable bounds, shift, division and overflow traps still need explicit handling. [The small runtime](../runtime.S) supplies those traps, `memcpy` and `memset`. Linking will fail if a new live dependency requires an unavailable symbol.
- **An actual portability failure.** A command parser refactor passed both Blood test engines but left an out-of-line `std.bytes.eq` reference in the guest. The byte-specialised fallback uses SIMD, which the guest context does not save. The shared `same` helper now uses `std.slice.eq<u8>`. Link and execution tests on both machines caught what host-only tests missed.

A native Blood freestanding target with an explicit runtime contract would remove the most fragile part of this project. Until then, keeping the compiler pinned and testing the resulting ELF matters more than the small size difference.
