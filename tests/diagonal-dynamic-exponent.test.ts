import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { referenceApplyPartition } from '../src/core/referenceEngine.ts';
import { applyPartitionFast } from '../src/core/engine.ts';
import { startState } from '../scripts/local-count-periodic-part.ts';
import {
  RULE_TABLES,
  analyse,
  decide,
  FAST_TAU_STEPS,
  REQUIRED_SIZES,
  crossCorrelation,
  decayTime,
  dynamicExponent,
  lineMode,
  lineSums,
  newLineSums,
  runAll,
  runStart,
  startSeed,
} from '../scripts/diagonal-dynamic-exponent.ts';

const L = 16;
const tables = (n: number) => {
  const c = new Float64Array(n), s = new Float64Array(n);
  for (let k = 0; k < n; k += 1) { c[k] = Math.cos((2 * Math.PI * k) / n); s[k] = Math.sin((2 * Math.PI * k) / n); }
  return [c, s] as const;
};

describe('scripts/diagonal-dynamic-exponent.ts', () => {
  it('steps exactly as referenceApplyPartition from phase 0, for all three rules', () => {
    for (const table of Object.values(RULE_TABLES)) {
      let a: Uint8Array = startState(L, 0.37, 99);
      let b: Uint8Array = a.slice();
      let a2: Uint8Array = new Uint8Array(a.length);
      let b2: Uint8Array = new Uint8Array(a.length);
      for (let t = 0; t < 40; t += 1) {
        applyPartitionFast(a, a2, L, L, (t % 2) as 0 | 1, table);
        referenceApplyPartition(b, b2, L, L, (t % 2) as 0 | 1, table);
        [a, a2] = [a2, a];
        [b, b2] = [b2, b];
        expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
      }
    }
  });

  it('computes each diagonal mode from line sums as the direct double sum does', () => {
    const cells = startState(L, 0.41, 7);
    const sums = newLineSums(L);
    lineSums(cells, L, sums);
    const [cosT, sinT] = tables(L);
    const out = new Float64Array(2);
    for (const m of [1, 2]) {
      // Direct sums with roles at an even step: a = (even, even) +1, d = (odd, odd) -1; c = (even, odd) +1, b = (odd, even) -1.
      const direct = { massPlus: [0, 0], momPlus: [0, 0], massMinus: [0, 0], momMinus: [0, 0] };
      for (let y = 0; y < L; y += 1) for (let x = 0; x < L; x += 1) {
        const n = cells[y * L + x];
        const u1 = x % 2 === 0 && y % 2 === 0 ? n : x % 2 === 1 && y % 2 === 1 ? -n : 0;
        const u2 = x % 2 === 0 && y % 2 === 1 ? n : x % 2 === 1 && y % 2 === 0 ? -n : 0;
        const p = (2 * Math.PI * m * (x + y)) / L, q = (2 * Math.PI * m * (x - y)) / L;
        direct.massPlus[0] += n * Math.cos(p); direct.massPlus[1] -= n * Math.sin(p);
        direct.momPlus[0] += u1 * Math.cos(p); direct.momPlus[1] -= u1 * Math.sin(p);
        direct.massMinus[0] += n * Math.cos(q); direct.massMinus[1] -= n * Math.sin(q);
        direct.momMinus[0] += u2 * Math.cos(q); direct.momMinus[1] -= u2 * Math.sin(q);
      }
      for (const key of ['massPlus', 'momPlus', 'massMinus', 'momMinus'] as const) {
        lineMode(sums[key], m, cosT, sinT, out, 0);
        expect(out[0]).toBeCloseTo(direct[key][0], 9);
        expect(out[1]).toBeCloseTo(direct[key][1], 9);
      }
    }
  });

  it('averages the cross-correlation over time origins as the direct sum does', () => {
    const n = 37, lags = 20;
    const x = new Float64Array(2 * n), y = new Float64Array(2 * n);
    for (let i = 0; i < 2 * n; i += 1) { x[i] = Math.sin(i * 1.3) + 0.2 * i; y[i] = Math.cos(i * 0.7) - 0.1 * i; }
    const r = crossCorrelation(x, y, n, lags);
    for (let l = 0; l < lags; l += 1) {
      let re = 0, im = 0;
      for (let t = 0; t + l < n; t += 1) {
        const xr = x[2 * (t + l)], xi = x[2 * (t + l) + 1], yr = y[2 * t], yi = y[2 * t + 1];
        re += xr * yr + xi * yi;
        im += xi * yr - xr * yi;
      }
      expect(r.re[l]).toBeCloseTo(re / (n - l), 9);
      expect(r.im[l]).toBeCloseTo(im / (n - l), 9);
    }
  });

  it('passes both exact checks on hpp_gas and fails the line-momentum check on the controls', () => {
    // hpp_gas runs here with the checks only: no mode, no correlation is computed (plan, section 6).
    const h = runStart('hpp_gas', '0.25', L, 64, 1, true);
    expect(h.checks).toEqual({ axisReturns: true, lineMomentumKept: true });
    expect(h.curves.length).toBe(0);
    for (const rule of ['control-a', 'control-b'] as const) {
      expect(runStart(rule, '0.25', L, 64, 1, true).checks.lineMomentumKept).toBe(false);
    }
  });

  it('keeps every line momentum of hpp_gas at density 0.5 too', () => {
    expect(runStart('hpp_gas', '0.5', L, 64, 2, true).checks.lineMomentumKept).toBe(true);
  });

  it("returns the tau of Zcode's gate script on its curves (zcode_kpz_probe_gen.py, team chat 96)", () => {
    const curves: { period: number; env: number; tau: number | null; lobe: boolean; c: number[] }[] = JSON.parse(
      fs.readFileSync(path.join(__dirname, 'fixtures', 'dynamic-exponent-gate-curves.json'), 'utf8'),
    );
    expect(curves.length).toBe(8);
    for (const k of curves) {
      const r = decayTime(k.c, k.period, k.env);
      expect(r.lobe).toBe(k.lobe);
      expect(Math.abs((r.tau as number) - (k.tau as number)) / (k.tau as number)).toBeLessThan(1e-14);
    }
  });

  it('draws a different, reproducible seed for each start, never 0', () => {
    const seeds = new Set<number>();
    for (let s = 1; s <= 200; s += 1) seeds.add(startSeed('hpp_gas', '0.25', 64, s));
    expect(seeds.size).toBe(200);
    expect(startSeed('control-a', '0.5', 128, 7)).toBe(startSeed('control-a', '0.5', 128, 7));
    expect(seeds.has(0)).toBe(false);
  });

  it('reads tau back from synthetic curves: an exponential, a damped cosine, a cosine off its nominal period', () => {
    const lags = 400;
    const exp = Float64Array.from({ length: lags }, (_, i) => Math.exp(-(2 * i) / 150));
    const e = decayTime(exp, 50, 25);
    expect(e.tau as number).toBeCloseTo(150, 6);
    expect(e.lobe).toBe(false);
    for (const truePeriod of [90.5, 89.0]) {
      // ADR-003: at rho = 0.25 the measured diagonal period is about 1.5 % below L / sqrt 2 (team chat 92).
      const cos = Float64Array.from({ length: lags }, (_, i) => Math.cos((2 * Math.PI * 2 * i) / truePeriod) * Math.exp(-(2 * i) / 300));
      const est = decayTime(cos, 90.5, 45);
      expect(est.lobe).toBe(true);
      expect(Math.abs((est.tau as number) - 300) / 300).toBeLessThan(0.02);
    }
    expect(decayTime(Float64Array.from({ length: 10 }, () => 0.9), 50, 25).tau).toBeNull();
  });

  it('fits z = 2 on tau proportional to k^-2', () => {
    const pts = [64, 128, 256, 512].map((size) => { const k = (2 * Math.PI * Math.SQRT2) / size; return { k, tau: 3 / k ** 2 }; });
    expect(dynamicExponent(pts)).toBeCloseTo(2, 12);
  });

  it('analyses a small control run end to end: z from three sizes, decisions written', async () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'dde-an-'));
    try {
      for (const [size, window] of [[16, 32], [32, 96], [64, 324]]) await runAll('control-a', '0.5', size, window, 1, 3, 1, base);
      await analyse(base, 20, 1);
      const summary = JSON.parse(fs.readFileSync(path.join(base, 'summary.json'), 'utf8'));
      const a = summary.report['control-a|0.5|rr|m1|f01'];
      expect(a.pointsUsed).toBe(3);
      expect(Number.isFinite(a.z)).toBe(true);
      expect(summary.decisions['0.5'].controlA.z).toBe(a.z);
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  });

  it('refuses to run hpp_gas without the frozen plan and its SHA-256', () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'dde-plan-'));
    try {
      const script = path.join(__dirname, '..', 'scripts', 'diagonal-dynamic-exponent.ts');
      const args = ['run', '--rule', 'hpp_gas', '--rho', '0.25', '--size', '16', '--starts', '1', '--window', '32', '--data', base];
      const none = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
      expect(none.status).toBe(2);
      expect(none.stderr).toMatch(/only under the frozen plan/);
      const plan = path.join(base, 'plan.md');
      fs.writeFileSync(plan, 'a plan\n');
      const wrong = spawnSync(process.execPath, [script, ...args, '--plan', plan, '--plan-sha256', '0'.repeat(64)], { encoding: 'utf8' });
      expect(wrong.status).toBe(2);
      expect(wrong.stderr).toMatch(/refused/);
      expect(fs.readdirSync(base).some((d) => d.startsWith('hpp_gas'))).toBe(false);
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  });

  it('reaches every verdict of the decision rules and every outcome of H1', () => {
    const R = 400;
    const zs = (centre: number, spread: number) => Float64Array.from({ length: R }, (_, i) => centre + spread * ((i + 0.5) / R - 0.5) * 2);
    const all = { 'control-a|0.25': REQUIRED_SIZES, 'hpp_gas|0.25': REQUIRED_SIZES, 'control-a|0.5': REQUIRED_SIZES, 'hpp_gas|0.5': REQUIRED_SIZES };
    const ok = (z: number) => ({ z, sd: 0.015, censored: 0, branches: 'monotone' as const });
    const run = (h: Partial<{ z: number; sd: number; censored: number; branches: 'lobe' | 'monotone' | 'mixed' }>, a = ok(2.0), sizes: Record<string, number[]> = all, hz = zs(h.z ?? 2, 0.04)) => {
      const report = { 'control-a|0.25|rr|m1|f01': a, 'hpp_gas|0.25|rr|m1|f01': { ...ok(2.0), ...h } };
      const zArrays = new Map([['control-a|0.25|rr|m1|f01', zs(a.z ?? 2, 0.04)], ['hpp_gas|0.25|rr|m1|f01', hz]]);
      return decide(report, zArrays, sizes, REQUIRED_SIZES).decisions['0.25'].rr.verdict;
    };
    expect(run({ z: 1.5 })).toBe('anomalous');
    expect(run({ z: 2.0 })).toBe('as control');
    expect(run({ z: 1.85 })).toBe('inconclusive');
    expect(run({ z: 1.5, censored: 2 })).toBe('inconclusive: more than one point censored');
    expect(run({ z: 1.5, sd: 0.03 })).toBe('inconclusive: channel noise');
    expect(run({ z: 1.5, branches: 'mixed' })).toBe('inconclusive: mixed branches, examine the curves');
    expect(run({ z: 1.5 }, ok(2.5))).toBe('inconclusive: control A not valid at this density');
    expect(run({ z: 1.5 }, { ...ok(2.0), sd: 0.03 })).toBe('inconclusive: control A misses R1');
    expect(run({ z: 1.5 }, ok(2.0), { ...all, 'hpp_gas|0.25': [64, 128, 256] })).toBe('inconclusive: incomplete data');

    const both = (rr25: number, jj25: number, rr05: number, jj05: number) => {
      const report: Record<string, ReturnType<typeof ok>> = {};
      const zArrays = new Map<string, Float64Array>();
      for (const [rho, rr, jj] of [['0.25', rr25, jj25], ['0.5', rr05, jj05]] as const) {
        report[`control-a|${rho}|rr|m1|f01`] = ok(2.0);
        zArrays.set(`control-a|${rho}|rr|m1|f01`, zs(2.0, 0.04));
        for (const [ch, z] of [['rr', rr], ['jj', jj]] as const) {
          report[`hpp_gas|${rho}|${ch}|m1|f01`] = ok(z);
          zArrays.set(`hpp_gas|${rho}|${ch}|m1|f01`, zs(z, 0.04));
        }
      }
      return decide(report, zArrays, all, REQUIRED_SIZES);
    };
    expect(both(1.5, 2.0, 2.0, 2.0).h1).toBe('supported');
    expect(both(1.5, 2.0, 2.0, 2.0).channelsDisagree).toBe(true);
    expect(both(2.0, 2.0, 2.0, 2.0).h1).toBe('rejected');
    expect(both(2.0, 1.85, 2.0, 2.0).h1).toBe('inconclusive');
    expect(both(2.0, 2.0, 1.5, 2.0).anomalousAtHalfDensity).toEqual(['rr']);
    expect(both(2.0, 2.0, 1.5, 2.0).h1).toBe('inconclusive');
  });

  it('never reads tau from the pair (t0, t1): a first lobe below 1/e goes to the monotone branch (team chat 115)', () => {
    // A fast, oscillating curve: C(2) = -0.2, then noise-like small values with sign changes.
    const c = Float64Array.from({ length: 200 }, (_, i) => (i === 0 ? 1 : 0.2 * Math.cos(2.7 * i) * Math.exp(-i / 50)));
    const r = decayTime(c, 90.5, 32);
    expect(r.lobe).toBe(false);
    expect(r.tau as number).toBeLessThan(2);
  });

  it('marks a channel with a decay time under four steps as fast and leaves it out of H1', () => {
    const R = 100;
    const zs = (z: number) => Float64Array.from({ length: R }, () => z);
    const all = { 'control-a|0.25': REQUIRED_SIZES, 'hpp_gas|0.25': REQUIRED_SIZES, 'control-a|0.5': REQUIRED_SIZES, 'hpp_gas|0.5': REQUIRED_SIZES };
    const rep = (z: number, minTau: number) => ({ z, sd: 0.015, censored: 0, branches: 'monotone' as const, minTau });
    const report: Record<string, ReturnType<typeof rep>> = {};
    const zArrays = new Map<string, Float64Array>();
    for (const rho of ['0.25', '0.5']) {
      report[`control-a|${rho}|rr|m1|f01`] = rep(2, 60); zArrays.set(`control-a|${rho}|rr|m1|f01`, zs(2));
      report[`hpp_gas|${rho}|rr|m1|f01`] = rep(2, 60); zArrays.set(`hpp_gas|${rho}|rr|m1|f01`, zs(2));
      report[`hpp_gas|${rho}|jj|m1|f01`] = rep(0, FAST_TAU_STEPS - 2.6); zArrays.set(`hpp_gas|${rho}|jj|m1|f01`, zs(0));
    }
    const out = decide(report, zArrays, all, REQUIRED_SIZES);
    expect(out.decisions['0.25'].jj.verdict).toBe('not judged: fast channel');
    expect(out.decisions['0.25'].rr.verdict).toBe('as control');
    expect(out.h1).toBe('rejected');
  });

  it('reads the longest run of a (rule, rho, L) when a rerun exists', async () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'dde-rerun-'));
    try {
      for (const [size, window] of [[16, 32], [32, 96], [64, 324]]) await runAll('control-a', '0.5', size, window, 1, 3, 1, base);
      await runAll('control-a', '0.5', 64, 648, 1, 3, 1, base);
      expect(fs.existsSync(path.join(base, 'control-a-rho0.5-L64-W324'))).toBe(true);
      await analyse(base, 10, 1);
      const summary = JSON.parse(fs.readFileSync(path.join(base, 'summary.json'), 'utf8'));
      const p64 = summary.report['control-a|0.5|rr|m1|f01'].points.find((p: { size: number }) => p.size === 64);
      expect(p64.window).toBe(648);
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  });

  it('writes the same bytes with one worker and with three', async () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'dde-'));
    try {
      await runAll('control-a', '0.25', L, 32, 1, 4, 1, path.join(base, 'one'));
      await runAll('control-a', '0.25', L, 32, 1, 4, 3, path.join(base, 'three'));
      const dir = 'control-a-rho0.25-L16-W32';
      const files = fs.readdirSync(path.join(base, 'one', dir)).sort();
      expect(files).toEqual(fs.readdirSync(path.join(base, 'three', dir)).sort());
      for (const f of files) {
        expect(fs.readFileSync(path.join(base, 'one', dir, f)).equals(fs.readFileSync(path.join(base, 'three', dir, f)))).toBe(true);
      }
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  });
});
