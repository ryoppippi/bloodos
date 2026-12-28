<a href="https://bloodos.ryoppippi.com/film.mp4"><picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/hero-still.webp">
  <img src="docs/images/hero.webp" width="100%" alt="Can you write an operating system in Blood? Yes. A kernel written in Blood prints a greeting with no operating system underneath. Then a running machine is forked in the middle of a command: one copy writes RED, the other writes BLUE, and seven of nine memory blocks stay shared.">
</picture></a>

<p align="center"><a href="https://bloodos.ryoppippi.com/film.mp4"><b>▶ Watch with sound</b></a> (34 seconds) · <a href="https://bloodos.ryoppippi.com"><b>Boot it in your browser</b></a></p>

# BloodOS

**Can you write an operating system in [Blood](https://github.com/anomalyco/blood)?**

Blood has no official bare-metal target. We found a way round that with the stock compiler and wrote a kernel. Then we wrote the ARM64 CPU it runs on, also in Blood. Then we ran that CPU inside the kernel, booted the kernel again, and forked the second one before it finished typing.

Run it [in your browser](https://bloodos.ryoppippi.com), or on QEMU with Nix.

```sh
nix run github:x-ryoppippi/bloodos -- twins
```

The command needs an Apple silicon Mac, or ARM64 or x86-64 Linux, with [Nix flakes](https://nixos.org/download/) enabled. The first run downloads the tools and compiles the system.

The browser version is one HTML file. The CPU, the kernel and the console all run on your machine, with no server involved.

**[Boot your own Blood](docs/first-kernel.md)** · **[Use BloodOS](docs/guide.md)** · **[How it works](docs/design.md)** · **[What is proved](docs/verification.md)**

## Read the Blood

| What | Start here | All of it | Lines |
| --- | --- | --- | ---: |
| The smallest kernel | [hello/src/kernel.blood](metal/hello/src/kernel.blood) | [metal/](metal) | 19 |
| Kernel | [kernel.blood](guest/src/kernel.blood) | [guest/src/](guest/src) | about 2,500 with the shell |
| Forking a running OS | [board.blood](guest/src/board.blood), [board_memory.blood](guest/src/board_memory.blood) | | |
| Shell | [commands.blood](guest/src/commands.blood) | | |
| ARM64 CPU | [core.blood](machine/src/core.blood) | [machine/src/](machine/src) | about 1,400 |
| Running that CPU inside the kernel | [monitor.blood](nest/monitor.blood) | [nest/](nest) | 80 |
| Browser terminal | [terminal.blood](frontend/src/terminal.blood) | [frontend/src/](frontend/src) | about 300 |
| Build, test and verification tools | [main.blood](tools/main.blood) | [tools/](tools) | about 1,000 |

Tests and finite models add about 3,600 lines of Blood. GitHub does not recognise the language yet, so its language bar leaves out every `.blood` file and shows only what is around them: about 350 lines of assembly, the HTML and JavaScript that connect the page and the terminal, the build files and a few supplementary Lean proofs.

## Nothing underneath

![The first eight instructions at 0x40080000 set up a stack and call kernel_main. Blood code writes bytes to the UART at 0x09000000. The serial port shows the boot log and a prompt.](docs/images/bare.webp)

The CPU starts at `0x40080000` in our own code. There is no operating system, libc or host runtime behind it. The one thing it asks of the machine's firmware is to switch the power off. A few lines of assembly set up a stack and jump into Blood, and Blood drives the hardware through memory addresses. Every line of the boot log is a piece of hardware answering.

| Boot log | What just happened |
| --- | --- |
| `Hello from Blood!` | Blood wrote bytes to the serial port at `0x09000000` |
| `Timer IRQ 30: ABABAB` | The timer interrupted two endless loops and the kernel switched between them |
| `EL0 kernel read denied` | A user program read kernel memory and the MMU stopped it |
| `blood>` | The shell is running as an unprivileged process |

It is an ordinary ARM64 ELF file. Boot it with QEMU and nothing of ours.

```sh
nix build github:x-ryoppippi/bloodos#image
qemu-system-aarch64 -machine virt,gic-version=2 -cpu cortex-a53 -m 32M \
    -nographic -nic none -kernel result/kernel.elf
```

Type `halt` and the kernel switches the machine off. The machine is QEMU's `virt` board, or the CPU below. We have not tried a physical board.

## Blood all the way down

![Nested frames. Your browser runs an ARM64 CPU written in Blood, which runs BloodOS, which runs two more copies of the same CPU, each with its own BloodOS. One says RED, the other BLUE.](docs/images/stack.webp)

BloodOS types `write world ` inside the inner machine and stops before Enter. The outer kernel copies the running CPU and shares its memory until one side writes. One copy finishes the line with `RED`, the other with `BLUE`. Type `nest 3` or `nest 4` to step into either one, and Ctrl+Z to step out.

The same CPU source becomes a WebAssembly module for the browser and an ARM64 program for the machine inside the machine. On a computer with QEMU the outer CPU is QEMU's. Add `--wasm` to use the one written in Blood.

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

Start from it in an empty folder.

```sh
nix flake init -t github:x-ryoppippi/bloodos
nix run github:x-ryoppippi/bloodos#metal
```

That builds it and boots it on QEMU's ARM64 `virt` board with nothing underneath. Add `-- . -o kernel.html` and you get a web page that boots it on the Blood CPU instead. [Your first kernel](docs/first-kernel.md) goes from here to this picture.

<a href="docs/first-kernel.md"><img src="docs/images/rule110.png" width="300" alt="Rule 110 drawn by a kernel written in Blood"></a>

[metal/](metal/README.md) holds the start-up code, a pre-emptive two-task example and a list of the compiler flags with what broke when we removed each one. BloodOS is built from the same files.

## A bug that type checks

```sh
nix run github:x-ryoppippi/bloodos -- witness
```

Two kernels try to append 512 bytes to a file that holds one. Both refuse. In one of them the file is now empty. A [one-line change](tools/witness.blood) causes it, and the type checker accepts that line. Blood's [model checker](docs/verification.md#a-failure-the-model-catches) runs the real file code through every state of a small directory and finds the loss at build time.

![Two kernels side by side. Both refuse the append, but the file is 1 byte long in the original and 0 bytes in the changed kernel.](docs/images/proof.png)

This works because Blood makes hardware access part of a function's signature. Scheduling decisions, page allocation and the file code need no hardware, so the models can call the same functions that the kernel does. [What the models cover, and what they do not](docs/verification.md)

## Try more

In a checkout of this repository:

| Command | Result |
| --- | --- |
| `nix run . -- twins --wasm` | The same fork on the CPU written in Blood |
| `nix run .` | A fresh shell in QEMU |
| `nix run .#web` | The offline page in your browser |
| `nix run . -- demo` | One scripted session on both CPUs, compared byte by byte |
| `nix run . -- lab` | A local editor and compiler for Blood apps |
| `nix run .#verify` | Thirteen finite models and eight programs the compiler must reject |

All documentation is listed in [docs/](docs/README.md). The [guide](docs/guide.md) covers forking by hand, running machines in the background, pipes between two operating systems, saving files and writing apps. [Building and testing](docs/development.md) covers the checks and the development shell, and a [comparison](comparison/README.md) puts the first experiment next to the same one in Rust.

BloodOS is an experiment on one core with its own ABI. It does not run Linux programs, and RAM files disappear at shutdown unless you save them. Use trusted code only. Neither the compiler nor the launcher is a sandbox for hostile input.

## Other systems in Blood

BloodOS is one of several, and it is not related to other projects with a similar name. This one is about running itself inside itself. These take the language elsewhere.

- [blood-os](https://github.com/blood-os/blood-os) is a microkernel for x86-64 and ARM64 that runs musl programs.
- [Bernel](https://github.com/maria-rcks/bernel) is a kernel that runs Linux programs.
- [Heme](https://github.com/Tarekkharsa/heme) uses one Blood kernel on bare metal, in the browser and in a terminal.
- [blood-arm64](https://github.com/nozamdavid/blood-arm64) is an ARM64 interpreter that boots Linux in the browser.

## Contributing

Issues and pull requests from outside are not accepted. [Fork it](CONTRIBUTING.md) instead.

## Licence

BloodOS is available under the [MIT licence](LICENSE). The bundled components have their own [notices](web/THIRD_PARTY_NOTICES.txt).
