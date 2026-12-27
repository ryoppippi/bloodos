import Std

/-!
Arithmetic model of the guards in elf.blood and the writes in memory.blood.
Fields are natural numbers after little-endian decoding. We reason about the
loadable parts in order, omitting skipped headers and checks that only narrow
acceptance. The copy model assumes distinct scrubbed frames, a stable boot
blob and an exact prefix copy. Permissions concern the descriptor bits only.
No claim is made about the parser, compiler or MMU implementation.
-/

namespace Loader

def page : Nat := 4096
def base : Nat := 0x40700000
def limit : Nat := base + 16 * page
def maxElf : Nat := 131072
def bootElf : Nat := 0x41000000 + 16384

theorem headerBounds {header size table count i : Nat}
    (bounds : 64 ≤ header ∧ header ≤ size ∧ size ≤ maxElf)
    (checked : 64 ≤ table ∧ table ≤ header ∧ count ≤ (header - table) / 56)
    (loop : i < count) :
    64 ≤ table + i * 56 ∧ table + i * 56 + 56 ≤ header ∧ header < 2^64 := by
  unfold maxElf at bounds
  omega

structure Segment where
  offset : Nat
  address : Nat
  bytes : Nat
  length : Nat
  flags : Nat

namespace Segment

def Valid (s : Segment) (size : Nat) : Prop :=
  s.offset % page = 0 ∧ s.offset ≤ size ∧ s.bytes ≤ size - s.offset ∧
  s.address % page = 0 ∧ base ≤ s.address ∧ s.address < limit ∧
  0 < s.length ∧ s.length ≤ limit - s.address ∧ s.bytes ≤ s.length ∧
  (s.flags = 4 ∨ s.flags = 5 ∨ s.flags = 6)

def pages (s : Segment) := (s.length + page - 1) / page
def first (s : Segment) := (s.address - base) / page
def mask (s : Segment) := ((1 <<< s.pages) - 1) <<< s.first
def slot (s : Segment) (i : Nat) := ((s.address + i * page) >>> 12) &&& 511
def slots (s : Segment) := (List.range s.pages).map s.slot

variable {size : Nat} {s : Segment}

theorem rounding (v : s.Valid size) :
    0 < s.pages ∧ s.first + s.pages ≤ 16 ∧
    s.length ≤ s.pages * page ∧ s.pages * page < s.length + page ∧
    s.length + page < 2^64 ∧ s.address + s.pages * page ≤ limit := by
  unfold Valid at v
  unfold pages first
  unfold limit page base at *
  omega

theorem mapping (v : s.Valid size) {i : Nat} (loop : i < s.pages) :
    s.slot i = 256 + s.first + i ∧ 256 ≤ s.slot i ∧ s.slot i < 272 ∧
    (s.address + i * page) >>> 21 &&& 511 = 3 := by
  have r := rounding v
  unfold slot
  rw [show (511 : Nat) = 2^9 - 1 by decide]
  simp only [Nat.and_two_pow_sub_one_eq_mod, Nat.shiftRight_eq_div_pow]
  unfold Valid at v
  unfold first limit page base at *
  omega

theorem maskFits (v : s.Valid size) : s.mask < 2^16 := by
  have r := rounding v
  unfold mask
  rw [Nat.shiftLeft_eq, Nat.shiftLeft_eq, Nat.one_mul]
  apply Nat.lt_of_lt_of_le _ (Nat.pow_le_pow_right (by decide : 0 < 2)
    (show s.pages + s.first ≤ 16 by omega))
  rw [Nat.pow_add]
  exact Nat.mul_lt_mul_of_pos_right (Nat.sub_lt (Nat.two_pow_pos _) (by decide))
    (Nat.two_pow_pos _)

theorem slotBit (v : s.Valid size) {k : Nat} (hk : k ∈ s.slots) :
    256 ≤ k ∧ k < 272 ∧ s.mask.testBit (k - 256) = true := by
  obtain ⟨i, hi, rfl⟩ := List.mem_map.mp hk
  obtain ⟨eq, lo, hi', _⟩ := mapping v (List.mem_range.mp hi)
  refine ⟨lo, hi', ?_⟩
  unfold mask
  rw [Nat.testBit_shiftLeft, Nat.shiftLeft_eq, Nat.one_mul, Nat.testBit_two_pow_sub_one]
  simp only [Bool.and_eq_true, decide_eq_true_eq]
  have := List.mem_range.mp hi
  omega

