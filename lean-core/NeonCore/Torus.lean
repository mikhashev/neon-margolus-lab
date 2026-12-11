/-
  NeonCore/Torus.lean
  Universal formalization of the phase-alternating 2x2 Margolus cellular
  automaton on a finite 2D torus of arbitrary even dimensions
  `width = 2 * (bx + 1)`, `height = 2 * (by + 1)` (`width >= 2`, `height >= 2`).

  Proves universally over ALL even torus sizes, ALL lattice states, both phases,
  and arbitrary step counts `n`:
  - `stepBackward_stepForward` / `stepForward_stepBackward` (1-step reversibility)
  - `stepBackwardN_stepForwardN` / `stepForwardN_stepBackwardN` (n-step reversibility)
  - `stepForward_preserves_liveCount` / `stepForwardN_preserves_liveCount` (mass conservation)
  - `gridOfArray_arrayOfGrid` (exact bijection with flat array representation)
  - `stepForwardN_width_colSum` / `stepForwardN_height_rowSum` (ADR-003 items 2 and 5): under a
    rule that swaps the column sums (row sums) of every block, every column (row) sum of the
    whole lattice travels in one of two counter-propagating streams and returns to its line
    after as many steps as the torus is wide (high), from phase 0, for every state;
    `hppGasRule_column_period` / `hppGasRule_row_period` instantiate them for HPP-GAS
  - `stepForwardN_colSum` / `stepForwardN_rowSum`: the closed form for every number of steps
    from phase 0 (Zcode); `hppGasRule_colSum` / `hppGasRule_rowSum` for HPP-GAS

  Mathlib-free; zero `sorry`, zero `native_decide`.
-/

import NeonCore.Block
import NeonCore.Rules

namespace NeonCore

abbrev Grid (W H : Nat) := Fin W → Fin H → Bool

def finSum : (n : Nat) → (Fin n → Nat) → Nat
  | 0, _ => 0
  | n + 1, f => finSum n (fun i => f i.castSucc) + f ⟨n, Nat.lt_succ_self n⟩

theorem finSum_congr {n : Nat} {f g : Fin n → Nat} (h : ∀ i, f i = g i) :
    finSum n f = finSum n g := by
  induction n with
  | zero => rfl
  | succ n ih =>
    simp only [finSum]
    rw [ih (fun i => h i.castSucc), h ⟨n, Nat.lt_succ_self n⟩]

theorem finSum_add (n : Nat) (f g : Fin n → Nat) :
    finSum n (fun i => f i + g i) = finSum n f + finSum n g := by
  induction n with
  | zero => rfl
  | succ n ih =>
    simp only [finSum]
    rw [ih (fun i => f i.castSucc) (fun i => g i.castSucc)]
    omega

theorem finSum_succ_head (n : Nat) (f : Fin (n + 1) → Nat) :
    finSum (n + 1) f = f ⟨0, Nat.succ_pos n⟩ + finSum n (fun i => f i.succ) := by
  induction n with
  | zero => simp [finSum]
  | succ n ih =>
    unfold finSum
    rw [ih (fun i => f i.castSucc)]
    have hsub : finSum n (fun i => f i.succ.castSucc) = finSum n (fun i => f i.castSucc.succ) := by
      apply finSum_congr
      intro i
      rfl
    have h0 : (f (Fin.castSucc ⟨0, Nat.succ_pos n⟩)) = f ⟨0, Nat.succ_pos (n + 1)⟩ := rfl
    change f ⟨0, Nat.succ_pos (n + 1)⟩ + finSum n (fun i => f i.castSucc.succ) +
        f ⟨n + 1, Nat.lt_succ_self (n + 1)⟩ =
      f ⟨0, Nat.succ_pos (n + 1)⟩ +
        (finSum n (fun i => f i.succ.castSucc) + f ⟨n + 1, Nat.lt_succ_self (n + 1)⟩)
    rw [← hsub]
    omega

theorem finSum_shift1 (n : Nat) (f : Fin (n + 1) → Nat) :
    finSum (n + 1) (fun i => f ⟨(i.val + 1) % (n + 1), Nat.mod_lt _ (Nat.succ_pos n)⟩) =
      finSum (n + 1) f := by
  rw [finSum_succ_head n f]
  dsimp only [finSum]
  have h1 : finSum n (fun i : Fin n => f ⟨(i.castSucc.val + 1) % (n + 1), Nat.mod_lt _ (Nat.succ_pos n)⟩) =
      finSum n (fun i => f i.succ) := by
    apply finSum_congr
    intro i
    have hlt : i.val + 1 < n + 1 := by omega
    congr 1
    apply Fin.ext
    exact Nat.mod_eq_of_lt hlt
  have h0 : f ⟨(n + 1) % (n + 1), Nat.mod_lt _ (Nat.succ_pos n)⟩ = f ⟨0, Nat.succ_pos n⟩ := by
    congr 1
    apply Fin.ext
    simp
  rw [h1, h0]
  omega

theorem finSum_double (k : Nat) (f : Fin (2 * k) → Nat) :
    finSum (2 * k) f =
      finSum k (fun i =>
        f ⟨2 * i.val, by omega⟩ + f ⟨2 * i.val + 1, by omega⟩) := by
  induction k with
  | zero => rfl
  | succ k ih =>
    have hstep : finSum (2 * (k + 1)) f =
        finSum (2 * k) (fun i => f ⟨i.val, by omega⟩) + f ⟨2 * k, by omega⟩ + f ⟨2 * k + 1, by omega⟩ := rfl
    have hrhs : finSum (k + 1) (fun i => f ⟨2 * i.val, by omega⟩ + f ⟨2 * i.val + 1, by omega⟩) =
        finSum k (fun i => f ⟨2 * i.val, by omega⟩ + f ⟨2 * i.val + 1, by omega⟩) +
          (f ⟨2 * k, by omega⟩ + f ⟨2 * k + 1, by omega⟩) := rfl
    rw [hstep, hrhs, ih (fun i => f ⟨i.val, by omega⟩)]
    exact Nat.add_assoc _ _ _

/-! ### Elementary modular arithmetic helpers for torus wrap-around -/

private theorem mod_add_cancel_right (x n : Nat) (hx : x < n + 1) :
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

private theorem mod_add_cancel_left (x n : Nat) (hx : x < n + 1) :
    ((x + 1) % (n + 1) + n) % (n + 1) = x := by
  by_cases hxn : x = n
  · subst hxn; simp
  · have hlt : x + 1 < n + 1 := by omega
    rw [Nat.mod_eq_of_lt hlt]
    have hge : n + 1 ≤ x + 1 + n := by omega
    rw [Nat.mod_eq_sub_mod hge, Nat.mod_eq_of_lt (by omega)]
    omega

/-! ### Live cell counter and cyclic torus shifts -/

def liveCount {W H : Nat} (g : Grid W H) : Nat :=
  finSum H (fun y => finSum W (fun x => (g x y).toNat))

def shiftFwd {w h : Nat} (g : Grid (w + 1) (h + 1)) : Grid (w + 1) (h + 1) :=
  fun x y =>
    g ⟨(x.val + 1) % (w + 1), Nat.mod_lt _ (Nat.succ_pos w)⟩
      ⟨(y.val + 1) % (h + 1), Nat.mod_lt _ (Nat.succ_pos h)⟩

def shiftBwd {w h : Nat} (g : Grid (w + 1) (h + 1)) : Grid (w + 1) (h + 1) :=
  fun x y =>
    g ⟨(x.val + w) % (w + 1), Nat.mod_lt _ (Nat.succ_pos w)⟩
      ⟨(y.val + h) % (h + 1), Nat.mod_lt _ (Nat.succ_pos h)⟩

theorem shiftBwd_shiftFwd {w h : Nat} (g : Grid (w + 1) (h + 1)) :
    shiftBwd (shiftFwd g) = g := by
  funext x y
  dsimp [shiftBwd, shiftFwd]
  have hx := mod_add_cancel_right x.val w x.isLt
  have hy := mod_add_cancel_right y.val h y.isLt
  congr 1 <;> exact Fin.ext (by assumption)

