import Lean

/-
  scripts/lean-ast-gate.lean
  Trusted syntax-only Lean 4.36 AST security gate for theorem PR modules.
  Parses target `.lean` files using `Lean.Parser.parseHeader` and
  `Lean.Parser.parseCommand` in the standard `Init` environment with zero
  elaboration or macro/command execution of PR code, failing on any parse error,
  disallowed header/import, non-allowlisted command (in any column), disallowed
  modifier/attribute, `decide` config flags (e.g. `+native`), or forbidden
  bypass identifiers/atoms.
-/

open Lean

namespace NeonCoreAstGate

private def allowedAttrs : List Name :=
  [`reducible, `irreducible, `ext]

private def allowedCmdKinds : List Name :=
  [ `Lean.Parser.Command.namespace
  , `Lean.Parser.Command.section
  , `Lean.Parser.Command.end
  , `Lean.Parser.Command.variable
  , `Lean.Parser.Command.universe
  , `Lean.Parser.Command.moduleDoc
  , `Lean.Parser.Command.declaration
  ]

private def allowedDeclKinds : List Name :=
  [ `Lean.Parser.Command.abbrev
  , `Lean.Parser.Command.definition
  , `Lean.Parser.Command.theorem
  , `Lean.Parser.Command.structure
  , `Lean.Parser.Command.inductive
  , `Lean.Parser.Command.example
  ]

private def forbiddenIdentParts : List String :=
  [ "sorry"
  , "admit"
  , "sorryAx"
  , "native_decide"
  , "ofReduceBool"
  , "ofReduceNat"
  , "unsafeCast"
  , "Lean"
  , "IO"
  , "BaseIO"
  , "EIO"
  , "System"
  , "Task"
  , "MetaM"
  , "TacticM"
  , "TermElabM"
  , "CommandElabM"
  , "CoreM"
  , "MacroM"
  , "run_elab"
  , "run_cmd"
  , "run_tac"
  , "run_meta"
  , "by_elab"
  , "include_str"
  , "extern"
  , "implemented_by"
  , "init"
  , "builtin_init"
  , "csimp"
  , "export"
  , "macro_rules"
  , "elab_rules"
  , "initialize"
  , "builtin_initialize"
  , "init_quot"
  , "axiom"
  , "opaque"
  , "unsafe"
  , "partial"
  , "elab"
  , "macro"
  , "syntax"
  ]

private def forbiddenAtomStrings : List String :=
  [ "#eval"
  , "stop"
  , "#print"
  , "#check"
  , "#reduce"
  , "#guard"
  , "#exit"
  , "#synth"
  , "sorry"
  , "admit"
  , "native_decide"
  , "unsafe"
  , "partial"
  , "axiom"
  , "opaque"
  , "macro"
  , "elab"
  , "syntax"
  , "initialize"
  , "builtin_initialize"
  , "run_cmd"
  , "run_elab"
  , "run_tac"
  , "set_option"
  , "deriving"
  , "open"
  , "export"
  , "local"
  , "scoped"
  , "meta"
  , "prelude"
  , "module"
  , "include_str"
  , "by_elab"
  , "unsafeCast"
  , "init"
  , "builtin_init"
  , "csimp"
  , "extern"
  , "implemented_by"
  ]

private def isSimpleFlatNeonSeg (seg : String) : Bool :=
  !seg.isEmpty &&
  seg != "Main" &&
  seg != "VerifyAxioms" &&
  seg.toList.all fun c => c.isAlphanum || c == '_'

private def isAllowedImportModule (n : Name) : Bool :=
  match n with
  | Name.str (Name.str Name.anonymous "NeonCore") seg => isSimpleFlatNeonSeg seg
  | _ => false

private partial def collectNameStrings : Name → List String → List String
  | .anonymous, acc => acc
  | .str parent s, acc => collectNameStrings parent (s :: acc)
  | .num parent _, acc => collectNameStrings parent acc

