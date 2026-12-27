# Verifying BloodOS

Run the proofs from the project root with Blood 0.0.24 and the pinned
`pkg/verify` dependency. No guest, network connection or external prover is
needed once the dependency is cached.

```sh
blood test --engine vm --tag verify
blood test --engine native --tag verify
./test/contracts.sh
./test/sdk-contracts.sh
```

## What a proof means here

A Blood model defines the initial states, the choices a caller may make,
the transitions and the properties to check. For example, an overflowing
append must leave the old contents intact. The model checker tries every
offered action in every reachable state. The tests require `.Proved`, an
exhausted graph and exact counts. A state cap, an inconclusive result or
passing a random sample cannot satisfy this check.

| Blood model | States | Scope |
| --- | ---: | --- |
| [Task table](../src/tasks_model_tests.blood) | 25 | Start with PIDs 1–6, claim through PID 9 and try to reap either service or any issued PID from 7 onwards. Check admission, live set, next PID and free pages. |
| [Mailbox](../src/ipc_model_tests.blood) | 83 | Interleave five sends per worker, reads, full and empty attempts and one worker replacement. The old PID must never reach the replacement. |
| [Rotation](../src/schedule_model_tests.blood) | 5 | Vary input readiness at every dispatch. With slot 1 waiting for mail, both always-ready workers at 2 and 7 must run infinitely often. Slot 7 runs within three dispatches. |
| [Page pool](../src/pages_model_tests.blood) | 65 | One fragmented layout per occupancy, 19 requests per layout. Compare allocations with a linear scan. Release one while keeping another live where space permits. |
| [ELF](../src/elf_model_tests.blood) | 162 | One root and 161 two-segment images. Vary flags, entry backing, alignment, overlap and lengths. Check the actual decoder and page permission function. |
| [RAM files](../src/files_model_tests.blood) | 72 | Eight live directories and nine saved states over two names. Check 514 transitions including overflow, removal, saving and recovery. |
| [Pipe](../src/pipe_model_tests.blood) | 8,320 | Try reads and writes at every head position and occupancy in two successive laps. Check 16,640 abstract transitions, including return values, against the 64-byte ring. |
| [Pipe shutdown](../src/jobs_model_tests.blood) | 199 | Explore 658 choices of read, write, exit and fault across two stages. Check blocking, wake-ups, frame ownership and the waiting shell. |

After one pipe endpoint closes, a cooperative peer must eventually close as
well. The peer can drain the pipe or exit, and finishes on EOF or a broken
pipe. This model uses a fixed byte and omits output quotas and timer events.
Dropping the EOF wake-up must fail the conformance check.

The task table, mailbox and file tests use `conform`. They replay one path
to each abstract state and compare the implementation's outgoing transitions.
Different histories can hide distinct internal states. The pipe uses
`refine_out` to explore concrete snapshots as well as observable states.
It cycles through a numbered stream of 128 byte values. The rotation test
uses `liveness` to check for starvation across cycles, assuming dispatches
continue. The models do not establish fairness under arbitrary workloads.

Several tests also demand a specific failure through `verify.breaks`.
Reading the newest byte first, making writable data executable, emptying
the entire pool on release and deleting a file on overflow must all be caught.

## Effects and ownership

The SDK's `Input`, `Output`, `Clock` and `Schedule` services narrow the powers
of each source function. The compiler rejects a call to `read_byte` inside a
function declaring only `Output`. The build rejects a raw, unlisted FFI
symbol. The kernel tests also require rejection of a second use of a moved
address space. Runtime syscall checks and address translation still apply to
ELF files regardless of the source language.

## Optional arithmetic proofs

`nix build .#proof --no-link` adds independent Lean 4 proofs. The normal
build and `nix flake check` use Blood without requiring Lean.

- [Frames](../proof/frames.md) covers arbitrary 64-bit pool bitmaps and
  proves fresh, disjoint allocations and exact restoration after release.
- [Loader](../proof/Loader.lean) covers the arithmetic of accepted segment
  lists, four file-backed entry bytes, table indices, copy bounds, zero
  tails and mutually exclusive write and execute permissions.
- [Pipes](../proof/Pipes.lean) proves FIFO order and bounded arithmetic for
  arbitrary contents of a valid ring, including refilling a freed slot.

The [check](../proof/check.sh) rejects warnings and unexpected axioms. It
[generates Blood tests](../proof/Conformance.lean) from the Lean definitions
and runs them on both engines in a temporary copy, including descriptor
comparisons for every pool frame. These examples can reveal drift. The
universal results apply to the models. Neither suite proves the complete
compiled kernel, compiler, assembly, device emulation or physical hardware.
