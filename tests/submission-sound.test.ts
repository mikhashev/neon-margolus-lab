import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MargolusEngine } from '../src/core/engine.ts';
import { applyPreset } from '../src/core/presets.ts';
import { HPP_GAS_RULE } from '../src/core/rules.ts';
import { renderNotes } from '../src/core/sound/render.ts';
import {
  COMPUTE_CLASS_CELL_STEPS,
  MAX_SOUND_CELL_STEPS,
  SOUND_GAS_CELL_STEPS,
  type SubmissionClaimedSound,
  buildSubmissionFromEngine,
  estimateSubmissionCellSteps,
  formatSubmissionIssueMarkdown,
  recordComputeClass,
  verifySubmission,
} from '../src/core/submission.ts';
import { parseAndValidateImport } from '../src/core/serialization.ts';
import type { SnapshotParams } from '../src/core/types.ts';

const NOTES = [
  { pitch: 60, velocity: 100, start: 0, end: 0.5 },
  { pitch: 64, velocity: 90, start: 0.5, end: 1 },
];

function claimedSound(excitation: 'gas' | 'noise', seed: number): SubmissionClaimedSound {
  const r = renderNotes({ instrument: 'clavichord', excitation, seed, notes: NOTES });
  return { instrument: 'clavichord', excitation, seed, notes: NOTES, soundVersion: r.soundVersion, pcmSha256: r.pcmSha256 };
}

function build(sound?: SubmissionClaimedSound) {
  const engine = new MargolusEngine({ width: 32, height: 32, rule: [...HPP_GAS_RULE] });
  const params: SnapshotParams = { seed: 'sound', density: 0.2, preset: 'random', edited: false };
  applyPreset(engine, params.preset, params.seed, params.density);
  return buildSubmissionFromEngine(engine, params, {
    title: 'A sound on the gas',
    hypothesis: 'The same notes and seed give the same PCM hash in CI.',
    labVersion: '2.6.0',
    submittedAt: '2026-12-11T10:00:00.000Z',
    ...(sound ? { sound } : {}),
  }).submission;
}

