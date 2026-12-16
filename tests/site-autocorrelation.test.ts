import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { referenceApplyPartition } from '../src/core/referenceEngine.ts';
import { startState } from '../scripts/local-count-periodic-part.ts';
import { RULE_TABLES, startSeed } from '../scripts/diagonal-dynamic-exponent.ts';
import { against, analyseSite, ensemble, octaveSlopes, readSite, runSiteStart, tailSlope, type SiteStart } from '../scripts/site-autocorrelation.ts';

describe('site autocorrelation (plan docs/plans/hpp-gas-site-autocorrelation.md)', () => {
  it('nu(l) equals the direct sum over cells and time origins, stepping with the reference engine', () => {
    const size = 16, steps = 40, maxLag = 12;
    for (const rule of ['hpp_gas', 'control-a'] as const) {
      const r = runSiteStart(rule, '0.25', 3, size, steps, maxLag);
      let g = startState(size, 0.25, startSeed(rule, '0.25', size, 3));
      const frames: Uint8Array[] = [];
      for (let t = 0; t <= steps; t += 1) {
        if (t % 2 === 0) frames.push(g.slice());
        if (t === steps) break;
        const next = new Uint8Array(g.length);
        referenceApplyPartition(g, next, size, size, (t % 2) as 0 | 1, RULE_TABLES[rule]);
        g = next;
      }
      const n = size * size;
      const rho = frames[0].reduce((a, b) => a + b, 0) / n;
      expect(r.rhoHat).toBe(rho);
      for (let j = 0; j <= maxLag / 2; j += 1) {
        let acc = 0, count = 0;
        for (let i = j; i < frames.length; i += 1) {
          let s = 0;
          for (let x = 0; x < n; x += 1) s += (frames[i][x] - rho) * (frames[i - j][x] - rho);
          acc += s / n;
          count += 1;
        }
        expect(r.nu[j]).toBeCloseTo(acc / count, 12);
      }
      expect(r.massKept).toBe(true);
      expect(r.lineMomentumKept).toBe(rule === 'hpp_gas' ? true : null);
    }
  });

  it('the tail slope of a pure power law is its exponent, and every octave slope too', () => {
    const nu = Array.from({ length: 129 }, (_, j) => (j === 0 ? 1 : 0.3 * (2 * j) ** (-2 / 3)));
    expect(tailSlope(nu)).toBeCloseTo(-2 / 3, 12);
    for (const s of octaveSlopes(nu)) expect(s).toBeCloseTo(-2 / 3, 12);
    const negative = nu.slice();
    negative[64] = -1e-9;
    expect(tailSlope(negative)).toBeNull();
  });

  it('the ensemble is the weighted mean of the starts', () => {
    const mk = (v: number): SiteStart => ({ start: 1, seed: 1, rhoHat: 0.25, nu: [v, v / 2], massKept: true, lineMomentumKept: null });
    const e = ensemble([mk(1), mk(3)], new Float64Array([3, 1]));
    expect(e[0]).toBeCloseTo(1.5, 15);
    expect(e[1]).toBeCloseTo(0.75, 15);
  });

  it('reads every outcome of the plan, section 3', () => {
    expect(against([-0.6, -0.55], [-0.64, -0.52])).toBe('inside');
    expect(against([-0.7, -0.66], [-0.64, -0.52])).toBe('outside');
    expect(against([-0.66, -0.6], [-0.64, -0.52])).toBe('neither');
    expect(against(null, [-0.64, -0.52])).toBe('none');
    const ok = { 'control-a|0.25': [-1.05, -1.0], 'control-a|0.5': [-1.1, -0.95] };
    const base = { ...ok, 'hpp_gas|0.25': [-0.6, -0.56], 'hpp_gas|0.5': [-0.52, -0.48] };
    expect(readSite(base, [0.03, 0.09])).toEqual({ r1: 'agrees with the 1986 curve', r2: 'falls more slowly at half filling', r2b: 'near -1/2', r3: { '0.25': 'inside', '0.5': 'inside' }, controlNote: false, curveNote: false });
    expect(readSite({ ...base, 'hpp_gas|0.25': [-0.75, -0.7] }, [-0.09, -0.02]).r1).toBe('disagrees with the 1986 curve');
    expect(readSite({ ...base, 'hpp_gas|0.25': [-0.75, -0.7] }, [-0.09, -0.02]).curveNote).toBe(true);
    expect(readSite({ ...base, 'hpp_gas|0.25': [-0.66, -0.6] }, [-0.09, -0.02]).r2).toBe('falls faster at half filling');
    expect(readSite({ ...base, 'hpp_gas|0.25': [-0.66, -0.6] }, [-0.01, 0.02]).r1).toBe('not resolved');
    expect(readSite(base, [-0.01, 0.02]).r2).toBe('no difference resolved');
    expect(readSite({ ...base, 'hpp_gas|0.5': [-1.0, -0.95] }, null).r2b).toBe('near -1');
    expect(readSite({ ...base, 'hpp_gas|0.5': [-0.7, -0.62] }, null).r2b).toBe('another exponent');
    expect(readSite({ ...base, 'hpp_gas|0.5': [-0.7, -0.62] }, null).r2).toBe('no data');
    expect(readSite({ ...base, 'control-a|0.5': [-0.85, -0.75] }, null).controlNote).toBe(true);
    expect(readSite({}, null).r1).toBe('no data');
  });

  it('analyse refuses data with a failed exact check', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-ac-'));
    try {
      const bad: SiteStart = { start: 1, seed: 1, rhoHat: 0.25, nu: Array(129).fill(0.01), massKept: false, lineMomentumKept: true };
      fs.writeFileSync(path.join(dir, 'hpp_gas-rho0.25.jsonl'), `${JSON.stringify(bad)}\n`);
      fs.writeFileSync(path.join(dir, 'hpp_gas-rho0.25.meta.json'), '{"planSha256":null}\n');
      expect(() => analyseSite(dir, 10)).toThrow(/failed an exact check/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('run refuses hpp_gas without the plan and its hash', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-ac-'));
    try {
      const r = spawnSync(process.execPath, ['scripts/site-autocorrelation.ts', 'run', '--rule', 'hpp_gas', '--rho', '0.25', '--starts', '1', '--data', dir], { encoding: 'utf8' });
      expect(r.status).toBe(2);
      expect(r.stderr).toContain('hpp_gas runs only under the frozen plan');
      const bad = spawnSync(process.execPath, ['scripts/site-autocorrelation.ts', 'run', '--rule', 'control-a', '--rho', '0.25', '--starts', 'x', '--data', dir], { encoding: 'utf8' });
      expect(bad.status).toBe(2);
      expect(bad.stderr).toContain('--starts must be a positive integer');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
