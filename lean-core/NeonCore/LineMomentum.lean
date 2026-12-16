/-
  NeonCore/LineMomentum.lean
  Line momentum of `hppGasRule` along the diagonals, and the two controls of the
  diagonal-mode plan (`docs/plans/hpp-gas-diagonal-dynamic-exponent.md`, section 2).

  On one block (`a` top left, `b` top right, `c` bottom left, `d` bottom right) the line
  momentum along the main diagonal is `a - d` and along the anti-diagonal `c - b`
  (`docs/GLOSSARY.md`, line momentum). `hppGasRule` reverses both on every block. On the
  torus that makes the momentum of every diagonal line return after one phase-0 step and
  one phase-1 step, for every even torus size and every state. Only the lines through
  `a` and `d` cells (or `c` and `b` cells) carry a momentum: on an `L x L` torus, `L/2`
  lines per direction; on the others both counts are zero and the statement is empty.
  Written by parity class, as here, the momentum changes sign at every odd step and
  returns at every even one; with the roles of the partition about to act, as in the
  glossary, it does not change at any step (Zcode, team chat 154). The theorems:
  - `stepForward_stepForward_mainLineMomentum` / `stepForward_stepForward_antiLineMomentum`,
    for any rule that reverses the block momentum and any weight that is constant along
    the diagonals (the indicator of one diagonal line is such a weight);
  - `stepForwardN_double_mainLineMomentum` / `stepForwardN_double_antiLineMomentum`, after
    every even number of steps from phase 0;
  - `hppGasRule_mainLineMomentum` / `hppGasRule_antiLineMomentum` for `hppGasRule`;
  - `hppGasRule_mainDiagonalLine` / `hppGasRule_antiDiagonalLine`: the same for one line of a
    square torus, the form `scripts/diagonal-dynamic-exponent.ts` checks numerically
    (`lineMomentumKept`).
  The momentum is written in `Nat` as a balance: `E(g') + O(g) = O(g') + E(g)` where `E`
  counts the particles on the line's `a` cells (or `c` cells) and `O` on its `d` cells (or
  `b` cells), so `E - O` is the same before and after.

  The controls (`controlARule`, `controlBRule`, tables as in
  `scripts/diagonal-dynamic-exponent.ts`, `RULE_TABLES`) are bijective, conserve
  particles, are particle-hole symmetric, have no fixed point on blocks of one to three
  particles, neither swap nor keep the column or the row pair sums, and neither reverse
  nor keep the block's line momentum along either diagonal; control A commutes with the
  rotation by 90 degrees.

  Mathlib-free; zero `sorry`, zero `native_decide`.
-/

import NeonCore.Torus

namespace NeonCore

/-! ### One block -/

def cellA (code : BlockCode) : Nat :=
  let (a, _, _, _) := decodeBlock code
  a.toNat

def cellB (code : BlockCode) : Nat :=
  let (_, b, _, _) := decodeBlock code
  b.toNat

def cellC (code : BlockCode) : Nat :=
  let (_, _, c, _) := decodeBlock code
  c.toNat

def cellD (code : BlockCode) : Nat :=
  let (_, _, _, d) := decodeBlock code
  d.toNat

theorem cellA_encode (a b c d : Bool) : cellA (encodeBlock a b c d) = a.toNat := by
  simp [cellA, decode_encode]

theorem cellB_encode (a b c d : Bool) : cellB (encodeBlock a b c d) = b.toNat := by
  simp [cellB, decode_encode]

theorem cellC_encode (a b c d : Bool) : cellC (encodeBlock a b c d) = c.toNat := by
  simp [cellC, decode_encode]

theorem cellD_encode (a b c d : Bool) : cellD (encodeBlock a b c d) = d.toNat := by
  simp [cellD, decode_encode]

-- `a' - d' = -(a - d)` on every block, written in `Nat`.
def ReversesMainLineMomentum (r : Rule) : Prop :=
  ∀ c : BlockCode, cellA (r c) + cellA c = cellD (r c) + cellD c

-- `c' - b' = -(c - b)` on every block, written in `Nat`.
def ReversesAntiLineMomentum (r : Rule) : Prop :=
  ∀ c : BlockCode, cellC (r c) + cellC c = cellB (r c) + cellB c

-- `a' - d' = a - d` on every block.
def KeepsMainLineMomentum (r : Rule) : Prop :=
  ∀ c : BlockCode, cellA (r c) + cellD c = cellD (r c) + cellA c

-- `c' - b' = c - b` on every block.
def KeepsAntiLineMomentum (r : Rule) : Prop :=
  ∀ c : BlockCode, cellC (r c) + cellB c = cellB (r c) + cellC c

theorem hppGasRule_reversesMainLineMomentum : ReversesMainLineMomentum hppGasRule := by
  intro c; revert c; decide

theorem hppGasRule_reversesAntiLineMomentum : ReversesAntiLineMomentum hppGasRule := by
  intro c; revert c; decide

/-! ### Weighted particle counts on one parity class of cells -/

def finSucc {n : Nat} (x : Fin (n + 1)) : Fin (n + 1) :=
  ⟨(x.val + 1) % (n + 1), Nat.mod_lt _ (Nat.succ_pos n)⟩

def finPred {n : Nat} (x : Fin (n + 1)) : Fin (n + 1) :=
  ⟨(x.val + n) % (n + 1), Nat.mod_lt _ (Nat.succ_pos n)⟩

