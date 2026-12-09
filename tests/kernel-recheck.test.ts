import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  ALLOWED_AXIOMS,
  buildNanodaConfig,
  describeExit,
  listBuiltNeonCoreModules,
  parseNanodaCheckedCount,
  planLeancheckerCalls,
  runKernelRecheck,
} from '../scripts/verify-lean.ts';

// Phase 7, step 1: leanchecker and nanoda_bin re-check the built library (scripts/verify-lean.ts
// --kernel-recheck-only). The end-to-end run needs the built library and is done in CI, not here.
describe('kernel re-check with nanoda', () => {
  it('permits exactly the three standard axioms and skips any other, so a use of one fails', () => {
    const config = buildNanodaConfig('/tmp/NeonCore.export');
    expect(config.permitted_axioms).toEqual([...ALLOWED_AXIOMS]);
    expect(config.unpermitted_axiom_hard_error).toBe(false);
    expect(config.use_stdin).toBe(false);
    expect(config.export_file_path).toBe('/tmp/NeonCore.export');
    expect(config).not.toHaveProperty('unsafe_permit_all_axioms');
  });

  it('reads the checked count from a success line and nothing from other output', () => {
    expect(
      parseNanodaCheckedCount(
        'Checked 60160 declarations with no typechecker errors, 1 pretty printer errors: [\n    "Unable to print axioms",\n]',
      ),
    ).toBe(60160);
    expect(parseNanodaCheckedCount("thread 'main' panicked at src/tc.rs:230:13:\ndeclaration not found in infer_const, sorryAx")).toBeNull();
    expect(parseNanodaCheckedCount('')).toBeNull();
  });
});

