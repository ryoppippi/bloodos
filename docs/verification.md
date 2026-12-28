# Verifying BloodOS

```sh
nix run .#verify
```

The [runner](../tools/verify.blood) uses Blood 0.0.24 and the pinned `pkg/verify` dependency. It checks that both engines actually executed all thirteen tagged models, with the same names, complete results and no cached verdicts. It also asks the compiler to reject eight invalid programs in temporary copies. Each model has a three-minute wall-clock limit so slower builders can finish the 8,320-state pipe check. A timeout or an exhausted exploration budget fails the run. Once the toolchain and package are cached, this needs no guest or external prover.

From `guest/` in the development shell, run `blood test --engine vm -k 'exactly the services'` or replace `vm` with `native`. For all models on one engine, use `blood test --engine vm --tag verify --timeout 180`.

## What a proof means here

A Blood model defines the initial states, the choices a caller may make,
the transitions and the properties to check. For example, an overflowing
append must leave the old contents intact. The model checker tries every
offered action in every reachable state. The tests require `.Proved`, an
exhausted graph and exact counts. A state cap, an inconclusive result or
passing a random sample cannot satisfy this check.

| Blood model | States | Scope |
| --- | ---: | --- |
| [Task table](../guest/src/tasks_model_tests.blood) | 25 | Start with PIDs 1–6, claim through PID 9 and try to reap either service or any issued PID from 7 onwards. Check admission, live set, next PID and free pages. |
| [Mailbox](../guest/src/ipc_model_tests.blood) | 83 | Interleave five sends per worker, reads, full and empty attempts and one worker replacement. The old PID must never reach the replacement. |
| [Rotation](../guest/src/schedule_model_tests.blood) | 5 | Vary input readiness at every dispatch. With slot 1 waiting for mail, both always-ready workers at 2 and 7 must run infinitely often. Slot 7 runs within three dispatches. |
| [Page pool](../guest/src/pages_model_tests.blood) | 65 | One fragmented layout per occupancy, 19 requests per layout. Compare allocations with a linear scan. Release one while keeping another live where space permits. |
| [ELF](../guest/src/elf_model_tests.blood) | 162 | One root and 161 two-segment images. Vary flags, entry backing, alignment, overlap and lengths. Check the actual decoder and page permission function. |
| [Mappings](../guest/src/mapping_model_tests.blood) | 2,041 | Use every contiguous extent in the 16-page window, three permission sets and five file lengths. Check table indices, descriptor bits and copy sizes in the actual page plan. |
| [Boot record](../guest/src/boot_model_tests.blood) | 1,075 | Check a blank header, every single-bit change to a blank or explicit zero-grant header, and each flag value 0–32 paired with each mask 0–16. Compare acceptance and decoded fields. |
| [Forked RAM](../guest/src/board_model_tests.blood) | 3,961 | All 55 occupancies of nine out of eleven 2 MiB blocks in ascending order, nine target positions and eight combinations of peer use of the target and free pair. Check refusal on exhaustion, sole ownership, block choice and protection. Ignoring the peer must produce a counterexample. |
| [Background log](../guest/src/log_model_tests.blood) | 9,841 | Every sequence of up to eight bytes from two letters and a line break, in a four-byte log. The log must hold the newest output, stay in bounds and drop nothing before it is full. It must drop exactly the oldest line, or half of a line that fills the log. Refusing new bytes and cutting through short lines must each produce a counterexample. |
| [App grants](../guest/src/grants_model_tests.blood) | 529 | Decode all 16 explicit masks and classify 33 operation numbers per mask, including unknowns and high bits. Exit is handled separately by the scheduler. |
| [RAM files](../guest/src/files_model_tests.blood) | 72 | Eight live directories and nine saved states over two names. Check 514 transitions including overflow, removal, saving and recovery. |
| [Pipe](../guest/src/pipe_model_tests.blood) | 8,320 | Try reads and writes at every head position and occupancy in two successive laps. Check 16,640 abstract transitions, including return values, against the 64-byte ring. |
| [Pipe shutdown](../guest/src/jobs_model_tests.blood) | 199 | Explore 658 choices of read, write, exit and fault across two stages. Check blocking, wake-ups, frame ownership and the waiting shell. |