-- The particles on the cells whose coordinates have parities `(px, py)`, each counted with
-- the weight `w` of its cell.
def parityCount {W H : Nat} (px py : Nat) (w : Fin W → Fin H → Nat) (g : Grid W H) : Nat :=
  finSum H (fun y => finSum W (fun x =>
    if x.val % 2 = px ∧ y.val % 2 = py then w x y * (g x y).toNat else 0))

-- A weight constant along every main diagonal (direction (1, 1)) of the torus.
def MainDiagonalWeight {w h : Nat} (wt : Fin (w + 1) → Fin (h + 1) → Nat) : Prop :=
  ∀ x y, wt (finSucc x) (finSucc y) = wt x y

-- A weight constant along every anti-diagonal (direction (1, -1)) of the torus.
def AntiDiagonalWeight {w h : Nat} (wt : Fin (w + 1) → Fin (h + 1) → Nat) : Prop :=
  ∀ x y, wt (finSucc x) (finPred y) = wt x y

private theorem finSum_eq_zero (n : Nat) (f : Fin n → Nat) (h : ∀ i, f i = 0) :
    finSum n f = 0 := by
  induction n with
  | zero => rfl
  | succ n ih =>
    simp only [finSum]
    rw [ih (fun i => f i.castSucc) (fun i => h i.castSucc), h]

private theorem succ_mod_mod_two (x n : Nat) (hx : x < n + 1) (hn : (n + 1) % 2 = 0) :
    ((x + 1) % (n + 1)) % 2 = (x + 1) % 2 := by
  by_cases hlt : x + 1 < n + 1
  · rw [Nat.mod_eq_of_lt hlt]
  · have he : x + 1 = n + 1 := by omega
    rw [he, Nat.mod_self, hn]

private theorem pred_succ_val (x n : Nat) (hx : x < n + 1) :
    ((x + 1) % (n + 1) + n) % (n + 1) = x := by
  by_cases hxn : x = n
  · subst hxn; simp
  · have hlt : x + 1 < n + 1 := by omega
    rw [Nat.mod_eq_of_lt hlt]
    have hge : n + 1 ≤ x + 1 + n := by omega
    rw [Nat.mod_eq_sub_mod hge, Nat.mod_eq_of_lt (by omega)]
    omega

private theorem succ_pred_val (x n : Nat) (hx : x < n + 1) :
    ((x + n) % (n + 1) + 1) % (n + 1) = x := by
  by_cases hx0 : x = 0
  · subst hx0; simp
  · have hge : n + 1 ≤ x + n := by omega
    have h1 : (x + n) % (n + 1) = x - 1 := by
      rw [Nat.mod_eq_sub_mod hge, Nat.mod_eq_of_lt (by omega)]
      omega
    rw [h1]
    have h2 : x - 1 + 1 = x := by omega
    rw [h2, Nat.mod_eq_of_lt hx]

theorem finPred_finSucc {n : Nat} (x : Fin (n + 1)) : finPred (finSucc x) = x :=
  Fin.ext (pred_succ_val x.val n x.isLt)

theorem finSucc_finPred {n : Nat} (x : Fin (n + 1)) : finSucc (finPred x) = x :=
  Fin.ext (succ_pred_val x.val n x.isLt)

-- Reading a parity count block by block: the cell of parities `(px, py)` of every block of
-- the even partition.
theorem parityCount_blocks {bx by_ : Nat} (px py : Nat) (hpx : px < 2) (hpy : py < 2)
    (w : Fin (2 * (bx + 1)) → Fin (2 * (by_ + 1)) → Nat)
    (g : Grid (2 * (bx + 1)) (2 * (by_ + 1))) :
    parityCount px py w g =
      finSum (by_ + 1) (fun j => finSum (bx + 1) (fun i =>
        w ⟨2 * i.val + px, by omega⟩ ⟨2 * j.val + py, by omega⟩ *
          (g ⟨2 * i.val + px, by omega⟩ ⟨2 * j.val + py, by omega⟩).toNat)) := by
  unfold parityCount
  rw [finSum_double (by_ + 1)]
  apply finSum_congr
  intro j
  have inner : ∀ y : Fin (2 * (by_ + 1)), y.val % 2 = py →
      finSum (2 * (bx + 1)) (fun x =>
        if x.val % 2 = px ∧ y.val % 2 = py then w x y * (g x y).toNat else 0) =
      finSum (bx + 1) (fun i =>
        w ⟨2 * i.val + px, by omega⟩ y * (g ⟨2 * i.val + px, by omega⟩ y).toNat) := by
    intro y hy
    rw [finSum_double (bx + 1)]
    apply finSum_congr
    intro i
    dsimp only
    rcases (by omega : px = 0 ∨ px = 1) with rfl | rfl
    · rw [ite_eq_left (by omega), ite_eq_right (by omega), Nat.add_zero]
      rfl
    · rw [ite_eq_right (by omega), ite_eq_left (by omega), Nat.zero_add]
  have zero : ∀ y : Fin (2 * (by_ + 1)), y.val % 2 ≠ py →
      finSum (2 * (bx + 1)) (fun x =>
        if x.val % 2 = px ∧ y.val % 2 = py then w x y * (g x y).toNat else 0) = 0 := by
    intro y hy
    apply finSum_eq_zero
    intro x
    rw [ite_eq_right (by omega)]
  rcases (by omega : py = 0 ∨ py = 1) with rfl | rfl
  · rw [inner ⟨2 * j.val, by omega⟩ (by dsimp; omega),
      zero ⟨2 * j.val + 1, by omega⟩ (by dsimp; omega), Nat.add_zero]
    rfl
  · rw [zero ⟨2 * j.val, by omega⟩ (by dsimp; omega),
      inner ⟨2 * j.val + 1, by omega⟩ (by dsimp; omega), Nat.zero_add]

