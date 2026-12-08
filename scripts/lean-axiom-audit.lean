import Lean

/-!
Trusted axiom audit of every declaration in the theorem modules (ADR-002 D5).

Run after `lake build` from the trusted base checkout:
`lake env lean --run scripts/lean-axiom-audit.lean` (cwd `lean-core`).

`formal-spec.json` lists the theorems the project claims, and those are audited one by one. This
script closes the rest: a declaration that is built into the library but claimed nowhere (for
example a theorem closed by `stop` or `apply?`, which leave `sorryAx` without the word `sorry`)
must still rest on the standard axioms only. Initializers of the imported modules are not run.
-/

open Lean

namespace NeonCoreAxiomAudit

def allowedAxioms : List Name := [``propext, ``Classical.choice, ``Quot.sound]

/-- `NeonCore` and its flat submodules, without the oracle entry point and the audit list. -/
def isTheoremModule (m : Name) : Bool :=
  m == `NeonCore ||
    (m.getPrefix == `NeonCore && m != `NeonCore.Main && m != `NeonCore.VerifyAxioms)

end NeonCoreAxiomAudit

open NeonCoreAxiomAudit in
def main : IO UInt32 := do
  initSearchPath (← findSysroot)
  let env ← importModules #[{ module := `NeonCore }] {}
  let ctx : Core.Context := { fileName := "<neon-axiom-audit>", fileMap := default }
  let state : Core.State := { env }
  let mut audited := 0
  let mut offending : Array String := #[]
  for h : idx in [0:env.header.moduleNames.size] do
    let modName := env.header.moduleNames[idx]
    if !isTheoremModule modName then
      continue
    let some data := env.header.moduleData[idx]? | continue
    for c in data.constNames do
      let (axs, _) ← (collectAxioms c : CoreM (Array Name)).toIO ctx state
      audited := audited + 1
      let bad := axs.filter (fun a => !allowedAxioms.contains a)
      if !bad.isEmpty then
        offending := offending.push s!"{c} ({modName}): {bad.toList}"
  if audited == 0 then
    IO.eprintln "Axiom audit found no declarations in the theorem modules."
    return 1
  if !offending.isEmpty then
    for line in offending do
      IO.eprintln s!"Disallowed axiom: {line}"
    IO.eprintln s!"Axiom audit failed: {offending.size} of {audited} declaration(s) rest on axioms outside propext, Classical.choice, Quot.sound."
    return 1
  IO.println s!"Axiom audit passed: {audited} declaration(s) in the theorem modules rest on standard axioms only."
  return 0