A boot record comes from the trusted launcher. A bit change can produce another valid record, including a legacy record with all services. The model checks how Blood decodes the resulting bytes. It cannot authenticate the sender or determine the original intent.

After one pipe endpoint closes, a cooperative peer must eventually close as
well. The peer can drain the pipe or exit, and finishes on EOF or a broken
pipe. This model uses a fixed byte and omits output quotas and timer events.
Dropping the EOF wake-up must fail the conformance check.

The task table, mailbox, job and file tests use `conform`. They replay one path
to each abstract state and compare the implementation's outgoing transitions.
Different histories can hide distinct internal states. The pipe uses
`refine_out` to explore concrete snapshots as well as observable states.
It cycles through a numbered stream of 128 byte values. The rotation test
uses `liveness` to check for starvation across cycles, assuming dispatches
continue. The models do not establish fairness under arbitrary workloads.

Several tests also demand a specific failure through `verify.breaks`.
Ignoring a partial boot record, reading the newest byte first, making writable data executable, emptying
the entire pool on release, deleting a file on overflow, granting Input
without authorisation and copying one byte into a zero tail must all be caught.

### A failure the model catches

File `a` contains one byte. Appending another 512 must return `.TooLong`
and leave the byte alone. The [file model](../guest/src/files_model_tests.blood)
checks the return value and the resulting directory. Its permanent negative
case also requires the checker to detect deletion on overflow.

```sh
nix build .#witness
nix run . -- witness
nix run . -- witness empty
```

The [build experiment](../tools/witness.blood) copies the guest sources to a
temporary directory. First it requires the unmodified file model to pass
on both Blood engines with verdict caching disabled. Then it inserts
`files.items[i].size = 0` just before the append refusal. This must still
pass `blood check`. Both engines must now report `conform.drift` for the
`append 512 bytes` transition. Any other failure stops the build. To
repeat these checks from the source tree, run `blood run -- build-witness`.

The replay boots the original and the resulting `append-bug.elf` with the
same keys. In each guest the shell doubles an eight-byte file six times
and tries to append it to `a`. Both kernels print the same error. The first
difference is the size printed by `ls`. The subsequent `cat a` distinguishes
`x` from an empty file. In the `empty` case the result fits exactly and
the transcripts must agree. The final `PASS` reports a clean shutdown,
which is possible even when the file contents are wrong.

The [frontend](../frontend/src/witness.blood) checks the transcripts in
Wasm. The CLI also compares each complete run with QEMU. **Proof** in the
offline page replays these binaries using the Wasm board. Neither replay
invokes the compiler or explores the model at runtime. The normal boot,
lab, demo and SDK use only the unmodified kernel.

## Effects and ownership

The SDK's `Input`, `Output`, `Clock` and `Schedule` services narrow the powers
of each source function. The compiler rejects a call to `read_byte` inside a
function declaring only `Output`. The build rejects a raw, unlisted FFI
symbol. The kernel tests also require rejection of a second use of a moved
address space, a UART write from a pure function and a timer stop with
only the Clock service. Runtime syscall checks and address translation still apply to
ELF files regardless of the source language.

The [app dispatcher](../guest/src/grants.blood) has only the Clock effect. It
routes input and output through the current job. It cannot call the MMIO
or MMU services. Its runtime policy is supplied by the launcher and does
not infer privileges from ELF metadata.

## What we test on a running board

