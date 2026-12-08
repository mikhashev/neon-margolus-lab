import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { AGENT_PROTOCOL_VERSION } from '../src/agent/AgentProtocol.ts';
import { verifySubmission } from '../src/core/submission.ts';
import { LAB_VERSION, compareLabVersions, parseLabVersion } from '../src/core/version.ts';

// LAB-VERSION-CHECK-CANNOT-FAIL: labVersion used to pass as any non-empty string.
const RECORD = path.join(
  process.cwd(),
  'public/experiments/community/2026-12-08-cluster-block-entropy-a-one-step-fall-th-3e230dfe.json',
);

function recordWith(labVersion: unknown): Record<string, unknown> {
  const record = JSON.parse(fs.readFileSync(RECORD, 'utf8')) as Record<string, unknown>;
  return { ...record, labVersion };
}

describe('labVersion', () => {
  it('is one constant shared by the verifier and the agent protocol', () => {
    expect(AGENT_PROTOCOL_VERSION).toBe(LAB_VERSION);
    const pkg = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8')) as { version: string };
    expect(pkg.version).toBe(LAB_VERSION);
  });

  it('compares MAJOR.MINOR.PATCH numerically and refuses other shapes', () => {
    expect(parseLabVersion('2.10.0')).toEqual([2, 10, 0]);
    expect(compareLabVersions(parseLabVersion('2.10.0')!, parseLabVersion('2.9.9')!)).toBeGreaterThan(0);
    for (const bad of ['v2.4.0', '2.4', '2.4.0-rc1', '02.4.0', 'latest', '']) {
      expect(parseLabVersion(bad), bad).toBeNull();
    }
  });

  it('accepts the current and older versions, refuses a newer one and a non-version', () => {
    expect(verifySubmission(recordWith(LAB_VERSION), { allowCorrections: true }).errors).toEqual([]);
    expect(verifySubmission(recordWith('1.5.0'), { allowCorrections: true }).errors).toEqual([]);

    const [major] = parseLabVersion(LAB_VERSION)!;
    const future = verifySubmission(recordWith(`${major + 1}.0.0`), { allowCorrections: true });
    expect(future.valid).toBe(false);
    expect(future.errors.join(' ')).toMatch(/newer than this verifier/);

    const notAVersion = verifySubmission(recordWith('any string'), { allowCorrections: true });
    expect(notAVersion.valid).toBe(false);
    expect(notAVersion.errors.join(' ')).toMatch(/MAJOR\.MINOR\.PATCH/);
  });
});