/-! ### One phase-0 step -/

theorem applyEvenPartition_mainLineMomentum {bx by_ : Nat} {r : Rule}
    (hr : ReversesMainLineMomentum r)
    (wt : Fin (2 * (bx + 1)) → Fin (2 * (by_ + 1)) → Nat)
    (hw : ∀ (i : Fin (bx + 1)) (j : Fin (by_ + 1)),
      wt ⟨2 * i.val + 1, by omega⟩ ⟨2 * j.val + 1, by omega⟩ =
        wt ⟨2 * i.val, by omega⟩ ⟨2 * j.val, by omega⟩)
    (g : Grid (2 * (bx + 1)) (2 * (by_ + 1))) :
    parityCount 0 0 wt (applyEvenPartition r g) + parityCount 0 0 wt g =
      parityCount 1 1 wt (applyEvenPartition r g) + parityCount 1 1 wt g := by
  rw [parityCount_blocks 0 0 (by decide) (by decide), parityCount_blocks 0 0 (by decide) (by decide),
    parityCount_blocks 1 1 (by decide) (by decide), parityCount_blocks 1 1 (by decide) (by decide),
    ← finSum_add, ← finSum_add]
  apply finSum_congr
  intro j
  rw [← finSum_add, ← finSum_add]
  apply finSum_congr
  intro i
  have hblk := block_out_eq r g i j
  dsimp only at hblk
  have ha := congrArg cellA hblk
  have hd := congrArg cellD hblk
  rw [cellA_encode] at ha
  rw [cellD_encode] at hd
  have key := hr (encodeBlock
    (g ⟨2 * i.val, by omega⟩ ⟨2 * j.val, by omega⟩)
    (g ⟨2 * i.val + 1, by omega⟩ ⟨2 * j.val, by omega⟩)
    (g ⟨2 * i.val, by omega⟩ ⟨2 * j.val + 1, by omega⟩)
    (g ⟨2 * i.val + 1, by omega⟩ ⟨2 * j.val + 1, by omega⟩))
  rw [cellA_encode, cellD_encode, ← ha, ← hd] at key
  have hwij := hw i j
  show wt ⟨2 * i.val, by omega⟩ ⟨2 * j.val, by omega⟩ *
        (applyEvenPartition r g ⟨2 * i.val, by omega⟩ ⟨2 * j.val, by omega⟩).toNat +
      wt ⟨2 * i.val, by omega⟩ ⟨2 * j.val, by omega⟩ *
        (g ⟨2 * i.val, by omega⟩ ⟨2 * j.val, by omega⟩).toNat =
    wt ⟨2 * i.val + 1, by omega⟩ ⟨2 * j.val + 1, by omega⟩ *
        (applyEvenPartition r g ⟨2 * i.val + 1, by omega⟩ ⟨2 * j.val + 1, by omega⟩).toNat +
      wt ⟨2 * i.val + 1, by omega⟩ ⟨2 * j.val + 1, by omega⟩ *
        (g ⟨2 * i.val + 1, by omega⟩ ⟨2 * j.val + 1, by omega⟩).toNat
  rw [hwij, ← Nat.mul_add, ← Nat.mul_add, key]

theorem applyEvenPartition_antiLineMomentum {bx by_ : Nat} {r : Rule}
    (hr : ReversesAntiLineMomentum r)
    (wt : Fin (2 * (bx + 1)) → Fin (2 * (by_ + 1)) → Nat)
    (hw : ∀ (i : Fin (bx + 1)) (j : Fin (by_ + 1)),
      wt ⟨2 * i.val + 1, by omega⟩ ⟨2 * j.val, by omega⟩ =
        wt ⟨2 * i.val, by omega⟩ ⟨2 * j.val + 1, by omega⟩)
    (g : Grid (2 * (bx + 1)) (2 * (by_ + 1))) :
    parityCount 0 1 wt (applyEvenPartition r g) + parityCount 0 1 wt g =
      parityCount 1 0 wt (applyEvenPartition r g) + parityCount 1 0 wt g := by
  rw [parityCount_blocks 0 1 (by decide) (by decide), parityCount_blocks 0 1 (by decide) (by decide),
    parityCount_blocks 1 0 (by decide) (by decide), parityCount_blocks 1 0 (by decide) (by decide),
    ← finSum_add, ← finSum_add]
  apply finSum_congr
  intro j
  rw [← finSum_add, ← finSum_add]
  apply finSum_congr
  intro i
  have hblk := block_out_eq r g i j
  dsimp only at hblk
  have hc := congrArg cellC hblk
  have hb := congrArg cellB hblk
  rw [cellC_encode] at hc
  rw [cellB_encode] at hb
  have key := hr (encodeBlock
    (g ⟨2 * i.val, by omega⟩ ⟨2 * j.val, by omega⟩)
    (g ⟨2 * i.val + 1, by omega⟩ ⟨2 * j.val, by omega⟩)
    (g ⟨2 * i.val, by omega⟩ ⟨2 * j.val + 1, by omega⟩)
    (g ⟨2 * i.val + 1, by omega⟩ ⟨2 * j.val + 1, by omega⟩))
  rw [cellC_encode, cellB_encode, ← hc, ← hb] at key
  have hwij := hw i j
  show wt ⟨2 * i.val, by omega⟩ ⟨2 * j.val + 1, by omega⟩ *
        (applyEvenPartition r g ⟨2 * i.val, by omega⟩ ⟨2 * j.val + 1, by omega⟩).toNat +
      wt ⟨2 * i.val, by omega⟩ ⟨2 * j.val + 1, by omega⟩ *
        (g ⟨2 * i.val, by omega⟩ ⟨2 * j.val + 1, by omega⟩).toNat =
    wt ⟨2 * i.val + 1, by omega⟩ ⟨2 * j.val, by omega⟩ *
        (applyEvenPartition r g ⟨2 * i.val + 1, by omega⟩ ⟨2 * j.val, by omega⟩).toNat +
      wt ⟨2 * i.val + 1, by omega⟩ ⟨2 * j.val, by omega⟩ *
        (g ⟨2 * i.val + 1, by omega⟩ ⟨2 * j.val, by omega⟩).toNat
  rw [hwij, ← Nat.mul_add, ← Nat.mul_add, key]

