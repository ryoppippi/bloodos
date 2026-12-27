import Std

/-!
# Frame allocation in guest/src/pages.blood

The bitmap and its bit operations are 64-bit. Natural numbers represent unsigned
counts and physical addresses. The guard checks the extra count before adding
seven. Only the initialised prefix of Space.pages is observable by release.
-/

namespace Frames

abbrev Bitmap := BitVec 64

def freePages (used : Bitmap) : Nat := 64 - used.cpop.toNat

def lowest (used : Bitmap) : Nat := (~~~used).ctz.toNat

def mark (used : Bitmap) (i : Nat) : Bitmap := used ||| (1#64 <<< i)

def address (i : Nat) : Nat := 0x40400000 + i * 4096

def index (a : Nat) : Nat := (a - 0x40400000) / 4096

def allocate (used : Bitmap) : Nat → Bitmap × List Nat
  | 0 => (used, [])
  | n + 1 =>
    let i := lowest used
    let tail := allocate (mark used i) n
    (tail.1, address i :: tail.2)

def reserveImage (used : Bitmap) (extra : Nat) : Bitmap × Option (List Nat) :=
  if extra > 16 || freePages used < 7 + extra then (used, none)
  else
    let (after, pages) := allocate used (7 + extra)
    (after, some pages)

def release (used : Bitmap) : List Nat → Bitmap
  | [] => used
  | a :: pages => release (used &&& ~~~(1#64 <<< index a)) pages

def PhysicalPage (a : Nat) : Prop :=
  0x40400000 ≤ a ∧ a % 4096 = 0 ∧ a + 4096 ≤ 0x40440000

theorem address_bounds {i : Nat} (hi : i < 64) : PhysicalPage (address i) := by
  unfold PhysicalPage address
  omega

theorem pool_before_kernel_tables {a : Nat} (page : PhysicalPage a) :
    0x40000000 ≤ a ∧ a + 4096 ≤ 0x40500000 ∧ 0x40500000 < 0x42000000 ∧
    0x42000000 < 2^64 := by
  unfold PhysicalPage at page
  omega

theorem index_address (i : Nat) : index (address i) = i := by
  unfold index address
  omega

theorem lowest_free {used : Bitmap} (space : 0 < freePages used) :
    lowest used < 64 ∧ used.getLsbD (lowest used) = false ∧
    ∀ j < lowest used, used.getLsbD j = true := by
  have nz : ~~~used ≠ 0#64 := by
    intro h
    rw [freePages, ← BitVec.toNat_cpop_not, h, BitVec.cpop_zero] at space
    contradiction
  have first := BitVec.getLsbD_true_ctz_of_ne_zero nz
  rw [BitVec.getLsbD_not, Bool.and_eq_true, decide_eq_true_eq, Bool.not_eq_true'] at first
  refine ⟨first.1, first.2, ?_⟩
  intro j hj
  have hj' : j < 64 := Nat.lt_trans hj first.1
  have prior := BitVec.getLsbD_false_of_lt_ctz (x := ~~~used) hj
  simpa [hj'] using prior

private theorem mask_bit (i j : Nat) :
    (1#64 <<< i).getLsbD j = decide (j < 64 ∧ j = i) := by
  apply Bool.eq_iff_iff.mpr
  simp
  omega

private theorem mark_bit (used : Bitmap) (i j : Nat) (hj : j < 64) :
    (mark used i).getLsbD j = true ↔ used.getLsbD j = true ∨ j = i := by
  rw [mark, BitVec.getLsbD_or, mask_bit]
  simp [hj]

private theorem free_after_mark {used : Bitmap} {i j : Nat} (hj : j < 64)
    (free : (mark used i).getLsbD j = false) : used.getLsbD j = false ∧ j ≠ i := by
  have h := not_congr (mark_bit used i j hj)
  rw [free] at h
  simpa using h

private theorem count_step (used : Bitmap) (n : Nat) :
    used.cpopNatRec (n + 1) 0 = used.cpopNatRec n 0 + (used.getLsbD n).toNat := by
  rw [BitVec.cpopNatRec_succ, Nat.zero_add, BitVec.cpopNatRec_eq]

private theorem count_mark {used : Bitmap} {i : Nat} (hi : i < 64)
    (fresh : used.getLsbD i = false) (n : Nat) :
    (mark used i).cpopNatRec n 0 = used.cpopNatRec n 0 + if i < n then 1 else 0 := by
  induction n with
  | zero => simp
  | succ n ih =>
    rw [count_step, count_step used, ih, mark, BitVec.getLsbD_or, mask_bit]
    by_cases h : n = i
    · subst n
      rw [fresh]
      simp [hi]
    · simp [h]
      split <;> split <;> omega

theorem freePages_mark {used : Bitmap} {i : Nat} (hi : i < 64)
    (fresh : used.getLsbD i = false) :
    freePages (mark used i) + 1 = freePages used := by
  have count : (mark used i).cpop.toNat = used.cpop.toNat + 1 := by
    rw [BitVec.toNat_cpop, BitVec.toNat_cpop, count_mark hi fresh, ite_eq_left hi]
  have bound := BitVec.toNat_cpop_le (mark used i)
  unfold freePages
  omega

structure Allocation (before after : Bitmap) (pages : List Nat) (count : Nat) : Prop where
  length : pages.length = count
  remaining : freePages after + count = freePages before
  fresh : ∀ a ∈ pages, ∃ i < 64, a = address i ∧ before.getLsbD i = false
  disjoint : pages.Pairwise (fun a b => a + 4096 ≤ b)
  exactBits : ∀ j < 64, after.getLsbD j = true ↔
    before.getLsbD j = true ∨ address j ∈ pages

theorem allocate_safe (used : Bitmap) (n : Nat) (enough : n ≤ freePages used) :
    Allocation used (allocate used n).1 (allocate used n).2 n := by
  induction n generalizing used with
  | zero => constructor <;> simp [allocate]
  | succ n ih =>
    let i := lowest used
    obtain ⟨hi, fresh, prior⟩ := lowest_free (used := used) (by omega)
    have step := freePages_mark hi fresh
    have tail := ih (mark used i) (by unfold i; omega)
    change Allocation used (allocate (mark used i) n).1
      (address i :: (allocate (mark used i) n).2) (n + 1)
    refine ⟨?_, ?_, ?_, ?_, ?_⟩
    · exact congrArg Nat.succ tail.length
    · rw [← Nat.add_assoc, tail.remaining]
      exact step
    · intro a ha
      rcases List.mem_cons.mp ha with rfl | later
      · exact ⟨i, hi, rfl, fresh⟩
      · obtain ⟨j, hj, rfl, hjFree⟩ := tail.fresh a later
        exact ⟨j, hj, rfl, (free_after_mark hj hjFree).1⟩
    · refine List.pairwise_cons.mpr ⟨?_, tail.disjoint⟩
      intro a ha
      obtain ⟨j, hj, rfl, hjFree⟩ := tail.fresh a ha
      obtain ⟨free, ne⟩ := free_after_mark hj hjFree
      have lt : i < j := by
        apply Nat.lt_of_not_ge
        intro le
        have h := prior j (Nat.lt_of_le_of_ne le ne)
        rw [free] at h
        contradiction
      unfold address
      omega
    · intro j hj
      have inj : address j = address i ↔ j = i := by unfold address; omega
      simp only [List.mem_cons, tail.exactBits j hj, mark_bit used i j hj, inj, or_assoc]

theorem Allocation.physical {before after : Bitmap} {pages : List Nat} {count : Nat}
    (ok : Allocation before after pages count) (a : Nat) (ha : a ∈ pages) :
    PhysicalPage a := by
  obtain ⟨i, hi, rfl, _⟩ := ok.fresh a ha
  exact address_bounds hi

theorem Allocation.separate_from_used {before after : Bitmap} {pages : List Nat} {count : Nat}
    (ok : Allocation before after pages count) (a : Nat) (ha : a ∈ pages)
    (j : Nat) (occupied : before.getLsbD j = true) :
    a + 4096 ≤ address j ∨ address j + 4096 ≤ a := by
  obtain ⟨i, _, rfl, free⟩ := ok.fresh a ha
  have different : i ≠ j := by
    intro h
    rw [h, occupied] at free
    contradiction
  unfold address
  omega

theorem release_bits (used : Bitmap) (pages : List Nat)
    (valid : ∀ a ∈ pages, address (index a) = a) (j : Nat) (hj : j < 64) :
    (release used pages).getLsbD j = true ↔
    used.getLsbD j = true ∧ address j ∉ pages := by
  induction pages generalizing used with
  | nil => simp [release]
  | cons a pages ih =>
    have eq : j = index a ↔ address j = a := by
      constructor
      · intro h
        rw [h, valid a (by simp)]
      · intro h
        rw [← h, index_address]
    rw [release, ih _ (fun b hb => valid b (List.mem_cons_of_mem _ hb)),
        BitVec.getLsbD_and, BitVec.getLsbD_not, mask_bit]
    simp [hj, eq, and_assoc]

theorem Allocation.restores {before after : Bitmap} {pages : List Nat} {count : Nat}
    (ok : Allocation before after pages count) : release after pages = before := by
  have valid : ∀ a ∈ pages, address (index a) = a := by
    intro a ha
    obtain ⟨i, _, rfl, _⟩ := ok.fresh a ha
    rw [index_address]
  apply BitVec.eq_of_getLsbD_eq
  intro j hj
  apply Bool.eq_iff_iff.mpr
  rw [release_bits after pages valid j hj, ok.exactBits j hj]
  by_cases mem : address j ∈ pages
  · obtain ⟨i, _, eq, free⟩ := ok.fresh _ mem
    have same : j = i := by unfold address at eq; omega
    subst i
    simp [mem, free]
  · simp [mem]

theorem reserveImage_success (used : Bitmap) (extra : Nat)
    (fits : extra ≤ 16) (enough : 7 + extra ≤ freePages used) :
    ∃ after pages, reserveImage used extra = (after, some pages) ∧
      Allocation used after pages (7 + extra) ∧ pages.length ≤ 23 ∧
      release after pages = used := by
  have ok := allocate_safe used (7 + extra) enough
  refine ⟨_, _, ?_, ok, ?_, ok.restores⟩
  · simp [reserveImage, Nat.not_lt.mpr fits, Nat.not_lt.mpr enough]
  · rw [ok.length]
    omega

theorem reserveImage_rejected (used : Bitmap) (extra : Nat)
    (reject : extra > 16 ∨ freePages used < 7 + extra) :
    reserveImage used extra = (used, none) := by
  simp [reserveImage, reject]

#print axioms lowest_free
#print axioms allocate_safe
#print axioms Allocation.physical
#print axioms Allocation.separate_from_used
#print axioms pool_before_kernel_tables
#print axioms release_bits
#print axioms Allocation.restores
#print axioms reserveImage_success
#print axioms reserveImage_rejected

end Frames
