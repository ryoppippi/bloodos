# BloodOS

**Can you write an operating system in [Blood](https://github.com/anomalyco/blood)?**

Blood has no bare-metal target. We found a way round that and wrote a kernel. Then we wrote the ARM64 CPU it runs on, also in Blood. Then we ran that CPU inside the kernel, booted the kernel again, and forked the second one before it finished typing.

```sh
nix run . -- twins
```

![The nested BloodOS prompt splits in two. PID 3 reads RED, PID 4 reads BLUE and both still share seven of nine RAM blocks.](docs/images/twins.png)

BloodOS types `write world ` inside the inner machine and stops before Enter. The outer kernel copies the running CPU and shares its memory until one side writes. One copy finishes the line with `RED`, the other with `BLUE`. Type `nest 3` or `nest 4` to step into either one, and Ctrl+Z to step out.

No Nix? Open [the page](QUICKSTART.md) from a release build. It is one HTML file and works offline.

## Boot your own Blood

This is a complete kernel.

```blood
namespace kernel

priv extern service Mmio {
    fn read(address: u64) -> u32 = "mmio_read"
    fn write(address: u64, value: u32) = "mmio_write"
}

priv const UART: u64 = 0x09000000

priv fn put(byte: u8) needs { Mmio } {
    while (Mmio.read(UART + 0x18) & 0x20) != 0 {}
    Mmio.write(UART, byte.to_u32())
}

@c_fn("kernel_main", signal_safe: true)
pub fn start() needs { Mmio } {
    let greeting: [u8] = "Hello from Blood!\n"
    for byte in greeting { put(byte) }
}
```

```sh
nix run .#metal -- metal/hello
```

That builds it and boots it on QEMU's ARM64 `virt` board with nothing underneath. Add `-o kernel.html` and you get a web page that boots it on the Blood CPU instead. Start your own with `nix flake init -t` or `just new`, and follow [Your first kernel](docs/first-kernel.md) from an empty folder to this picture.

<img src="docs/images/rule110.png" width="300" alt="Rule 110 drawn by a kernel written in Blood">

[metal/](metal/README.md) holds the start-up code, a pre-emptive two-task example and a list of the compiler flags with what broke when we removed each one. BloodOS is built from the same files.

## What is written in Blood

| Part | Lines |
| --- | ---: |
| [Kernel, shell and built-in commands](guest/src) | about 2,500 |
| [ARM64 CPU, timer, interrupt controller and UART](machine/src) | about 1,000 |
| [Build, test and verification tools](tools) | about 1,000 |
| [Browser console logic](frontend/src) | about 300 |
| Tests and finite models | about 3,400 |

The same CPU source becomes a WebAssembly module for the browser and an ARM64 program for the machine inside the machine. Around it are about 350 lines of assembly, the HTML and JavaScript that connect the page and the terminal, and a few supplementary Lean proofs.

## A bug that type checks

```sh
nix run . -- witness
```

Two kernels try to append 512 bytes to a file that holds one. Both refuse. In one of them the file is now empty. A [one-line change](tools/witness.blood) causes it, and the type checker accepts that line. Blood's [model checker](docs/verification.md#a-failure-the-model-catches) runs the real file code through every state of a small directory and finds the loss at build time.

![Two kernels side by side. Both refuse the append, but the file is 1 byte long in the original and 0 bytes in the changed kernel.](docs/images/proof.png)

This works because Blood makes hardware access part of a function's signature. Scheduling decisions, page allocation and the file code need no hardware, so the models can call the same functions that the kernel does. [What the models cover, and what they do not](docs/verification.md)

## Try more

| Command | Result |
| --- | --- |
| `nix run . -- twins --wasm` | The same fork on the CPU written in Blood |
| `nix run .` | A fresh shell in QEMU |
| `nix run .#web` | The offline page in your browser |
| `nix run . -- demo` | One scripted session on both CPUs, compared byte by byte |
| `nix run . -- lab` | A local editor and compiler for Blood apps |
| `nix run .#verify` | Thirteen finite models and eight programs the compiler must reject |

It needs an Apple silicon Mac, or ARM64 or x86-64 Linux, with Nix flakes enabled. All documentation is listed in [docs/](docs/README.md). The [guide](docs/guide.md) covers forking by hand, running machines in the background, pipes between two operating systems, saving files and writing apps. The [design notes](docs/design.md) explain how it works, and a [comparison](comparison/README.md) puts the first experiment next to the same one in Rust.

BloodOS is an experiment on one core with its own ABI. It does not run Linux programs, and RAM files disappear at shutdown unless you save them. Use trusted code only. Neither the compiler nor the launcher is a sandbox for hostile input.

## Build and test

```sh
nix build
nix flake check
nix run .#test-browser
nix run .#test-lab
nix build .#proof --no-link     # build only the supplementary Lean checks
```

The browser checks use fresh headless profiles. The default is Google Chrome in Applications on macOS and Chromium on Linux. Set `CHROME` to override the executable. Run both browser scenarios in a second engine with `nix run .#test-webkit` on macOS or `nix run .#test-firefox` on Linux. The [release checks](docs/release.md) describe the hosts and limits of these tests.

`nix build` puts the launcher, ELF images, Wasm modules, HTML, ZIP and checksums in `result/`. Run `result/bin/bloodos demo` from any directory. The [flake modules](nix) provide separate `image`, `host`, `machine`, `frontend`, `samples`, `sdk`, `web`, `release`, `verify`, `witness`, `proof` and `blood` outputs.

### Develop with Blood

Use `nix develop` or the supplied direnv configuration. The shell seeds a per-user cache of the pinned Blood test dependency so a fresh `blood run -- demo` works offline after Nix finishes. An explicit `BLOOD_PKG_CACHE` takes precedence.

From the repository root, `blood run` builds the guest and opens its shell. The [host program](tools/main.blood) also accepts commands after `--`. [Just](justfile) passes its recipes directly to Blood.

```sh
blood run -- twins
blood run -- demo
blood run -- witness
blood run -- build
blood run -- run --wasm examples/hello.blood
blood run -- verify
blood run -- test
just --list
```

`build` regenerates the full offline page in `build/bloodos.html`. `web` prints its path. `test` runs the board, CLI, local server and model tests. Run `blood run -- test-browser` for the offline page and `blood run -- test-lab` for local compilation. Use `blood run -- test-webkit` on macOS or `blood run -- test-firefox` on Linux for both scenarios. `just check` runs `nix flake check`. The [guest](guest/src) has its own package so hosted process and filesystem services never enter the kernel package.

The browser uses JavaScript for Web APIs, DOM updates and the worker. Node handles host I/O, the Wasm runtime and the optional local servers. The build, tests and demo need no Rust toolchain. The [historical comparison](comparison/README.md) obtains one separately. See [kernel design](docs/design.md) and [the browser CPU](machine/README.md).

## Licence

BloodOS is available under the [MIT licence](LICENSE). The bundled components have their own [notices](web/THIRD_PARTY_NOTICES.txt).
