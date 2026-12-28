# Inside BloodOS

## One guest, two machines

```text
Blood kernel + boot.S + runtime.S        Built-ins + user.S + runtime.S
              |                                      |
              |                            user.elf -> user.bin
              |                                      |
              +--------------- kernel.elf <----------+
                                 |
              +------------------+-----------------+
              |                                    |
       QEMU virt, Cortex-A53               Wasm interpreter
              |                                    |
         host terminal                       browser or Node.js
```

The Nix `image` output contains `kernel.elf` and `user.elf`. [The build](../tools/build.blood) links the shell, echo service and built-in programs together with a fixed entry table. It embeds their raw bytes in the kernel. [The linker](../user.ld) rejects writable globals in this shared image. The [SDK](../sdk/README.md) separately links external applications, which have private data.

QEMU loads the kernel directly. Its [board configuration](../cli/qemu.json) advances virtual time by 1,024 ns per instruction while the CPU is running. This keeps the 10 ms boot slices independent of host scheduling. In particular, a descheduled emulator cannot spend a whole guest quantum between arming the timer and returning to EL0. The Wasm board uses 1,000 ns per instruction attempt. Both report eight whole milliseconds for the [same short loop](../test/clock.S). The [JavaScript adapter](../web/vm.mjs) copies the image into Wasm memory. The [Blood loader](../machine/src/loader.blood) checks the kernel's ELF64 headers, physical ranges and entry point before copying the load segments into guest RAM. Both boards pass the same optional record to the guest. The Blood kernel alone parses the attached application's ELF.

The keyboard sends printable ASCII and editing control bytes. A command button sends Ctrl+U, the command and a carriage return together. The [guest shell](../guest/src/line.blood) handles editing and cancellation, so both machines can clear a partial or overlong line in the same way.

The browser worker runs bounded batches and stops scheduling batches on an idle WFI. An input message wakes it. Pause holds input until resume. Reboot discards the worker and constructs a new instance with zero-filled RAM. The virtual timer advances at one count per instruction attempt with a nominal 1 MHz frequency. `uptime` is guest time. The processor panel samples the execution rate of complete batches and reports timer IRQs, UART bytes, PC and the last instruction.

### Why emulate a board in Wasm?

BloodOS implements its own kernel interface. The browser CPU enters EL1, returns to EL0, delivers device interrupts and consults the page tables built by Blood. The unchanged kernel owns all four operations. This limits compatibility to the supported machine and its syscall ABI. Existing Linux programs such as Bash cannot run here.

## Forking a running OS

The process called `board` runs [the same CPU interpreter](../machine/src/core.blood) used by the Wasm build. Here it is compiled to freestanding ARM64 code and runs at EL0. Its [monitor](../nest/monitor.blood) loads a second kernel into 18 MiB of virtual RAM. The inner kernel runs at the interpreter's virtual EL1 and schedules its own EL0 tasks, with its own clock, interrupt controller, UART and page tables. The outer kernel sees one user process.

The build links `core.elf` first. It contains the normal kernel and built-ins. It then embeds that image in the monitor and links the monitor into the outer `kernel.elf`. Only the outer image has a monitor, so a second `nest` inside the board reports that no further board is available. The monitor passes a boot record that turns on the live console and nothing else. The board gets no attached application, input or outer files.

### The instant of the fork

1. The outer shell owns the physical UART. It forwards keys and waits for the board to ask for another byte. Ctrl+Z leaves the board suspended at that boundary. The shell can still export its own files while an inner prompt is active.
2. `fork PID` accepts any detached board, frozen or running in the background. The [kernel](../guest/src/board.blood) allocates another process with its own translation tables, copies the saved ARM64 registers and copies the four stack pages that hold the interpreter's CPU and serial state. The unfinished command lives in the inner shell's memory.
3. Both sets of nine RAM descriptors become read-only. The first write to a frozen block traps to the outer EL1. The [handler](../guest/src/board_memory.blood) checks the exception class, write permission fault and address. If the peer still uses the block, it copies 2 MiB to a free block. A sole owner can reuse its block. The kernel installs the writable mapping for this process and retries the instruction.
4. `ps` counts physical blocks that both maps still reference. After the `twins` writes, each board reports `7/9 shared`. Two private copies account for the extra 4 MiB. Stopping either process makes the survivor the sole owner of all its blocks.

