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
import { parseAxiomsOutput } from '../scripts/verify-lean.ts';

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

  it('prevents Char-literal quote desync and rejects raw/interpolated/unclosed strings, guillemets, and bidi chars', () => {
    const quoteDesync = [
      'namespace NeonCore',
      'def q : Char := \'"\'',
      'axiom bad : False',
      'end NeonCore',
    ].join('\n');
    const desyncHits = scanLeanSourceForForbiddenTokens(quoteDesync, 'NeonCore/Bad.lean');
    expect(desyncHits.some((h) => h.token === 'axiom')).toBe(true);

    const validEscapedChars = [
      'import NeonCore.Block',
      'namespace NeonCore',
      'def ch1 : Char := \'\\"\'',
      'def ch2 : Char := \'\\\\\'',
      'def ch3 : Char := \'\\\'\'',
      'def ch4 : Char := \'"\'',
      'theorem char_ok : 1 + 1 = 2 := by decide',
      'end NeonCore',
    ].join('\n');
    expect(scanLeanSourceForForbiddenTokens(validEscapedChars, 'NeonCore/Ok.lean')).toEqual([]);

    expect(
      scanLeanSourceForForbiddenTokens('def raw : String := r#"sorry"#', 'NeonCore/Raw.lean').some(
        (h) => h.token === 'raw_string_literal',
      ),
    ).toBe(true);
    expect(
      scanLeanSourceForForbiddenTokens('def interp : String := s!"{1 + 1}"', 'NeonCore/Interp.lean').some(
        (h) => h.token === 'interpolated_string_literal',
      ),
    ).toBe(true);
    expect(
      scanLeanSourceForForbiddenTokens('def «axiom» : Nat := 1', 'NeonCore/Guil.lean').some(
        (h) => h.token === 'guillemet_identifier',
      ),
    ).toBe(true);
    expect(
      scanLeanSourceForForbiddenTokens('/- unclosed', 'NeonCore/UnclosedComment.lean').some(
        (h) => h.token === 'unclosed_block_comment',
      ),
    ).toBe(true);
    expect(
      scanLeanSourceForForbiddenTokens('def s : String := "unclosed', 'NeonCore/UnclosedStr.lean').some(
        (h) => h.token === 'unclosed_string_literal',
      ),
    ).toBe(true);
    expect(
      scanLeanSourceForForbiddenTokens('def x : Nat := 1 -- \u202E', 'NeonCore/Bidi.lean').some(
        (h) => h.token === 'bidi_control_char',
      ),
    ).toBe(true);
  });

  it('rejects all meta-programming, evaluation, native-decide, import, attribute, and command bypasses', () => {
    const bypassSamples: Array<[string, string]> = [
      ['sorry', 'theorem t : False := by sorry'],
      ['admit', 'theorem t : False := by admit'],
      ['axiom', 'axiom cheat : False'],
      ['opaque', 'opaque cheatVal : Nat'],
      ['unsafe', 'unsafe def sneak : Nat := 0'],
      ['partial', 'partial def loop : Nat := loop'],
      ['native_decide', 'theorem t : 1 = 1 := by native_decide'],
      ['elab', 'elab "sneak" : tactic => pure ()'],
      ['macro', 'macro "sneak" : term => `(1)'],
      ['macro_rules', 'macro_rules | `(1) => `(2)'],
      ['elab_rules', 'elab_rules | `(1) => pure ()'],
      ['#eval', '#eval IO.println "pwn"'],
      ['run_cmd', 'run_cmd IO.println "pwn"'],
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
    ];

    for (const [label, src] of bypassSamples) {
      const hits = scanLeanSourceForForbiddenTokens(src, 'NeonCore/Bad.lean');
      expect(hits.length, `Expected rejection for "${label}"`).toBeGreaterThan(0);
    }
  });

  it('allows valid theorem modules with imports, namespaces, safe attributes, array literals, and nested comments', () => {
    const clean = [
      '/-',
      '  outer /- nested sorry axiom #eval @[init evil] decide +native -/',
      '-/',
      '-- macro_rules run_cmd initialize',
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
      '    (arr[0]\'h) = (arr[0]\'h) := rfl',
      '',
      'def safeNote : String := "escaped \\"quote\\" with sorry and #eval"',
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
    const mainGateIdx = mainWf.indexOf('scripts/lean-pr-gate.ts --check-tokens');
    const mainElanIdx = mainWf.indexOf('elan-init.sh');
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

    const gateIdx = prWf.indexOf('scripts/lean-pr-gate.ts');
    const elanIdx = prWf.indexOf('elan-init.sh');
    const npmCiIdx = prWf.indexOf('npm ci');
    const verifyIdx = prWf.indexOf('scripts/verify-lean.ts --check-spec');
    expect(gateIdx).toBeGreaterThan(-1);
    expect(gateIdx).toBeLessThan(elanIdx);
    expect(gateIdx).toBeLessThan(npmCiIdx);
    expect(elanIdx).toBeLessThan(verifyIdx);
  });
});