/-! ### The cyclic shift of the phase-1 partition moves a parity class to the opposite one -/

theorem parityCount_shiftBwd {w h : Nat} (hw2 : (w + 1) % 2 = 0) (hh2 : (h + 1) % 2 = 0)
    (px py : Nat) (hpx : px < 2) (hpy : py < 2)
    (wt : Fin (w + 1) → Fin (h + 1) → Nat) (X : Grid (w + 1) (h + 1)) :
    parityCount px py wt (shiftBwd X) =
      parityCount (1 - px) (1 - py) (fun x y => wt (finSucc x) (finSucc y)) X := by
  unfold parityCount
  rw [← finSum_shift1 h]
  apply finSum_congr
  intro y
  rw [← finSum_shift1 w]
  apply finSum_congr
  intro x
  have ex : finPred (finSucc x) = x := finPred_finSucc x
  have ey : finPred (finSucc y) = y := finPred_finSucc y
  have px' := succ_mod_mod_two x.val w x.isLt hw2
  have py' := succ_mod_mod_two y.val h y.isLt hh2
  change (if ((x.val + 1) % (w + 1)) % 2 = px ∧ ((y.val + 1) % (h + 1)) % 2 = py
      then wt (finSucc x) (finSucc y) * (X (finPred (finSucc x)) (finPred (finSucc y))).toNat
      else 0) =
    (if x.val % 2 = 1 - px ∧ y.val % 2 = 1 - py
      then wt (finSucc x) (finSucc y) * (X x y).toNat else 0)
  rw [ex, ey, px', py']
  by_cases hc : x.val % 2 = 1 - px ∧ y.val % 2 = 1 - py
  · rw [ite_eq_left hc, ite_eq_left (by omega)]
  · rw [ite_eq_right hc, ite_eq_right (by omega)]

-- The same on the lattice of the Margolus partition, with its sizes written as the grid's.
theorem parityCount_shiftBwd_lattice {bx by_ : Nat} (px py : Nat) (hpx : px < 2) (hpy : py < 2)
    (wt : Fin (2 * (bx + 1)) → Fin (2 * (by_ + 1)) → Nat)
    (X : Grid (2 * (bx + 1)) (2 * (by_ + 1))) :
    parityCount (W := 2 * (bx + 1)) (H := 2 * (by_ + 1)) px py wt (shiftBwd X) =
      parityCount (W := 2 * (bx + 1)) (H := 2 * (by_ + 1)) (1 - px) (1 - py)
        (fun x y => wt (finSucc x) (finSucc y)) X :=
  parityCount_shiftBwd (by show (2 * bx + 1 + 1) % 2 = 0; omega)
    (by show (2 * by_ + 1 + 1) % 2 = 0; omega) px py hpx hpy wt X

private theorem finSucc_two_mul {k : Nat} (i : Nat) (hi : 2 * i + 1 < 2 * (k + 1)) :
    (finSucc (⟨2 * i, by omega⟩ : Fin (2 * (k + 1)))) = ⟨2 * i + 1, hi⟩ :=
  Fin.ext (Nat.mod_eq_of_lt hi)

private theorem finPred_two_mul_succ {k : Nat} (j : Nat) (hj : 2 * j + 1 < 2 * (k + 1)) :
    (finPred (⟨2 * j + 1, hj⟩ : Fin (2 * (k + 1)))) = ⟨2 * j, by show 2 * j < 2 * (k + 1); omega⟩ := by
  have hmk : Nat.mul 2 k = 2 * k := rfl
  have h := finPred_finSucc (⟨2 * j, by omega⟩ : Fin (2 * (k + 1)))
  rw [finSucc_two_mul j hj] at h
  exact h

