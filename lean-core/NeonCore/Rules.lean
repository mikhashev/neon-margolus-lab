/-
  NeonCore/Rules.lean
  Margolus 16-entry lookup rule specification, predicates (`IsBijective`,
  `PreservesPopcount`, `IsSelfInverse`), exact table inversion (`invertRule`),
  and kernel-checked verification of all 5 canonical rules matching `src/core/rules.ts`.
-/

import NeonCore.Block

namespace NeonCore

abbrev Rule := BlockCode → BlockCode

def IsLeftInverse (inv r : Rule) : Prop :=
  ∀ c : BlockCode, inv (r c) = c

def IsRightInverse (r inv : Rule) : Prop :=
  ∀ c : BlockCode, r (inv c) = c

def IsBijective (r : Rule) : Prop :=
  ∃ inv : Rule, IsLeftInverse inv r ∧ IsRightInverse r inv

def PreservesPopcount (r : Rule) : Prop :=
  ∀ c : BlockCode, popcount4 (r c) = popcount4 c

def IsSelfInverse (r : Rule) : Prop :=
  ∀ c : BlockCode, r (r c) = c

def ruleOfArray (arr : Array Nat) : Rule :=
  fun c =>
    let v := if h : c.val < arr.size then arr[c.val]'h else 0
    ⟨v % 16, Nat.mod_lt _ (by decide)⟩

def checkLeftInverse (inv r : Rule) : Bool :=
  (List.finRange 16).all fun c => inv (r c) == c

def checkRightInverse (r inv : Rule) : Bool :=
  (List.finRange 16).all fun c => r (inv c) == c

theorem checkLeftInverse_sound (inv r : Rule) (h : checkLeftInverse inv r = true) :
    IsLeftInverse inv r := by
  intro c
  simp [checkLeftInverse, List.all_eq_true] at h
  exact h c

theorem checkRightInverse_sound (r inv : Rule) (h : checkRightInverse r inv = true) :
    IsRightInverse r inv := by
  intro c
  simp [checkRightInverse, List.all_eq_true] at h
  exact h c

def invertRule (r : Rule) : Option Rule :=
  let inv : Rule := fun y =>
    ((List.finRange 16).find? fun x => r x == y).getD y
  if checkLeftInverse inv r && checkRightInverse r inv then
    some inv
  else
    none

theorem invertRule_spec (r inv : Rule) (h : invertRule r = some inv) :
    IsLeftInverse inv r ∧ IsRightInverse r inv := by
  dsimp only [invertRule] at h
  by_cases hchk : (checkLeftInverse (fun y => ((List.finRange 16).find? fun x => r x == y).getD y) r &&
      checkRightInverse r (fun y => ((List.finRange 16).find? fun x => r x == y).getD y)) = true
  · simp only [hchk, ↓reduceIte, Option.some.injEq] at h
    subst h
    simp only [Bool.and_eq_true] at hchk
    exact ⟨checkLeftInverse_sound _ r hchk.1, checkRightInverse_sound r _ hchk.2⟩
  · simp only [hchk, Bool.false_eq_true, ↓reduceIte] at h
    cases h

theorem invertRule_preservesPopcount (r inv : Rule)
    (hr : IsRightInverse r inv) (hp : PreservesPopcount r) :
    PreservesPopcount inv := by
  intro c
  have h1 := hp (inv c)
  rw [hr c] at h1
  exact Eq.symm h1

/-! ### Canonical 5 rules matching `src/core/rules.ts` -/

def bbmRule : Rule :=
  ruleOfArray #[0, 8, 4, 3, 2, 5, 9, 7, 1, 6, 10, 11, 12, 13, 14, 15]

def rotationCwRule : Rule :=
  ruleOfArray #[0, 2, 8, 10, 1, 3, 9, 11, 4, 6, 12, 14, 5, 7, 13, 15]

def rotationCcwRule : Rule :=
  ruleOfArray #[0, 4, 1, 5, 8, 12, 9, 13, 2, 6, 3, 7, 10, 14, 11, 15]

def crittersRule : Rule :=
  ruleOfArray #[15, 7, 11, 3, 13, 5, 6, 8, 14, 9, 10, 4, 12, 2, 1, 0]

def crittersInvRule : Rule :=
  ruleOfArray #[15, 14, 13, 3, 11, 5, 6, 1, 7, 9, 10, 2, 12, 4, 8, 0]

