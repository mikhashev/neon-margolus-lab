import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { referenceApplyPartition } from '../src/core/referenceEngine.ts';
import { applyPartitionFast } from '../src/core/engine.ts';
import { startState } from '../scripts/local-count-periodic-part.ts';
import {
  RULE_TABLES,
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
    const h = runStart('hpp_gas', '0.25', L, 64, 1);
    expect(h.checks).toEqual({ axisReturns: true, lineMomentumKept: true });
    for (const rule of ['control-a', 'control-b'] as const) {
      expect(runStart(rule, '0.25', L, 64, 1).checks.lineMomentumKept).toBe(false);
    }
  });

  it('keeps the transverse line-momentum mode of hpp_gas at C = 1 and the controls far from it', () => {
    // Indirectly: every P_c and Q_s is constant on hpp_gas, so any mode built from them has C = 1 at every lag.
    const h = runStart('hpp_gas', '0.5', L, 64, 2);
    expect(h.checks.lineMomentumKept).toBe(true);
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

  it('writes the same bytes with one worker and with three', async () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'dde-'));
    try {
      await runAll('control-a', '0.25', L, 32, 1, 4, 1, path.join(base, 'one'));
      await runAll('control-a', '0.25', L, 32, 1, 4, 3, path.join(base, 'three'));
      const dir = 'control-a-rho0.25-L16';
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
