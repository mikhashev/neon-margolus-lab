import Lean.Data.Json
import NeonCore.Block
import NeonCore.Rules
import NeonCore.Torus

/-
  NeonCore/Main.lean — `margolus-oracle`
  Persistent line-delimited JSON stdio oracle exposing the Lean 4 formal
  Margolus specification (`Block`, `Rules`, `Torus`) for differential fuzzing
  against `src/core/engine.ts`.
-/

open Lean (Json toJson fromJson?)
open NeonCore

namespace NeonCore.Oracle

private def okJson (fields : List (String × Json)) : Json :=
  Json.mkObj (("ok", Json.bool true) :: fields)

private def errJson (msg : String) : Json :=
  Json.mkObj [("ok", Json.bool false), ("error", Json.str msg)]

private def parseRuleArray (j : Json) : Except String (Array Nat) := do
  let arr ← fromJson? (α := Array Nat) j
  if arr.size != 16 then
    throw s!"Rule must have length 16 (got {arr.size})"
  for v in arr do
    if v >= 16 then
      throw s!"Rule entry out of range 0..15 (got {v})"
  return arr

private def checkSelfInverseBool (r : Rule) : Bool :=
  (List.finRange 16).all fun c => r (r c) == c

private def checkConservingBool (r : Rule) : Bool :=
  (List.finRange 16).all fun c => popcount4 (r c) == popcount4 c

private def ruleToArray (r : Rule) : Array Nat :=
  (Array.range 16).map fun i =>
    if h : i < 16 then (r ⟨i, h⟩).val else 0

private def parseCells (j : Json) (expected : Nat) : Except String (Array Bool) := do
  let nums ← fromJson? (α := Array Nat) j
  if nums.size != expected then
    throw s!"Expected {expected} cells, got {nums.size}"
  let mut out := Array.mkEmpty expected
  for n in nums do
    if n == 0 then
      out := out.push false
    else if n == 1 then
      out := out.push true
    else
      throw s!"Cell values must be 0 or 1 (got {n})"
  return out

private def cellsToJson (arr : Array Bool) : Json :=
  toJson (arr.map fun b => if b then (1 : Nat) else 0)

private def arrayLiveCount (arr : Array Bool) : Nat :=
  arr.foldl (fun acc b => if b then acc + 1 else acc) 0

private def parseEvenHalf (val : Nat) (label : String) : Except String Nat := do
  if val < 2 || val % 2 != 0 then
    throw s!"Field '{label}' must be an even integer >= 2 (got {val})"
  return (val / 2) - 1

private def stepFlat (bx by_ : Nat) (r : Rule) (phase : Bool) (arr : Array Bool) : Array Bool :=
  let g := gridOfArray (W := 2 * (bx + 1)) (H := 2 * (by_ + 1)) arr
  let g' := applyPartition phase r g
  arrayOfGrid g'

private def runOpSteps (bx by_ : Nat) (fwdRule : Rule) (invRuleOpt : Option Rule)
    (arr : Array Bool) (phase : Bool) (stepCount : Int) (dir : Int) (steps : Nat) :
    Except String (Array Bool × Bool × Int) := do
  if dir == 1 then
    let mut curArr := arr
    let mut curPhase := phase
    let mut curStep := stepCount
    for _ in [0:steps] do
      curArr := stepFlat bx by_ fwdRule curPhase curArr
      curPhase := !curPhase
      curStep := curStep + 1
    return (curArr, curPhase, curStep)
  else if dir == -1 then
    let some invRule := invRuleOpt
      | throw "Backward step is impossible: rule table is not bijective"
    let mut curArr := arr
    let mut curPhase := phase
    let mut curStep := stepCount
    for _ in [0:steps] do
      let prevPhase := !curPhase
      curPhase := prevPhase
      curArr := stepFlat bx by_ invRule prevPhase curArr
      curStep := curStep - 1
    return (curArr, curPhase, curStep)
  else
    throw s!"Unsupported direction {dir} (expected 1 or -1)"

private def handleValidateRule (req : Json) : Except String Json := do
  let ruleJson ← req.getObjVal? "rule"
  let ruleArr ← parseRuleArray ruleJson
  let r := ruleOfArray ruleArr
  let conserving := checkConservingBool r
  match invertRule r with
  | some inv =>
    return okJson [
      ("isReversible", toJson true),
      ("isParticleConserving", toJson conserving),
      ("isSelfInverse", toJson (checkSelfInverseBool r)),
      ("inverseRule", toJson (ruleToArray inv))
    ]
  | none =>
    return okJson [
      ("isReversible", toJson false),
      ("isParticleConserving", toJson conserving),
      ("isSelfInverse", toJson false),
      ("inverseRule", Json.null)
    ]

