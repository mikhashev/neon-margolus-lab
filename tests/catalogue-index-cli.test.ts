import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const ROOT = process.cwd();
const tmpDirs: string[] = [];

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

/** A copy of what the verifier CLI reads, outside the clone. */
function copyVerifierInput(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nml-index-check-'));
  tmpDirs.push(dir);
  for (const file of ['scripts', 'src/core', 'public/experiments/community', 'public/benchmarks']) {
    fs.cpSync(path.join(ROOT, file), path.join(dir, file), { recursive: true });
  }
  fs.cpSync(path.join(ROOT, 'public/formal-spec.json'), path.join(dir, 'public/formal-spec.json'));
  return dir;
}

function checkIndex(dir: string): { status: number | null; stdout: string; stderr: string } {
  const run = spawnSync(process.execPath, ['scripts/verify-submissions.ts', '--check-index'], {
    cwd: dir,
    encoding: 'utf8',
  });
  return { status: run.status, stdout: run.stdout, stderr: run.stderr };
}

describe('verify-submissions --check-index', () => {
  it('compares the catalogue index by content: CRLF line endings are not a stale index, a change is', () => {
    const dir = copyVerifierInput();
    const indexPath = path.join(dir, 'public/experiments/community/index.json');
    const pristine = checkIndex(dir);
    expect(pristine.status, `${pristine.stdout}\n${pristine.stderr}`).toBe(0);

    // A Windows checkout with core.autocrlf=true writes CRLF; the content is the same index
    const asLF = fs.readFileSync(indexPath, 'utf8').replace(/\r\n/g, '\n');
    fs.writeFileSync(indexPath, asLF.replace(/\n/g, '\r\n'));
    const crlf = checkIndex(dir);
    expect(crlf.status, `${crlf.stdout}\n${crlf.stderr}`).toBe(0);
    expect(crlf.stdout).toContain('is up to date');

    const changed = JSON.parse(asLF) as { count: number };
    changed.count += 1;
    fs.writeFileSync(indexPath, JSON.stringify(changed, null, 2));
    const refused = checkIndex(dir);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('is out of date');
  }, 60_000);
});