def hppGasRule : Rule :=
  ruleOfArray #[0, 8, 4, 12, 2, 10, 9, 14, 1, 6, 5, 13, 3, 11, 7, 15]

def singleRotationRule : Rule :=
  ruleOfArray #[0, 2, 8, 3, 1, 5, 6, 7, 4, 9, 10, 11, 12, 13, 14, 15]

def singleRotationInvRule : Rule :=
  ruleOfArray #[0, 4, 1, 3, 8, 5, 6, 7, 2, 9, 10, 11, 12, 13, 14, 15]

theorem bbmRule_selfInverse : IsSelfInverse bbmRule := by
  intro c; revert c; decide

theorem bbmRule_bijective : IsBijective bbmRule :=
  ⟨bbmRule, bbmRule_selfInverse, bbmRule_selfInverse⟩

theorem bbmRule_conserving : PreservesPopcount bbmRule := by
  intro c; revert c; decide

theorem rotationCwRule_bijective : IsBijective rotationCwRule :=
  ⟨rotationCcwRule, by intro c; revert c; decide, by intro c; revert c; decide⟩

theorem rotationCwRule_conserving : PreservesPopcount rotationCwRule := by
  intro c; revert c; decide

theorem rotationCwRule_order4 : ∀ c : BlockCode,
    rotationCwRule (rotationCwRule (rotationCwRule (rotationCwRule c))) = c := by
  intro c; revert c; decide

theorem crittersRule_bijective : IsBijective crittersRule :=
  ⟨crittersInvRule, by intro c; revert c; decide, by intro c; revert c; decide⟩

theorem crittersRule_not_conserving : ¬ PreservesPopcount crittersRule := by
  intro h
  have h0 := h ⟨0, by decide⟩
  revert h0
  decide

theorem crittersRule_order4 : ∀ c : BlockCode,
    crittersRule (crittersRule (crittersRule (crittersRule c))) = c := by
  intro c; revert c; decide

theorem hppGasRule_selfInverse : IsSelfInverse hppGasRule := by
  intro c; revert c; decide

theorem hppGasRule_bijective : IsBijective hppGasRule :=
  ⟨hppGasRule, hppGasRule_selfInverse, hppGasRule_selfInverse⟩

theorem hppGasRule_conserving : PreservesPopcount hppGasRule := by
  intro c; revert c; decide

theorem hppGasRule_particleHoleSymmetry : ∀ c : BlockCode,
    hppGasRule ⟨15 - c.val, by omega⟩ = ⟨15 - (hppGasRule c).val, by omega⟩ := by
  intro c; revert c; decide

-- ADR-003 item 2: every block of `hppGasRule` swaps its two column sums
-- (column-pair sum swap identity).
theorem hppGasRule_swapsColumnPairSums : ∀ c : BlockCode,
    leftColumnSum (hppGasRule c) = rightColumnSum c ∧
    rightColumnSum (hppGasRule c) = leftColumnSum c := by
  intro c; revert c; decide

-- ADR-003 item 2: every block of `hppGasRule` swaps its two row sums
-- (row-pair sum swap identity).
theorem hppGasRule_swapsRowPairSums : ∀ c : BlockCode,
    topRowSum (hppGasRule c) = bottomRowSum c ∧
    bottomRowSum (hppGasRule c) = topRowSum c := by
  intro c; revert c; decide

-- The identity is a property of `hppGasRule`, not of every particle-conserving rule:
-- `singleRotationRule` moves the lone particle of code 2 (top right) to the bottom right,
-- so it stays in the right column.
theorem singleRotationRule_not_swapsColumnPairSums : ¬ ∀ c : BlockCode,
    leftColumnSum (singleRotationRule c) = rightColumnSum c := by
  intro h
  have h1 := h ⟨2, by decide⟩
  revert h1
  decide

theorem singleRotationRule_bijective : IsBijective singleRotationRule :=
  ⟨singleRotationInvRule, by intro c; revert c; decide, by intro c; revert c; decide⟩

theorem singleRotationRule_conserving : PreservesPopcount singleRotationRule := by
  intro c; revert c; decide

theorem singleRotationRule_order4 : ∀ c : BlockCode,
    singleRotationRule (singleRotationRule (singleRotationRule (singleRotationRule c))) = c := by
  intro c; revert c; decide

end NeonCore