The physical pool has eleven blocks. The two spare blocks cover the two regions that the current inner kernel changes after the fork. If a write needs a third private copy while all blocks are occupied, the kernel stops the writer and preserves the peer. Both supported machines start with zeroed RAM. A new board starts with all nine blocks read-only, so the kernel sees the first write to each one. Before the next board runs, the outer kernel clears only the blocks that an earlier one changed. The normal `mem` counter covers only the small-frame pool.

If the inner kernel powers off, the monitor returns any prefetched byte to the outer shell. Ctrl+D at an empty prompt shuts down the foreground OS. The [shell demonstration](../guest/src/boards.blood) sends the same keys through these calls and waits for the inner CPU to reach its input wait before forking. Shutting down the outer OS discards all its boards.

### Background boards

Ctrl+Z leaves the board blocked in its read from the console, so the scheduler skips it. `bg PID` answers that read and marks the board live. From then on a poll for a key returns at once with nothing, and a blocking read parks the board until someone attaches. In between, the scheduler gives it ordinary 10 ms slices.

A live board does not own the UART. The outer kernel appends its output to a [1,024-byte log](../guest/src/log.blood) instead. `bg` first asks the monitor to repeat the line it was on, so the log starts at a line boundary and holds the unfinished line at its end. `nest PID` prints the log and hands over the keyboard. When the log fills up, the oldest line goes first. A single line that fills the log loses its first half. The next attach reports either loss.

A fork copies the log and the live state together with the registers. The timer can interrupt the interpreter at any instruction and the copy resumes there. If a live board powers off or faults, `ps` lists it as `done`. Its log and memory stay until `nest PID` prints the ending or `kill PID` discards it.

### Reading another OS's files

`cat 3:world` runs in the outer shell and reads a file that exists only inside PID 3. The outer kernel does not look into the board's RAM. It sends the same five bytes that a [live console](snapshots.md) uses to request a snapshot. The inner shell handles them between keystrokes, even in the middle of a line, and its own kernel answers with a framed archive.

1. The board wakes as it would for `bg`. The kernel hands the request to its next reads and suspends the outer shell.
2. The monitor passes frame bytes through without adding them to the visible line. The outer kernel never prints them. It [collects a frame](../guest/src/pull.blood) only from the board it asked and only with the expected number.
3. The [archive decoder](../guest/src/archive.blood) that validates a restored snapshot checks the length, names and checksum. The named file then becomes the input of the pipeline. Nothing is added to the outer directory unless the command redirects into it.

The shell resumes with an error if the board stops first, sends a damaged frame or goes idle without answering. Each read transfers the whole inner directory, up to 4,257 bytes. The checksum detects damage. It does not authenticate the inner OS. The inner shell reports success if you run `snapshot` there. It has no effect outside, because the outer kernel discards frames it did not request.

## Boot and isolation

At reset, the entry assembly masks interrupts, installs the EL1 stack and exception vectors, and calls Blood. The kernel creates translation tables and tests a pair of non-yielding EL0 loops. Each stores its label at the same virtual stack address in a different address space, then checks the saved label against its thread pointer on every iteration. Six physical timer interrupts must produce `ABABAB`, with a counter increasing at each resumption. A final probe must take a data abort reading the kernel entry. These checks run before the shell starts.

| Address | Purpose | Access |
| --- | --- | --- |
| `0x08000000` / `0x08010000` | GICv2 distributor and CPU interface | EL1 device |
| `0x09000000` | PL011 console | EL1 device |
| `0x40000000` | Base of 32 MiB board RAM | Only selected regions mapped |
| `0x40080000` | Kernel entry, constants, writable data and 128 KiB stack | EL1, code read-only, writable pages execute-never |
| `0x40200000` | Shell and built-in image | Built-in tasks only, EL0 read and execute, privileged execution disabled |
| `0x40300000` | Board monitor and embedded core ELF | Same executable block as the built-ins |
| `0x40400000` | Pool of 64 physical 4 KiB frames | EL1 alias, execute-never |
| `0x40500000` | Kernel translation tables | EL1 only |
| `0x40600000`–`0x40603fff` | Per-task virtual stack | EL0 read and write, execute-never |
| `0x40700000`–`0x4070ffff` | Private application window | EL0 R, RX or RW per segment, privileged execution disabled |
| `0x40800000`–`0x40ffffff` | First four physical blocks for boards | EL1 identity mapping, execute-never |
| `0x41000000` | Host-supplied boot record | EL1 read-only, execute-never |
| `0x41200000`–`0x41ffffff` | Remaining seven physical blocks for boards | EL1 identity mapping, execute-never |
| `0x42000000`–`0x431fffff` | 18 MiB virtual RAM per board | Board task only, EL0 read or read/write, execute-never |