theorem shiftFwd_shiftBwd {w h : Nat} (g : Grid (w + 1) (h + 1)) :
    shiftFwd (shiftBwd g) = g := by
  funext x y
  dsimp [shiftFwd, shiftBwd]
  have hx := mod_add_cancel_left x.val w x.isLt
  have hy := mod_add_cancel_left y.val h y.isLt
  congr 1 <;> exact Fin.ext (by assumption)

theorem liveCount_shiftFwd {w h : Nat} (g : Grid (w + 1) (h + 1)) :
    liveCount (shiftFwd g) = liveCount g := by
  unfold liveCount shiftFwd
  have hinner : ∀ y : Fin (h + 1),
      finSum (w + 1) (fun x =>
        (g ⟨(x.val + 1) % (w + 1), Nat.mod_lt _ (Nat.succ_pos w)⟩
           ⟨(y.val + 1) % (h + 1), Nat.mod_lt _ (Nat.succ_pos h)⟩).toNat) =
      finSum (w + 1) (fun x =>
        (g x ⟨(y.val + 1) % (h + 1), Nat.mod_lt _ (Nat.succ_pos h)⟩).toNat) := by
    intro y
    exact finSum_shift1 w (fun x =>
      (g x ⟨(y.val + 1) % (h + 1), Nat.mod_lt _ (Nat.succ_pos h)⟩).toNat)
  rw [finSum_congr hinner]
  exact finSum_shift1 h (fun y => finSum (w + 1) (fun x => (g x y).toNat))

theorem liveCount_shiftBwd {w h : Nat} (g : Grid (w + 1) (h + 1)) :
    liveCount (shiftBwd g) = liveCount g := by
  have h1 := liveCount_shiftFwd (shiftBwd g)
  rw [shiftFwd_shiftBwd] at h1
  exact h1.symm

/-! ### Even 2x2 Margolus block partition & phase-0/1 torus step -/

private def selectCell (a b c d : Bool) (px py : Nat) : Bool :=
  match px, py with
  | 0, 0 => a
  | 1, 0 => b
  | 0, 1 => c
  | _, _ => d

def applyEvenPartition {bx by_ : Nat} (r : Rule)
    (g : Grid (2 * (bx + 1)) (2 * (by_ + 1))) :
    Grid (2 * (bx + 1)) (2 * (by_ + 1)) :=
  fun x y =>
    let x0 := 2 * (x.val / 2)
    let y0 := 2 * (y.val / 2)
    let x0f : Fin (2 * (bx + 1)) := ⟨x0, by omega⟩
    let x1f : Fin (2 * (bx + 1)) := ⟨x0 + 1, by omega⟩
    let y0f : Fin (2 * (by_ + 1)) := ⟨y0, by omega⟩
    let y1f : Fin (2 * (by_ + 1)) := ⟨y0 + 1, by omega⟩
    let code := encodeBlock (g x0f y0f) (g x1f y0f) (g x0f y1f) (g x1f y1f)
    let (a', b', c', d') := decodeBlock (r code)
    selectCell a' b' c' d' (x.val % 2) (y.val % 2)

private theorem block_out_eq {bx by_ : Nat} (r : Rule)
    (g : Grid (2 * (bx + 1)) (2 * (by_ + 1)))
    (xi : Fin (bx + 1)) (yi : Fin (by_ + 1)) :
    let x0f : Fin (2 * (bx + 1)) := ⟨2 * xi.val, by omega⟩
    let x1f : Fin (2 * (bx + 1)) := ⟨2 * xi.val + 1, by omega⟩
    let y0f : Fin (2 * (by_ + 1)) := ⟨2 * yi.val, by omega⟩
    let y1f : Fin (2 * (by_ + 1)) := ⟨2 * yi.val + 1, by omega⟩
    let g' := applyEvenPartition r g
    encodeBlock (g' x0f y0f) (g' x1f y0f) (g' x0f y1f) (g' x1f y1f) =
      r (encodeBlock (g x0f y0f) (g x1f y0f) (g x0f y1f) (g x1f y1f)) := by
  dsimp only [applyEvenPartition]
  have hx0 : 2 * ((2 * xi.val) / 2) = 2 * xi.val := by omega
  have hx1 : 2 * ((2 * xi.val + 1) / 2) = 2 * xi.val := by omega
  have hy0 : 2 * ((2 * yi.val) / 2) = 2 * yi.val := by omega
  have hy1 : 2 * ((2 * yi.val + 1) / 2) = 2 * yi.val := by omega
  have mx0 : (2 * xi.val) % 2 = 0 := by omega
  have mx1 : (2 * xi.val + 1) % 2 = 1 := by omega
  have my0 : (2 * yi.val) % 2 = 0 := by omega
  have my1 : (2 * yi.val + 1) % 2 = 1 := by omega
  simp only [hx0, hx1, hy0, hy1, mx0, mx1, my0, my1, selectCell]
  exact encode_decode _

theorem applyEvenPartition_inv {bx by_ : Nat} {inv r : Rule} (hinv : IsLeftInverse inv r)
    (g : Grid (2 * (bx + 1)) (2 * (by_ + 1))) :
    applyEvenPartition inv (applyEvenPartition r g) = g := by
  funext x y
  let xi : Fin (bx + 1) := ⟨x.val / 2, by omega⟩
  let yi : Fin (by_ + 1) := ⟨y.val / 2, by omega⟩
  have hblk := block_out_eq r g xi yi
  let g1 := applyEvenPartition r g
  change applyEvenPartition inv g1 x y = g x y
  dsimp only [applyEvenPartition]
  rw [show encodeBlock
      (g1 ⟨2 * (x.val / 2), by omega⟩ ⟨2 * (y.val / 2), by omega⟩)
      (g1 ⟨2 * (x.val / 2) + 1, by omega⟩ ⟨2 * (y.val / 2), by omega⟩)
      (g1 ⟨2 * (x.val / 2), by omega⟩ ⟨2 * (y.val / 2) + 1, by omega⟩)
      (g1 ⟨2 * (x.val / 2) + 1, by omega⟩ ⟨2 * (y.val / 2) + 1, by omega⟩) =
    r (encodeBlock
      (g ⟨2 * (x.val / 2), by omega⟩ ⟨2 * (y.val / 2), by omega⟩)
      (g ⟨2 * (x.val / 2) + 1, by omega⟩ ⟨2 * (y.val / 2), by omega⟩)
      (g ⟨2 * (x.val / 2), by omega⟩ ⟨2 * (y.val / 2) + 1, by omega⟩)
      (g ⟨2 * (x.val / 2) + 1, by omega⟩ ⟨2 * (y.val / 2) + 1, by omega⟩)) from hblk]
  rw [hinv _, decode_encode]
  rcases Nat.mod_two_eq_zero_or_one x.val with hxm | hxm <;>
  rcases Nat.mod_two_eq_zero_or_one y.val with hym | hym <;>
  · rw [hxm, hym]
    dsimp [selectCell]
    exact congr (congrArg g (Fin.ext (by dsimp; omega))) (Fin.ext (by dsimp; omega))

theorem applyEvenPartition_liveCount {bx by_ : Nat} {r : Rule} (hp : PreservesPopcount r)
    (g : Grid (2 * (bx + 1)) (2 * (by_ + 1))) :
    liveCount (applyEvenPartition r g) = liveCount g := by
  have decompose : ∀ h : Grid (2 * (bx + 1)) (2 * (by_ + 1)),
      liveCount h =
        finSum (by_ + 1) (fun yi =>
          finSum (bx + 1) (fun xi =>
            let a := h ⟨2 * xi.val, by omega⟩ ⟨2 * yi.val, by omega⟩
            let b := h ⟨2 * xi.val + 1, by omega⟩ ⟨2 * yi.val, by omega⟩
            let c := h ⟨2 * xi.val, by omega⟩ ⟨2 * yi.val + 1, by omega⟩
            let d := h ⟨2 * xi.val + 1, by omega⟩ ⟨2 * yi.val + 1, by omega⟩
            popcount4 (encodeBlock a b c d))) := by
    intro h
    unfold liveCount
    rw [finSum_double (by_ + 1)]
    apply finSum_congr
    intro yi
    rw [← finSum_add (2 * (bx + 1))]
    rw [finSum_double (bx + 1)]
    apply finSum_congr
    intro xi
    simp only [popcount4_encode]
    omega
  rw [decompose (applyEvenPartition r g), decompose g]
  apply finSum_congr
  intro yi
  apply finSum_congr
  intro xi
  dsimp only
  rw [block_out_eq r g xi yi]
  exact hp _