The [differential tests](../test/apps.mjs) feed the same image, boot record
and input to QEMU and a fresh instance of the Wasm CPU. They compare
the serial output and assert the expected behaviour. The
[page fixture](../test/pages.S) dirties 8,193 bytes across three pages,
then checks every byte after a second launch. It also verifies a fresh thread pointer and its preservation across a yield. The timer check compares two different thread pointers across pre-emption. Other entry paths attempt a
write to code, instruction fetches from data and stack, reads from the
boot record, built-in image, stack guard, board monitor, physical board pool and a board's virtual RAM window, two counter reads and WFI.
Each must fault while free-page reporting and IPC remain available. The
[exception fixture](../machine/exceptions.S) separately checks the
syndromes and return addresses for selected faults.

The [nested board tests](../test/nest.mjs) fork inside an unfinished command
and compare every serial byte on QEMU and Wasm. The QEMU interrupt log must
also contain eight lower-EL write permission faults. Four come from the first
boot, one for each block it touches. The fork adds two in each of blocks
0 and 2. This distinguishes the observed behaviour from copying the entire
machine up front. The first writer copies the shared blocks. The second
still faults on its read-only descriptors but can keep the originals.
Tests also cover termination, a second fork, a clean boot after reuse and
numbered snapshot requests while the inner shell holds a partial line.

The [background tests](../test/background.mjs) let a detached board run while
the outer shell works. A command that was interrupted must print its result
exactly once after the next attach. Time slices must stand still for a frozen
board and grow for a live one. A board is also forked in the middle of a prime
search. Stopping the search in one copy must leave the other running. Slice
counts depend on the host, so these tests assert the same conditions on each
machine without comparing the two transcripts byte for byte. Two checks run only
on the Wasm board, where the test controls every CPU step. One waits until
nothing is left to schedule and finds the finished board listed as `done`. The
other detaches in the middle of a long line.

The [cross-OS tests](../test/pull.mjs) read files with the same name from two
forks, save one through a pipe and then finish the command that each inner
prompt was holding. No frame byte may reach the terminal. Unit tests send a
full directory through the [frame reader](../guest/src/pull_tests.blood) and
reject foreign, damaged and oversized replies.

The fork model above checks block selection in a finite domain. These
machine runs exercise the fault handler, register copies and page tables
that the model leaves out.

The [CLI tests](../test/cli.mjs) compile one Blood app per service with only
that effect declared. For each app they try all 16 grant lists through
`--allow` on both boards. In 64 runs the app must return its own exit
code and expected bytes. In the other 64 it must fail with the name of
the withheld service and no output. This exercises the path from the
command line and boot record to the compiled dispatcher.

A longer [CLI test](../test/cli.mjs) compares complete transcripts and saved directories on both machines. It cycles through all eight names three times. Each round runs four pipelines, refuses a file overflow, checks IPC and stops a process on a denied read. All 50 spare pages must return each time.

These checks observe particular runs on two software machines. They
complement the models and cannot establish equivalence for all instructions
or interleavings.

## Supplementary arithmetic proofs

`nix flake check` runs independent Lean 4 proofs alongside the Blood checks.
Use `nix build .#proof --no-link` to run them separately. The default
`nix build` and `nix run .#verify` need no Lean installation.

- [Frames](../proof/frames.md) covers arbitrary 64-bit pool bitmaps and
  proves fresh, disjoint allocations and exact restoration after release.
- [Loader](../proof/Loader.lean) covers the arithmetic of accepted segment
  lists, four file-backed entry bytes, table indices, copy bounds, zero
  tails and mutually exclusive write and execute permissions.
- [Pipes](../proof/Pipes.lean) proves FIFO order and bounded arithmetic for
  arbitrary contents of a valid ring, including refilling a freed slot.

The [check](../tools/lean.blood) rejects warnings and unexpected axioms. It
[generates Blood tests](../proof/Conformance.lean) from the Lean definitions
and runs them on both engines in a temporary copy, including descriptor
comparisons for every pool frame. These examples can reveal drift. The
universal results apply to the models. Neither suite proves the complete
compiled kernel, compiler, assembly, device emulation or physical hardware.
