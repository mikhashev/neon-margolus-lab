import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MargolusEngine } from '../src/core/engine.ts';
import { applyPreset } from '../src/core/presets.ts';
import { BASE_RULE } from '../src/core/rules.ts';
import { buildSubmissionFromEngine } from '../src/core/submission.ts';
import type { SnapshotParams } from '../src/core/types.ts';

const ROOT = process.cwd();
const CATALOGUE = path.join('public', 'experiments', 'community');
const tmpDirs: string[] = [];

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

/** A copy of what the verifier CLI reads, outside the clone. */
function copyVerifierInput(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nml-publish-'));
  tmpDirs.push(dir);
  for (const file of ['scripts', 'src/core', 'public/experiments/community', 'public/benchmarks']) {
    fs.cpSync(path.join(ROOT, file), path.join(dir, file), { recursive: true });
  }
  fs.cpSync(path.join(ROOT, 'public/formal-spec.json'), path.join(dir, 'public/formal-spec.json'));
  return dir;
}

/** Runs the verifier CLI on an issue, the way the CI jobs do, with the body in `ISSUE_BODY`. */
function verifyIssue(
  dir: string,
  args: string[],
  submission: unknown,
): { status: number | null; stdout: string; stderr: string } {
  const issueBody = `\`\`\`json neon-margolus-submission\n${JSON.stringify(submission)}\n\`\`\``;
  const run = spawnSync(process.execPath, ['scripts/verify-submissions.ts', '--verify-issue', ...args], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, ISSUE_BODY: issueBody },
  });
  return { status: run.status, stdout: run.stdout, stderr: run.stderr };
}

/** A published record no maintainer has corrected: one a new submission can still carry. */
function uncorrectedRecord(dir: string): { file: string; name: string; record: Record<string, unknown>; bytes: Buffer } {
  const community = path.join(dir, CATALOGUE);
  for (const name of fs.readdirSync(community).filter((f) => f.endsWith('.json') && f !== 'index.json').sort()) {
    const bytes = fs.readFileSync(path.join(community, name));
    const record = JSON.parse(bytes.toString('utf8')) as Record<string, unknown>;
    if (record.corrections === undefined && record.isObsoletedBy === undefined) {
      return { file: path.join(community, name), name, record, bytes };
    }
  }
  throw new Error('the catalogue holds no record without a correction; this test needs one');
}

describe('verify-submissions --write-community', () => {
  it('never rewrites a published record under its id, and leaves the same record as it is (ADR-001 D4)', () => {
    const dir = copyVerifierInput();
    const published = uncorrectedRecord(dir);
    const indexPath = path.join(dir, CATALOGUE, 'index.json');
    const indexBytes = fs.readFileSync(indexPath);

    // The same record posted again: verified, and nothing in the catalogue changes
    const again = verifyIssue(dir, ['--write-community'], published.record);
    expect(again.status, `${again.stdout}\n${again.stderr}`).toBe(0);
    expect(again.stdout).toContain(`already published as \`public/experiments/community/${published.name}\`: this record, unchanged`);
    expect(fs.readFileSync(published.file).equals(published.bytes)).toBe(true);
    expect(fs.readFileSync(indexPath).equals(indexBytes)).toBe(true);

    // Another record under the same id: the id is the date, the title and the stateHash, so another
    // hypothesis keeps it. The report on the issue says what will happen before anyone approves.
    const other: Record<string, unknown> = {
      ...published.record,
      hypothesis: `${String(published.record.hypothesis)} Posted again with another wording.`,
    };
    const report = verifyIssue(dir, [], other);
    expect(report.status, `${report.stdout}\n${report.stderr}`).toBe(0);
    expect(report.stdout).toContain(
      `a different record is already published under this ID as \`public/experiments/community/${published.name}\``,
    );

    // ...and the publish path refuses it, before writing anything
    const refused = verifyIssue(dir, ['--write-community'], other);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('Nothing was written: a different record is already published under this id');
    expect(refused.stderr).toContain('ADR-001 D4');
    expect(fs.readFileSync(published.file).equals(published.bytes)).toBe(true);
    expect(fs.readFileSync(indexPath).equals(indexBytes)).toBe(true);
  }, 120_000);

  it('still publishes a record the catalogue does not hold', () => {
    const dir = copyVerifierInput();
    const engine = new MargolusEngine({ width: 64, height: 64, rule: [...BASE_RULE] });
    const params: SnapshotParams = { seed: 'publish-guard', density: 0, preset: 'single', edited: false };
    applyPreset(engine, 'single', params.seed, 0);
    const fresh = buildSubmissionFromEngine(engine, params, {
      title: 'Publish path fixture',
      author: 'test-agent',
      authorType: 'agent',
      hypothesis: 'A record the catalogue does not hold is written by the publish path.',
      labVersion: '2.3.0',
      submittedAt: '2026-12-08T00:00:00.000Z',
    }).submission;
    const written = path.join(dir, CATALOGUE, `${fresh.id}.json`);
    expect(fs.existsSync(written), 'the fixture must not name a published record').toBe(false);
    const countBefore = (JSON.parse(fs.readFileSync(path.join(dir, CATALOGUE, 'index.json'), 'utf8')) as { count: number }).count;

    const first = verifyIssue(dir, ['--write-community'], fresh);
    expect(first.status, `${first.stdout}\n${first.stderr}`).toBe(0);
    expect(first.stdout).toContain('Added to community catalog');
    expect(fs.existsSync(written)).toBe(true);

    const second = verifyIssue(dir, ['--write-community'], fresh);
    expect(second.status, `${second.stdout}\n${second.stderr}`).toBe(0);
    expect(second.stdout).toContain('Already in the community catalog');
    expect(JSON.parse(fs.readFileSync(path.join(dir, CATALOGUE, 'index.json'), 'utf8'))).toMatchObject({ count: countBefore + 1 });
  }, 120_000);
});
