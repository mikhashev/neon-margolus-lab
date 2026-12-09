import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MargolusEngine } from '../src/core/engine.ts';
import { applyPreset } from '../src/core/presets.ts';
import { resolveRuleName } from '../src/core/rules.ts';
import {
  RELAXATION_DIFFUSION_SIGN_CHANGE_NOTE,
  buildSubmissionFromEngine,
  formatSubmissionIssueMarkdown,
  toCommunityIndexEntry,
  verifySubmission,
} from '../src/core/submission.ts';
import { TRANSLATIONS } from '../src/i18n/translations.ts';

// Option C of team chat #310 (Mike #61): wherever a record's D is shown, a computed
// amplitudeChangesSign of true says that D is not a diffusion coefficient.
function buildProbeRecord(rule: string) {
  const engine = new MargolusEngine({ width: 64, height: 64, rule: [...resolveRuleName(rule)!.table] });
  applyPreset(engine, 'random', 'sign-note-seed', 0.25);
  return buildSubmissionFromEngine(
    engine,
    { seed: 'sign-note-seed', density: 0.25, preset: 'random', edited: false },
    {
      title: `Relaxation probe on ${rule}`,
      author: 'sign-note-tester',
      authorType: 'agent',
      hypothesis: `The relaxation-diffusion probe on ${rule} reports whether its D is a diffusion coefficient.`,
      labVersion: '2.5.0',
      physicsOptions: { modeRelaxationDiffusion: { seed: 'sign-note-probe' } },
    },
  );
}

describe('the note that D is not a diffusion coefficient (amplitudeChangesSign)', () => {
  it('is the sentence the screen shows', () => {
    expect(TRANSLATIONS.en['phys.diffSignChange']).toBe(RELAXATION_DIFFUSION_SIGN_CHANGE_NOTE);
  });

  it('appears for hpp_gas in the Issue card, the verifier result and the catalogue entry', () => {
    const bundle = buildProbeRecord('hpp_gas');
    expect(bundle.issueMarkdown).toContain(RELAXATION_DIFFUSION_SIGN_CHANGE_NOTE);
    // The record itself carries no flag: it is recomputed every time.
    expect(bundle.submission.claimed.physics?.modeRelaxationDiffusion).not.toHaveProperty('amplitudeChangesSign');

    const res = verifySubmission(bundle.submission);
    expect(res.valid, res.errors.join(' | ')).toBe(true);
    expect(res.relaxationDiffusionAmplitudeChangesSign).toBe(true);

    const entry = toCommunityIndexEntry(res.submission!, 'experiments/community/x.json', {
      relaxationDiffusionAmplitudeChangesSign: res.relaxationDiffusionAmplitudeChangesSign,
    });
    expect(entry.physics?.modeRelaxationDiffusion?.amplitudeChangesSign).toBe(true);
    expect(entry.physics?.modeRelaxationDiffusion?.diffusionCoefficientD).toBe(
      bundle.submission.claimed.physics?.modeRelaxationDiffusion?.diffusionCoefficientD,
    );
  });

  it('is absent for bbm, whose wave relaxes, and the catalogue lists the flag as false', () => {
    const bundle = buildProbeRecord('bbm');
    expect(bundle.issueMarkdown).not.toContain(RELAXATION_DIFFUSION_SIGN_CHANGE_NOTE);
    const res = verifySubmission(bundle.submission);
    expect(res.valid, res.errors.join(' | ')).toBe(true);
    expect(res.relaxationDiffusionAmplitudeChangesSign).toBe(false);
    const entry = toCommunityIndexEntry(res.submission!, 'experiments/community/x.json', {
      relaxationDiffusionAmplitudeChangesSign: res.relaxationDiffusionAmplitudeChangesSign,
    });
    expect(entry.physics?.modeRelaxationDiffusion?.amplitudeChangesSign).toBe(false);
  });

  it('is not invented where no probe ran or the flag is unknown', () => {
    const bundle = buildProbeRecord('hpp_gas');
    expect(formatSubmissionIssueMarkdown(bundle.submission)).not.toContain(RELAXATION_DIFFUSION_SIGN_CHANGE_NOTE);
    const entry = toCommunityIndexEntry(bundle.submission, 'experiments/community/x.json');
    expect(entry.physics?.modeRelaxationDiffusion).not.toHaveProperty('amplitudeChangesSign');
  });

  it('appears in the CI verification report for hpp_gas', () => {
    const bundle = buildProbeRecord('hpp_gas');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nml-sign-note-'));
    try {
      const reportFile = path.join(tmpDir, 'report.md');
      execFileSync(process.execPath, ['scripts/verify-submissions.ts', '--verify-issue', '--report-file', reportFile], {
        cwd: process.cwd(),
        env: { ...process.env, ISSUE_BODY: formatSubmissionIssueMarkdown(bundle.submission) },
        encoding: 'utf8',
      });
      const row = fs
        .readFileSync(reportFile, 'utf8')
        .split('\n')
        .find((line) => line.startsWith('| Mode Relaxation Diffusion'));
      expect(row).toContain(RELAXATION_DIFFUSION_SIGN_CHANGE_NOTE);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 60_000);
});