private def checkHeader (file : String) (header : Syntax) : IO Unit := do
  if header.getKind != `Lean.Parser.Module.header then
    throw (IO.userError s!"{file}: unexpected header node kind {header.getKind}")
  let args := header.getArgs
  if args.size < 3 then
    throw (IO.userError s!"{file}: malformed module header")
  if !(args[0]!).isNone then
    throw (IO.userError s!"{file}: module header modifiers (e.g. `module`) are forbidden")
  if !(args[1]!).isNone then
    throw (IO.userError s!"{file}: `prelude` header is forbidden")
  for imp in (args[2]!).getArgs do
    if imp.getKind != `Lean.Parser.Module.import then
      throw (IO.userError s!"{file}: unexpected import node kind {imp.getKind}")
    let iargs := imp.getArgs
    if iargs.size < 6 then
      throw (IO.userError s!"{file}: malformed import node")
    if !(iargs[0]!).isNone || !(iargs[1]!).isNone || !(iargs[3]!).isNone || !(iargs[5]!).isNone then
      throw (IO.userError s!"{file}: import modifiers (`public`/`meta`/`all`) are forbidden")
    match iargs[4]! with
    | .ident _ _ modName _ =>
      if !isAllowedImportModule modName then
        throw (IO.userError s!"{file}: disallowed import `{modName}` (only flat `NeonCore.<Module>` excluding Main/VerifyAxioms is allowed)")
    | other =>
      throw (IO.userError s!"{file}: malformed import target {other}")

private def checkAttrInstance (file : String) (attrInst : Syntax) : IO Unit := do
  if attrInst.getKind != `Lean.Parser.Term.attrInstance then
    throw (IO.userError s!"{file}: unexpected attribute instance kind {attrInst.getKind}")
  let args := attrInst.getArgs
  if args.size != 2 then
    throw (IO.userError s!"{file}: malformed attribute instance")
  let attrKind := args[0]!
  -- Expect `attrKind` to carry a single empty null node (no `local`/`scoped`).
  if attrKind.getKind != `Lean.Parser.Term.attrKind || !attrKind.getArgs.all (fun s => s.isNone) then
    throw (IO.userError s!"{file}: attribute scope modifiers (`local`/`scoped`) are forbidden")
  let spec := args[1]!
  if spec.getKind == `Lean.Parser.Attr.simp then
    let sargs := spec.getArgs
    for i in [1:sargs.size] do
      if !(sargs[i]!).isNone then
        throw (IO.userError s!"{file}: parametrized `@[simp ...]` attributes are forbidden")
  else if spec.getKind == `Lean.Parser.Attr.simple then
    let sargs := spec.getArgs
    if sargs.size < 2 then
      throw (IO.userError s!"{file}: malformed simple attribute")
    match sargs[0]! with
    | .ident _ _ attrName _ =>
      if !allowedAttrs.contains attrName then
        throw (IO.userError s!"{file}: disallowed attribute `@[{attrName}]`")
    | _ => throw (IO.userError s!"{file}: malformed attribute identifier")
    if !(sargs[1]!).isNone then
      throw (IO.userError s!"{file}: attributes with arguments are forbidden")
  else
    throw (IO.userError s!"{file}: disallowed attribute form `{spec.getKind}`")

private def checkAttributesNode (file : String) (attrNode : Syntax) : IO Unit := do
  if attrNode.getKind != `Lean.Parser.Term.attributes then
    throw (IO.userError s!"{file}: unexpected attributes node {attrNode.getKind}")
  let listNode := attrNode.getArg 1
  for elem in listNode.getArgs do
    if elem.getKind == `Lean.Parser.Term.attrInstance then
      checkAttrInstance file elem
    else if elem.isAtom && elem.getAtomVal == "," then
      pure ()
    else
      throw (IO.userError s!"{file}: unexpected token in attribute list {elem}")

