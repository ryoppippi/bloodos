# Inside BloodOS

## One guest, two machines

```text
Blood kernel + boot.S + runtime.S        Blood apps + user.S + runtime.S
              |                                      |
              |                            user.elf -> user.bin
              |                                      |
              +--------------- kernel.elf <----------+
                                 |
              +------------------+-----------------+
              |                                    |
       QEMU virt, Cortex-A53               Wasm interpreter, worker
              |                                    |
         host terminal                       browser terminal
```

The Nix `image` output contains the kernel and user ELF files. Both use 4 KiB segment alignment, matching the guest page size. [build.sh](../build.sh) links the application separately with a fixed entry table and embeds its raw bytes in the kernel. The linker rejects writable application globals because every task maps the same user text and constants. [web/vm.mjs](../web/vm.mjs) validates little-endian ELF64 load segments and the executable entry before copying them into a fresh machine. In the other path QEMU loads that same kernel image directly.

The keyboard sends printable ASCII and editing control bytes. A command button sends Ctrl+U, the command and a carriage return together. The shell owns the only line editor, so cancelling a partially typed or overlong line works on both machines.

The browser worker runs bounded batches and stops scheduling batches on an idle WFI. An input message wakes it. Pause holds input until resume. Reboot discards the worker and constructs a new instance with zero-filled RAM. The virtual timer advances at one count per instruction attempt with a nominal 1 MHz frequency. `uptime` is guest time. The processor panel samples the execution rate of complete batches and reports timer IRQs, UART bytes, PC and the last instruction.

### Why emulate a board in Wasm?

[t3os](https://github.com/pingdotgg/t3os) configures an Ubuntu environment for development tools and agents. [Unkernel](https://github.com/pithings/unkernel) brings a Linux kernel and user programs to the browser. Both preserve the Linux interface expected by existing software.

The point of BloodOS is to build the interface itself. A browser CPU needs to enter EL1, return to EL0, deliver hardware interrupts and consult the page tables built by the Blood kernel. Implementing that small board model lets the unchanged QEMU image own all four operations. There is no separate JavaScript implementation of the shell. The trade-off is that Bash, apt and other Linux programs cannot run here.

## Boot and isolation

At reset, the entry assembly masks interrupts, installs the EL1 stack and exception vectors, and calls Blood. The kernel creates translation tables and tests a pair of non-yielding EL0 loops. Each saves its label at the same virtual stack address in a different address space. Six physical timer interrupts must produce `ABABAB`, with a counter increasing at each resumption. A final probe must take a data abort reading the kernel entry. These checks run before the shell starts.

| Address | Purpose | Access |
| --- | --- | --- |
| `0x08000000` / `0x08010000` | GICv2 distributor and CPU interface | EL1 device |
| `0x09000000` | PL011 console | EL1 device |
| `0x40000000` | Base of 32 MiB board RAM | Only selected regions mapped |
| `0x40080000` | Kernel entry, constants, writable data and 64 KiB stack | EL1, code read-only, writable pages execute-never |
| `0x40200000` | Shared user image | EL0 read and execute, privileged execution disabled |
| `0x40400000` | Pool of 64 physical 4 KiB frames | EL1 alias, execute-never |
| `0x40500000` | Kernel translation tables | EL1 only |
| `0x40600000`–`0x40603fff` | Per-task virtual stack | EL0 read and write, execute-never |

Each process owns three translation pages and four stack frames, all scrubbed before reuse. Switching TTBR0 invalidates stale translations because all tasks use ASID 0. `mem` reports only the 64-frame pool. The shell and IPC server together use 14 frames. The eight process slots fill before the page pool does.

## Exceptions and scheduling

[boot.S](../boot.S) saves and restores x0–x30, PC, PSTATE and SP_EL0. No floating-point or SIMD state is switched. A user SVC transfers control to EL1 with the operation in x0 and two integer arguments in x1 and x2. The result is returned in x0. [The shared ABI](../src/abi.blood) passes scalar values only. There are no user pointers for the kernel to follow.

The scheduler uses 10 ms guest quanta. The deadline persists across system calls so repeated calls cannot extend a timeslice. A ready task runs until it blocks, yields, exits, faults or exhausts the quantum. A byte makes the console runnable without changing the next slot in the rotation. When every task is blocked on a message or console input, the kernel enables the UART interrupt, checks for a pending byte and waits at EL1 with IRQs masked. The pending interrupt can wake WFI. The kernel disables the UART interrupt before it resumes an EL0 task.

The echo server waits for an IPC packet. A sender either wakes a waiting receiver or appends to a four-entry FIFO. A full queue, an unknown PID or a payload above 32 bits fails without overwriting a message. Process IDs increase independently of slot numbers. A new task never inherits a former occupant's mailbox.

The kernel checks the caller before dispatching process operations. Only PID 1 may consume console input, start or stop a worker, or request a probe. Any process can write a byte, send or receive a message, update its own progress, yield or exit.

The shell can start a prime search, terminate a worker or request a read probe. When the probe faults, the kernel checks the faulting address and the syndrome for an EL0 read permission fault, reclaims the child's pages and resumes the waiting shell. An unexpected fault in a worker ends that worker. A fault in the shell or echo service ends the session. Critical boot failures may power off before a prompt, which the transcript tests treat as failure.

## Boundaries

The hardware model is single-core. There is no filesystem driver, network stack, host shell, arbitrary ELF import menu or persistent disk. The shell's eight-file store is a bounded in-memory structure on its private stack. Browser log export is an explicit host UI action. QEMU runs without a monitor, NIC, disk or host share. Neither host path should be treated as a hardened service for arbitrary untrusted binaries.