Each process owns three translation pages and four stack frames, all scrubbed before reuse. Switching TTBR0 invalidates stale translations because all tasks use ASID 0. `mem` reports only the 64-frame pool. The shell and IPC server together use 14 frames. An external app needs up to 16 more pages. Admission requires enough frames and enough of the eight task slots. A failed pipeline launch rolls back all reservations made for its stages.

## Boot record and ELF loader

The [Blood frontend](../frontend/src/protocol.blood) encodes the boot record for both the browser and the [Node.js launcher](../web/boot.mjs). The host passes these bytes to QEMU's raw loader or copies them into Wasm memory. Only a completely zeroed 32-byte header denotes an absent record and starts an empty shell. Integer fields are little-endian.

| Byte offset | Meaning |
| --- | --- |
| 0 | Four ASCII bytes `BOS1` |
| 4 | 32-bit flags. Bits 0–4 select batch, save on halt, live snapshot, explicit service mask and required app |
| 8, 12, 16 | 32-bit lengths of ELF, standard input and snapshot |
| 20 | 32-bit mask. Bits 0–3 grant Input, Output, Clock and Schedule |
| 24 | Eight reserved bytes, all zero |
| 32 | Standard input, up to 4,096 bytes |
| 8,192 | Optional [BFS1 snapshot](snapshots.md), up to 8,192 bytes |
| 16,384 | Optional ELF, up to 128 KiB |

The mask is explicit so an empty list denies all four services while older boot records grant all four. Unknown bits and a non-zero mask without the explicit flag fail validation. The browser boots a candidate in another worker and requires its ELF and snapshot to pass validation before replacing the running session. Passing this check says nothing about whether the program will run to completion.

[The decoder](../guest/src/elf.blood) reads at most the first 1,024 bytes for the ELF and program headers. It accepts static little-endian AArch64 executables with at most four page-aligned load segments inside the application window. Pages cannot overlap. The aligned entry must point to four file-backed bytes in an RX segment. The kernel keeps the load plan and scrubs frames before copying file-backed bytes and installing descriptors for each fresh task. The remaining memory starts at zero. External applications do not map the shared built-in code.

## Exceptions and scheduling

[The context switch](../metal/task.S) saves and restores x0–x30, PC, PSTATE, SP_EL0 and TPIDR_EL0. Each task starts with a zero thread pointer. No floating-point or SIMD state is switched. A user SVC transfers control to EL1 with the operation in x0 and two integer arguments in x1 and x2. The result is returned in x0. [The shared ABI](../guest/src/abi.blood) passes scalar values only. There are no user pointers for the kernel to follow.

The scheduler uses 10 ms guest quanta. The deadline persists across system calls so repeated calls cannot extend a timeslice. A ready task runs until it blocks, yields, exits, faults or exhausts the quantum. A byte makes the console runnable without changing the next slot in the rotation. When every task is blocked on a message or console input, the kernel enables the UART interrupt, checks for a pending byte and waits at EL1 with IRQs masked. The pending interrupt can wake WFI. The kernel disables the UART interrupt before it resumes an EL0 task.

The echo server waits for an IPC packet. A sender either wakes a waiting receiver or appends to a four-entry FIFO. A full queue, an unknown PID or a payload above 32 bits fails without overwriting a message. Process IDs increase independently of slot numbers. A new task never inherits a former occupant's mailbox.

PID 1 owns console input, file operations, app launch, snapshots and worker management. The IPC server and prime search use the built-in syscall paths. [The app dispatcher](../guest/src/grants.blood) sees only the job's streams, a clock service and voluntary yield. External apps cannot enumerate processes, use mailboxes or access the file store by name. Exit is always available. Unknown calls return zero. A request for a withheld service stops the job with a specific status.

The shell can start a prime search, terminate a worker or request a read probe. When the probe faults, the kernel checks the faulting address and the syndrome for an EL0 read permission fault, reclaims the child's pages and resumes the waiting shell. An unexpected fault in a worker ends that worker. A fault in the shell or echo service ends the session. Critical boot failures may power off before a prompt, which the transcript tests treat as failure.

## Jobs and files