def applyPartition {bx by_ : Nat} (phase : Bool) (r : Rule)
    (g : Grid (2 * (bx + 1)) (2 * (by_ + 1))) :
    Grid (2 * (bx + 1)) (2 * (by_ + 1)) :=
  match phase with
  | false => applyEvenPartition r g
  | true  => shiftBwd (applyEvenPartition r (shiftFwd g))

theorem applyPartition_inv {bx by_ : Nat} (phase : Bool) {inv r : Rule}
    (hinv : IsLeftInverse inv r) (g : Grid (2 * (bx + 1)) (2 * (by_ + 1))) :
    applyPartition phase inv (applyPartition phase r g) = g := by
  cases phase
  · exact applyEvenPartition_inv hinv g
  · dsimp [applyPartition]
    rw [shiftFwd_shiftBwd, applyEvenPartition_inv hinv, shiftBwd_shiftFwd]

theorem applyPartition_liveCount {bx by_ : Nat} (phase : Bool) {r : Rule}
    (hp : PreservesPopcount r) (g : Grid (2 * (bx + 1)) (2 * (by_ + 1))) :
    liveCount (applyPartition phase r g) = liveCount g := by
  cases phase
  · exact applyEvenPartition_liveCount hp g
  · dsimp [applyPartition]
    rw [liveCount_shiftBwd, applyEvenPartition_liveCount hp, liveCount_shiftFwd]

/-! ### Column sums under the even partition (ADR-003 item 2) -/

theorem leftColumnSum_encode (a b c d : Bool) :
    leftColumnSum (encodeBlock a b c d) = a.toNat + c.toNat := by
  simp [leftColumnSum, decode_encode]

theorem rightColumnSum_encode (a b c d : Bool) :
    rightColumnSum (encodeBlock a b c d) = b.toNat + d.toNat := by
  simp [rightColumnSum, decode_encode]

-- The number of particles in column `x` of the whole lattice.
def colSum {W H : Nat} (g : Grid W H) (x : Fin W) : Nat :=
  finSum H (fun y => (g x y).toNat)

-- The other column of the 2x2 block of the even partition that contains column `x`.
def blockPartner {bx : Nat} (x : Fin (2 * (bx + 1))) : Fin (2 * (bx + 1)) :=
  ⟨if x.val % 2 = 0 then x.val + 1 else x.val - 1, by split <;> omega⟩

-- Lemma A: a rule that swaps the column sums of every block moves every column sum of the
-- whole lattice to the other column of its block, for every state.
theorem applyEvenPartition_colSum {bx by_ : Nat} {r : Rule}
    (hr : ∀ c : BlockCode, leftColumnSum (r c) = rightColumnSum c ∧
      rightColumnSum (r c) = leftColumnSum c)
    (g : Grid (2 * (bx + 1)) (2 * (by_ + 1))) (x : Fin (2 * (bx + 1))) :
    colSum (applyEvenPartition r g) x = colSum g (blockPartner x) := by
  unfold colSum
  rw [finSum_double (by_ + 1), finSum_double (by_ + 1)]
  apply finSum_congr
  intro yi
  let xi : Fin (bx + 1) := ⟨x.val / 2, by omega⟩
  have hblk := block_out_eq r g xi yi
  dsimp only at hblk
  rcases Nat.mod_two_eq_zero_or_one x.val with hx | hx
  · have hl := congrArg leftColumnSum hblk
    rw [leftColumnSum_encode, (hr _).1, rightColumnSum_encode] at hl
    have e0 : x = ⟨2 * xi.val, by omega⟩ := Fin.ext (by dsimp [xi]; omega)
    have e1 : blockPartner x = ⟨2 * xi.val + 1, by omega⟩ :=
      Fin.ext (by dsimp [blockPartner, xi]; simp [hx]; omega)
    rw [e1]
    rw [← e0] at hl
    exact hl
  · have hl := congrArg rightColumnSum hblk
    rw [rightColumnSum_encode, (hr _).2, leftColumnSum_encode] at hl
    have e0 : x = ⟨2 * xi.val + 1, by omega⟩ := Fin.ext (by dsimp [xi]; omega)
    have e1 : blockPartner x = ⟨2 * xi.val, by omega⟩ :=
      Fin.ext (by dsimp [blockPartner, xi]; simp [hx]; omega)
    rw [e1]
    rw [← e0] at hl
    exact hl

theorem colSum_shiftFwd {w h : Nat} (g : Grid (w + 1) (h + 1)) (x : Fin (w + 1)) :
    colSum (shiftFwd g) x = colSum g ⟨(x.val + 1) % (w + 1), Nat.mod_lt _ (Nat.succ_pos w)⟩ := by
  unfold colSum shiftFwd
  exact finSum_shift1 h (fun y => (g ⟨(x.val + 1) % (w + 1), Nat.mod_lt _ (Nat.succ_pos w)⟩ y).toNat)

theorem colSum_shiftBwd {w h : Nat} (g : Grid (w + 1) (h + 1)) (x : Fin (w + 1)) :
    colSum (shiftBwd g) x = colSum g ⟨(x.val + w) % (w + 1), Nat.mod_lt _ (Nat.succ_pos w)⟩ := by
  have h1 := colSum_shiftFwd (shiftBwd g) ⟨(x.val + w) % (w + 1), Nat.mod_lt _ (Nat.succ_pos w)⟩
  rw [shiftFwd_shiftBwd] at h1
  have hx : (((x.val + w) % (w + 1)) + 1) % (w + 1) = x.val := mod_add_cancel_right x.val w x.isLt
  have e : (⟨(((x.val + w) % (w + 1)) + 1) % (w + 1), Nat.mod_lt _ (Nat.succ_pos w)⟩ : Fin (w + 1)) = x :=
    Fin.ext hx
  rw [e] at h1
  exact h1.symm

-- Lemma B: on the odd partition the column sum moves to the other column of its shifted block.
theorem applyPartition_true_colSum {bx by_ : Nat} {r : Rule}
    (hr : ∀ c : BlockCode, leftColumnSum (r c) = rightColumnSum c ∧
      rightColumnSum (r c) = leftColumnSum c)
    (g : Grid (2 * (bx + 1)) (2 * (by_ + 1))) (x : Fin (2 * (bx + 1))) :
    colSum (applyPartition true r g) x =
      colSum g ⟨((blockPartner (⟨(x.val + (2 * bx + 1)) % (2 * (bx + 1)), Nat.mod_lt _ (by omega)⟩ :
          Fin (2 * (bx + 1)))).val + 1) % (2 * (bx + 1)), Nat.mod_lt _ (by omega)⟩ := by
  dsimp only [applyPartition]
  rw [colSum_shiftBwd, applyEvenPartition_colSum hr, colSum_shiftFwd]
  rfl

-- Where the odd partition takes column `x`'s sum from (Lemma B as a map on columns).
def oddPartner {bx : Nat} (x : Fin (2 * (bx + 1))) : Fin (2 * (bx + 1)) :=
  ⟨((blockPartner (⟨(x.val + (2 * bx + 1)) % (2 * (bx + 1)), Nat.mod_lt _ (by omega)⟩ :
      Fin (2 * (bx + 1)))).val + 1) % (2 * (bx + 1)), Nat.mod_lt _ (by omega)⟩