private def checkDeclModifiers (file : String) (mods : Syntax) : IO Unit := do
  if mods.getKind != `Lean.Parser.Command.declModifiers then
    throw (IO.userError s!"{file}: expected declModifiers, got {mods.getKind}")
  let args := mods.getArgs
  -- args layout in Lean 4.36: [doc?, attrs?, visibility?, noncomputable?, unsafe?, partial?] (plus any future slots)
  if args.size < 6 then
    throw (IO.userError s!"{file}: unexpected declModifiers arity {args.size}")
  -- Attributes slot (index 1)
  let attrSlot := args[1]!
  if !attrSlot.isNone then
    for attrNode in attrSlot.getArgs do
      checkAttributesNode file attrNode
  -- Visibility slot (index 2)
  let visSlot := args[2]!
  if !visSlot.isNone then
    for v in visSlot.getArgs do
      if v.getKind != `Lean.Parser.Command.private && v.getKind != `Lean.Parser.Command.protected then
        throw (IO.userError s!"{file}: disallowed visibility modifier `{v.getKind}`")
  -- Remaining modifier slots (index 3..): `noncomputable`, `unsafe`, `partial`, `meta`, etc. must all be empty.
  for i in [3:args.size] do
    if !(args[i]!).isNone then
      throw (IO.userError s!"{file}: disallowed declaration modifier at slot {i}: {args[i]!}")

private partial def walkSyntaxSecurity (file : String) (stx : Syntax) : IO Unit := do
  let kind := stx.getKind
  if kind == `str || kind == `char then
    throw (IO.userError s!"{file}: string and char literal syntax nodes (`{kind}`) are forbidden in theorem modules")
  if kind == `Lean.Parser.Command.declModifiers then
    checkDeclModifiers file stx
  if kind == `Lean.Parser.Term.attributes then
    checkAttributesNode file stx
  if kind == `Lean.Parser.Term.attrInstance then
    checkAttrInstance file stx
  if kind == `Lean.Parser.Tactic.decide then
    let dargs := stx.getArgs
    if dargs.size >= 2 then
      let optCfg := dargs[1]!
      if optCfg.getKind != `Lean.Parser.Tactic.optConfig || !optCfg.getArgs.all (fun c => c.isNone) then
        throw (IO.userError s!"{file}: `decide` configuration options (e.g. `+native` or `(config := ...)`) are forbidden")
  match stx with
  | .ident _ _ val _ =>
    let parts := collectNameStrings val []
    for p in parts do
      if forbiddenIdentParts.contains p then
        throw (IO.userError s!"{file}: forbidden identifier `{val}`")
  | .atom _ val =>
    if forbiddenAtomStrings.contains val then
      throw (IO.userError s!"{file}: forbidden syntax atom `{val}`")
    -- Search tactics (`apply?`, `exact?`, `try?`, `simp?`, ...) are atoms ending in `?` and admit
    -- the goal when they find nothing; function names such as `find?` are identifiers, not atoms.
    if val.length > 1 && val.endsWith "?" then
      throw (IO.userError s!"{file}: forbidden search tactic `{val}`")
  | .node _ _ args =>
    for child in args do
      walkSyntaxSecurity file child
  | .missing => pure ()

private def checkCommandNode (file : String) (cmd : Syntax) : IO Unit := do
  let kind := cmd.getKind
  if !allowedCmdKinds.contains kind then
    throw (IO.userError s!"{file}: disallowed top-level/command node kind `{kind}`")
  if kind == `Lean.Parser.Command.declaration then
    let cargs := cmd.getArgs
    if cargs.size != 2 then
      throw (IO.userError s!"{file}: malformed declaration node")
    checkDeclModifiers file (cargs[0]!)
    let innerDecl := cargs[1]!
    if !allowedDeclKinds.contains innerDecl.getKind then
      throw (IO.userError s!"{file}: disallowed declaration kind `{innerDecl.getKind}`")
  walkSyntaxSecurity file cmd

private def checkFile (env : Environment) (file : String) : IO Unit := do
  let input ← IO.FS.readFile file
  let ictx := Parser.mkInputContext input file
  let (header, pstate, msgs) ← Parser.parseHeader ictx
  if msgs.hasErrors then
    for m in msgs.toList do
      IO.eprintln (← m.toString)
    throw (IO.userError s!"{file}: header parse error")
  checkHeader file header.raw
  let mut st := pstate
  let mut ms := msgs
  while true do
    let (cmd, st', ms') := Parser.parseCommand ictx { env := env, options := {} } st ms
    st := st'
    ms := ms'
    if ms.hasErrors then
      for m in ms.toList do
        IO.eprintln (← m.toString)
      throw (IO.userError s!"{file}: command parse error")
    if Parser.isTerminalCommand cmd then
      break
    checkCommandNode file cmd

end NeonCoreAstGate

unsafe def main (args : List String) : IO Unit := do
  if args.isEmpty then
    throw (IO.userError "Usage: lean --run scripts/lean-ast-gate.lean <file1.lean>...")
  Lean.initSearchPath (← Lean.findSysroot)
  Lean.enableInitializersExecution
  let env ← Lean.importModules #[{ module := `Init }] {} (loadExts := true)
  for file in args do
    NeonCoreAstGate.checkFile env file
  IO.println s!"Lean AST gate passed ({args.length} file(s))."