theorem mainDiagonalWeight_block {bx by_ : Nat}
    {wt : Fin (2 * (bx + 1)) → Fin (2 * (by_ + 1)) → Nat} (hw : MainDiagonalWeight wt)
    (i : Fin (bx + 1)) (j : Fin (by_ + 1)) :
    wt ⟨2 * i.val + 1, by omega⟩ ⟨2 * j.val + 1, by omega⟩ =
      wt ⟨2 * i.val, by omega⟩ ⟨2 * j.val, by omega⟩ := by
  have hmx : Nat.mul 2 bx = 2 * bx := rfl
  have hmy : Nat.mul 2 by_ = 2 * by_ := rfl
  have h := hw ⟨2 * i.val, by omega⟩ ⟨2 * j.val, by omega⟩
  rw [finSucc_two_mul i.val (by show 2 * i.val + 1 < 2 * (bx + 1); omega),
    finSucc_two_mul j.val (by show 2 * j.val + 1 < 2 * (by_ + 1); omega)] at h
  exact h

theorem antiDiagonalWeight_block {bx by_ : Nat}
    {wt : Fin (2 * (bx + 1)) → Fin (2 * (by_ + 1)) → Nat} (hw : AntiDiagonalWeight wt)
    (i : Fin (bx + 1)) (j : Fin (by_ + 1)) :
    wt ⟨2 * i.val + 1, by omega⟩ ⟨2 * j.val, by omega⟩ =
      wt ⟨2 * i.val, by omega⟩ ⟨2 * j.val + 1, by omega⟩ := by
  have hmx : Nat.mul 2 bx = 2 * bx := rfl
  have hmy : Nat.mul 2 by_ = 2 * by_ := rfl
  have h := hw ⟨2 * i.val, by omega⟩ ⟨2 * j.val + 1, by omega⟩
  rw [finSucc_two_mul i.val (by show 2 * i.val + 1 < 2 * (bx + 1); omega),
    finPred_two_mul_succ j.val (by show 2 * j.val + 1 < 2 * (by_ + 1); omega)] at h
  exact h

theorem mainDiagonalWeight_succ {w h : Nat} {wt : Fin (w + 1) → Fin (h + 1) → Nat}
    (hw : MainDiagonalWeight wt) :
    MainDiagonalWeight (fun x y => wt (finSucc x) (finSucc y)) := by
  intro x y
  exact hw (finSucc x) (finSucc y)

theorem antiDiagonalWeight_succ {w h : Nat} {wt : Fin (w + 1) → Fin (h + 1) → Nat}
    (hw : AntiDiagonalWeight wt) :
    AntiDiagonalWeight (fun x y => wt (finSucc x) (finSucc y)) := by
  intro x y
  show wt (finSucc (finSucc x)) (finSucc (finPred y)) = wt (finSucc x) (finSucc y)
  rw [finSucc_finPred]
  have h1 := hw (finSucc x) (finSucc y)
  rw [finPred_finSucc] at h1
  exact h1

/-! ### One phase-0 step and one phase-1 step -/

theorem stepForward_stepForward_mainLineMomentum {bx by_ : Nat} {r : Rule}
    (hr : ReversesMainLineMomentum r)
    {wt : Fin (2 * (bx + 1)) → Fin (2 * (by_ + 1)) → Nat} (hw : MainDiagonalWeight wt)
    (s : State bx by_) (hs : s.nextPhase = false) :
    parityCount 0 0 wt (stepForward r (stepForward r s)).grid + parityCount 1 1 wt s.grid =
      parityCount 1 1 wt (stepForward r (stepForward r s)).grid + parityCount 0 0 wt s.grid := by
  have hmx : Nat.mul 2 bx = 2 * bx := rfl
  have hmy : Nat.mul 2 by_ = 2 * by_ := rfl
  rcases s with ⟨g, p, sc⟩
  dsimp only at hs
  subst hs
  simp only [stepForward, Bool.not_false]
  dsimp only [applyPartition]
  -- phase 0
  have e0 := applyEvenPartition_mainLineMomentum hr wt (mainDiagonalWeight_block hw) g
  -- phase 1, read through the shift
  let g1 := applyEvenPartition r g
  let k := shiftFwd g1
  have e1 := applyEvenPartition_mainLineMomentum hr (fun x y => wt (finSucc x) (finSucc y))
    (mainDiagonalWeight_block (mainDiagonalWeight_succ hw)) k
  have s00 := parityCount_shiftBwd_lattice 0 0 (by decide) (by decide) wt
    (applyEvenPartition r k)
  have s11 := parityCount_shiftBwd_lattice 1 1 (by decide) (by decide) wt
    (applyEvenPartition r k)
  have t00 := parityCount_shiftBwd_lattice 0 0 (by decide) (by decide) wt k
  have t11 := parityCount_shiftBwd_lattice 1 1 (by decide) (by decide) wt k
  have back : shiftBwd k = g1 := shiftBwd_shiftFwd g1
  rw [back] at t00 t11
  simp only [Nat.sub_self, Nat.sub_zero] at s00 s11 t00 t11
  change parityCount 0 0 wt (shiftBwd (applyEvenPartition r k)) + parityCount 1 1 wt g =
    parityCount 1 1 wt (shiftBwd (applyEvenPartition r k)) + parityCount 0 0 wt g
  have e0' : parityCount 0 0 wt g1 + parityCount 0 0 wt g =
      parityCount 1 1 wt g1 + parityCount 1 1 wt g := e0
  rw [s00, s11]
  rw [t00] at e0'
  rw [t11] at e0'
  omega

