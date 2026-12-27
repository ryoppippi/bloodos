import Std

/-!
# Guest pipe ring

The counters use machine arithmetic. The logical contents are read directly
from the occupied slots, with no restriction on the other bytes. Each step
models one serialised buffer operation. Blocking and wake-up are outside it.
-/

namespace Pipes

structure Ring where
  data : Vector UInt8 64
  head : UInt64
  size : UInt64
  deriving Repr, DecidableEq

def empty : Ring := ⟨Vector.replicate 64 0, 0, 0⟩

def Valid (r : Ring) : Prop := r.head.toNat < 64 ∧ r.size.toNat ≤ 64

theorem empty_valid : Valid empty := by
  simp [Valid, empty]

def writeIndex (r : Ring) : Nat := ((r.head + r.size) % 64).toNat

theorem writeIndex_lt (r : Ring) : writeIndex r < 64 := by
  rw [writeIndex, UInt64.toNat_mod]
  exact Nat.mod_lt _ (by decide)

def push (r : Ring) (x : UInt8) : Ring × Bool :=
  if r.size.toNat < 64 then
    ({ r with data := r.data.set (writeIndex r) x (writeIndex_lt r), size := r.size + 1 }, true)
  else (r, false)

def pop (r : Ring) : Ring × Option UInt8 :=
  if 0 < r.size.toNat then
    ({ r with head := (r.head + 1) % 64, size := r.size - 1 }, some r.data[r.head.toNat]!)
  else (r, none)

def contents (r : Ring) : List UInt8 :=
  (List.range r.size.toNat).map fun i =>
    r.data[(r.head.toNat + i) % 64]'(Nat.mod_lt _ (by decide))

theorem contents_length (r : Ring) : (contents r).length = r.size.toNat := by
  simp [contents]

variable {r : Ring}

theorem bounds (v : Valid r) :
    r.head.toNat < 64 ∧ writeIndex r < 64 ∧
    r.head.toNat + r.size.toNat < 2^64 ∧
    r.head.toNat + 1 < 2^64 ∧ r.size.toNat + 1 < 2^64 := by
  unfold Valid at v
  exact ⟨v.1, writeIndex_lt r, by omega, by omega, by omega⟩

theorem writeIndex_eq (v : Valid r) :
    writeIndex r = (r.head.toNat + r.size.toNat) % 64 := by
  rw [writeIndex, UInt64.toNat_mod, UInt64.toNat_add, Nat.mod_eq_of_lt (bounds v).2.2.1]
  rfl

theorem push_full (full : r.size.toNat = 64) (x : UInt8) : push r x = (r, false) := by
  simp [push, full]

theorem pop_empty (zero : r.size.toNat = 0) : pop r = (r, none) := by
  simp [pop, zero]

theorem push_fifo (v : Valid r) (room : r.size.toNat < 64) (x : UInt8) :
    (push r x).2 = true ∧ Valid (push r x).1 ∧
    (push r x).1.size.toNat = r.size.toNat + 1 ∧
    contents (push r x).1 = contents r ++ [x] := by
  have inc : (r.size + 1).toNat = r.size.toNat + 1 := by
    rw [UInt64.toNat_add, UInt64.toNat_one, Nat.mod_eq_of_lt (by omega)]
  rw [push, ite_eq_left room]
  refine ⟨rfl, ⟨v.1, ?_⟩, inc, ?_⟩
  · change (r.size + 1).toNat ≤ 64
    omega
  simp only [contents, inc, List.range_succ, List.map_append, List.map_cons, List.map_nil]
  congr 1
  · apply List.map_congr_left
    intro i hi
    have := List.mem_range.mp hi
    apply Vector.getElem_set_ne
    rw [writeIndex_eq v]
    omega
  · simp only [Vector.getElem_set, writeIndex_eq v, ite_true]

private theorem advance_eq (v : Valid r) :
    ((r.head + 1) % 64).toNat = (r.head.toNat + 1) % 64 := by
  rw [UInt64.toNat_mod, UInt64.toNat_add, UInt64.toNat_one,
    Nat.mod_eq_of_lt (bounds v).2.2.2.1]
  rfl

theorem pop_fifo (v : Valid r) (ready : 0 < r.size.toNat) :
    (pop r).2 = (contents r).head? ∧ Valid (pop r).1 ∧
    (pop r).1.size.toNat + 1 = r.size.toNat ∧
    contents (pop r).1 = (contents r).tail := by
  have dec : (r.size - 1).toNat = r.size.toNat - 1 := by
    rw [UInt64.toNat_sub_of_le, UInt64.toNat_one]
    rw [UInt64.le_iff_toNat_le, UInt64.toNat_one]
    exact ready
  have advance := advance_eq v
  have front : contents r = r.data[r.head.toNat]'v.1 :: contents (pop r).1 := by
    have steps : List.range r.size.toNat =
        0 :: (List.range (r.size.toNat - 1)).map Nat.succ := by
      rw [← List.range_succ_eq_map, Nat.sub_add_cancel ready]
    rw [contents, steps, List.map_cons, List.map_map]
    congr 1
    · simp [Nat.mod_eq_of_lt v.1]
    · simp only [pop, ite_eq_left ready, contents, dec]
      apply List.map_congr_left
      intro i _
      simp [advance, Nat.mod_add_mod, Nat.add_assoc, Nat.add_comm 1]
  rw [front, pop, ite_eq_left ready]
  have size := v.2
  refine ⟨?_, ⟨?_, ?_⟩, ?_, rfl⟩
  · exact congrArg some (getElem!_pos r.data r.head.toNat v.1)
  · change ((r.head + 1) % 64).toNat < 64
    rw [advance]
    exact Nat.mod_lt _ (by decide)
  · change (r.size - 1).toNat ≤ 64
    omega
  · exact congrArg (· + 1) dec |>.trans (Nat.sub_add_cancel ready)

theorem push_valid (v : Valid r) (x : UInt8) : Valid (push r x).1 := by
  by_cases room : r.size.toNat < 64
  · exact (push_fifo v room x).2.1
  · have size := v.2
    rw [push_full (by omega)]
    exact v

theorem pop_valid (v : Valid r) : Valid (pop r).1 := by
  by_cases ready : 0 < r.size.toNat
  · exact (pop_fifo v ready).2.1
  · rw [pop_empty (by omega)]
    exact v

theorem refill_fifo (v : Valid r) (full : r.size.toNat = 64) (x : UInt8) :
    let after := (pop r).1
    writeIndex after = r.head.toNat ∧ (push after x).2 = true ∧
    (push after x).1.size.toNat = 64 ∧
    contents (push after x).1 = (contents r).tail ++ [x] := by
  have ready : 0 < r.size.toNat := by omega
  obtain ⟨_, valid, count, tail⟩ := pop_fifo v ready
  obtain ⟨accepted, _, size, order⟩ := push_fifo valid (by omega) x
  refine ⟨?_, accepted, size.trans (count.trans full), ?_⟩
  · have head : (pop r).1.head.toNat = (r.head.toNat + 1) % 64 := by
      rw [pop, ite_eq_left ready]
      exact advance_eq v
    rw [writeIndex_eq valid, head, Nat.mod_add_mod]
    have := v.1
    omega
  · rw [order, tail]

#print axioms bounds
#print axioms push_fifo
#print axioms pop_fifo
#print axioms push_full
#print axioms pop_empty
#print axioms push_valid
#print axioms pop_valid
#print axioms refill_fifo

end Pipes
