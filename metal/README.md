# Bare-metal kernels in Blood

Blood 0.0.24 has no bare-metal target. This directory is the way round it that BloodOS uses. It boots a Blood package on the QEMU ARM64 `virt` board without an operating system underneath.

## Boot one

```sh
nix run .#metal -- metal/hello
```

In `nix develop`, `just metal metal/hello` does the same. Add `-o kernel.elf` to keep the file instead of booting it, or `-o kernel.html` for a page that boots it in a browser. New to this? Start with [Your first kernel](../docs/first-kernel.md).

```sh
just metal metal/hello -o build/metal-hello.elf
qemu-system-aarch64 -machine virt,gic-version=2 -cpu cortex-a53 \
    -nodefaults -display none -serial stdio -kernel build/metal-hello.elf
```

[hello](hello/src/kernel.blood) prints a line and powers off. [rule110](rule110/src/kernel.blood) draws a picture. [timer](timer/src/kernel.blood) pre-empts two user tasks every 10 ms and prints `ABABAB`. The [machine test](../test/metal.mjs) checks that they print the same bytes on QEMU and on the [Wasm board](../machine/README.md).

## Write your own

`just metal <package-dir>` takes a Blood package with:

- `entry:` in `package.blood`, naming the function to start in
- `@c_fn("kernel_main", signal_safe: true)` on that function
- every C symbol the package names in `ffi.symbols`, including `kernel_main`
- optionally, `.S` files at its top level for code that Blood cannot express. Each one is assembled on its own, so keep fragments that you `#include` in a subdirectory

## How it works

1. Blood emits LLVM IR for `linux-arm64`.
2. clang compiles the application, constant and entry modules for `aarch64-none-elf`. The runtime, standard library and glue modules are left out.
3. ld.lld links those objects with the assembly below, using [kernel.ld](kernel.ld).
4. At reset the kernel masks interrupts, sets the stack, installs the vector table, denies EL0 the counter and calls `kernel_main`. Returning from it powers the board off through PSCI.

[The recipe](../tools/metal.blood) is the one that builds BloodOS.

| File | Provides |
| --- | --- |
| [start.S](start.S) | Reset entry and power-off |
| [arch.S](arch.S) | `mmio_read`, `mmio_write`, `timer_hz`, `timer_now`, `timer_stop`, `idle`, `fault_address` |
| [task.S](task.S) | The vector table and `run_task` |
| [boot.S](boot.S) | The three files above as one object. BloodOS has [its own](../boot.S), which adds paging |
| [runtime.S](runtime.S) | The memory and trap symbols that compiled Blood expects |
| [page.html](page.html) | The browser page for `-o FILE.html` |
| [kernel.ld](kernel.ld) | Load address, sections and a 128 KiB stack |

`run_task(context, ticks)` arms the timer and enters EL0. It returns `0x100000000` for an interrupt and the exception syndrome for anything a task does synchronously. [timer](timer/src/kernel.blood) shows the register layout of the context and the GIC setup, which is the kernel's job.

## Flags

Each row was checked by removing that one item and building `hello`, `timer` and BloodOS without its nested board, on an ARM64 macOS host with LLVM 21.1.8.

| Flag | Without it |
| --- | --- |
| Blood `--target linux-arm64` | Blood emits IR for the host. `hello` and `timer` still booted, but BloodOS printed `Timer IRQ 30: FAIL`. Asking for `aarch64-none-elf` instead gives `error: unrecognized target 'aarch64-none-elf'` |
| `BLOOD_CPU=generic` | Functions carry `"target-features"="+v8.2a,+dotprod,+lse"`, which overrides `-mgeneral-regs-only`. `timer` and BloodOS contain SIMD instructions and power off before printing anything |
| clang `--target=aarch64-none-elf` | clang compiles for the host and stops with `mach-o section specifier requires a segment and section separated by a comma` |
| `-mgeneral-regs-only` | BloodOS contains `fmov d0, x9`. The FPU is off, so it powers off after its first line |
| `-mstrict-align` | See below |
| ld.lld `--gc-sections` | The unused hosted `main` is kept: `undefined hidden symbol: __blood_argc` |
| `-Wno-override-module` | Only adds `warning: overriding the module target triple` |

With the MMU off, QEMU faults on unaligned accesses. None of the three kernels hits one without `-mstrict-align`. A kernel that stored four bytes at offsets 1 to 4 of a stack array did: clang merged them into `stur w8, [sp, #0x9]` and QEMU powered off with no output. The Wasm board does not check alignment and printed the bytes.

Removing `-O2`, `-ffreestanding`, `-ffunction-sections`, `-fdata-sections` or `-z max-page-size=4096` broke none of the three kernels.

Which IR modules are compiled matters too:

- Without the entry module, BloodOS fails to link with `undefined hidden symbol: .fn_…`, referenced from its trap site tables.
- Without the constant modules, a kernel with an array or struct constant fails to link with `undefined hidden symbol: qconst_val_…`.
- With every module, clang fails on `std.bytes.find_non_ascii`: `Do not know how to split the result of this operator!`

## Symbols

| Missing | Result |
| --- | --- |
| `kernel_main` | `undefined symbol: kernel_main` |
| `signal_safe: true` | `undefined symbol: __blood_arena_base` and `__blood_arena_wm` |
| `kernel_main` in `ffi.symbols` | `ffi.symbols does not admit C symbol kernel_main` |
| `entry:` | ``package.blood has no `entry:` field`` |
| `stack_top` | `undefined symbol: stack_top` |
| The vector table | A trap hangs at `0x200` instead of powering off |
| `memset` | `timer` and BloodOS fail to link |
| `memcpy`, `memmove` | BloodOS fails to link |
| `__blood_trap_bounds`, `__blood_trap_bounds_check`, `__blood_trap_integer_overflow`, `__blood_trap_division_by_zero`, `__blood_trap_shift_out_of_bounds` | BloodOS fails to link |

A failed bounds or arithmetic check raises `brk`, and the vector table powers the board off.

## Not covered

- More than one core.
- Any board other than QEMU `virt` and its Wasm model.
- The MMU. Tasks are not isolated from each other or from the kernel.
- Floating point. The FPU is never enabled, `run_task` does not save its registers, and `f64` arithmetic fails to link with `undefined symbol: __muldf3`.
- A heap. `Vec` fails to link with `undefined hidden symbol: blood$std.rt.buf_grow_val$…`.
- Diagnostics. An unexpected exception powers off silently. QEMU's `-d int` shows what happened.
- Other compiler versions. The module file names, the `signal_safe` wrapper and the trap symbols are details of Blood 0.0.24's IR output.