theorem stepForward_stepForward_antiLineMomentum {bx by_ : Nat} {r : Rule}
    (hr : ReversesAntiLineMomentum r)
    {wt : Fin (2 * (bx + 1)) → Fin (2 * (by_ + 1)) → Nat} (hw : AntiDiagonalWeight wt)
    (s : State bx by_) (hs : s.nextPhase = false) :
    parityCount 0 1 wt (stepForward r (stepForward r s)).grid + parityCount 1 0 wt s.grid =
      parityCount 1 0 wt (stepForward r (stepForward r s)).grid + parityCount 0 1 wt s.grid := by
  have hmx : Nat.mul 2 bx = 2 * bx := rfl
  have hmy : Nat.mul 2 by_ = 2 * by_ := rfl
  rcases s with ⟨g, p, sc⟩
  dsimp only at hs
  subst hs
  simp only [stepForward, Bool.not_false]
  dsimp only [applyPartition]
  have e0 := applyEvenPartition_antiLineMomentum hr wt (antiDiagonalWeight_block hw) g
  let g1 := applyEvenPartition r g
  let k := shiftFwd g1
  have e1 := applyEvenPartition_antiLineMomentum hr (fun x y => wt (finSucc x) (finSucc y))
    (antiDiagonalWeight_block (antiDiagonalWeight_succ hw)) k
  have s01 := parityCount_shiftBwd_lattice 0 1 (by decide) (by decide) wt
    (applyEvenPartition r k)
  have s10 := parityCount_shiftBwd_lattice 1 0 (by decide) (by decide) wt
    (applyEvenPartition r k)
  have t01 := parityCount_shiftBwd_lattice 0 1 (by decide) (by decide) wt k
  have t10 := parityCount_shiftBwd_lattice 1 0 (by decide) (by decide) wt k
  have back : shiftBwd k = g1 := shiftBwd_shiftFwd g1
  rw [back] at t01 t10
  simp only [Nat.sub_self, Nat.sub_zero] at s01 s10 t01 t10
  change parityCount 0 1 wt (shiftBwd (applyEvenPartition r k)) + parityCount 1 0 wt g =
    parityCount 1 0 wt (shiftBwd (applyEvenPartition r k)) + parityCount 0 1 wt g
  have e0' : parityCount 0 1 wt g1 + parityCount 0 1 wt g =
      parityCount 1 0 wt g1 + parityCount 1 0 wt g := e0
  rw [s01, s10]
  rw [t01] at e0'
  rw [t10] at e0'
  omega

/-! ### Every even number of steps from phase 0 -/

theorem stepForwardN_double_mainLineMomentum {bx by_ : Nat} {r : Rule}
    (hr : ReversesMainLineMomentum r)
    {wt : Fin (2 * (bx + 1)) → Fin (2 * (by_ + 1)) → Nat} (hw : MainDiagonalWeight wt)
    (k : Nat) (s : State bx by_) (hs : s.nextPhase = false) :
    parityCount 0 0 wt (stepForwardN r (2 * k) s).grid + parityCount 1 1 wt s.grid =
      parityCount 1 1 wt (stepForwardN r (2 * k) s).grid + parityCount 0 0 wt s.grid := by
  induction k generalizing s with
  | zero => exact Nat.add_comm _ _
  | succ k ih =>
    have h2 := stepForward_stepForward_mainLineMomentum hr hw s hs
    have hs2 : (stepForward r (stepForward r s)).nextPhase = false := by
      simp [stepForward, hs]
    have ihs := ih (stepForward r (stepForward r s)) hs2
    show parityCount 0 0 wt (stepForwardN r (2 * k) (stepForward r (stepForward r s))).grid +
        parityCount 1 1 wt s.grid =
      parityCount 1 1 wt (stepForwardN r (2 * k) (stepForward r (stepForward r s))).grid +
        parityCount 0 0 wt s.grid
    omega

theorem stepForwardN_double_antiLineMomentum {bx by_ : Nat} {r : Rule}
    (hr : ReversesAntiLineMomentum r)
    {wt : Fin (2 * (bx + 1)) → Fin (2 * (by_ + 1)) → Nat} (hw : AntiDiagonalWeight wt)
    (k : Nat) (s : State bx by_) (hs : s.nextPhase = false) :
    parityCount 0 1 wt (stepForwardN r (2 * k) s).grid + parityCount 1 0 wt s.grid =
      parityCount 1 0 wt (stepForwardN r (2 * k) s).grid + parityCount 0 1 wt s.grid := by
  induction k generalizing s with
  | zero => exact Nat.add_comm _ _
  | succ k ih =>
    have h2 := stepForward_stepForward_antiLineMomentum hr hw s hs
    have hs2 : (stepForward r (stepForward r s)).nextPhase = false := by
      simp [stepForward, hs]
    have ihs := ih (stepForward r (stepForward r s)) hs2
    show parityCount 0 1 wt (stepForwardN r (2 * k) (stepForward r (stepForward r s))).grid +
        parityCount 1 0 wt s.grid =
      parityCount 1 0 wt (stepForwardN r (2 * k) (stepForward r (stepForward r s))).grid +
        parityCount 0 1 wt s.grid
    omega

