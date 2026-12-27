# What the frame allocator proof covers

[Frames.lean](Frames.lean) models [the allocator](../guest/src/pages.blood). A set bit in
`used` means the corresponding 4 KiB frame is occupied. The proof starts with
**any** 64-bit word, including a fragmented pool or a completely full one.

From the repository root, run `lean -DwarningAsError=true proof/Frames.lean`
with Lean 4.35.0. The final commands list the axioms used by the main results.

## Reading the proof

1. `lowest_free` proves that a positive free count makes the complemented
   word non-zero. Counting trailing zeros then selects a clear bit below 64
   and every lower bit is occupied. `freePages_mark` proves that setting this
   bit consumes exactly one free frame.
2. `allocate_safe` repeats this argument by induction on the requested count.
   Read the five fields of `Allocation` as its guarantees. In particular,
   `disjoint` orders whole page ranges, and `exactBits` says precisely which
   bits are set afterwards. `Allocation.separate_from_used` rules out overlap
   with any previously occupied frame.
3. `Allocation.physical` places each aligned page wholly in
   `[0x40400000, 0x40440000)`. `pool_before_kernel_tables` checks this against
   [the board layout](../docs/design.md), including the tables at `0x40500000`
   and the end of RAM at `0x42000000`.
4. `release_bits` follows the forward loop and proves that clearing a list
   of aligned pool addresses preserves every other bit, even in a later
   bitmap. `Allocation.restores` specialises this to immediate release,
   recovering the entire starting word.
5. `reserveImage_success` applies the induction to seven fixed pages plus
   at most sixteen image pages. The returned list fits all 23 slots.
   `reserveImage_rejected` proves that either rejection condition leaves
   the bitmap untouched. Ordinary `reserve` uses zero extra pages.

## Boundary with Blood

The model uses Lean's `BitVec 64` operations for the bitmap, population count,
complement, trailing zeros, shifts and masks. Counts and addresses use natural
numbers. The correspondence assumes Blood's unsigned operations have these
semantics and its guard short-circuits before adding seven to an oversized
request. On the accepted path the count is at most 23 and the address bounds
keep arithmetic within a `u64`. The list represents `pages[..count]` in order.
Unused array entries have no role in either loop.

Callers must serialise changes to the pool and release only an intact, live
allocation once. The proof does not establish ownership in the scheduler,
page scrubbing, MMU behaviour, or compiler correctness.

To test the correspondence, evaluate `Frames.reserveImage` on the same initial
words and extra counts as compiled Blood. Compare the result tag, final bitmap,
count, ordered addresses and bitmap after release. For example,
`0x7fffffffffffffc0` has exactly seven holes at indices 0–5 and 63. Zero extra
pages must fill the word and return `0x4043f000` last. One extra page must fail
without changing a bit. Such tests can expose drift between the two programs
while the universal proof applies to the Lean definitions.