private def handleStep (req : Json) : Except String Json := do
  let width ← req.getObjValAs? Nat "width"
  let height ← req.getObjValAs? Nat "height"
  let bx ← parseEvenHalf width "width"
  let by_ ← parseEvenHalf height "height"
  let ruleArr ← parseRuleArray (← req.getObjVal? "rule")
  let fwdRule := ruleOfArray ruleArr
  let invRuleOpt := invertRule fwdRule
  let cells ← parseCells (← req.getObjVal? "cells") (width * height)
  let phaseNat ← req.getObjValAs? Nat "nextPhase"
  if phaseNat != 0 && phaseNat != 1 then
    throw s!"Field 'nextPhase' must be 0 or 1 (got {phaseNat})"
  let phase := phaseNat == 1
  let stepCount ← req.getObjValAs? Int "stepCount"
  let dir ← match req.getObjVal? "direction" with
    | .ok d => fromJson? (α := Int) d
    | .error _ => pure 1
  let steps ← match req.getObjVal? "steps" with
    | .ok s => fromJson? (α := Nat) s
    | .error _ => pure 1
  let (outCells, outPhase, outStep) ←
    runOpSteps bx by_ fwdRule invRuleOpt cells phase stepCount dir steps
  return okJson [
    ("cells", cellsToJson outCells),
    ("nextPhase", toJson (if outPhase then (1 : Nat) else 0)),
    ("stepCount", toJson outStep),
    ("liveCount", toJson (arrayLiveCount outCells))
  ]

private def handleRunSequence (req : Json) : Except String Json := do
  let width ← req.getObjValAs? Nat "width"
  let height ← req.getObjValAs? Nat "height"
  let bx ← parseEvenHalf width "width"
  let by_ ← parseEvenHalf height "height"
  let ruleArr ← parseRuleArray (← req.getObjVal? "rule")
  let fwdRule := ruleOfArray ruleArr
  let invRuleOpt := invertRule fwdRule
  let mut curCells ← parseCells (← req.getObjVal? "cells") (width * height)
  let phaseNat ← req.getObjValAs? Nat "nextPhase"
  if phaseNat != 0 && phaseNat != 1 then
    throw s!"Field 'nextPhase' must be 0 or 1 (got {phaseNat})"
  let mut curPhase := phaseNat == 1
  let mut curStep ← req.getObjValAs? Int "stepCount"
  let ops ← fromJson? (α := Array Json) (← req.getObjVal? "ops")
  for opItem in ops do
    let dir ← opItem.getObjValAs? Int "dir"
    let steps ← opItem.getObjValAs? Nat "steps"
    let (nextCells, nextPhase, nextStep) ←
      runOpSteps bx by_ fwdRule invRuleOpt curCells curPhase curStep dir steps
    curCells := nextCells
    curPhase := nextPhase
    curStep := nextStep
  return okJson [
    ("cells", cellsToJson curCells),
    ("nextPhase", toJson (if curPhase then (1 : Nat) else 0)),
    ("stepCount", toJson curStep),
    ("liveCount", toJson (arrayLiveCount curCells))
  ]

private def dispatch (line : String) : Json :=
  match Json.parse line with
  | .error e => errJson s!"JSON parse error: {e}"
  | .ok req =>
    match req.getObjValAs? String "op" with
    | .error e => errJson s!"Missing 'op': {e}"
    | .ok "ping" =>
      okJson [
        ("oracle", Json.str "margolus-oracle"),
        ("leanVersion", Json.str "4.36.0")
      ]
    | .ok "validateRule" =>
      match handleValidateRule req with
      | .ok j => j
      | .error e => errJson e
    | .ok "step" =>
      match handleStep req with
      | .ok j => j
      | .error e => errJson e
    | .ok "runSequence" =>
      match handleRunSequence req with
      | .ok j => j
      | .error e => errJson e
    | .ok other => errJson s!"Unknown op '{other}'"

partial def loop (stdin : IO.FS.Stream) (stdout : IO.FS.Stream) : IO Unit := do
  let line ← stdin.getLine
  if line.isEmpty then
    return ()
  let trimmed := line.trimAscii.copy
  if !trimmed.isEmpty then
    let resp := dispatch trimmed
    stdout.putStrLn resp.compress
    stdout.flush
  loop stdin stdout

end NeonCore.Oracle

def main : IO Unit := do
  let stdin ← IO.getStdin
  let stdout ← IO.getStdout
  NeonCore.Oracle.loop stdin stdout
