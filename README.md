# BloodOS

A small ARM64 operating system written in [Blood](https://github.com/anomalyco/blood). One kernel boots on QEMU's `virt` board and on a small AArch64 interpreter compiled to WebAssembly. Both run the same EL0 shell, worker processes and IPC service.

## Try it

On an Apple silicon Mac with Nix flakes enabled, run either command from the checkout.

```sh
nix run .        # fresh QEMU guest in this terminal
nix run .#web    # open the offline console in the default browser
```

The first build downloads pinned tools. There is no guest disk, shared folder or network interface. Each boot starts with fresh RAM. Use `halt` to power off, or press Ctrl+D at an empty prompt. Ctrl+C cancels the current input. Ctrl+U erases the line.

To get a portable copy, run `nix build .#web` and copy `result/bloodos.html` anywhere. The HTML contains the virtual CPU and the actual ARM64 ELF. Open it directly in a browser with WebAssembly and Web Workers. It needs no server, account or network connection. `nix run .#web -- --path` prints the generated file's location without opening it.

### First session

Try these lines one at a time in a fresh guest.

```text
write note hello from Blood
run
ps
ps
mem
ipc 42
fault
cat note
kill 3
mem
halt
```

PID 1 is your shell. PID 2 echoes messages. The first prime search gets PID 3. Run `ps` twice to see its slice count and most recently reported prime change. `fault` creates a disposable EL0 task that attempts to read the kernel entry. The MMU denies the read, the kernel reclaims the task's pages, and the shell and prime search survive. After `kill 3` the free page count goes from 43 back to 50.

| Command | What it does |
| --- | --- |
| `help`, `echo TEXT` | List commands or print text |
| `run`, `run primes` | Start a prime search in its own address space |
| `ps`, `kill PID` | Inspect processes or stop a worker |
| `mem`, `uptime` | Show the free frame count or guest elapsed milliseconds |
| `ipc [N]` | Round-trip an unsigned 32-bit number through PID 2. The default is 42 |
| `fault` | Check a real permission fault in a child process |
| `write NAME TEXT`, `cat NAME`, `ls`, `rm NAME` | Work with files held in the shell's own RAM |
| `halt` | Reclaim the guest's task pages and power off |

The shell accepts up to 96 printable ASCII bytes per line. It holds eight files of up to 80 bytes each. The command, name and text together must also fit on one line. File names allow 1–16 ASCII letters, digits, dots, underscores and hyphens, excluding `.` and `..`. There are no directories. The browser retains its visible transcript across a reboot until you clear it. Guest files and processes do not survive.

## What runs where

- [Kernel](src/kernel.blood) and [scheduler](src/schedule.blood) run at EL1. Blood handles the page pool, page tables, process lifetime, scheduling, system calls, queues and device policy. [Assembly](boot.S) handles entry, privileged instructions and register saves.
- [Applications](src/user.blood) run at EL0. Every task has a private stack at the same virtual address. The shared program image is read-only. Each message carries a kernel-supplied sender ID and one 32-bit value.
- [Browser machine](machine) is a Rust implementation of the AArch64 subset used here. The host passes bytes to and from a virtual PL011 UART. All command parsing and responses come from the guest. The browser clock counts virtual work and stops when the processor is waiting for input.
- [Rust comparison](comparison/README.md) rebuilds the same initial timer experiment in both languages. Blood made hardware dependencies explicit. Rust made freestanding compilation easier.

BloodOS is a teaching kernel with a fixed set of programs. It has no Linux ABI, external executable loader, persistent storage or general-purpose host sandbox. The browser CPU implements only the instructions, translation regime and devices the guest needs. See [design and limits](docs/design.md) for the memory map, call boundary and failure behaviour.

## Develop and test

```sh
nix develop
./run.sh                  # build the current sources and boot QEMU
./build-web.sh            # write build/bloodos.html
./comparison/run.sh       # needs the Git history of the initial checkpoint
```

The checkout also has a direnv entry for the same development shell. The pinned toolchain includes Blood 0.0.24, LLVM 21, QEMU, Node and Rust with the Wasm and bare-metal targets. Rust is outside the kernel build.

```sh
nix flake check
nix run .#test-browser
```

The flake checks run the Blood suite on the native and VM engines, check two compiler rejections, boot a scripted QEMU session, inspect exception traces, run Rust CPU tests and compare the Wasm guest with QEMU. The browser test uses a separate offline headless profile. On macOS it looks for Google Chrome in Applications. Set `CHROME` to override the executable. The test writes screenshots under `build/`. It also exercises the touch layout in Chromium emulation.

Apple silicon macOS is the tested host. The Linux ARM64 and x86-64 outputs have been evaluated. Runtime tests on those two hosts are still outstanding.