-- HPP-GAS: the line momentum of every main diagonal (nonzero on half of them) returns after
-- every even number of steps from phase 0, on every even torus and from every state.
theorem hppGasRule_mainLineMomentum {bx by_ : Nat}
    {wt : Fin (2 * (bx + 1)) → Fin (2 * (by_ + 1)) → Nat} (hw : MainDiagonalWeight wt)
    (k : Nat) (s : State bx by_) (hs : s.nextPhase = false) :
    parityCount 0 0 wt (stepForwardN hppGasRule (2 * k) s).grid + parityCount 1 1 wt s.grid =
      parityCount 1 1 wt (stepForwardN hppGasRule (2 * k) s).grid + parityCount 0 0 wt s.grid :=
  stepForwardN_double_mainLineMomentum hppGasRule_reversesMainLineMomentum hw k s hs

-- HPP-GAS: the same for every anti-diagonal.
theorem hppGasRule_antiLineMomentum {bx by_ : Nat}
    {wt : Fin (2 * (bx + 1)) → Fin (2 * (by_ + 1)) → Nat} (hw : AntiDiagonalWeight wt)
    (k : Nat) (s : State bx by_) (hs : s.nextPhase = false) :
    parityCount 0 1 wt (stepForwardN hppGasRule (2 * k) s).grid + parityCount 1 0 wt s.grid =
      parityCount 1 0 wt (stepForwardN hppGasRule (2 * k) s).grid + parityCount 0 1 wt s.grid :=
  stepForwardN_double_antiLineMomentum hppGasRule_reversesAntiLineMomentum hw k s hs

/-! ### One diagonal line of a square torus -/

-- On a square torus of side `n + 1`, the cell `(x, y)` lies on main diagonal line
-- `(x + n * y) mod (n + 1)` (that is `x - y`), and on anti-diagonal line `(x + y) mod (n + 1)`.
def mainDiagonalLine (n c : Nat) : Fin (n + 1) → Fin (n + 1) → Nat :=
  fun x y => if (x.val + n * y.val) % (n + 1) = c then 1 else 0

def antiDiagonalLine (n c : Nat) : Fin (n + 1) → Fin (n + 1) → Nat :=
  fun x y => if (x.val + y.val) % (n + 1) = c then 1 else 0

theorem mainDiagonalLine_weight (n c : Nat) : MainDiagonalWeight (mainDiagonalLine n c) := by
  intro x y
  show (if ((x.val + 1) % (n + 1) + n * ((y.val + 1) % (n + 1))) % (n + 1) = c then 1 else 0) =
    (if (x.val + n * y.val) % (n + 1) = c then 1 else 0)
  have key : ((x.val + 1) % (n + 1) + n * ((y.val + 1) % (n + 1))) % (n + 1) =
      (x.val + n * y.val) % (n + 1) := by
    have h1 : (n * ((y.val + 1) % (n + 1))) % (n + 1) = (n * (y.val + 1)) % (n + 1) := by
      rw [Nat.mul_mod, Nat.mod_mod, ← Nat.mul_mod]
    have e : x.val + 1 + n * (y.val + 1) = (x.val + n * y.val) + (n + 1) := by
      rw [Nat.mul_add, Nat.mul_one]; omega
    rw [Nat.add_mod, Nat.mod_mod, h1, ← Nat.add_mod, e, Nat.add_mod_right]
  rw [key]

theorem antiDiagonalLine_weight (n c : Nat) : AntiDiagonalWeight (antiDiagonalLine n c) := by
  intro x y
  show (if ((x.val + 1) % (n + 1) + (y.val + n) % (n + 1)) % (n + 1) = c then 1 else 0) =
    (if (x.val + y.val) % (n + 1) = c then 1 else 0)
  have key : ((x.val + 1) % (n + 1) + (y.val + n) % (n + 1)) % (n + 1) =
      (x.val + y.val) % (n + 1) := by
    rw [← Nat.add_mod]
    have e : x.val + 1 + (y.val + n) = (x.val + y.val) + (n + 1) := by omega
    rw [e, Nat.add_mod_right]
  rw [key]

-- HPP-GAS on a square torus of side `2 (b + 1)`: on main diagonal line `c`, the particles on
-- the line's `a` cells minus those on its `d` cells is the same after every even number of
-- steps from phase 0.
theorem hppGasRule_mainDiagonalLine {b : Nat} (c k : Nat) (s : State b b) (hs : s.nextPhase = false) :
    parityCount 0 0 (mainDiagonalLine (2 * b + 1) c) (stepForwardN hppGasRule (2 * k) s).grid +
        parityCount 1 1 (mainDiagonalLine (2 * b + 1) c) s.grid =
      parityCount 1 1 (mainDiagonalLine (2 * b + 1) c) (stepForwardN hppGasRule (2 * k) s).grid +
        parityCount 0 0 (mainDiagonalLine (2 * b + 1) c) s.grid :=
  hppGasRule_mainLineMomentum (mainDiagonalLine_weight (2 * b + 1) c) k s hs

-- The same on anti-diagonal line `c`, with its `c` cells and `b` cells.
theorem hppGasRule_antiDiagonalLine {b : Nat} (c k : Nat) (s : State b b) (hs : s.nextPhase = false) :
    parityCount 0 1 (antiDiagonalLine (2 * b + 1) c) (stepForwardN hppGasRule (2 * k) s).grid +
        parityCount 1 0 (antiDiagonalLine (2 * b + 1) c) s.grid =
      parityCount 1 0 (antiDiagonalLine (2 * b + 1) c) (stepForwardN hppGasRule (2 * k) s).grid +
        parityCount 0 1 (antiDiagonalLine (2 * b + 1) c) s.grid :=
  hppGasRule_antiLineMomentum (antiDiagonalLine_weight (2 * b + 1) c) k s hs