[The shell](../guest/src/pipeline.blood) encodes up to four stage kinds into a single scalar. The kernel checks all the kinds, allocates their address spaces and blocks the shell until the job ends. Each neighbouring pair shares a 64-byte FIFO managed by the kernel. Empty reads and full writes block. A waiting reader can receive a byte directly. Closing a writer wakes readers for EOF after the queue drains. Closing a reader causes pending writes to fail. An error aborts the entire job.

The first stage reads boot input, literal text or a RAM file. The last produces at most 4,096 bytes. Each stage has the same emission limit, a budget of 1,024 dispatches and a limit of 64 consecutive slices without stream progress. The shell commits `>` or `>>` only after success. The store checks capacity before changing a file. Eight names of 1–16 bytes and values of up to 512 bytes live at EL1. Names accept ASCII letters, digits, dots, underscores and hyphens, excluding `.` and `..`.

In batch mode an `R` frame contains a big-endian 16-bit status followed by raw output. Codes 0–255 belong to the app. Larger codes denote guest errors. Manual exports and clean shutdowns use `F` for the BFS1 bytes. On live boots the browser can send byte 30 and a non-zero big-endian 32-bit request number. The shell preserves the current line and replies with `S`, that number and the BFS1 bytes. The browser accepts only the matching reply for a pending save. Reboot resets the sequence and discards the old worker. The UART encodes each frame as byte 30, the tag, lowercase hexadecimal payload and byte 31. The host checks framing and a final `PASS` line before accepting a batch result or writing a shutdown snapshot. Interactive output displays printable ASCII and line feeds, replacing other app bytes. Piped batch output preserves binary data.

The shell keeps up to eight complete, non-empty commands on its own stack. Up and Down move through the ring. Returning past the newest entry restores the unfinished line. History and drafts never enter the file snapshot. The browser sends the same arrow sequences as a terminal and edits the line in the guest.

## Host boundaries

The QEMU device list excludes a disk, NIC, monitor and host shares. [The Wasm board](../machine/README.md) has no imports. The interpreter returns each serial byte and the remaining instruction budget to the caller. The CLI uses a temporary boot file for QEMU. The launcher handles SIGHUP, SIGINT and SIGTERM by stopping the active QEMU process or SDK process group and removing its temporary directory. A forced kill or power loss can leave temporary files behind. Wasm batch jobs have a host ceiling of 30 million instruction attempts and QEMU batch jobs have a 15-second timeout. The interactive shell can stay open indefinitely.

- `serve` listens on IPv4 loopback. It serialises the request method, path including any query, regenerated length and body as HTTP/1.0, with a 4,096-byte total limit. Cookies, authorisation headers and other incoming headers stay on the host. Each request boots a new Wasm instance. The bridge accepts a restricted response status and plain text or JSON, discards other response headers and computes its own length.
- `lab` also listens on IPv4 loopback. The launcher injects a per-process key into a local copy of the page, checks origin and host, and accepts one UTF-8 source of up to 16 KiB at a time. The offline HTML has no compiler key and disallows network connections. Compilation invokes the host toolchain with a private temporary directory and a 45-second limit.
- Both listeners are local development tools. Any local process that can reach the lab can fetch its page. Use a trusted computer, avoid forwarding these ports and compile only trusted sources. The kernel's app policy is not a security boundary for the host compiler.

See [verification](verification.md) for the exact properties tested and unproved assumptions.

### Building an application

Each SDK compilation has its own directory, package, home and Blood database. The Nix [compiler package](../nix/system.nix) certifies Blood's standard library for the Linux ARM64 IR target during packaging. The installed compiler can reuse these read-only proofs in a fresh workspace. Applications still go through their own type and effect checks. Source, application artefacts and test verdicts stay out of the shared compiler store.

## Console

The page embeds [the board](../machine/src) and [the frontend](../frontend/src). The worker runs the virtual CPU. The main thread uses a separate, import-free module for ANSI filtering, framing, snapshot sequence numbers, boot records and counterexample replay. When a mobile keyboard replaces text, the [input adapter](../frontend/src/input.blood) translates the change into backspaces and new bytes for the guest. The [browser adapter](../web/frontend.mjs) passes arrays through bounded buffers. It copies each completed record before reusing the buffer. Node loads the same module for the CLI. JavaScript still handles browser events, file pickers, workers, rendering and the lab connection.

The terminal accepts printable ASCII, wraps at 512 columns and keeps escape state across packets. A completed line belongs to the host transcript. Clearing the display keeps the editable row and rebooting starts a fresh row. The guest retains control of its command history and editing rules.
