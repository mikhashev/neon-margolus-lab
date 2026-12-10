/-
  NeonCore/Block.lean
  4-bit Margolus 2x2 block encoding/decoding and Hamming weight (`popcount4`),
  matching `src/core/block.ts` (`code = a + 2*b + 4*c + 8*d`).
  Mathlib-free, kernel-checked proofs only (no `sorry`, no `native_decide`).
-/

namespace NeonCore

abbrev BlockCode := Fin 16

def encodeBlock (a b c d : Bool) : BlockCode :=
  ⟨a.toNat + 2 * b.toNat + 4 * c.toNat + 8 * d.toNat, by
    cases a <;> cases b <;> cases c <;> cases d <;> decide⟩

def decodeBlock (code : BlockCode) : Bool × Bool × Bool × Bool :=
  ( code.val % 2 == 1,
    (code.val / 2) % 2 == 1,
    (code.val / 4) % 2 == 1,
    (code.val / 8) % 2 == 1 )

def popcount4 (code : BlockCode) : Nat :=
  let (a, b, c, d) := decodeBlock code
  a.toNat + b.toNat + c.toNat + d.toNat

-- Number of particles in the block's left column (`a`, `c`) and right column (`b`, `d`).
def leftColumnSum (code : BlockCode) : Nat :=
  let (a, _, c, _) := decodeBlock code
  a.toNat + c.toNat

def rightColumnSum (code : BlockCode) : Nat :=
  let (_, b, _, d) := decodeBlock code
  b.toNat + d.toNat

-- Number of particles in the block's top row (`a`, `b`) and bottom row (`c`, `d`).
def topRowSum (code : BlockCode) : Nat :=
  let (a, b, _, _) := decodeBlock code
  a.toNat + b.toNat

def bottomRowSum (code : BlockCode) : Nat :=
  let (_, _, c, d) := decodeBlock code
  c.toNat + d.toNat

theorem decode_encode (a b c d : Bool) :
    decodeBlock (encodeBlock a b c d) = (a, b, c, d) := by
  cases a <;> cases b <;> cases c <;> cases d <;> decide

theorem encode_decode (code : BlockCode) :
    let (a, b, c, d) := decodeBlock code
    encodeBlock a b c d = code := by
  revert code
  decide

theorem popcount4_encode (a b c d : Bool) :
    popcount4 (encodeBlock a b c d) = a.toNat + b.toNat + c.toNat + d.toNat := by
  simp [popcount4, decode_encode]

end NeonCore