theorem uniqueSlots (v : s.Valid size) : s.slots.Nodup := by
  apply List.pairwise_iff_getElem.mpr
  intro i j hi hj lt
  simp only [slots, List.length_map, List.length_range] at hi hj
  simp only [slots, List.getElem_map, List.getElem_range, (mapping v hi).1, (mapping v hj).1]
  omega

def copied (s : Segment) (i : Nat) :=
  if s.bytes > i * page then min (s.bytes - i * page) page else 0

theorem copyBounds (v : s.Valid size) (bound : size ≤ maxElf) {i : Nat}
    (copy : i * page < s.bytes) :
    i < s.pages ∧ 0 < s.copied i ∧ s.copied i ≤ page ∧
    bootElf + s.offset + i * page + s.copied i ≤ bootElf + size ∧
    bootElf + size < 2^64 := by
  unfold Valid at v
  unfold pages copied
  unfold page bootElf maxElf at *
  rw [ite_eq_left copy]
  omega

-- A scrubbed frame receives just the prefix passed to Mmu.copy.
def loadedByte (s : Segment) (read : Nat → UInt8) (i j : Nat) : UInt8 :=
  if j < s.copied i then read (bootElf + s.offset + i * page + j) else 0

theorem fileOrZero (s : Segment) (read : Nat → UInt8) {n : Nat}
    (mapped : n < s.pages * page) :
    n / page < s.pages ∧
    s.loadedByte read (n / page) (n % page) =
      if n < s.bytes then read (bootElf + s.offset + n) else 0 := by
  unfold loadedByte copied
  unfold page at *
  refine ⟨by omega, ?_⟩
  rw [show bootElf + s.offset + n / 4096 * 4096 + n % 4096 = bootElf + s.offset + n by omega]
  split <;> split <;> split <;> first | rfl | omega

def marksEntry (s : Segment) (entry : Nat) : Prop :=
  s.flags = 5 ∧ s.address ≤ entry ∧ entry - s.address < s.bytes ∧
  4 ≤ s.bytes - (entry - s.address)

theorem entryBytes (v : s.Valid size) {entry : Nat} (aligned : entry % 4 = 0)
    (mark : s.marksEntry entry) :
    s.flags = 5 ∧ entry + 4 ≤ s.address + s.length ∧
    s.offset + (entry - s.address) + 4 ≤ size ∧
    ∃ i j, i < s.pages ∧ entry = s.address + i * page + j ∧ j + 4 ≤ s.copied i := by
  have r := rounding v
  unfold Valid at v
  unfold marksEntry at mark
  refine ⟨mark.1, by omega, by omega, (entry - s.address) / page, (entry - s.address) % page, ?_⟩
  unfold copied
  unfold page at *
  split <;> omega

end Segment

open Segment

-- The flag accumulates the executable test across the PT_LOAD subsequence.
def checks (size entry used : Nat) (executable : Prop) : List Segment → Prop
  | [] => executable
  | s :: rest =>
    s.Valid size ∧ used &&& s.mask = 0 ∧
    checks size entry (used ||| s.mask) (executable ∨ s.marksEntry entry) rest

private theorem scan {size entry used : Nat} {executable : Prop} {parts : List Segment}
    (ok : checks size entry used executable parts) :
    (parts.flatMap slots).Nodup ∧
    (∀ k ∈ parts.flatMap slots, 256 ≤ k ∧ k < 272 ∧ used.testBit (k - 256) = false) ∧
    (executable ∨ ∃ s ∈ parts, s.Valid size ∧ s.marksEntry entry) := by
  induction parts generalizing used executable with
  | nil => exact ⟨by simp, by simp, Or.inl ok⟩
  | cons s rest ih =>
    obtain ⟨v, fresh, more⟩ := ok
    obtain ⟨unique, bounds, hit⟩ := ih more
    rw [List.flatMap_cons]
    refine ⟨List.nodup_append.mpr ⟨uniqueSlots v, unique, ?_⟩, ?_, ?_⟩
    · intro a ha b hb same
      subst b
      have clear := (bounds a hb).2.2
      simp [Nat.testBit_or, (slotBit v ha).2.2] at clear
    · intro k hk
      rcases List.mem_append.mp hk with h | h
      · obtain ⟨lo, hi, set⟩ := slotBit v h
        have clear := congrArg (fun n : Nat => n.testBit (k - 256)) fresh
        simp [Nat.testBit_and, set] at clear
        exact ⟨lo, hi, clear⟩
      · obtain ⟨lo, hi, clear⟩ := bounds k h
        simp [Nat.testBit_or] at clear
        exact ⟨lo, hi, clear.1⟩
    · rcases hit with (old | mark) | ⟨t, mem, valid, mark⟩
      · exact Or.inl old
      · exact Or.inr ⟨s, by simp, v, mark⟩
      · exact Or.inr ⟨t, List.mem_cons_of_mem _ mem, valid, mark⟩

