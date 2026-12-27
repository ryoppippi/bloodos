import Frames
import Loader
import Pipes

open Loader

def frames : IO Unit := do
  IO.println "test \"Lean allocator examples\" {"
  for mask in [0, 1, 2^64 - 1, 2^63 - 64, 2^63, 0x5555555555555555, 0xaaaaaaaaaaaaaaaa,
      0x1ffffffffff, 0x3ffffffffff, 0xcafe00ddbeef1234, 0xfefefefefefefefe] do
    for extra in [0, 1, 2, 8, 15, 16, 17, 2^64 - 1] do
      let (after, result) := Frames.reserveImage (BitVec.ofNat 64 mask) extra
      let pages := result.getD []
      let expected := String.intercalate ", " ((pages ++ [0]).map fun p => s!"{p}u64")
      let restored := Frames.release after pages
      IO.println s!"    check_frames({mask}, {extra}, {after.toNat}, [{expected}], {restored.toNat})"
  IO.println "}"

def accepts (a b : Segment) (entry size : Nat) : Bool :=
  decide (entry % 4 = 0 ∧ size ≤ maxElf) &&
    (@decide (checks size entry 0 False [a, b]) (by
      simp only [checks, Segment.Valid, Segment.marksEntry]
      infer_instance))

def images : IO Unit := do
  let text : Segment := ⟨4096, base, 16, 1024, 5⟩
  let data : Segment := ⟨8192, base + page, 16, 5120, 6⟩
  let extreme := 2^64 - 1
  IO.println "test \"Lean loader examples\" {"
  for (a, b, e, n) in
      ([(text, data, base, 8208)] ++
      [0, 1, 2, 3, 4, 5, 6, 7, 8, 0xffffffff].map (fun f => (text, {data with flags := f}, base, 8208)) ++
      [0, 1, 3, 4, 12, 13, 16, 1024, 1025, extreme].map (fun k => ({text with bytes := k}, data, base, 8208)) ++
      [0, 1, 15, 16, 1024, 4096, 4097, 65536, extreme].map (fun k => ({text with length := k}, data, base, 8208)) ++
      [0, base - 4, base, base + 1, base + 12, base + 16, base + page, extreme].map
        (fun e => (text, data, e, 8208)) ++
      [0, base - page, base, base + 1, base + page, limit - page, limit, extreme].map
        (fun p => (text, {data with address := p, length := 4096}, base, 8208)) ++
      [0, 1, 4096, 8192, 8193, 12288, extreme].map (fun k => (text, {data with offset := k}, base, 8208)) ++
      [8207, 8208, 131072, 131073, extreme].map (fun n => (text, data, base, n))) do
    let count := if accepts a b e n then a.pages + b.pages else 0
    IO.println s!"    check_image({a.bytes}, {a.length}, {b.flags}, {b.address}, {b.offset}, {b.length}, {e}, {n}, {count})"
  IO.println "}"

def descriptors : IO Unit := do
  IO.println "test \"Lean descriptors on every physical frame\" {"
  for flags in [4, 5, 6] do
    let entries := (List.range 64).map fun i => s!"{descriptor (Frames.address i) flags}u64"
    IO.println s!"    check_descriptors({flags}, [{String.intercalate ", " entries}])"
  IO.println "}"

def fifo : IO Unit := do
  IO.println "test \"Lean pipe examples\" {\n    let pipe = Pipe {}"
  let mut ring := Pipes.empty
  for (writes, count) in [(false, 1), (true, 66), (false, 61), (true, 63), (false, 65)] do
    let mut answers : Array String := #[]
    for i in List.range count do
      if writes then
        let (next, ok) := Pipes.push ring (UInt8.ofNat (i * 73))
        ring := next
        answers := answers.push (if ok then "1u64" else "0u64")
      else
        let (next, byte) := Pipes.pop ring
        ring := next
        answers := answers.push s!"{(byte.map UInt8.toNat).getD 256}u64"
    IO.println s!"    check_io(mut pipe, {writes}, [{String.intercalate ", " answers.toList}], {ring.head}, {ring.size})"
  IO.println "}"

def main : IO Unit := do
  frames
  images
  descriptors
  fifo