/-! ### The controls of the diagonal-mode plan -/

def controlARule : Rule :=
  ruleOfArray #[0, 8, 4, 5, 2, 12, 9, 14, 1, 6, 3, 13, 10, 11, 7, 15]

def controlAInvRule : Rule :=
  ruleOfArray #[0, 8, 4, 10, 2, 3, 9, 14, 1, 6, 12, 13, 5, 11, 7, 15]

def controlBRule : Rule :=
  ruleOfArray #[0, 2, 1, 5, 8, 6, 3, 11, 4, 12, 9, 7, 10, 14, 13, 15]

def controlBInvRule : Rule :=
  ruleOfArray #[0, 2, 1, 6, 8, 3, 5, 11, 4, 10, 12, 7, 9, 14, 13, 15]

theorem controlARule_bijective : IsBijective controlARule :=
  ⟨controlAInvRule, by intro c; revert c; decide, by intro c; revert c; decide⟩

theorem controlBRule_bijective : IsBijective controlBRule :=
  ⟨controlBInvRule, by intro c; revert c; decide, by intro c; revert c; decide⟩

theorem controlARule_conserving : PreservesPopcount controlARule := by
  intro c; revert c; decide

theorem controlBRule_conserving : PreservesPopcount controlBRule := by
  intro c; revert c; decide

theorem controlARule_particleHoleSymmetry : ∀ c : BlockCode,
    controlARule ⟨15 - c.val, by omega⟩ = ⟨15 - (controlARule c).val, by omega⟩ := by
  intro c; revert c; decide

theorem controlBRule_particleHoleSymmetry : ∀ c : BlockCode,
    controlBRule ⟨15 - c.val, by omega⟩ = ⟨15 - (controlBRule c).val, by omega⟩ := by
  intro c; revert c; decide

-- No block of one, two or three particles is left as it is.
theorem controlARule_noFixedPoint : ∀ c : BlockCode,
    0 < popcount4 c → popcount4 c < 4 → controlARule c ≠ c := by
  decide

theorem controlBRule_noFixedPoint : ∀ c : BlockCode,
    0 < popcount4 c → popcount4 c < 4 → controlBRule c ≠ c := by
  decide

theorem controlARule_not_swapsColumnPairSums : ¬ SwapsColumnPairSums controlARule := by
  unfold SwapsColumnPairSums; decide

theorem controlBRule_not_swapsColumnPairSums : ¬ SwapsColumnPairSums controlBRule := by
  unfold SwapsColumnPairSums; decide

theorem controlARule_not_keepsColumnPairSums :
    ¬ ∀ c : BlockCode, leftColumnSum (controlARule c) = leftColumnSum c := by
  decide

theorem controlBRule_not_keepsColumnPairSums :
    ¬ ∀ c : BlockCode, leftColumnSum (controlBRule c) = leftColumnSum c := by
  decide

theorem controlARule_not_swapsRowPairSums :
    ¬ ∀ c : BlockCode, topRowSum (controlARule c) = bottomRowSum c := by
  decide

theorem controlBRule_not_swapsRowPairSums :
    ¬ ∀ c : BlockCode, topRowSum (controlBRule c) = bottomRowSum c := by
  decide

theorem controlARule_not_keepsRowPairSums :
    ¬ ∀ c : BlockCode, topRowSum (controlARule c) = topRowSum c := by
  decide

theorem controlBRule_not_keepsRowPairSums :
    ¬ ∀ c : BlockCode, topRowSum (controlBRule c) = topRowSum c := by
  decide

theorem controlARule_not_reversesMainLineMomentum : ¬ ReversesMainLineMomentum controlARule := by
  unfold ReversesMainLineMomentum; decide

theorem controlARule_not_keepsMainLineMomentum : ¬ KeepsMainLineMomentum controlARule := by
  unfold KeepsMainLineMomentum; decide

theorem controlARule_not_reversesAntiLineMomentum : ¬ ReversesAntiLineMomentum controlARule := by
  unfold ReversesAntiLineMomentum; decide

theorem controlARule_not_keepsAntiLineMomentum : ¬ KeepsAntiLineMomentum controlARule := by
  unfold KeepsAntiLineMomentum; decide

theorem controlBRule_not_reversesMainLineMomentum : ¬ ReversesMainLineMomentum controlBRule := by
  unfold ReversesMainLineMomentum; decide

theorem controlBRule_not_keepsMainLineMomentum : ¬ KeepsMainLineMomentum controlBRule := by
  unfold KeepsMainLineMomentum; decide

theorem controlBRule_not_reversesAntiLineMomentum : ¬ ReversesAntiLineMomentum controlBRule := by
  unfold ReversesAntiLineMomentum; decide

theorem controlBRule_not_keepsAntiLineMomentum : ¬ KeepsAntiLineMomentum controlBRule := by
  unfold KeepsAntiLineMomentum; decide

-- Control A commutes with the rotation by 90 degrees (the plan's section 2; Anti, team chat 151).
theorem controlARule_commutes_rotationCw : ∀ c : BlockCode,
    rotationCwRule (controlARule c) = controlARule (rotationCwRule c) := by
  intro c; revert c; decide

end NeonCore