theorem layout {size entry : Nat} {parts : List Segment}
    (ok : checks size entry 0 False parts) :
    (parts.flatMap slots).Nodup ∧
    (∀ k ∈ parts.flatMap slots, 256 ≤ k ∧ k < 272 ∧ ∀ stack < 4, k ≠ stack) ∧
    7 + (parts.map pages).sum ≤ 23 := by
  obtain ⟨unique, bounds, _⟩ := scan ok
  refine ⟨unique, ?_, ?_⟩
  · intro k hk
    obtain ⟨lo, hi, _⟩ := bounds k hk
    exact ⟨lo, hi, by omega⟩
  · have sub : parts.flatMap slots ⊆ (List.range 16).map (256 + ·) := by
      intro k hk
      obtain ⟨lo, hi, _⟩ := bounds k hk
      exact List.mem_map.mpr ⟨k - 256, List.mem_range.mpr (by omega), by omega⟩
    have card := unique.length_le_of_subset sub
    simp only [List.length_flatMap, slots, List.length_map, List.length_range] at card
    change (parts.map pages).sum ≤ 16 at card
    omega

theorem entryBacked {size entry : Nat} {parts : List Segment}
    (aligned : entry % 4 = 0) (ok : checks size entry 0 False parts) :
    ∃ s ∈ parts, s.flags = 5 ∧ entry + 4 ≤ s.address + s.length ∧
      s.offset + (entry - s.address) + 4 ≤ size ∧
      ∃ i j, i < s.pages ∧ entry = s.address + i * page + j ∧ j + 4 ≤ s.copied i := by
  obtain ⟨s, mem, v, mark⟩ := (scan ok).2.2.resolve_left id
  exact ⟨s, mem, entryBytes v aligned mark⟩

def descriptor (frame flags : Nat) :=
  let normal := (1 <<< 10) ||| (3 <<< 8) ||| (1 <<< 2)
  let attr := normal ||| (1 <<< 6) ||| (1 <<< 53) ||| 3
  let attr := if flags ≠ 5 then attr ||| (1 <<< 54) else attr
  let attr := if flags ≠ 6 then attr ||| (1 <<< 7) else attr
  frame ||| attr

theorem permissions {bit : Nat} (pool : bit < 64) (flags : Nat) :
    let pte := descriptor (0x40400000 + bit * page) flags
    pte.testBit 6 = true ∧ pte.testBit 53 = true ∧
    (pte.testBit 7 = false ↔ flags = 6) ∧
    (pte.testBit 54 = false ↔ flags = 5) ∧
    ¬ (pte.testBit 7 = false ∧ pte.testBit 54 = false) := by
  have aligned : (0x40400000 + bit * page).testBit 7 = false := by
    rw [Nat.testBit_eq_decide_div_mod_eq, decide_eq_false_iff_not]
    unfold page
    omega
  have low : (0x40400000 + bit * page).testBit 54 = false :=
    Nat.testBit_lt_two_pow (by unfold page; omega)
  unfold descriptor
  dsimp only
  split <;> split <;> simp +decide [Nat.testBit_or, aligned, low] <;> omega

-- Witness from elf_tests.blood, including the second segment's zero-only page.
example : checks 8208 0x40700000 0 False
    [⟨4096, 0x40700000, 16, 1024, 5⟩, ⟨8192, 0x40701000, 16, 5120, 6⟩] := by
  simp only [checks, Valid, marksEntry]
  decide

#print axioms headerBounds
#print axioms Segment.rounding
#print axioms Segment.mapping
#print axioms Segment.maskFits
#print axioms Segment.copyBounds
#print axioms Segment.fileOrZero
#print axioms layout
#print axioms entryBacked
#print axioms permissions

end Loader
