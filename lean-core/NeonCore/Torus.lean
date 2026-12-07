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

end NeonCore
