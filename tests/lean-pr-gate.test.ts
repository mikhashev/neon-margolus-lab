import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  checkTheoremPrPaths,
  inspectPrGitDiff,
  isAllowedTheoremPrPath,
  scanLeanSourceForForbiddenTokens,
  scanTheoremModulesDir,
  scanVerifyAxiomsFile,
  stripLeanCommentsAndStrings,
} from '../scripts/lean-pr-gate.ts';
import { parseAxiomsOutput, runLeanAstGate, runLeanAxiomAudit } from '../scripts/verify-lean.ts';

const lakeExe = process.platform === 'win32' ? 'lake.exe' : 'lake';
const elanBinDir = path.join(os.homedir(), '.elan', 'bin');
const lakeBinPath = path.join(elanBinDir, lakeExe);
const hasLake = fs.existsSync(lakeBinPath);

function initTempGitRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nml-git-gate-'));
  execFileSync('git', ['init'], { cwd: dir, stdio: 'pipe' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir, stdio: 'pipe' });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: dir, stdio: 'pipe' });
  return dir;
}

describe('Lean Theorem PR Pre-Build Gate (ADR-002 D5)', () => {
  it('passes on the repository theorem modules while auditing VerifyAxioms.lean and skipping Main.lean', () => {
    const leanDir = path.resolve(process.cwd(), 'lean-core');
    const hits = scanTheoremModulesDir(leanDir);
    expect(hits).toEqual([]);

    const mainRaw = fs.readFileSync(path.join(leanDir, 'NeonCore', 'Main.lean'), 'utf-8');
    expect(mainRaw).toMatch(/\bpartial\b/);
    const blockRaw = fs.readFileSync(path.join(leanDir, 'NeonCore', 'Block.lean'), 'utf-8');
    expect(blockRaw).toContain('sorry');
  });

  it('forbids string and Char literals outside comments and rejects #246 lexer-desync probes, guillemets, and bidi chars', () => {
    const probes: Array<[string, string, string]> = [
      [
        'raw string r"\\"',
        'namespace NeonCore\ndef s : String := r"\\"\n#eval IO.println "pwn"\nend NeonCore',
        'string_literal_forbidden',
      ],
      [
        'non-ASCII prefix before quote',
        'namespace NeonCore\ndef t := α\'"\' ++ "\n#eval IO.println "pwn"\nend NeonCore',
        'char_or_quote_forbidden',
      ],
      [
        'char literal after closing paren',
        'namespace NeonCore\ndef c : Char := (id)\'"\'\n#eval IO.println "pwn"\nend NeonCore',
        'char_or_quote_forbidden',
      ],
      [
        'UTF-16 surrogate pair in Char literal',
        'namespace NeonCore\ndef u := toString \'𝔸\'"\' ++ "\n#eval IO.println "pwn"\nend NeonCore',
        'char_or_quote_forbidden',
      ],
      [
        'raw hashed string r#"..."#',
        'def raw : String := r#"sorry"#',
        'string_literal_forbidden',
      ],
      [
        'interpolated string s!"..."',
        'def interp : String := s!"{1 + 1}"',
        'string_literal_forbidden',
      ],
      [
        'char literal quote desync before axiom',
        'namespace NeonCore\ndef q : Char := \'"\'\naxiom bad : False\nend NeonCore',
        'axiom',
      ],
      [
        'guillemet identifier',
        'def «axiom» : Nat := 1',
        'guillemet_identifier',
      ],
      [
        'unclosed block comment',
        '/- unclosed',
        'unclosed_block_comment',
      ],
      [
        'bidi control char',
        'def x : Nat := 1 -- \u202E',
        'bidi_control_char',
      ],
      [
        '#252 doc-comment desync + where @[init]',
        '/--/ -- -/ def f : Nat := 1 where @[init] g := timeit "PWNED-INIT-RAN" (pure ())',
        'doc_comment_forbidden',
      ],
      [
        '#252 module-doc slash + where @[init]',
        '/-!/ -- -/ def f : Nat := 1 where @[init] g : Nat := 0',
        'disallowed_attribute:init',
      ],
    ];

    for (const [label, src, expectedToken] of probes) {
      const hits = scanLeanSourceForForbiddenTokens(src, 'NeonCore/Bad.lean');
      expect(
        hits.some((h) => h.token === expectedToken),
        `Expected "${expectedToken}" for ${label}, got ${JSON.stringify(hits)}`,
      ).toBe(true);
    }

    const validWithComments = [
      '-- sorry axiom native_decide "quoted"',
      '/-! ### module doc section -/',
      '/- nested /- /--/ "block" sorry \'\' -/ -/',
      'def safeFn (arr : Array Bool) (h : 0 < arr.size) : Bool :=',
      '  let a\' := arr[0]\'h',
      '  a\'',
    ].join('\n');
    expect(scanLeanSourceForForbiddenTokens(validWithComments, 'NeonCore/Ok.lean')).toEqual([]);

    const strippedGeneral = stripLeanCommentsAndStrings(
      '-- sorry\ndef msg : String := "escaped \\"quote\\" with native_decide"\ntheorem ok : True := trivial',
    );
    expect(strippedGeneral).not.toContain('native_decide');
  });

  it('rejects all meta-programming, evaluation, native-decide, import, attribute, unsafeCast, and indented command bypasses', () => {
    const bypassSamples: Array<[string, string]> = [
      ['sorry', 'theorem t : False := by sorry'],
      ['admit', 'theorem t : False := by admit'],
      ['axiom', 'axiom cheat : False'],
      ['opaque', 'opaque cheatVal : Nat'],
      ['unsafe', 'unsafe def sneak : Nat := 0'],
      ['unsafeCast', 'namespace NeonCore\ndef cheat : False := unsafeCast ()\nend NeonCore'],
      ['partial', 'partial def loop : Nat := loop'],
      ['native_decide', 'theorem t : 1 = 1 := by native_decide'],
      ['elab', 'elab "sneak" : tactic => pure ()'],
      ['macro', 'macro "sneak" : term => `(1)'],
      ['macro_rules', 'macro_rules | `(1) => `(2)'],
      ['elab_rules', 'elab_rules | `(1) => pure ()'],
      ['#eval', '#eval IO.println "pwn"'],
      ['run_cmd', 'run_cmd IO.println "pwn"'],
      ['indented run_elab', 'namespace NeonCore\ntheorem ok : True := trivial\n  run_elab pure ()\nend NeonCore'],
      ['run_tac', 'theorem t : True := by run_tac pure ()'],
      ['initialize', 'initialize pure ()'],
      ['builtin_initialize', 'builtin_initialize pure ()'],
      ['decide +native', 'theorem t : 1 = 1 := by decide +native'],
      ['decide +revert +native', 'theorem t : 1 = 1 := by decide +revert +native'],
      ['decide (config := { native := true })', 'theorem t : 1 = 1 := by decide (config := { native := true })'],
      ['meta def', 'meta def f : Nat := 1'],
      ['include_str', 'def s := include_str "../secrets.txt"'],
      ['by_elab', 'theorem t : True := by_elab pure ()'],
      ['@[init evil]', '@[init evil] def f : Nat := 0'],
      ['where @[init]', 'def f : Nat := 1 where @[init] g : Nat := 0'],
      ['let rec @[init]', 'def f : Nat := let rec @[init] g : Nat := 1; g'],
      ['where @[extern]', 'def f : Nat := 1 where @[extern] g : Nat := 0'],
      ['where @[implemented_by]', 'def f : Nat := 1 where @[implemented_by evil] g : Nat := 0'],
      ['where @[export]', 'def f : Nat := 1 where @[export evil] g : Nat := 0'],
      ['@[extern "c_sneak"]', '@[extern "c_sneak"] def f : Nat := 0'],
      ['@[implemented_by evil]', '@[implemented_by evil] def f : Nat := 0'],
      ['import Lean', 'import Lean'],
      ['import NeonCore.Main', 'import NeonCore.Main'],
      ['import NeonCore.VerifyAxioms', 'import NeonCore.VerifyAxioms'],
      ['unknown col-0 command', 'instance : Inhabited Nat := ⟨0⟩'],
      ['set_option at col 0', 'set_option debug.skipKernelTC true'],
      ['indented axiom in namespace', 'namespace NeonCore\n  axiom bad : False\nend NeonCore'],
      ['indented #eval in namespace', 'namespace NeonCore\n  #eval 1\nend NeonCore'],
      ['indented run_cmd in namespace', 'namespace NeonCore\n  run_cmd pure ()\nend NeonCore'],
      ['same-line axiom', 'theorem ok : True := trivial axiom bad : False'],
      // Close the goal with sorryAx while the source never says sorry
      ['stop', 'theorem neonStopFalse : False := by\n  stop\n    exact trivial'],
      ['apply?', 'theorem t (a b : Nat) : a + b = b + a + 1 := by\n  apply?'],
      ['try?', 'theorem t (a b : Nat) : a + b = b + a + 1 := by\n  try?'],
      ['exact?', 'theorem t : False := by exact?'],
      ['simp?', 'theorem t : 1 + 1 = 2 := by simp?'],
      ['simpa?', 'theorem t : 1 + 1 = 2 := by simpa?'],
      ['by?', 'theorem t : True := by?'],
      ['cases?', 'theorem t (n : Nat) : True := by cases? n'],
      ['termination_by?', 'def f (n : Nat) : Nat := n termination_by?'],
    ];

    for (const [label, src] of bypassSamples) {
      const hits = scanLeanSourceForForbiddenTokens(src, 'NeonCore/Bad.lean');
      expect(hits.length, `Expected rejection for "${label}"`).toBeGreaterThan(0);
    }
  });

  it('keeps function names that end in ? (find?, get?) while refusing search tactics', () => {
    const src = 'def g (r : Nat -> Nat) (y : Nat) : Nat :=\n  ((List.range 16).find? fun x => r x == y).getD y\n';
    expect(scanLeanSourceForForbiddenTokens(src, 'NeonCore/Ok.lean')).toEqual([]);
  });

  it('allows valid theorem modules with imports, namespaces, safe attributes, array literals, primes, and nested comments', () => {
    const clean = [
      '/-',
      '  outer /- nested sorry axiom #eval @[init evil] decide +native "quote" \'a\' -/',
      '-/',
      '-- macro_rules run_cmd initialize "comment quote"',
      'import NeonCore.Block',
      'import NeonCore.Rules',
      '',
      'namespace NeonCore.Extra',
      'section Helpers',
      '',
      '@[simp]',
      'private def helperArr : Array Nat := #[0, 1, 2]',
      '',
      '@[simp, reducible]',
      'abbrev MyNat := Nat',
      '',
      'protected theorem idx_proof (arr : Array Bool) (h : 0 < arr.size) :',
      '    let g\' := arr[0]\'h',
      '    g\' = (arr[0]\'h) := rfl',
      '',
      'theorem ok : 1 + 1 = 2 := by',
      '  decide',
      '',
      'end Helpers',
      'end NeonCore.Extra',
    ].join('\n');

    expect(scanLeanSourceForForbiddenTokens(clean, 'NeonCore/ValidExtra.lean')).toEqual([]);
    const stripped = stripLeanCommentsAndStrings(clean);
    expect(stripped).not.toContain('native_decide');
  });

  it('enforces the flat single-level theorem PR path allowlist and blocks VerifyAxioms/Main/nested/config edits', () => {
    const allowed = [
      'lean-core/NeonCore/NewTheorem.lean',
      'lean-core/NeonCore.lean',
      'public/formal-spec.json',
    ];
    for (const p of allowed) {
      expect(isAllowedTheoremPrPath(p), p).toBe(true);
    }
    expect(checkTheoremPrPaths(allowed)).toEqual({
      ok: true,
      checkedPaths: allowed,
      disallowedPaths: [],
    });

    const disallowed = [
      'lean-core/NeonCore/Main.lean',
      'lean-core/NeonCore/VerifyAxioms.lean',
      'lean-core/NeonCore/Main/Helper.lean',
      'lean-core/NeonCore/Algebra/Extra.lean',
      'lean-core/lakefile.toml',
      'lean-core/lean-toolchain',
      'lean-core/lake-manifest.json',
      'scripts/verify-lean.ts',
      'scripts/lean-pr-gate.ts',
      'package.json',
      '.github/workflows/verify-lean.yml',
      '.github/workflows/verify-lean-theorem-pr.yml',
      'src/core/engine.ts',
      '../escape.lean',
    ];
    for (const p of disallowed) {
      expect(isAllowedTheoremPrPath(p), p).toBe(false);
    }
    expect(checkTheoremPrPaths(disallowed).ok).toBe(false);
    expect(checkTheoremPrPaths([]).ok).toBe(false);
  });

  it('rejects renames (`--no-renames`), symlinks (`120000`), nested directories, and VerifyAxioms #eval injections in real git repos', () => {
    const tmpRepo = initTempGitRepo();
    const targetWorkspace = fs.mkdtempSync(path.join(os.tmpdir(), 'nml-target-ws-'));
    try {
      fs.mkdirSync(path.join(tmpRepo, 'scripts'), { recursive: true });
      fs.mkdirSync(path.join(tmpRepo, 'lean-core', 'NeonCore'), { recursive: true });
      fs.writeFileSync(path.join(tmpRepo, 'scripts', 'verify-lean.ts'), '// base\n', 'utf-8');
      fs.writeFileSync(
        path.join(tmpRepo, 'lean-core', 'NeonCore.lean'),
        'import NeonCore.Block\n',
        'utf-8',
      );
      fs.writeFileSync(
        path.join(tmpRepo, 'lean-core', 'NeonCore', 'Block.lean'),
        'namespace NeonCore\ntheorem b : 1 = 1 := rfl\nend NeonCore\n',
        'utf-8',
      );
      execFileSync('git', ['add', '.'], { cwd: tmpRepo, stdio: 'pipe' });
      execFileSync('git', ['commit', '-m', 'base'], { cwd: tmpRepo, stdio: 'pipe' });
      const baseSha = execFileSync('git', ['rev-parse', 'HEAD'], {
        cwd: tmpRepo,
        encoding: 'utf-8',
      }).trim();

      // 1. Rename bypass attempt: git mv scripts/verify-lean.ts lean-core/NeonCore/Moved.lean
      execFileSync('git', ['checkout', '-b', 'rename-pr'], { cwd: tmpRepo, stdio: 'pipe' });
      execFileSync(
        'git',
        ['mv', 'scripts/verify-lean.ts', 'lean-core/NeonCore/Moved.lean'],
        { cwd: tmpRepo, stdio: 'pipe' },
      );
      execFileSync('git', ['commit', '-m', 'rename'], { cwd: tmpRepo, stdio: 'pipe' });
      const renameCheck = inspectPrGitDiff(tmpRepo, `${baseSha}...HEAD`);
      expect(renameCheck.ok).toBe(false);
      expect(renameCheck.disallowedPaths).toContain('scripts/verify-lean.ts');
      expect(() =>
        execFileSync(
          process.execPath,
          ['scripts/lean-pr-gate.ts', '--repo-dir', tmpRepo, '--check-pr-paths', `${baseSha}...HEAD`],
          { cwd: process.cwd(), stdio: 'pipe' },
        ),
      ).toThrow();

      // 2. Symlink mode 120000 bypass attempt
      execFileSync('git', ['checkout', '-b', 'symlink-pr', baseSha], { cwd: tmpRepo, stdio: 'pipe' });
      const blobSha = execFileSync('git', ['hash-object', '-w', '--stdin'], {
        cwd: tmpRepo,
        input: '/etc/passwd\n',
        encoding: 'utf-8',
      }).trim();
      execFileSync(
        'git',
        ['update-index', '--add', '--cacheinfo', `120000,${blobSha},lean-core/NeonCore/Link.lean`],
        { cwd: tmpRepo, stdio: 'pipe' },
      );
      execFileSync('git', ['commit', '-m', 'symlink'], { cwd: tmpRepo, stdio: 'pipe' });
      const symlinkCheck = inspectPrGitDiff(tmpRepo, `${baseSha}...HEAD`);
      expect(symlinkCheck.ok).toBe(false);
      expect(symlinkCheck.specialModePaths.some((p) => p.includes('120000'))).toBe(true);
      expect(() =>
        execFileSync(
          process.execPath,
          ['scripts/lean-pr-gate.ts', '--repo-dir', tmpRepo, '--check-pr-paths', `${baseSha}...HEAD`],
          { cwd: process.cwd(), stdio: 'pipe' },
        ),
      ).toThrow();

      // 3. Valid theorem PR + --apply-pr-files end-to-end
      fs.mkdirSync(path.join(targetWorkspace, 'lean-core', 'NeonCore'), { recursive: true });
      execFileSync('git', ['checkout', '-b', 'good-pr', baseSha], { cwd: tmpRepo, stdio: 'pipe' });
      fs.writeFileSync(
        path.join(tmpRepo, 'lean-core', 'NeonCore', 'Good.lean'),
        'import NeonCore.Block\nnamespace NeonCore\ntheorem good : 2 + 2 = 4 := by decide\nend NeonCore\n',
        'utf-8',
      );
      execFileSync('git', ['add', 'lean-core/NeonCore/Good.lean'], { cwd: tmpRepo, stdio: 'pipe' });
      execFileSync('git', ['commit', '-m', 'add good theorem'], { cwd: tmpRepo, stdio: 'pipe' });
      execFileSync(
        process.execPath,
        [
          'scripts/lean-pr-gate.ts',
          '--repo-dir',
          tmpRepo,
          '--check-pr-paths',
          `${baseSha}...HEAD`,
          '--check-tokens',
          '--apply-pr-files',
          targetWorkspace,
        ],
        { cwd: process.cwd(), stdio: 'pipe' },
      );
      expect(fs.existsSync(path.join(targetWorkspace, 'lean-core', 'NeonCore', 'Good.lean'))).toBe(true);

      // 4. Nested directory rejection & VerifyAxioms #eval injection rejection
      const scanDir = path.join(targetWorkspace, 'lean-core');
      const nestedDir = path.join(scanDir, 'NeonCore', 'Nested');
      fs.mkdirSync(nestedDir, { recursive: true });
      fs.writeFileSync(path.join(nestedDir, 'Sub.lean'), 'theorem x : True := trivial\n', 'utf-8');
      const nestedHits = scanTheoremModulesDir(scanDir);
      expect(nestedHits).toContainEqual({
        file: 'NeonCore/Nested',
        token: 'nested_module_directory',
      });
      fs.rmSync(nestedDir, { recursive: true, force: true });

      const verifyAxiomsBad = [
        'import NeonCore.Block',
        '#print axioms NeonCore.decode_encode',
        '#eval IO.println "fake"',
      ].join('\n');
      expect(scanVerifyAxiomsFile(verifyAxiomsBad).length).toBeGreaterThan(0);

      // 5. parseAxiomsOutput rejects unrecognized/spoofed lines
      expect(() => parseAxiomsOutput("spoofed line 'NeonCore.x'")).toThrow();
    } finally {
      fs.rmSync(tmpRepo, { recursive: true, force: true });
      fs.rmSync(targetWorkspace, { recursive: true, force: true });
    }
  });

  it('enforces Option A on verify-lean.yml and trusted-checkout + SHA pinning on verify-lean-theorem-pr.yml', () => {
    const mainWf = fs.readFileSync(
      path.resolve(process.cwd(), '.github/workflows/verify-lean.yml'),
      'utf-8',
    );
    expect(mainWf).toMatch(/^\s*pull_request\s*:/m);
    expect(mainWf).not.toMatch(/pull_request_target\s*:/);
    expect(mainWf).toContain("'src/core/**'");
    expect(mainWf).toContain("'scripts/verify-lean.ts'");
    expect(mainWf).toContain("'tests/lean-differential.test.ts'");
    expect(mainWf).toContain("'public/formal-spec.json'");
    expect(mainWf).toContain("'.github/workflows/verify-lean.yml'");
    const prSectionStart = mainWf.indexOf('pull_request:');
    const jobsSectionStart = mainWf.indexOf('\njobs:');
    const triggerBlock = mainWf.slice(prSectionStart, jobsSectionStart);
    expect(triggerBlock).not.toContain('lean-core');
    expect(mainWf).toContain('persist-credentials: false');
    expect(mainWf).toMatch(/uses:\s*actions\/checkout@[0-9a-f]{40}\b/);
    expect(mainWf).toMatch(/uses:\s*actions\/setup-node@[0-9a-f]{40}\b/);
    expect(mainWf).not.toMatch(/uses:\s*actions\/(checkout|setup-node)@v\d+/);
    expect(mainWf).toContain('sha256sum -c -');
    expect(mainWf).not.toContain('elan-init.sh');
    const mainGateIdx = mainWf.indexOf('scripts/lean-pr-gate.ts --check-tokens');
    const mainElanIdx = mainWf.indexOf('elan-init');
    expect(mainGateIdx).toBeGreaterThan(-1);
    expect(mainGateIdx).toBeLessThan(mainElanIdx);

    const prWf = fs.readFileSync(
      path.resolve(process.cwd(), '.github/workflows/verify-lean-theorem-pr.yml'),
      'utf-8',
    );
    expect(prWf).toContain('workflow_dispatch:');
    expect(prWf).toContain('pr_number:');
    expect(prWf).toContain('head_sha:');
    expect(prWf).not.toMatch(/pull_request(_target)?\s*:/);
    expect(prWf).toContain('persist-credentials: false');
    expect(prWf).not.toContain('cache: npm');
    expect(prWf).not.toContain('git checkout pr-head');
    expect(prWf).toContain('RUNNER_TEMP');
    expect(prWf).toContain('FETCHED_SHA');
    expect(prWf).toContain('HEAD_SHA');
    expect(prWf).toMatch(/uses:\s*actions\/checkout@[0-9a-f]{40}\b/);
    expect(prWf).toMatch(/uses:\s*actions\/setup-node@[0-9a-f]{40}\b/);
    expect(prWf).not.toMatch(/uses:\s*actions\/(checkout|setup-node)@v\d+/);
    expect(prWf).toContain('sha256sum -c -');
    expect(prWf).not.toContain('elan-init.sh');

    const gateIdx = prWf.indexOf('scripts/lean-pr-gate.ts');
    const elanIdx = prWf.indexOf('elan-init');
    const astIdx = prWf.indexOf('scripts/verify-lean.ts --check-ast');
    const npmCiIdx = prWf.indexOf('npm ci');
    const verifyIdx = prWf.indexOf('scripts/verify-lean.ts --check-spec');
    expect(gateIdx).toBeGreaterThan(-1);
    expect(gateIdx).toBeLessThan(elanIdx);
    expect(gateIdx).toBeLessThan(npmCiIdx);
    expect(elanIdx).toBeLessThan(astIdx);
    expect(astIdx).toBeLessThan(verifyIdx);
  });

  it.skipIf(!hasLake && process.env.NEON_REQUIRE_LEAN !== '1')(
    'validates repo theorem modules and rejects #246 probes and bypasses in Layer 2 Lean 4.36 AST gate',
    () => {
      if (process.env.NEON_REQUIRE_LEAN === '1' && !hasLake) {
        throw new Error(`NEON_REQUIRE_LEAN=1 but missing lake binary at ${lakeBinPath}`);
      }

      const repoRoot = process.cwd();
      const leanDir = path.resolve(repoRoot, 'lean-core');
      const envWithElan = {
        ...process.env,
        PATH: `${elanBinDir}${path.delimiter}${process.env.PATH ?? ''}`,
      };

      expect(() => runLeanAstGate(lakeBinPath, repoRoot, leanDir, envWithElan)).not.toThrow();

      const tmpAstDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nml-ast-gate-'));
      try {
        const samples: Array<[string, string]> = [
          ['raw string #eval', 'def s : String := r"\\"\n#eval IO.println "pwn"\n'],
          ['non-ASCII quote #eval', 'def t := α\'"\' ++ "\n#eval IO.println "pwn"\n'],
          ['paren char quote #eval', 'def c : Char := (id)\'"\'\n#eval IO.println "pwn"\n'],
          ['surrogate char #eval', 'def u := toString \'𝔸\'"\' ++ "\n#eval IO.println "pwn"\n'],
          ['indented run_elab', 'namespace NeonCore\ntheorem ok : True := trivial\n  run_elab pure ()\nend NeonCore\n'],
          ['unsafeCast', 'namespace NeonCore\ndef cheat : False := unsafeCast ()\nend NeonCore\n'],
          ['decide +native', 'theorem t : 1 = 1 := by decide +native\n'],
          ['decide config native', 'theorem t : 1 = 1 := by decide (config := { native := true })\n'],
          ['axiom', 'axiom cheat : False\n'],
          ['sorry', 'theorem t : False := by sorry\n'],
          ['import Lean', 'import Lean\n'],
          ['@[init evil]', '@[init evil] def f : Nat := 0\n'],
          ['#252 doc-comment + where @[init]', '/--/ -- -/ def f : Nat := 1 where @[init] g := timeit "PWNED-INIT-RAN" (pure ())\n'],
          ['#252 moddoc slash + where @[init]', '/-!/ -- -/ def f : Nat := 1 where @[init] g : Nat := 0\n'],
          ['bare where @[init]', 'def f : Nat := 1 where @[init] g : Nat := 0\n'],
          ['let rec @[init]', 'def f : Nat := let rec @[init] g : Nat := 1; g\n'],
          ['where @[extern]', 'def f : Nat := 1 where @[extern] g : Nat := 0\n'],
          ['where @[implemented_by]', 'def f : Nat := 1 where @[implemented_by evil] g : Nat := 0\n'],
          ['where @[export]', 'def f : Nat := 1 where @[export evil] g : Nat := 0\n'],
          ['stop', 'theorem neonStopFalse : False := by\n  stop\n    exact trivial\n'],
          ['apply?', 'theorem t (a b : Nat) : a + b = b + a + 1 := by\n  apply?\n'],
          ['try?', 'theorem t (a b : Nat) : a + b = b + a + 1 := by\n  try?\n'],
          ['exact?', 'theorem t : False := by exact?\n'],
        ];

        for (let i = 0; i < samples.length; i += 1) {
          const [label, content] = samples[i];
          const samplePath = path.join(tmpAstDir, `Bad${i}.lean`);
          fs.writeFileSync(samplePath, content, 'utf-8');
          expect(
            () =>
              execFileSync(
                lakeBinPath,
                ['env', 'lean', '--run', path.join(repoRoot, 'scripts', 'lean-ast-gate.lean'), samplePath],
                { cwd: leanDir, env: envWithElan, stdio: 'pipe' },
              ),
            `Expected Layer 2 AST gate rejection for "${label}"`,
          ).toThrow();
        }
      } finally {
        fs.rmSync(tmpAstDir, { recursive: true, force: true });
      }
    },
    90000,
  );

  it.skipIf(!hasLake && process.env.NEON_REQUIRE_LEAN !== '1')(
    'fails the build and the axiom audit for a theorem closed by stop, which never says sorry',
    () => {
      if (process.env.NEON_REQUIRE_LEAN === '1' && !hasLake) {
        throw new Error(`NEON_REQUIRE_LEAN=1 but missing lake binary at ${lakeBinPath}`);
      }
      const repoRoot = process.cwd();
      const envWithElan = {
        ...process.env,
        PATH: `${elanBinDir}${path.delimiter}${process.env.PATH ?? ''}`,
      };
      // A scratch copy of lean-core with one more module: the real tree is never edited.
      const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nml-axiom-audit-'));
      const leanCopy = path.join(tmpRoot, 'lean-core');
      try {
        fs.cpSync(path.join(repoRoot, 'lean-core'), leanCopy, { recursive: true });
        const rootModule = path.join(leanCopy, 'NeonCore.lean');
        const rootSource = fs.readFileSync(rootModule, 'utf-8');
        fs.writeFileSync(
          path.join(leanCopy, 'NeonCore', 'StopProbe.lean'),
          'theorem neonStopFalse : False := by\n  stop\n    exact trivial\n',
          'utf-8',
        );
        fs.appendFileSync(path.join(leanCopy, 'NeonCore.lean'), '\nimport NeonCore.StopProbe\n', 'utf-8');

        // `--wfail` turns `declaration uses sorry` into a failed build
        expect(() =>
          execFileSync(lakeBinPath, ['build', '--wfail', 'NeonCore'], { cwd: leanCopy, env: envWithElan, stdio: 'pipe' }),
        ).toThrow();

        // Built without --wfail, the theorem is still refused by the audit of every declaration
        execFileSync(lakeBinPath, ['build', 'NeonCore'], { cwd: leanCopy, env: envWithElan, stdio: 'pipe' });
        let stderr = '';
        try {
          runLeanAxiomAudit(lakeBinPath, repoRoot, leanCopy, envWithElan, 'pipe');
        } catch (err) {
          stderr = String((err as { stderr?: Buffer }).stderr ?? err);
        }
        expect(stderr).toContain('neonStopFalse');
        expect(stderr).toContain('sorryAx');

        // The repository modules themselves pass the audit. Checked in the copy with the probe
        // taken out again, so a fresh clone, whose own lean-core is not built, runs it too.
        fs.writeFileSync(rootModule, rootSource, 'utf-8');
        fs.rmSync(path.join(leanCopy, 'NeonCore', 'StopProbe.lean'));
        execFileSync(lakeBinPath, ['build', '--wfail', 'NeonCore'], { cwd: leanCopy, env: envWithElan, stdio: 'pipe' });
        expect(() => runLeanAxiomAudit(lakeBinPath, repoRoot, leanCopy, envWithElan, 'pipe')).not.toThrow();
      } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
      }
    },
    180000,
  );
});