describe('claimed.sound (ADR-005 D5)', () => {
  const noise = claimedSound('noise', 7);

  it('a record with a sound is rendered again and holds when the hash is equal', () => {
    const sub = build(noise);
    expect(sub.claimed.sound?.pcmSha256).toBe(noise.pcmSha256);
    const res = verifySubmission(sub);
    expect(res.errors).toEqual([]);
    expect(res.valid).toBe(true);
    expect(res.computeClass).toBe('submission'); // noise costs no cell-steps: no wider class
    expect(res.recomputed?.sound?.pcmSha256).toBe(noise.pcmSha256);
  }, 30_000);

  it('a wrong hash, a change of note or seed is found by the render', () => {
    const sub = build(noise);
    const tampered = structuredClone(sub);
    tampered.claimed.sound!.seed = 8;
    const res = verifySubmission(tampered);
    expect(res.valid).toBe(false);
    expect(res.errors.join(' ')).toMatch(/claimed\.sound\.pcmSha256 mismatch/);
  }, 30_000);

  it('the relay class refuses any sound, noise included, before any work', () => {
    const res = verifySubmission(build(noise), { computeClass: 'relay' });
    expect(res.valid).toBe(false);
    expect(res.errorCode).toBe('E_SOUND_NOT_ALLOWED_ON_RELAY');
  });

  it('the shape is checked: catalogue limits, a kept soundVersion, a hex hash and no PCM', () => {
    const sub = build(noise);
    const withPatch = (patch: Record<string, unknown>) => {
      const s = structuredClone(sub) as unknown as { claimed: { sound: Record<string, unknown> } };
      Object.assign(s.claimed.sound, patch);
      return verifySubmission(s).errors.join(' ');
    };
    expect(withPatch({ notes: Array(65).fill(NOTES[0]) })).toMatch(/between 1 and 64 notes/);
    expect(withPatch({ notes: [{ pitch: 60, velocity: 90, start: 0, end: 10.5 }] })).toMatch(/end <= 10 s/);
    expect(withPatch({ soundVersion: '0' })).toMatch(/names no renderer/);
    expect(withPatch({ pcmSha256: 'ABC' })).toMatch(/64 lowercase hexadecimal/);
    expect(withPatch({ pcmBase64: 'AAAA' })).toMatch(/unknown keys: pcmBase64/);
    expect(withPatch({ seed: 0 })).toMatch(/seed 0/);
  });

  it('the estimate counts one gas excitation, and noise none; the class follows the record', () => {
    const plain = build();
    const base = estimateSubmissionCellSteps(plain)!;
    const gasSub = structuredClone(plain);
    gasSub.claimed.sound = { ...noise, excitation: 'gas' };
    expect(estimateSubmissionCellSteps(gasSub)).toBe(base + SOUND_GAS_CELL_STEPS);
    expect(estimateSubmissionCellSteps(build(noise))).toBe(base);
    expect(SOUND_GAS_CELL_STEPS).toBe(468_750 * 64 * 64);
    expect(COMPUTE_CLASS_CELL_STEPS.sound).toBe(MAX_SOUND_CELL_STEPS);
    expect(base + SOUND_GAS_CELL_STEPS).toBeLessThanOrEqual(MAX_SOUND_CELL_STEPS);
    expect(recordComputeClass(plain)).toBe('submission');
    expect(recordComputeClass(gasSub)).toBe('sound');
    expect(recordComputeClass(build(noise))).toBe('submission');
  });

  it('a sound never widens what the lattice may cost (Anti and Zcode, team chat 149-150)', () => {
    // 128x128 preset run 500 steps, reversibility 2000: 73.7e6 cell-steps of lattice, above the 50e6 of a record
    const engine = new MargolusEngine({ width: 128, height: 128, rule: [...HPP_GAS_RULE] });
    const params: SnapshotParams = { seed: 'big', density: 0.2, preset: 'random', edited: false };
    applyPreset(engine, params.preset, params.seed, params.density);
    for (let i = 0; i < 500; i += 1) engine.stepForward();
    const big = (sound?: SubmissionClaimedSound) =>
      buildSubmissionFromEngine(engine, params, {
        hypothesis: 'The same notes and seed give the same PCM hash in CI.',
        labVersion: '2.6.0',
        reversibilityCheckSteps: 2000,
        ...(sound ? { sound } : {}),
      }).submission;
    const lattice = estimateSubmissionCellSteps(big())!;
    expect(lattice).toBe(128 * 128 * (500 + 2 * 2000));
    expect(verifySubmission(big(), { estimateOnly: true }).errorCode).toBe('E_COMPUTE_LIMIT');
    expect(verifySubmission(big(noise), { estimateOnly: true }).errorCode).toBe('E_COMPUTE_LIMIT');
    const gas = verifySubmission(big({ ...noise, excitation: 'gas' }), { estimateOnly: true });
    expect(gas.errorCode).toBe('E_COMPUTE_LIMIT');
    expect(gas.computeClass).toBe('sound');
    expect(gas.errors.join(' ')).toMatch(/the sound class pays for the gas only/);
  });

  it('the lab imports a record with a gas sound without rendering it, and still checks its shape', () => {
    const sub = build(claimedSound('gas', 0x2545f491));
    const started = Date.now();
    const imported = parseAndValidateImport(JSON.stringify(sub));
    expect(Date.now() - started).toBeLessThan(1500);
    expect(imported.snapshot?.width).toBe(32);
    const bad = structuredClone(sub);
    bad.claimed.sound!.pcmSha256 = 'nothex';
    expect(() => parseAndValidateImport(JSON.stringify(bad))).toThrow(/64 lowercase hexadecimal/);
  }, 60_000);

  it('a gas sound verifies under the sound class and not under the submission class', () => {
    const sub = build(claimedSound('gas', 0x2545f491));
    expect(verifySubmission(sub, { computeClass: 'submission' }).errorCode).toBe('E_COMPUTE_LIMIT');
    const res = verifySubmission(sub);
    expect(res.errors).toEqual([]);
    expect(res.computeClass).toBe('sound');
  }, 60_000);

  it('the Issue job renders the sound under the sound class and reports it with the runner time', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nml-sound-report-'));
    try {
      const reportFile = path.join(dir, 'report.md');
      const stdout = execFileSync(
        process.execPath,
        ['scripts/verify-submissions.ts', '--verify-issue', '--compute-class', 'submission', '--report-file', reportFile],
        {
          cwd: process.cwd(),
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
          env: { ...process.env, ISSUE_BODY: formatSubmissionIssueMarkdown(build(claimedSound('gas', 0x2545f491))) },
        },
      );
      expect(stdout).toContain('### Verification Report: PASSED');
      const report = fs.readFileSync(reportFile, 'utf8');
      expect(report).toMatch(/\| Sound \| 2 notes on the `clavichord`, excitation `gas`, seed `625341585`: pcmSha256 `[0-9a-f]{16}\.\.\.` rendered again in CI, equal/);
      expect(report).toMatch(/\*\*Sound compute:\*\* class `sound`, \d+ estimated cell-steps, \d+\.\d s on this runner\./);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});