private theorem pred_mod_val (bx : Nat) (x : Nat) (hx : x < 2 * (bx + 1)) :
    (x + (2 * bx + 1)) % (2 * (bx + 1)) = if x = 0 then 2 * bx + 1 else x - 1 := by
  split
  · rename_i h0; rw [h0, Nat.zero_add]; exact Nat.mod_eq_of_lt (by omega)
  · have hge : 2 * (bx + 1) ≤ x + (2 * bx + 1) := by omega
    rw [Nat.mod_eq_sub_mod hge, Nat.mod_eq_of_lt (by omega)]
    omega

private theorem bp_val {bx : Nat} (y : Fin (2 * (bx + 1))) :
    (blockPartner y).val = if y.val % 2 = 0 then y.val + 1 else y.val - 1 := rfl

-- One phase-0 step then one phase-1 step, as a map on columns: even columns take the sum from
-- two columns to the left, odd columns from two columns to the right (two counter-propagating
-- streams, ADR-003 item 2).
theorem blockPartner_oddPartner_val {bx : Nat} (x : Fin (2 * (bx + 1))) :
    (blockPartner (oddPartner x)).val =
      if x.val % 2 = 0 then (x.val + 2 * bx) % (2 * (bx + 1)) else (x.val + 2) % (2 * (bx + 1)) := by
  rw [bp_val]
  have ho : (oddPartner x).val =
      ((if (x.val + (2 * bx + 1)) % (2 * (bx + 1)) % 2 = 0
        then (x.val + (2 * bx + 1)) % (2 * (bx + 1)) + 1
        else (x.val + (2 * bx + 1)) % (2 * (bx + 1)) - 1) + 1) % (2 * (bx + 1)) := rfl
  have hp := pred_mod_val bx x.val x.isLt
  rw [ho]
  clear ho
  generalize hpg : (x.val + (2 * bx + 1)) % (2 * (bx + 1)) = pv at hp
  have hpv : pv = if x.val = 0 then 2 * bx + 1 else x.val - 1 := by rw [← hp]
  subst hpv
  generalize hq : (if (if x.val = 0 then 2 * bx + 1 else x.val - 1) % 2 = 0
      then (if x.val = 0 then 2 * bx + 1 else x.val - 1) + 1
      else (if x.val = 0 then 2 * bx + 1 else x.val - 1) - 1) = qv
  have hqv : qv = if x.val % 2 = 0 then (if x.val = 0 then 2 * bx else x.val - 2) else x.val := by
    rw [← hq]; split <;> split <;> split <;> omega
  subst hqv
  generalize hog : ((if x.val % 2 = 0 then (if x.val = 0 then 2 * bx else x.val - 2) else x.val) + 1)
      % (2 * (bx + 1)) = ov
  have hov : ov = if x.val % 2 = 0 then (if x.val = 0 then 2 * bx + 1 else x.val - 1)
      else (if x.val + 1 = 2 * (bx + 1) then 0 else x.val + 1) := by
    rw [← hog]
    rcases Nat.mod_two_eq_zero_or_one x.val with hx | hx
    · rw [ite_eq_left hx, ite_eq_left hx]
      by_cases h0 : x.val = 0
      · rw [ite_eq_left h0, ite_eq_left h0]; apply Nat.mod_eq_of_lt; omega
      · rw [ite_eq_right h0, ite_eq_right h0, Nat.mod_eq_of_lt (show x.val - 2 + 1 < 2 * (bx + 1) by omega)]; omega
    · rw [ite_eq_right (by omega), ite_eq_right (by omega)]
      by_cases hl : x.val + 1 = 2 * (bx + 1)
      · rw [ite_eq_left hl, hl]; exact Nat.mod_self _
      · rw [ite_eq_right hl]; apply Nat.mod_eq_of_lt; omega
  subst hov
  generalize hr : (if x.val % 2 = 0 then (x.val + 2 * bx) % (2 * (bx + 1))
      else (x.val + 2) % (2 * (bx + 1))) = rv
  have hrv : rv = if x.val % 2 = 0 then (if x.val = 0 then 2 * bx else x.val - 2)
      else (if x.val + 1 = 2 * (bx + 1) then 1 else x.val + 2) := by
    rw [← hr]
    rcases Nat.mod_two_eq_zero_or_one x.val with hx | hx
    · rw [ite_eq_left hx, ite_eq_left hx]
      by_cases h0 : x.val = 0
      · rw [ite_eq_left h0, h0, Nat.zero_add]; apply Nat.mod_eq_of_lt; omega
      · rw [ite_eq_right h0]
        have hge : 2 * (bx + 1) ≤ x.val + 2 * bx := by omega
        rw [Nat.mod_eq_sub_mod hge, Nat.mod_eq_of_lt (by omega)]
        omega
    · rw [ite_eq_right (by omega), ite_eq_right (by omega)]
      by_cases hl : x.val + 1 = 2 * (bx + 1)
      · rw [ite_eq_left hl]
        have hge : 2 * (bx + 1) ≤ x.val + 2 := by omega
        rw [Nat.mod_eq_sub_mod hge, Nat.mod_eq_of_lt (by omega)]
        omega
      · rw [ite_eq_right hl]; apply Nat.mod_eq_of_lt; omega
  subst hrv
  rcases Nat.mod_two_eq_zero_or_one x.val with hx | hx
  · by_cases h0 : x.val = 0
    · simp only [h0, ite_true]
      all_goals (try split)
      all_goals omega
    · simp only [hx, h0, ite_true, ite_false]
      all_goals (try split)
      all_goals omega
  · have hx' : ¬ x.val % 2 = 0 := by omega
    by_cases hl : x.val + 1 = 2 * (bx + 1)
    · simp only [hx', hl, ite_true, ite_false]
      all_goals (try split)
      all_goals omega
    · simp only [hx', hl, ite_false]
      all_goals (try split)
      all_goals omega

/-! ### Row sums under the even partition (ADR-003 item 2) -/

theorem topRowSum_encode (a b c d : Bool) :
    topRowSum (encodeBlock a b c d) = a.toNat + b.toNat := by
  simp [topRowSum, decode_encode]

theorem bottomRowSum_encode (a b c d : Bool) :
    bottomRowSum (encodeBlock a b c d) = c.toNat + d.toNat := by
  simp [bottomRowSum, decode_encode]

-- The number of particles in row `y` of the whole lattice.
def rowSum {W H : Nat} (g : Grid W H) (y : Fin H) : Nat :=
  finSum W (fun x => (g x y).toNat)

theorem applyEvenPartition_rowSum {bx by_ : Nat} {r : Rule}
    (hr : ∀ c : BlockCode, topRowSum (r c) = bottomRowSum c ∧
      bottomRowSum (r c) = topRowSum c)
    (g : Grid (2 * (bx + 1)) (2 * (by_ + 1))) (y : Fin (2 * (by_ + 1))) :
    rowSum (applyEvenPartition r g) y = rowSum g (blockPartner y) := by
  unfold rowSum
  rw [finSum_double (bx + 1), finSum_double (bx + 1)]
  apply finSum_congr
  intro xi
  let yi : Fin (by_ + 1) := ⟨y.val / 2, by omega⟩
  have hblk := block_out_eq r g xi yi
  dsimp only at hblk
  rcases Nat.mod_two_eq_zero_or_one y.val with hy | hy
  · have hl := congrArg topRowSum hblk
    rw [topRowSum_encode, (hr _).1, bottomRowSum_encode] at hl
    have e0 : y = ⟨2 * yi.val, by omega⟩ := Fin.ext (by dsimp [yi]; omega)
    have e1 : blockPartner y = ⟨2 * yi.val + 1, by omega⟩ :=
      Fin.ext (by dsimp [blockPartner, yi]; simp [hy]; omega)
    rw [e1]
    rw [← e0] at hl
    exact hl
  · have hl := congrArg bottomRowSum hblk
    rw [bottomRowSum_encode, (hr _).2, topRowSum_encode] at hl
    have e0 : y = ⟨2 * yi.val + 1, by omega⟩ := Fin.ext (by dsimp [yi]; omega)
    have e1 : blockPartner y = ⟨2 * yi.val, by omega⟩ :=
      Fin.ext (by dsimp [blockPartner, yi]; simp [hy]; omega)
    rw [e1]
    rw [← e0] at hl
    exact hl

theorem rowSum_shiftFwd {w h : Nat} (g : Grid (w + 1) (h + 1)) (y : Fin (h + 1)) :
    rowSum (shiftFwd g) y = rowSum g ⟨(y.val + 1) % (h + 1), Nat.mod_lt _ (Nat.succ_pos h)⟩ := by
  unfold rowSum shiftFwd
  exact finSum_shift1 w (fun x => (g x ⟨(y.val + 1) % (h + 1), Nat.mod_lt _ (Nat.succ_pos h)⟩).toNat)

theorem rowSum_shiftBwd {w h : Nat} (g : Grid (w + 1) (h + 1)) (y : Fin (h + 1)) :
    rowSum (shiftBwd g) y = rowSum g ⟨(y.val + h) % (h + 1), Nat.mod_lt _ (Nat.succ_pos h)⟩ := by
  have h1 := rowSum_shiftFwd (shiftBwd g) ⟨(y.val + h) % (h + 1), Nat.mod_lt _ (Nat.succ_pos h)⟩
  rw [shiftFwd_shiftBwd] at h1
  have hy : (((y.val + h) % (h + 1)) + 1) % (h + 1) = y.val := mod_add_cancel_right y.val h y.isLt
  have e : (⟨(((y.val + h) % (h + 1)) + 1) % (h + 1), Nat.mod_lt _ (Nat.succ_pos h)⟩ : Fin (h + 1)) = y :=
    Fin.ext hy
  rw [e] at h1
  exact h1.symm

theorem applyPartition_true_rowSum {bx by_ : Nat} {r : Rule}
    (hr : ∀ c : BlockCode, topRowSum (r c) = bottomRowSum c ∧
      bottomRowSum (r c) = topRowSum c)
    (g : Grid (2 * (bx + 1)) (2 * (by_ + 1))) (y : Fin (2 * (by_ + 1))) :
    rowSum (applyPartition true r g) y = rowSum g (oddPartner y) := by
  dsimp only [applyPartition]
  rw [rowSum_shiftBwd, applyEvenPartition_rowSum hr, rowSum_shiftFwd]
  rfl

/-! ### Automaton State, Single-Step, and N-Step Universality Theorems -/

structure State (bx by_ : Nat) where
  grid : Grid (2 * (bx + 1)) (2 * (by_ + 1))
  nextPhase : Bool
  stepCount : Int

def stepForward {bx by_ : Nat} (r : Rule) (s : State bx by_) : State bx by_ :=
  { grid := applyPartition s.nextPhase r s.grid
    nextPhase := !s.nextPhase
    stepCount := s.stepCount + 1 }

def stepBackward {bx by_ : Nat} (inv : Rule) (s : State bx by_) : State bx by_ :=
  let prevPhase := !s.nextPhase
  { grid := applyPartition prevPhase inv s.grid
    nextPhase := prevPhase
    stepCount := s.stepCount - 1 }

def stepForwardN {bx by_ : Nat} (r : Rule) : Nat → State bx by_ → State bx by_
  | 0, s => s
  | n + 1, s => stepForwardN r n (stepForward r s)

def stepBackwardN {bx by_ : Nat} (inv : Rule) : Nat → State bx by_ → State bx by_
  | 0, s => s
  | n + 1, s => stepBackwardN inv n (stepBackward inv s)

private theorem stepForwardN_comm {bx by_ : Nat} (r : Rule) (n : Nat) (s : State bx by_) :
    stepForwardN r n (stepForward r s) = stepForward r (stepForwardN r n s) := by
  induction n generalizing s with
  | zero => rfl
  | succ n ih => exact ih (stepForward r s)

private theorem stepBackwardN_comm {bx by_ : Nat} (inv : Rule) (n : Nat) (s : State bx by_) :
    stepBackwardN inv n (stepBackward inv s) = stepBackward inv (stepBackwardN inv n s) := by
  induction n generalizing s with
  | zero => rfl
  | succ n ih => exact ih (stepBackward inv s)

theorem stepBackward_stepForward {bx by_ : Nat} {inv r : Rule}
    (hinv : IsLeftInverse inv r) (s : State bx by_) :
    stepBackward inv (stepForward r s) = s := by
  rcases s with ⟨g, p, sc⟩
  simp only [stepBackward, stepForward, Bool.not_not]
  congr 1
  · exact applyPartition_inv p hinv g
  · omega

theorem stepForward_stepBackward {bx by_ : Nat} {inv r : Rule}
    (hinv : IsRightInverse r inv) (s : State bx by_) :
    stepForward r (stepBackward inv s) = s := by
  rcases s with ⟨g, p, sc⟩
  simp only [stepForward, stepBackward, Bool.not_not]
  congr 1
  · exact applyPartition_inv (!p) hinv g
  · omega

theorem stepBackwardN_stepForwardN {bx by_ : Nat} {inv r : Rule}
    (hinv : IsLeftInverse inv r) (n : Nat) (s : State bx by_) :
    stepBackwardN inv n (stepForwardN r n s) = s := by
  induction n generalizing s with
  | zero => rfl
  | succ n ih =>
    simp only [stepForwardN, stepBackwardN]
    rw [stepForwardN_comm, stepBackward_stepForward hinv]
    exact ih s

theorem stepForwardN_stepBackwardN {bx by_ : Nat} {inv r : Rule}
    (hinv : IsRightInverse r inv) (n : Nat) (s : State bx by_) :
    stepForwardN r n (stepBackwardN inv n s) = s := by
  induction n generalizing s with
  | zero => rfl
  | succ n ih =>
    simp only [stepForwardN, stepBackwardN]
    rw [stepBackwardN_comm, stepForward_stepBackward hinv]
    exact ih s

/-! ### Column sums travel as two counter-propagating streams (ADR-003 items 2 and 5) -/

-- A rule that swaps the two column sums of every block.
def SwapsColumnPairSums (r : Rule) : Prop :=
  ∀ c : BlockCode, leftColumnSum (r c) = rightColumnSum c ∧ rightColumnSum (r c) = leftColumnSum c

-- Two steps from phase 0, as a map on lines (columns, or rows): where a line sum comes from.
def twoStepPartner {bx : Nat} (x : Fin (2 * (bx + 1))) : Fin (2 * (bx + 1)) :=
  blockPartner (oddPartner x)

def twoStepPartnerIter {bx : Nat} : Nat → Fin (2 * (bx + 1)) → Fin (2 * (bx + 1))
  | 0, x => x
  | k + 1, x => twoStepPartner (twoStepPartnerIter k x)

theorem stepForward_stepForward_colSum {bx by_ : Nat} {r : Rule} (hr : SwapsColumnPairSums r)
    (s : State bx by_) (hs : s.nextPhase = false) (x : Fin (2 * (bx + 1))) :
    colSum (stepForward r (stepForward r s)).grid x = colSum s.grid (twoStepPartner x) := by
  rcases s with ⟨g, p, sc⟩
  dsimp only at hs
  subst hs
  simp only [stepForward, Bool.not_false]
  rw [applyPartition_true_colSum hr]
  exact applyEvenPartition_colSum hr g _

theorem twoStepPartnerIter_val {bx : Nat} (k : Nat) (x : Fin (2 * (bx + 1))) :
    (twoStepPartnerIter k x).val =
      if x.val % 2 = 0 then (x.val + k * (2 * bx)) % (2 * (bx + 1))
      else (x.val + k * 2) % (2 * (bx + 1)) := by
  induction k with
  | zero =>
    simp only [twoStepPartnerIter, Nat.zero_mul, Nat.add_zero, Nat.mod_eq_of_lt x.isLt]
    split <;> rfl
  | succ k ih =>
    show (blockPartner (oddPartner (twoStepPartnerIter k x))).val = _
    rw [blockPartner_oddPartner_val, ih]
    have hdvd : 2 ∣ 2 * (bx + 1) := ⟨bx + 1, rfl⟩
    rcases Nat.mod_two_eq_zero_or_one x.val with hx | hx
    · have hk : k * (2 * bx) = 2 * (k * bx) := Nat.mul_left_comm _ _ _
      have hpar : (x.val + k * (2 * bx)) % (2 * (bx + 1)) % 2 = 0 := by
        rw [Nat.mod_mod_of_dvd _ hdvd, hk]; omega
      rw [ite_eq_left hx, ite_eq_left hpar, ite_eq_left hx, Nat.mod_add_mod]
      congr 1
      rw [Nat.add_mul, Nat.one_mul]
      omega
    · have hpar : (x.val + k * 2) % (2 * (bx + 1)) % 2 = 1 := by
        rw [Nat.mod_mod_of_dvd _ hdvd]; omega
      have hx0 : ¬ x.val % 2 = 0 := by omega
      have hp0 : ¬ (x.val + k * 2) % (2 * (bx + 1)) % 2 = 0 := by omega
      rw [ite_eq_right hx0, ite_eq_right hp0, ite_eq_right hx0, Nat.mod_add_mod]
      congr 1
      rw [Nat.add_mul, Nat.one_mul]
      omega

theorem twoStepPartnerIter_period {bx : Nat} (x : Fin (2 * (bx + 1))) :
    twoStepPartnerIter (bx + 1) x = x := by
  apply Fin.ext
  rw [twoStepPartnerIter_val]
  have hm : (bx + 1) * (2 * bx) = bx * (2 * (bx + 1)) := by
    rw [Nat.mul_comm (bx + 1), Nat.mul_assoc, Nat.mul_left_comm]
  split
  · rw [hm, Nat.mul_comm bx, Nat.add_mul_mod_self_left, Nat.mod_eq_of_lt x.isLt]
  · rw [show (bx + 1) * 2 = 2 * (bx + 1) by rw [Nat.mul_comm], Nat.add_mod_right,
      Nat.mod_eq_of_lt x.isLt]

theorem stepForwardN_double_colSum {bx by_ : Nat} {r : Rule} (hr : SwapsColumnPairSums r)
    (k : Nat) (s : State bx by_) (hs : s.nextPhase = false) (x : Fin (2 * (bx + 1))) :
    colSum (stepForwardN r (2 * k) s).grid x = colSum s.grid (twoStepPartnerIter k x) := by
  induction k generalizing s with
  | zero => rfl
  | succ k ih =>
    have h2 : 2 * (k + 1) = 2 * k + 1 + 1 := by omega
    rw [h2]
    show colSum (stepForwardN r (2 * k) (stepForward r (stepForward r s))).grid x = _
    have hs2 : (stepForward r (stepForward r s)).nextPhase = false := by
      simp [stepForward, hs]
    rw [ih _ hs2, stepForward_stepForward_colSum hr s hs]
    rfl

-- The theorem behind the torus tone: from phase 0, every column sum of the whole lattice
-- returns to its column after as many steps as the torus is wide, for every state of every
-- even torus, under any rule that swaps the column sums of every block (such as `hppGasRule`).
theorem stepForwardN_width_colSum {bx by_ : Nat} {r : Rule} (hr : SwapsColumnPairSums r)
    (s : State bx by_) (hs : s.nextPhase = false) (x : Fin (2 * (bx + 1))) :
    colSum (stepForwardN r (2 * (bx + 1)) s).grid x = colSum s.grid x := by
  rw [stepForwardN_double_colSum hr (bx + 1) s hs, twoStepPartnerIter_period]

theorem hppGasRule_column_period {bx by_ : Nat}
    (s : State bx by_) (hs : s.nextPhase = false) (x : Fin (2 * (bx + 1))) :
    colSum (stepForwardN hppGasRule (2 * (bx + 1)) s).grid x = colSum s.grid x :=
  stepForwardN_width_colSum hppGasRule_swapsColumnPairSums s hs x

-- A rule that swaps the two row sums of every block.
def SwapsRowPairSums (r : Rule) : Prop :=
  ∀ c : BlockCode, topRowSum (r c) = bottomRowSum c ∧ bottomRowSum (r c) = topRowSum c

theorem stepForward_stepForward_rowSum {bx by_ : Nat} {r : Rule} (hr : SwapsRowPairSums r)
    (s : State bx by_) (hs : s.nextPhase = false) (y : Fin (2 * (by_ + 1))) :
    rowSum (stepForward r (stepForward r s)).grid y = rowSum s.grid (twoStepPartner y) := by
  rcases s with ⟨g, p, sc⟩
  dsimp only at hs
  subst hs
  simp only [stepForward, Bool.not_false]
  rw [applyPartition_true_rowSum hr]
  exact applyEvenPartition_rowSum hr g _

theorem stepForwardN_double_rowSum {bx by_ : Nat} {r : Rule} (hr : SwapsRowPairSums r)
    (k : Nat) (s : State bx by_) (hs : s.nextPhase = false) (y : Fin (2 * (by_ + 1))) :
    rowSum (stepForwardN r (2 * k) s).grid y = rowSum s.grid (twoStepPartnerIter k y) := by
  induction k generalizing s with
  | zero => rfl
  | succ k ih =>
    have h2 : 2 * (k + 1) = 2 * k + 1 + 1 := by omega
    rw [h2]
    show rowSum (stepForwardN r (2 * k) (stepForward r (stepForward r s))).grid y = _
    have hs2 : (stepForward r (stepForward r s)).nextPhase = false := by
      simp [stepForward, hs]
    rw [ih _ hs2, stepForward_stepForward_rowSum hr s hs]
    rfl

-- The same for rows: every row sum returns to its row after as many steps as the torus is high.
theorem stepForwardN_height_rowSum {bx by_ : Nat} {r : Rule} (hr : SwapsRowPairSums r)
    (s : State bx by_) (hs : s.nextPhase = false) (y : Fin (2 * (by_ + 1))) :
    rowSum (stepForwardN r (2 * (by_ + 1)) s).grid y = rowSum s.grid y := by
  rw [stepForwardN_double_rowSum hr (by_ + 1) s hs, twoStepPartnerIter_period]

theorem hppGasRule_row_period {bx by_ : Nat}
    (s : State bx by_) (hs : s.nextPhase = false) (y : Fin (2 * (by_ + 1))) :
    rowSum (stepForwardN hppGasRule (2 * (by_ + 1)) s).grid y = rowSum s.grid y :=
  stepForwardN_height_rowSum hppGasRule_swapsRowPairSums s hs y

theorem stepForward_preserves_liveCount {bx by_ : Nat} {r : Rule}
    (hp : PreservesPopcount r) (s : State bx by_) :
    liveCount (stepForward r s).grid = liveCount s.grid :=
  applyPartition_liveCount s.nextPhase hp s.grid

theorem stepForwardN_preserves_liveCount {bx by_ : Nat} {r : Rule}
    (hp : PreservesPopcount r) (n : Nat) (s : State bx by_) :
    liveCount (stepForwardN r n s).grid = liveCount s.grid := by
  induction n generalizing s with
  | zero => rfl
  | succ n ih =>
    simp only [stepForwardN]
    rw [ih (stepForward r s), stepForward_preserves_liveCount hp s]

theorem stepBackward_preserves_liveCount {bx by_ : Nat} {inv r : Rule}
    (hr : IsRightInverse r inv) (hp : PreservesPopcount r) (s : State bx by_) :
    liveCount (stepBackward inv s).grid = liveCount s.grid :=
  applyPartition_liveCount (!s.nextPhase) (invertRule_preservesPopcount r inv hr hp) s.grid

theorem stepBackwardN_preserves_liveCount {bx by_ : Nat} {inv r : Rule}
    (hr : IsRightInverse r inv) (hp : PreservesPopcount r) (n : Nat) (s : State bx by_) :
    liveCount (stepBackwardN inv n s).grid = liveCount s.grid := by
  induction n generalizing s with
  | zero => rfl
  | succ n ih =>
    simp only [stepBackwardN]
    rw [ih (stepBackward inv s), stepBackward_preserves_liveCount hr hp s]

/-! ### Exact equivalence between `Grid` and flat `Array Bool` (row-major `y * W + x`) -/

def gridOfArray {W H : Nat} (arr : Array Bool) : Grid W H :=
  fun x y =>
    let idx := y.val * W + x.val
    if h : idx < arr.size then arr[idx]'h else false

def arrayOfGrid {W H : Nat} (g : Grid W H) : Array Bool :=
  Array.ofFn (n := W * H) fun i =>
    let x := i.val % W
    let y := i.val / W
    if hx : x < W then
      if hy : y < H then
        g ⟨x, hx⟩ ⟨y, hy⟩
      else false
    else false

theorem gridOfArray_arrayOfGrid {W H : Nat} (g : Grid W H) :
    gridOfArray (arrayOfGrid g) = g := by
  funext x y
  dsimp [gridOfArray, arrayOfGrid]
  have hWpos : 0 < W := Nat.lt_of_le_of_lt (Nat.zero_le x.val) x.isLt
  have hlt : y.val * W + x.val < W * H := by
    have hy1 : y.val + 1 ≤ H := y.isLt
    calc y.val * W + x.val < y.val * W + W := Nat.add_lt_add_left x.isLt _
      _ = (y.val + 1) * W := by rw [Nat.succ_mul]
      _ ≤ H * W := Nat.mul_le_mul_right W hy1
      _ = W * H := Nat.mul_comm H W
  simp only [Array.size_ofFn, hlt, dite_true, Array.getElem_ofFn]
  have hxmod : (y.val * W + x.val) % W = x.val := by
    rw [Nat.add_comm, Nat.mul_comm, Nat.add_mul_mod_self_left, Nat.mod_eq_of_lt x.isLt]
  have hydiv : (y.val * W + x.val) / W = y.val := by
    rw [Nat.add_comm, Nat.mul_comm, Nat.add_mul_div_left _ _ hWpos, Nat.div_eq_of_lt x.isLt, Nat.zero_add]
  have hx' : (y.val * W + x.val) % W < W := by rw [hxmod]; exact x.isLt
  have hy' : (y.val * W + x.val) / W < H := by rw [hydiv]; exact y.isLt
  simp only [hx', hy', dite_true]
  congr 1 <;> apply Fin.ext <;> simp [hxmod, hydiv]

/-! ### Odd step counts from phase 0 (the closed form for every number of steps) -/

-- After an even number of steps the phase to be applied next is the one the start state carried.
private theorem stepForwardN_double_nextPhase {bx by_ : Nat} (r : Rule) (k : Nat)
    (s : State bx by_) : (stepForwardN r (2 * k) s).nextPhase = s.nextPhase := by
  induction k generalizing s with
  | zero => rfl
  | succ k ih =>
    show (stepForwardN r (2 * k) (stepForward r (stepForward r s))).nextPhase = s.nextPhase
    rw [ih (stepForward r (stepForward r s))]
    simp only [stepForward, Bool.not_not]

-- The sum of column `x` after 2k + 1 steps from phase 0: the start sum of the column a phase-0
-- step takes from, on stream `k`. With `stepForwardN_double_colSum` and `twoStepPartnerIter_val`
-- this is the closed form for every number of steps: even `x` takes its sum from `x - 2k` or
-- `x + 2k + 1`, odd `x` from `x + 2k` or `x - 2k - 1` (mod the width).
theorem stepForwardN_odd_colSum {bx by_ : Nat} {r : Rule} (hr : SwapsColumnPairSums r)
    (k : Nat) (s : State bx by_) (hs : s.nextPhase = false) (x : Fin (2 * (bx + 1))) :
    colSum (stepForwardN r (2 * k + 1) s).grid x =
      colSum s.grid (twoStepPartnerIter k (blockPartner x)) := by
  have hs2 : (stepForwardN r (2 * k) s).nextPhase = false := by
    rw [stepForwardN_double_nextPhase r k s, hs]
  show colSum (stepForwardN r (Nat.succ (2 * k)) s).grid x = _
  simp only [stepForwardN]
  rw [stepForwardN_comm r (2 * k) s]
  show colSum (applyPartition (stepForwardN r (2 * k) s).nextPhase r
      (stepForwardN r (2 * k) s).grid) x = _
  rw [hs2]
  show colSum (applyEvenPartition r (stepForwardN r (2 * k) s).grid) x = _
  rw [applyEvenPartition_colSum hr, stepForwardN_double_colSum hr k s hs]

theorem stepForwardN_odd_rowSum {bx by_ : Nat} {r : Rule} (hr : SwapsRowPairSums r)
    (k : Nat) (s : State bx by_) (hs : s.nextPhase = false) (y : Fin (2 * (by_ + 1))) :
    rowSum (stepForwardN r (2 * k + 1) s).grid y =
      rowSum s.grid (twoStepPartnerIter k (blockPartner y)) := by
  have hs2 : (stepForwardN r (2 * k) s).nextPhase = false := by
    rw [stepForwardN_double_nextPhase r k s, hs]
  show rowSum (stepForwardN r (Nat.succ (2 * k)) s).grid y = _
  simp only [stepForwardN]
  rw [stepForwardN_comm r (2 * k) s]
  show rowSum (applyPartition (stepForwardN r (2 * k) s).nextPhase r
      (stepForwardN r (2 * k) s).grid) y = _
  rw [hs2]
  show rowSum (applyEvenPartition r (stepForwardN r (2 * k) s).grid) y = _
  rw [applyEvenPartition_rowSum hr, stepForwardN_double_rowSum hr k s hs]

-- The closed form in one statement: after `n` steps from phase 0 the sum of column `x` is the
-- start sum of column `twoStepPartnerIter (n / 2) x` when `n` is even and of
-- `twoStepPartnerIter (n / 2) (blockPartner x)` when `n` is odd.
theorem stepForwardN_colSum {bx by_ : Nat} {r : Rule} (hr : SwapsColumnPairSums r)
    (n : Nat) (s : State bx by_) (hs : s.nextPhase = false) (x : Fin (2 * (bx + 1))) :
    colSum (stepForwardN r n s).grid x =
      colSum s.grid (if n % 2 = 0 then twoStepPartnerIter (n / 2) x
        else twoStepPartnerIter (n / 2) (blockPartner x)) := by
  obtain ⟨k, hk | hk⟩ : ∃ k, n = 2 * k ∨ n = 2 * k + 1 := ⟨n / 2, by omega⟩
  · rw [hk]
    have h0 : 2 * k / 2 = k := by omega
    simp only [Nat.mul_mod_right, h0, ite_true]
    exact stepForwardN_double_colSum hr k s hs x
  · rw [hk]
    have h1 : ¬ (2 * k + 1) % 2 = 0 := by omega
    have h2 : (2 * k + 1) / 2 = k := by omega
    simp only [h1, h2, ite_false]
    exact stepForwardN_odd_colSum hr k s hs x

theorem stepForwardN_rowSum {bx by_ : Nat} {r : Rule} (hr : SwapsRowPairSums r)
    (n : Nat) (s : State bx by_) (hs : s.nextPhase = false) (y : Fin (2 * (by_ + 1))) :
    rowSum (stepForwardN r n s).grid y =
      rowSum s.grid (if n % 2 = 0 then twoStepPartnerIter (n / 2) y
        else twoStepPartnerIter (n / 2) (blockPartner y)) := by
  obtain ⟨k, hk | hk⟩ : ∃ k, n = 2 * k ∨ n = 2 * k + 1 := ⟨n / 2, by omega⟩
  · rw [hk]
    have h0 : 2 * k / 2 = k := by omega
    simp only [Nat.mul_mod_right, h0, ite_true]
    exact stepForwardN_double_rowSum hr k s hs y
  · rw [hk]
    have h1 : ¬ (2 * k + 1) % 2 = 0 := by omega
    have h2 : (2 * k + 1) / 2 = k := by omega
    simp only [h1, h2, ite_false]
    exact stepForwardN_odd_rowSum hr k s hs y

theorem hppGasRule_colSum (bx by_ : Nat) (n : Nat) (s : State bx by_)
    (hs : s.nextPhase = false) (x : Fin (2 * (bx + 1))) :
    colSum (stepForwardN hppGasRule n s).grid x =
      colSum s.grid (if n % 2 = 0 then twoStepPartnerIter (n / 2) x
        else twoStepPartnerIter (n / 2) (blockPartner x)) :=
  stepForwardN_colSum hppGasRule_swapsColumnPairSums n s hs x

theorem hppGasRule_rowSum (bx by_ : Nat) (n : Nat) (s : State bx by_)
    (hs : s.nextPhase = false) (y : Fin (2 * (by_ + 1))) :
    rowSum (stepForwardN hppGasRule n s).grid y =
      rowSum s.grid (if n % 2 = 0 then twoStepPartnerIter (n / 2) y
        else twoStepPartnerIter (n / 2) (blockPartner y)) :=
  stepForwardN_rowSum hppGasRule_swapsRowPairSums n s hs y

/-! ### Starting from phase 1 (Mike, team chat 29 of 2026-12-11) -/

-- The other column of a block's column, taken twice, is the column itself.
theorem blockPartner_blockPartner {bx : Nat} (x : Fin (2 * (bx + 1))) :
    blockPartner (blockPartner x) = x := by
  apply Fin.ext
  simp only [blockPartner]
  rcases Nat.mod_two_eq_zero_or_one x.val with hx | hx
  · have h1 : ¬ (x.val + 1) % 2 = 0 := by omega
    simp only [hx, h1, ite_true, ite_false]
    omega
  · have h0 : ¬ x.val % 2 = 0 := by omega
    have h1 : (x.val - 1) % 2 = 0 := by omega
    simp only [h0, h1, ite_true, ite_false]
    omega

-- One step from phase 1 moves every column sum to the other column of its shifted block.
theorem stepForward_phase1_colSum {bx by_ : Nat} {r : Rule} (hr : SwapsColumnPairSums r)
    (s : State bx by_) (hs : s.nextPhase = true) (x : Fin (2 * (bx + 1))) :
    colSum (stepForward r s).grid x = colSum s.grid (oddPartner x) := by
  rcases s with ⟨g, p, sc⟩
  dsimp only at hs
  subst hs
  exact applyPartition_true_colSum hr g x

theorem stepForward_phase1_rowSum {bx by_ : Nat} {r : Rule} (hr : SwapsRowPairSums r)
    (s : State bx by_) (hs : s.nextPhase = true) (y : Fin (2 * (by_ + 1))) :
    rowSum (stepForward r s).grid y = rowSum s.grid (oddPartner y) := by
  rcases s with ⟨g, p, sc⟩
  dsimp only at hs
  subst hs
  exact applyPartition_true_rowSum hr g y

-- The closed form from phase 1: the first step is a phase-1 step, after which the phase-0 form
-- applies to the remaining `n` steps.
theorem stepForwardN_phase1_colSum {bx by_ : Nat} {r : Rule} (hr : SwapsColumnPairSums r)
    (n : Nat) (s : State bx by_) (hs : s.nextPhase = true) (x : Fin (2 * (bx + 1))) :
    colSum (stepForwardN r (n + 1) s).grid x =
      colSum s.grid (oddPartner (if n % 2 = 0 then twoStepPartnerIter (n / 2) x
        else twoStepPartnerIter (n / 2) (blockPartner x))) := by
  have hs1 : (stepForward r s).nextPhase = false := by simp [stepForward, hs]
  show colSum (stepForwardN r n (stepForward r s)).grid x = _
  rw [stepForwardN_colSum hr n (stepForward r s) hs1 x]
  exact stepForward_phase1_colSum hr s hs _

theorem stepForwardN_phase1_rowSum {bx by_ : Nat} {r : Rule} (hr : SwapsRowPairSums r)
    (n : Nat) (s : State bx by_) (hs : s.nextPhase = true) (y : Fin (2 * (by_ + 1))) :
    rowSum (stepForwardN r (n + 1) s).grid y =
      rowSum s.grid (oddPartner (if n % 2 = 0 then twoStepPartnerIter (n / 2) y
        else twoStepPartnerIter (n / 2) (blockPartner y))) := by
  have hs1 : (stepForward r s).nextPhase = false := by simp [stepForward, hs]
  show rowSum (stepForwardN r n (stepForward r s)).grid y = _
  rw [stepForwardN_rowSum hr n (stepForward r s) hs1 y]
  exact stepForward_phase1_rowSum hr s hs _

-- After `2 * bx + 1` steps from phase 0 a line takes its sum from `twoStepPartnerIter bx` of its
-- block partner; one more phase-1 step before them closes the circle.
private theorem oddPartner_twoStepPartnerIter_blockPartner {bx : Nat} (x : Fin (2 * (bx + 1))) :
    oddPartner (twoStepPartnerIter bx (blockPartner x)) = x := by
  have hp : twoStepPartnerIter (bx + 1) (blockPartner x) = blockPartner x :=
    twoStepPartnerIter_period (blockPartner x)
  have h2 : blockPartner (oddPartner (twoStepPartnerIter bx (blockPartner x))) =
      blockPartner x := hp
  have h3 := congrArg blockPartner h2
  rwa [blockPartner_blockPartner, blockPartner_blockPartner] at h3

-- From phase 1, too, every column sum returns to its column after as many steps as the torus
-- is wide, for every state of every even torus.
theorem stepForwardN_width_colSum_phase1 {bx by_ : Nat} {r : Rule} (hr : SwapsColumnPairSums r)
    (s : State bx by_) (hs : s.nextPhase = true) (x : Fin (2 * (bx + 1))) :
    colSum (stepForwardN r (2 * (bx + 1)) s).grid x = colSum s.grid x := by
  have hn : stepForwardN r (2 * (bx + 1)) s = stepForwardN r (2 * bx + 1 + 1) s :=
    congrArg (fun n => stepForwardN r n s) (by omega)
  rw [hn, stepForwardN_phase1_colSum hr (2 * bx + 1) s hs x]
  have h1 : ¬ (2 * bx + 1) % 2 = 0 := by omega
  have h2 : (2 * bx + 1) / 2 = bx := by omega
  simp only [h1, h2, ite_false]
  rw [oddPartner_twoStepPartnerIter_blockPartner]

theorem stepForwardN_height_rowSum_phase1 {bx by_ : Nat} {r : Rule} (hr : SwapsRowPairSums r)
    (s : State bx by_) (hs : s.nextPhase = true) (y : Fin (2 * (by_ + 1))) :
    rowSum (stepForwardN r (2 * (by_ + 1)) s).grid y = rowSum s.grid y := by
  have hn : stepForwardN r (2 * (by_ + 1)) s = stepForwardN r (2 * by_ + 1 + 1) s :=
    congrArg (fun n => stepForwardN r n s) (by omega)
  rw [hn, stepForwardN_phase1_rowSum hr (2 * by_ + 1) s hs y]
  have h1 : ¬ (2 * by_ + 1) % 2 = 0 := by omega
  have h2 : (2 * by_ + 1) / 2 = by_ := by omega
  simp only [h1, h2, ite_false]
  rw [oddPartner_twoStepPartnerIter_blockPartner]

-- For HPP-GAS, from either phase: every column sum returns after W steps and every row sum
-- after H steps, for every state of every even torus.
theorem hppGasRule_column_period_anyPhase {bx by_ : Nat}
    (s : State bx by_) (x : Fin (2 * (bx + 1))) :
    colSum (stepForwardN hppGasRule (2 * (bx + 1)) s).grid x = colSum s.grid x := by
  cases hs : s.nextPhase
  · exact stepForwardN_width_colSum hppGasRule_swapsColumnPairSums s hs x
  · exact stepForwardN_width_colSum_phase1 hppGasRule_swapsColumnPairSums s hs x

theorem hppGasRule_row_period_anyPhase {bx by_ : Nat}
    (s : State bx by_) (y : Fin (2 * (by_ + 1))) :
    rowSum (stepForwardN hppGasRule (2 * (by_ + 1)) s).grid y = rowSum s.grid y := by
  cases hs : s.nextPhase
  · exact stepForwardN_height_rowSum hppGasRule_swapsRowPairSums s hs y
  · exact stepForwardN_height_rowSum_phase1 hppGasRule_swapsRowPairSums s hs y

end NeonCore