describe('kernel re-check with leanchecker', () => {
  it('lists the built NeonCore modules from their .olean files, one leanchecker call each', () => {
    const leanDir = fs.mkdtempSync(path.join(os.tmpdir(), 'neon-lib-'));
    try {
      expect(listBuiltNeonCoreModules(leanDir)).toEqual([]);
      const lib = path.join(leanDir, '.lake', 'build', 'lib', 'lean');
      fs.mkdirSync(path.join(lib, 'NeonCore', 'Sub'), { recursive: true });
      for (const f of ['NeonCore.olean', 'NeonCore/Torus.olean', 'NeonCore/Main.olean', 'NeonCore/Sub/Deep.olean']) {
        fs.writeFileSync(path.join(lib, f), '');
      }
      // Not modules: a sibling library, and the other files Lake writes beside an .olean.
      fs.writeFileSync(path.join(lib, 'Other.olean'), '');
      fs.writeFileSync(path.join(lib, 'NeonCore', 'Torus.ilean'), '');
      fs.writeFileSync(path.join(lib, 'NeonCore', 'Torus.olean.private'), '');
      expect(listBuiltNeonCoreModules(leanDir)).toEqual([
        'NeonCore',
        'NeonCore.Main',
        'NeonCore.Sub.Deep',
        'NeonCore.Torus',
      ]);
    } finally {
      fs.rmSync(leanDir, { recursive: true, force: true });
    }
  });

  it('says how a checker ended, decoding a 128 + N status as signal N', () => {
    expect(describeExit(0, null)).toBe('exit status 0');
    expect(describeExit(1, null)).toBe('exit status 1');
    expect(describeExit(null, 'SIGKILL')).toBe('killed by SIGKILL');
    expect(describeExit(null, null)).toBe('no exit status');
    // The Linux CI failure: leanchecker died of SIGSEGV and `lake env` reported 139.
    const segv = describeExit(139, null);
    expect(segv.startsWith('exit status 139 (128 + 11')).toBe(true);
    if (process.platform !== 'win32') {
      expect(segv).toBe('exit status 139 (128 + 11, SIGSEGV)');
    }
  });

  it('plans one module per call, with --fresh for every module whose name prefixes another', () => {
    // The live tree: only the root prefixes the others.
    expect(planLeancheckerCalls(['NeonCore', 'NeonCore.Block', 'NeonCore.Main', 'NeonCore.Rules', 'NeonCore.Torus'])).toEqual([
      ['leanchecker', '--fresh', 'NeonCore'],
      ['leanchecker', 'NeonCore.Block'],
      ['leanchecker', 'NeonCore.Main'],
      ['leanchecker', 'NeonCore.Rules'],
      ['leanchecker', 'NeonCore.Torus'],
    ]);
    // A mid-level module with a child gets --fresh too; a leaf never does, and a shared string
    // prefix without the dot (NeonCore.T vs NeonCore.Torus) is not a module prefix.
    expect(planLeancheckerCalls(['NeonCore', 'NeonCore.Sub', 'NeonCore.Sub.Deep', 'NeonCore.T', 'NeonCore.Torus'])).toEqual([
      ['leanchecker', '--fresh', 'NeonCore'],
      ['leanchecker', '--fresh', 'NeonCore.Sub'],
      ['leanchecker', 'NeonCore.Sub.Deep'],
      ['leanchecker', 'NeonCore.T'],
      ['leanchecker', 'NeonCore.Torus'],
    ]);
    expect(planLeancheckerCalls([])).toEqual([]);
  });

  // A stand-in for `lake`: node runs the script `env` in the library directory, so `lake env <tool>`
  // becomes `node env <tool>`. It logs each call and answers as the checkers do. This pins the lines
  // the step prints; that the real checkers answer this way is shown only by a run in CI.
  const fakeLake = `const fs = require('node:fs');
const [tool, ...rest] = process.argv.slice(2);
fs.appendFileSync(__dirname + '/calls.log', [tool, ...rest].join(' ') + '\\n');
const mode = process.env.FAKE_LAKE_MODE;
if (tool === 'leanchecker') {
  if (mode === 'segv' && rest.includes('--fresh')) { process.stderr.write('Segmentation fault\\n'); process.exit(139); }
  if (mode === 'stderr') process.stderr.write('a note from leanchecker\\n');
  process.exit(0);
}
if (tool === 'leanexport') { process.stdout.write('export\\n'); process.exit(0); }
if (tool === 'nanoda_bin') {
  process.stdout.write('Checked 60160 declarations with no typechecker errors, 1 pretty printer errors: [\\n    "Unable to print axioms",\\n]\\n');
  process.exit(0);
}
process.exit(2);
`;

  function withFakeBuiltLibrary(run: (leanDir: string) => void): void {
    const leanDir = fs.mkdtempSync(path.join(os.tmpdir(), 'neon-fake-lake-'));
    try {
      const lib = path.join(leanDir, '.lake', 'build', 'lib', 'lean');
      fs.mkdirSync(path.join(lib, 'NeonCore'), { recursive: true });
      for (const f of ['NeonCore.olean', 'NeonCore/Main.olean', 'NeonCore/Torus.olean']) {
        fs.writeFileSync(path.join(lib, f), '');
      }
      fs.writeFileSync(path.join(leanDir, 'env'), fakeLake);
      run(leanDir);
    } finally {
      fs.rmSync(leanDir, { recursive: true, force: true });
    }
  }

  it('prints the lines a green run is read by: the leanchecker summary, the nanoda_bin count and its whole report', () => {
    withFakeBuiltLibrary((leanDir) => {
      const log = vi.spyOn(console, 'log').mockImplementation(() => {});
      const err = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        runKernelRecheck(process.execPath, leanDir, { ...process.env, FAKE_LAKE_MODE: 'stderr' });
        expect(log.mock.calls.map((c) => c[0])).toEqual([
          'leanchecker: 3 NeonCore module(s) replayed through the kernel without error, one per call (NeonCore with --fresh, NeonCore.Main, NeonCore.Torus).',
          'nanoda_bin: checked 60160 exported declarations (NeonCore with Init) with no type-checker errors.',
          'nanoda_bin said: Checked 60160 declarations with no typechecker errors, 1 pretty printer errors: [ "Unable to print axioms", ]',
        ]);
        // A checker that passed but wrote to stderr is named in the log, once per call.
        expect(err.mock.calls.map((c) => c[0])).toEqual([
          'lake env leanchecker --fresh NeonCore passed and wrote to stderr:\na note from leanchecker',
          'lake env leanchecker NeonCore.Main passed and wrote to stderr:\na note from leanchecker',
          'lake env leanchecker NeonCore.Torus passed and wrote to stderr:\na note from leanchecker',
        ]);
      } finally {
        log.mockRestore();
        err.mockRestore();
      }
      const calls = fs.readFileSync(path.join(leanDir, 'calls.log'), 'utf-8').trim().split('\n');
      expect(calls.slice(0, 4)).toEqual([
        'leanchecker --fresh NeonCore',
        'leanchecker NeonCore.Main',
        'leanchecker NeonCore.Torus',
        'leanexport NeonCore',
      ]);
      expect(calls[4]).toMatch(/^nanoda_bin .*nanoda\.json$/);
      expect(calls).toHaveLength(5);
    });
  });

  it('stops at a checker that dies, naming its exit status and stderr, and prints no summary', () => {
    withFakeBuiltLibrary((leanDir) => {
      const log = vi.spyOn(console, 'log').mockImplementation(() => {});
      try {
        expect(() => runKernelRecheck(process.execPath, leanDir, { ...process.env, FAKE_LAKE_MODE: 'segv' })).toThrow(
          /^lake env leanchecker --fresh NeonCore failed: exit status 139 \(128 \+ 11[^\n]*\nSegmentation fault$/,
        );
        expect(log).not.toHaveBeenCalled();
      } finally {
        log.mockRestore();
      }
      expect(fs.readFileSync(path.join(leanDir, 'calls.log'), 'utf-8')).toBe('leanchecker --fresh NeonCore\n');
    });
  });

  it('refuses to report a re-check when no NeonCore module is built, before running any checker', () => {
    const leanDir = fs.mkdtempSync(path.join(os.tmpdir(), 'neon-unbuilt-'));
    try {
      // A lake command that cannot exist: reaching it would fail with "could not run" instead.
      expect(() => runKernelRecheck(path.join(leanDir, 'no-such-lake'), leanDir, process.env)).toThrow(/--check-spec/);
    } finally {
      fs.rmSync(leanDir, { recursive: true, force: true });
    }
  });
});
