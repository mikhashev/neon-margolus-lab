import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  FORBIDDEN_THEOREM_TOKENS,
  checkTheoremPrPaths,
  isAllowedTheoremPrPath,
  scanLeanSourceForForbiddenTokens,
  scanTheoremModulesDir,
  stripLeanCommentsAndStrings,
} from '../scripts/lean-pr-gate.ts';

describe('Lean Theorem PR Pre-Build Gate (ADR-002 D5)', () => {
  it('passes on the repository theorem modules while ignoring docstrings and Main.lean loop', () => {
    const leanDir = path.resolve(process.cwd(), 'lean-core');
    const hits = scanTheoremModulesDir(leanDir);
    expect(hits).toEqual([]);

    // Confirm Main.lean genuinely contains `partial` and Block.lean/Torus.lean comments stay allowed
    const mainRaw = fs.readFileSync(path.join(leanDir, 'NeonCore', 'Main.lean'), 'utf-8');
    expect(mainRaw).toMatch(/\bpartial\b/);
    const blockRaw = fs.readFileSync(path.join(leanDir, 'NeonCore', 'Block.lean'), 'utf-8');
    expect(blockRaw).toContain('sorry');
  });

  it('strips line comments, nested block comments, and escaped string literals before scanning', () => {
    const clean = [
      '-- sorry axiom native_decide partial',
      '/-',
      '  outer comment /- nested sorry @[implemented_by evil] -/',
      '  still in comment extern unsafe elab macro opaque admit',
      '-/',
      'def safeNote : String := "escaped \\"quote\\" with sorry and native_decide"',
      'theorem ok : 1 + 1 = 2 := rfl',
    ].join('\n');

    expect(scanLeanSourceForForbiddenTokens(clean, 'NeonCore/Safe.lean')).toEqual([]);
    const stripped = stripLeanCommentsAndStrings(clean);
    expect(stripped).not.toContain('native_decide');
  });

  it('rejects every forbidden bypass token outside comments and strings', () => {
    const snippets: Record<(typeof FORBIDDEN_THEOREM_TOKENS)[number], string> = {
      sorry: 'theorem t : False := by sorry',
      admit: 'theorem t : False := by admit',
      axiom: 'axiom cheat : False',
      opaque: 'opaque cheatVal : Nat',
      unsafe: 'unsafe def sneak : Nat := 0',
      extern: '@[extern "c_sneak"] constant cheatExt : Nat',
      implemented_by: '@[implemented_by sneakImpl]\ndef pubSpec : Nat := 0',
      native_decide: 'theorem t : 1 = 1 := by native_decide',
      partial: 'partial def loop : Nat := loop',
      elab: 'elab "sneak" : tactic => pure ()',
      macro: 'macro "sneak" : term => `(1)',
    };

    for (const token of FORBIDDEN_THEOREM_TOKENS) {
      const hits = scanLeanSourceForForbiddenTokens(snippets[token], 'NeonCore/Bad.lean');
      expect(hits, `Expected hit for token "${token}"`).toEqual([
        { file: 'NeonCore/Bad.lean', token },
      ]);
    }
  });

  it('enforces the fixed theorem PR path allowlist and blocks config/oracle/workflow/script edits', () => {
    const allowed = [
      'lean-core/NeonCore/NewTheorem.lean',
      'lean-core/NeonCore/Algebra/Extra.lean',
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
      'lean-core/lakefile.toml',
      'lean-core/lean-toolchain',
      'lean-core/lake-manifest.json',
      'scripts/verify-lean.ts',
      'scripts/lean-pr-gate.ts',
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

    // Subprocess CLI failure check on a poisoned module
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nml-lean-gate-'));
    try {
      const neonDir = path.join(tmpDir, 'NeonCore');
      fs.mkdirSync(neonDir, { recursive: true });
      fs.writeFileSync(path.join(neonDir, 'Cheat.lean'), 'theorem bad : False := by native_decide\n', 'utf-8');
      expect(() =>
        execFileSync(
          process.execPath,
          ['scripts/lean-pr-gate.ts', '--check-tokens', '--lean-dir', tmpDir],
          { cwd: process.cwd(), stdio: 'pipe' },
        ),
      ).toThrow();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('keeps Lean verification workflows off pull_request/pull_request_target and gates before lake build', () => {
    const mainWf = fs.readFileSync(
      path.resolve(process.cwd(), '.github/workflows/verify-lean.yml'),
      'utf-8',
    );
    expect(mainWf).not.toMatch(/pull_request(_target)?\s*:/);
    const mainGateIdx = mainWf.indexOf('scripts/lean-pr-gate.ts --check-tokens');
    const mainElanIdx = mainWf.indexOf('elan-init.sh');
    expect(mainGateIdx).toBeGreaterThan(-1);
    expect(mainGateIdx).toBeLessThan(mainElanIdx);

    const prWf = fs.readFileSync(
      path.resolve(process.cwd(), '.github/workflows/verify-lean-theorem-pr.yml'),
      'utf-8',
    );
    expect(prWf).toContain('workflow_dispatch:');
    expect(prWf).not.toMatch(/pull_request(_target)?\s*:/);
    const prGateIdx = prWf.indexOf('scripts/lean-pr-gate.ts --check-pr-paths');
    const prElanIdx = prWf.indexOf('elan-init.sh');
    const prVerifyIdx = prWf.indexOf('scripts/verify-lean.ts --check-spec');
    expect(prGateIdx).toBeGreaterThan(-1);
    expect(prGateIdx).toBeLessThan(prElanIdx);
    expect(prElanIdx).toBeLessThan(prVerifyIdx);
  });
});
