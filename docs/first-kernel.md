# Your first kernel

You will write a Blood program that boots on a bare ARM64 machine and draws a picture. There is no operating system underneath it. You need [Nix with flakes enabled](https://nixos.org/download/). It downloads Blood, LLVM and QEMU for you.

## 1. Boot something

In a checkout of this repository, open the development shell and boot the smallest kernel.

```sh
nix develop
just metal
```

```text
Hello from Blood!
```

QEMU starts a machine with one ARM64 core and 32 MiB of RAM. The kernel prints a line and switches the machine off.

## 2. Make it yours

```sh
just new my-kernel
```

This copies two files.

```text
my-kernel/
├── package.blood
└── src/kernel.blood
```

Open `my-kernel/src/kernel.blood`, change the greeting and boot it.

```sh
just metal my-kernel
```

Your kernel can live anywhere. Outside a checkout, use Nix alone.

```sh
mkdir my-kernel && cd my-kernel
nix flake init -t github:x-ryoppippi/bloodos
nix run github:x-ryoppippi/bloodos#metal
```

## 3. Read it

```blood
priv extern service Mmio {
    fn read(address: u64) -> u32 = "mmio_read"
    fn write(address: u64, value: u32) = "mmio_write"
}

priv const UART: u64 = 0x09000000

priv fn put(byte: u8) needs { Mmio } {
    while (Mmio.read(UART + 0x18) & 0x20) != 0 {}
    Mmio.write(UART, byte.to_u32())
}
```

There is no `print` here, because printing is something an operating system does. The board has a serial port at address `0x09000000`. `put` waits until the port has room and then writes one byte to it.

`needs { Mmio }` says that this function touches hardware. Blood checks it. If your kernel uses a function that calls `put` without declaring `Mmio`, the build stops with `service_wiring`. Run `blood check` in the package to include functions that nothing calls yet. When your kernel grows, the signatures tell you which parts can reach a device.

```blood
@c_fn("kernel_main", signal_safe: true)
pub fn start() needs { Mmio } {
```

The start-up code sets a stack and calls `kernel_main`. `signal_safe: true` keeps Blood from expecting a runtime that does not exist here. When `start` returns, the machine powers off.

## 4. Draw something

[Rule 110](https://en.wikipedia.org/wiki/Rule_110) turns one row of cells into the next. Each new cell depends on the three cells above it. Add this function to your kernel.

```blood
priv fn step(cells: [u8; 48]) -> [u8; 48] {
    let next: [u8; 48] = [0; 48]
    for i in 0..48u64 {
        let left = if i == 0 { 0u8 } else { cells[i - 1] }
        let right = if i == 47 { 0u8 } else { cells[i + 1] }
        next[i] = (110u8 >> (left * 4 + cells[i] * 2 + right)) & 1
    }
    next
}
```

Then replace the body of `start`.

```blood
    let cells: [u8; 48] = [0; 48]
    cells[47] = 1
    for _ in 0..48u64 {
        for cell in cells { put(if cell == 1 { '#' } else { ' ' }) }
        put('\n')
        cells = step(cells)
    }
```

<img src="images/rule110.png" width="420" alt="A terminal shows a triangle of hash marks with irregular gaps, growing from a single mark in the top right corner">

`step` declares no `needs`, so it cannot touch the hardware. You can test it on your own computer like any other function. Put a `test "…" { … }` block next to it and run `blood test` in the package. The finished program is in [metal/rule110](../metal/rule110/src/kernel.blood).

## 5. Put it in a browser

Ask for an `.html` file instead of an ELF.

```sh
just metal my-kernel -o my-kernel.html
```

Open the file. Your kernel boots in the page.

<img src="images/kernel-page.png" width="420" alt="The Rule 110 kernel running in a browser page with a Reboot button">

There is no QEMU this time. The page holds your kernel and an ARM64 CPU, about 70 KB in total. That CPU is [written in Blood as well](../machine/README.md). The page works offline and needs no server, so you can send it to someone. It passes your key presses to the serial port.

| | In a terminal | In a browser |
| --- | --- | --- |
| Command | `just metal my-kernel` | `just metal my-kernel -o my-kernel.html` |
| Without a checkout | `nix run github:x-ryoppippi/bloodos#metal` | `nix run github:x-ryoppippi/bloodos#metal -- -o my-kernel.html` |
| CPU | QEMU | The Blood CPU in WebAssembly |
| Needs | Nix | Any current browser |
| Stop it | Ctrl+C | Close the page |

The Blood CPU supports the integer instructions that the compiler emits for these kernels. If it meets another one, the page says so.

## 6. Go further

- **Run two things at once.** [metal/timer](../metal/timer/src/kernel.blood) starts two endless loops and uses the timer interrupt to switch between them. It prints `ABABAB`.
- **Keep the file.** `just metal my-kernel -o kernel.elf` writes the kernel instead of booting it.
- **Read a full kernel.** BloodOS adds memory protection, processes, pipes and a shell on top of the same start-up code. [How it works](design.md)

## When it does not work

| What you see | Reason |
| --- | --- |
| Nothing, and the machine powers off | The kernel hit an exception, such as an array index out of range or a bad address. Write the kernel with `-o`, run QEMU yourself and add `-d int` to see the exception |
| Nothing, and it never ends | The kernel is in a loop. Press Ctrl+C |
| `undefined hidden symbol: blood$std.rt.buf_grow…` | You used `Vec` or another type that needs a heap. Use arrays with a fixed size |
| `undefined symbol: __muldf3` | You used `f64`. The layer supports integers only |
| `ffi.symbols does not admit C symbol …` | Add the name to `ffi.symbols` in `package.blood` |

The layer supports one core of QEMU's `virt` board. [What each file and flag does](../metal/README.md)
