# BloodOS machine

The [Blood interpreter](src/core.blood) implements the little-endian AArch64 subset used by BloodOS. Run these commands from the repository root in the development shell.

```sh
blood run -- machine
(cd machine && blood test --engine vm && blood test --engine native)
```

## Running inside BloodOS

The [monitor](../nest/monitor.blood) uses the same CPU, integer instructions, loader, memory and device code in an ARM64 user task. The outer scheduler can suspend that task and [fork its CPU and RAM](../docs/design.md#forking-a-running-os). The Wasm entry points and the host's JavaScript adapter are absent from that task.

## Host interface

[The JavaScript adapter](../web/vm.mjs) creates a fresh WebAssembly instance and initialises the Blood runtime. It allocates the [board state](src/state.blood) and 32 MiB of initially zeroed guest RAM in the module’s memory. The [Blood loader](src/loader.blood) accepts a little-endian ARM64 executable with up to 128 program headers and a total file size of at most 32 MiB. It validates every segment and requires an aligned entry in file-backed executable code before it writes any guest memory. It rejects overlaps between load segments and with a supplied boot record. It copies segment data at offset `p_paddr - 0x40000000`, clears the rest of each segment and copies the record to offset `0x01000000`.

The [Wasm exports](src/wasm.blood) import no host functions. An execution slice ends on a serial write, budget exhaustion, a wait or a stop. On a serial write, the low byte holds the character and the upper bits hold the remaining instruction budget plus one. The adapter delivers the byte and resumes with that budget. This keeps a zero byte distinct from status zero and bounds work across writes. The same pure instruction loop runs in the VM and native tests.

- `boot(entry)` resets the processor and devices, preserves RAM and starts at EL1h with interrupts masked.
- `step(budget)` runs up to the smaller of the budget and 1,000,000 instructions. It returns 0 when runnable, 1 while waiting for input, 2 at PSCI power-off, 3 for an unsupported EL1 instruction or translation regime and 4 when the EL1h synchronous exception vector cannot be fetched. Stops from 2 upwards persist until boot.
- `rx(byte)` queues the low byte and returns 1 on success or 0 if the 1,024-byte queue is full.
- `pc()` is the next address or the offending address on failure. `instruction()` is the last fetched word or zero after a failed fetch. `ticks()` counts delivered timer IRQs. `el()` returns 0 or 1.

At EL0, unsupported instructions enter the lower-level synchronous vector as undefined instructions. BRK, trapped WFI and denied counter reads or DAIF operations report their own syndromes. ELR points to the faulting instruction, except for SVC which saves the following address. The guest handler chooses which task to resume. Both exception levels can read and write TPIDR_EL0. Only EL1 can access TPIDR_EL1, access MMIO or wait for interrupts. The interpreter always traps EL0 WFI, matching QEMU with SCTLR_EL1.nTWI cleared.

The virtual counter runs at 1 MHz and advances by one per instruction attempt. WFI can skip ahead to an enabled, unmasked timer deadline. Queued UART input can also wake WFI when the guest enables the receive interrupt. The PL011 subset supports data, flags and a receive interrupt on SPI 33. The GICv2 subset models this input and physical timer PPI 30. Idle time does not advance the clock.

The MMU walks TTBR0_EL1 with T0SZ 25 and a 4 KiB granule. It supports L1 and L2 blocks, L3 pages, access flags, hierarchical access and execute permissions. A small software TLB keeps translations of RAM pages, tagged by privilege. TLBI instructions and writes to SCTLR, TCR, TTBR0 or MAIR empty it. A guest that changes a page table without TLBI may keep using the old entry, as on hardware. SIMD, floating point, other translation regimes and general-purpose OS support are outside this subset.

## Differential checks

From the repository root, run `blood run -- build`, `blood run -- test-qemu` and `blood run -- test-machine`.
The tests compare serial output from the same ELF on QEMU and Wasm, including an edit and an IPC round trip.
A separate exception probe compares the syndrome, return address and fault address for an SVC, five data aborts (including two addresses outside the guest's TTBR0 range) and an instruction abort.
