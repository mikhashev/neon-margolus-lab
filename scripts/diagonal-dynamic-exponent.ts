/**
 * The dynamic exponent of diagonal modes in hpp_gas against two controls. Follows the plan
 * `docs/plans/hpp-gas-diagonal-dynamic-exponent.md` (drafts v1-v12 and the frozen text in team chat 70-129 of 2026-12-15 and 16 UTC;
 * Mike, team chat 68 and 90). `run --rule hpp_gas` is refused unless the frozen plan file and its
 * SHA-256 are given; the controls may run before the freeze, and every such run is printed as exploratory.
 *
 *   node scripts/diagonal-dynamic-exponent.ts run --rule hpp_gas|control-a|control-b --rho 0.25|0.5
 *        --size 64 --starts 1000 --window 324 --data <dir> [--workers N|auto] [--first 1]
 *        [--plan <file> --plan-sha256 <hex>]
 *   node scripts/diagonal-dynamic-exponent.ts analyse --data <dir> [--resamples 10000] [--workers N|auto]
 *
 * `run` writes two files per start into <dir>/<rule>-rho<rho>-L<size>-W<window>/: start-NNNNN.f64, the correlation
 * curves of that start averaged over its time origins (section 4), as little-endian float64, and
 * start-NNNNN.json, its seed and the two exact checks. With one worker or many the files are the same
 * bytes. `analyse` reads them, computes tau with the estimator of section 5 for the full set and for every
 * bootstrap resample, z by least squares over the sizes (at least three usable points), and the decision
 * rules of section 5; it writes summary.json and the z of every resample (z-<label>.f64).
 *
 * Observables (plan, section 4). Samples are taken at even t only, when the partition about to act is
 * phase 0, so a cell's role is fixed by its parities: a = (even x, even y), b = (odd, even),
 * c = (even, odd), d = (odd, odd). Line momentum along (1, 1) is u1 = +n on a, -n on d; along (1, -1)
 * it is u2 = +n on c, -n on b. Family 1 has k = 2 pi (m, m) / L, which is constant on lines
 * x + y = s; family 2 has k = 2 pi (m, -m) / L, constant on lines x - y = c. Each mode is a DFT of
 * line sums. The exact checks: column sums return at t = L (the torus tone) and the line momenta
 * P_c (sum of u1 on x - y = c) and Q_s (sum of u2 on x + y = s) never change (team chat 51-54).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { applyPartitionFast } from '../src/core/engine.ts';
import { HPP_GAS_RULE } from '../src/core/rules.ts';
import { startState } from './local-count-periodic-part.ts';

/** The three rules of the plan, section 2. */
export const RULE_TABLES: Readonly<Record<RuleId, readonly number[]>> = {
  hpp_gas: HPP_GAS_RULE,
  'control-a': [0, 8, 4, 5, 2, 12, 9, 14, 1, 6, 3, 13, 10, 11, 7, 15],
  'control-b': [0, 2, 1, 5, 8, 6, 3, 11, 4, 12, 9, 7, 10, 14, 13, 15],
};
export type RuleId = 'hpp_gas' | 'control-a' | 'control-b';
export const MODES = [1, 2] as const;
/** Curves stored per start, in this order, each `lags` long: for family f and mode m, C_rr, C_JJ, Re C_rJ, Im C_rJ. */
export const CURVES_PER_START = 2 * MODES.length * 4;

/** FNV-1a 32 of "rule|rho|L|start"; 0 is replaced because xorshift32 has a fixed point there. */
export function startSeed(rule: RuleId, rho: string, size: number, start: number): number {
  let h = 0x811c9dc5;
  const text = `${rule}|${rho}|${size}|${start}`;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h === 0 ? 0x9e3779b9 : h;
}

export interface LineSums {
  massPlus: Int32Array; // n summed on x + y = s
  massMinus: Int32Array; // n summed on x - y = c
  momPlus: Int32Array; // u1 summed on x + y = s (longitudinal for family 1)
  momMinus: Int32Array; // u2 summed on x - y = c (longitudinal for family 2)
  lineP: Int32Array; // u1 summed on x - y = c: the conserved line momenta along (1, 1)
  lineQ: Int32Array; // u2 summed on x + y = s: the conserved line momenta along (1, -1)
}

export function newLineSums(size: number): LineSums {
  return {
    massPlus: new Int32Array(size),
    massMinus: new Int32Array(size),
    momPlus: new Int32Array(size),
    momMinus: new Int32Array(size),
    lineP: new Int32Array(size),
    lineQ: new Int32Array(size),
  };
}

/** Line sums of one state at an even step (roles fixed by parities). `size` must be a power of two. */
export function lineSums(cells: Uint8Array, size: number, out: LineSums): void {
  const mask = size - 1;
  out.massPlus.fill(0);
  out.massMinus.fill(0);
  out.momPlus.fill(0);
  out.momMinus.fill(0);
  out.lineP.fill(0);
  out.lineQ.fill(0);
  for (let y = 0; y < size; y += 1) {
    const row = y * size;
    const py = y & 1;
    for (let x = 0; x < size; x += 1) {
      if (cells[row + x] === 0) continue;
      const s = (x + y) & mask;
      const c = (x - y) & mask;
      out.massPlus[s] += 1;
      out.massMinus[c] += 1;
      const px = x & 1;
      if (px === py) {
        const u1 = px === 0 ? 1 : -1; // a or d
        out.momPlus[s] += u1;
        out.lineP[c] += u1;
      } else {
        const u2 = py === 1 ? 1 : -1; // c = (even, odd) or b = (odd, even)
        out.momMinus[c] += u2;
        out.lineQ[s] += u2;
      }
    }
  }
}

/** The DFT component m of a line-sum array: sum_s a[s] exp(-2 pi i m s / L), into out[0], out[1]. */
export function lineMode(a: Int32Array, m: number, cosT: Float64Array, sinT: Float64Array, out: Float64Array, at: number): void {
  const n = a.length;
  let re = 0;
  let im = 0;
  for (let s = 0; s < n; s += 1) {
    const v = a[s];
    if (v === 0) continue;
    const k = (m * s) % n;
    re += v * cosT[k];
    im -= v * sinT[k];
  }
  out[at] = re;
  out[at + 1] = im;
}

/** In-place iterative radix-2 complex FFT; `inverse` scales by 1/n. */
export function fft(re: Float64Array, im: Float64Array, inverse = false): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inverse ? 2 : -2) * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k += 1) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i += 1) { re[i] /= n; im[i] /= n; }
}

/**
 * Cross-correlation averaged over time origins: r(l) = (1 / (n - l)) sum_{t=0}^{n-1-l} X(t + l) conj(Y(t))
 * for l = 0 .. lags - 1, by zero-padded FFT. X and Y are interleaved complex series of length n.
 */
export function crossCorrelation(x: Float64Array, y: Float64Array, n: number, lags: number): { re: Float64Array; im: Float64Array } {
  let size = 1;
  while (size < 2 * n) size <<= 1;
  const xr = new Float64Array(size), xi = new Float64Array(size), yr = new Float64Array(size), yi = new Float64Array(size);
  for (let t = 0; t < n; t += 1) {
    xr[t] = x[2 * t]; xi[t] = x[2 * t + 1];
    yr[t] = y[2 * t]; yi[t] = y[2 * t + 1];
  }
  fft(xr, xi);
  fft(yr, yi);
  // X * conj(Y) in frequency gives sum_t X(t + l) conj(Y(t)) at lag l.
  for (let k = 0; k < size; k += 1) {
    const r = xr[k] * yr[k] + xi[k] * yi[k];
    const i = xi[k] * yr[k] - xr[k] * yi[k];
    xr[k] = r;
    xi[k] = i;
  }
  fft(xr, xi, true);
  const re = new Float64Array(lags), im = new Float64Array(lags);
  for (let l = 0; l < lags; l += 1) {
    re[l] = xr[l] / (n - l);
    im[l] = xi[l] / (n - l);
  }
  return { re, im };
}

export interface StartChecks {
  /** Column sums at t = size equal those at t = 0 (hpp_gas: the torus tone). */
  axisReturns: boolean;
  /** Every P_c and Q_s at every sample equals its value at t = 0 (hpp_gas: line momentum). */
  lineMomentumKept: boolean;
}

export interface StartResult {
  start: number;
  seed: number;
  checks: StartChecks;
  /** CURVES_PER_START curves of `lags` values each, in the order of CURVES_PER_START. */
  curves: Float64Array;
}

/** One start: steps the rule for `window` steps from a Bernoulli(rho) start at phase 0. */
export function runStart(rule: RuleId, rho: string, size: number, window: number, start: number, checksOnly = false): StartResult {
  if ((size & (size - 1)) !== 0 || size < 4) throw new Error(`size must be a power of two >= 4 (got ${size})`);
  if (window % 2 !== 0 || window < size) throw new Error(`window must be even and >= size (got ${window})`);
  const table = RULE_TABLES[rule];
  const seed = startSeed(rule, rho, size, start);
  let src: Uint8Array = startState(size, Number(rho), seed);
  let dst: Uint8Array = new Uint8Array(src.length);
  const cosT = new Float64Array(size), sinT = new Float64Array(size);
  for (let k = 0; k < size; k += 1) {
    cosT[k] = Math.cos((2 * Math.PI * k) / size);
    sinT[k] = Math.sin((2 * Math.PI * k) / size);
  }
  const samples = window / 2 + 1;
  const lags = samples; // lags 0 .. window in steps of 2
  // Series per (family, mode): mass and momentum, interleaved complex.
  const series = MODES.flatMap(() => [0, 1].map(() => ({ mass: new Float64Array(2 * samples), mom: new Float64Array(2 * samples) })));
  const sums = newLineSums(size);
  const colAt0 = new Int32Array(size);
  let axisReturns = false;
  let lineMomentumKept = true;
  let p0: Int32Array | null = null;
  let q0: Int32Array | null = null;
  const columnSums = (cells: Uint8Array, out: Int32Array) => {
    out.fill(0);
    for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) out[x] += cells[y * size + x];
  };
  columnSums(src, colAt0);
  for (let t = 0; t <= window; t += 1) {
    if (t % 2 === 0) {
      const i = t / 2;
      lineSums(src, size, sums);
      if (!p0 || !q0) {
        p0 = sums.lineP.slice();
        q0 = sums.lineQ.slice();
      } else if (lineMomentumKept) {
        for (let c = 0; c < size; c += 1) {
          if (sums.lineP[c] !== p0[c] || sums.lineQ[c] !== q0[c]) { lineMomentumKept = false; break; }
        }
      }
      if (!checksOnly) MODES.forEach((m, mi) => {
        const f1 = series[2 * mi], f2 = series[2 * mi + 1];
        lineMode(sums.massPlus, m, cosT, sinT, f1.mass, 2 * i);
        lineMode(sums.momPlus, m, cosT, sinT, f1.mom, 2 * i);
        lineMode(sums.massMinus, m, cosT, sinT, f2.mass, 2 * i);
        lineMode(sums.momMinus, m, cosT, sinT, f2.mom, 2 * i);
      });
    }
    if (t === size) {
      const col = new Int32Array(size);
      columnSums(src, col);
      axisReturns = col.every((v, x) => v === colAt0[x]);
    }
    if (t === window) break;
    applyPartitionFast(src, dst, size, size, (t % 2) as 0 | 1, table);
    const tmp = src; src = dst; dst = tmp;
  }
  if (checksOnly) return { start, seed, checks: { axisReturns, lineMomentumKept }, curves: new Float64Array(0) };
  const curves = new Float64Array(CURVES_PER_START * lags);
  let at = 0;
  for (const s of series) {
    const rr = crossCorrelation(s.mass, s.mass, samples, lags);
    const jj = crossCorrelation(s.mom, s.mom, samples, lags);
    const rj = crossCorrelation(s.mass, s.mom, samples, lags);
    curves.set(rr.re, at); at += lags;
    curves.set(jj.re, at); at += lags;
    curves.set(rj.re, at); at += lags;
    curves.set(rj.im, at); at += lags;
  }
  return { start, seed, checks: { axisReturns, lineMomentumKept }, curves };
}

// ---------------------------------------------------------------------------------------------
// Estimator P (plan, section 5)

/**
 * The estimator of the plan, section 5 (Zcode, team chat 92; his gate script zcode_kpz_r0h.py). `c` holds
 * C at lags 0, 2, 4, ... steps, normalised so that c[0] = 1; `period` is T = L / (sqrt 2 m) in steps;
 * `envelopeSamples` is the forward envelope window in samples (the plan: L / 2, that is L steps).
 * Returns tau in steps, or null when censored, and which branch gave it.
 *
 * 1. Lobe peaks relative to the previous one: t_0 = 0; t_(n+1) is the sample of the largest |C| among
 *    samples floor((t_n + 0.6 h) / 2) .. floor((t_n + 1.4 h) / 2), h = T / 2. T is only a rough spacing.
 * 2. For the first n with h_n >= 1/e > h_(n+1), n >= 1: if C changes sign between t_n and t_(n+1), the
 *    lobe branch, tau = t_n + (t_(n+1) - t_n) ln(e h_n) / ln(h_n / h_(n+1)). The pair (t_0, t_1) never
 *    gives tau (team chat 115).
 * 3. Otherwise the monotone branch on the forward envelope E(i) = max |C| over samples i .. i + w - 1: the
 *    first sample i >= 1 with E(i) < 1/e, interpolated in log between samples i - 1 and i.
 */
export function decayTime(c: ArrayLike<number>, period: number, envelopeSamples: number): { tau: number | null; lobe: boolean; spacing: number | null } {
  const n = c.length;
  const abs = (i: number) => Math.abs(c[i]);
  const invE = Math.exp(-1);
  const half = period / 2;
  const peaks: { t: number; h: number }[] = [];
  let t = 0;
  for (;;) {
    const lo = Math.floor((t + 0.6 * half) / 2);
    const hi = Math.min(n, Math.floor((t + 1.4 * half) / 2) + 1);
    if (lo >= n || hi <= lo) break;
    peaks.push({ t, h: abs(Math.floor(t / 2)) });
    let k = lo;
    for (let s = lo + 1; s < hi; s += 1) if (abs(s) > abs(k)) k = s;
    if (2 * k <= t) break;
    t = 2 * k;
  }
  const monotone = (): number | null => {
    const w = envelopeSamples;
    const e = new Float64Array(n);
    for (let i = 0; i < n; i += 1) {
      let m = 0;
      for (let j = i; j < Math.min(n, i + w); j += 1) if (abs(j) > m) m = abs(j);
      e[i] = m;
    }
    for (let i = 1; i < n; i += 1) {
      if (e[i] < invE) {
        const l1 = Math.log(e[i - 1]), l2 = Math.log(e[i]);
        if (l1 === l2) return 2 * i;
        const f = Math.min(1, Math.max(0, (l1 + 1) / (l1 - l2)));
        return 2 * (i - 1 + f);
      }
    }
    return null;
  };
  for (let j = 0; j + 1 < peaks.length; j += 1) {
    const a = peaks[j], b = peaks[j + 1];
    if (a.h >= invE && invE > b.h) {
      // The pair (t_0, t_1) never gives tau: a curve whose first lobe maximum is below 1/e has no lobe
      // above 1/e, and t_1 would be the noise maximum of a window that grows with L (Zcode, team chat 115).
      if (j === 0) return { tau: finite(monotone()), lobe: false, spacing: null };
      const ia = Math.floor(a.t / 2), ib = Math.floor(b.t / 2);
      let signChange = false;
      for (let s = ia + 1; s <= ib; s += 1) if ((c[s] > 0) !== (c[s - 1] > 0)) { signChange = true; break; }
      if (a.h > 0 && b.h > 0 && signChange) {
        // Lobe spacing over the peaks up to the crossing: 2 * mean(t_(n+1) - t_n), reported only.
        const spacing = j + 1 > 0 ? (2 * (peaks[j + 1].t - peaks[0].t)) / (j + 1) : null;
        return { tau: finite(a.t + ((b.t - a.t) * Math.log(a.h * Math.E)) / Math.log(a.h / b.h)), lobe: true, spacing };
      }
      return { tau: finite(monotone()), lobe: false, spacing: null };
    }
  }
  return { tau: finite(monotone()), lobe: false, spacing: null };
}

/** A tau that is not a finite positive number counts as censored. */
function finite(t: number | null): number | null {
  return t !== null && Number.isFinite(t) && t > 0 ? t : null;
}

/** The v2 estimator, reported only: the first even lag where the forward envelope is below 1/e, no interpolation. */
export function envelopeCrossing(c: ArrayLike<number>, envelopeSamples: number): number | null {
  const n = c.length;
  for (let i = 0; i < n; i += 1) {
    let m = 0;
    for (let j = i; j < Math.min(n, i + envelopeSamples); j += 1) if (Math.abs(c[j]) > m) m = Math.abs(c[j]);
    if (m < Math.exp(-1)) return 2 * i;
  }
  return null;
}

/** Least-squares slope of log tau against log |k|, returned as z = -slope. */
export function dynamicExponent(points: { k: number; tau: number }[]): number {
  const n = points.length;
  const xs = points.map((p) => Math.log(p.k)), ys = points.map((p) => Math.log(p.tau));
  const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0;
  for (let i = 0; i < n; i += 1) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; }
  return -sxy / sxx;
}

// ---------------------------------------------------------------------------------------------
// run: a pool of worker threads over starts, one file per start, written in start order


/** One directory per run, named with its window, so that a rerun at a longer window never overwrites the first. */
function dirFor(data: string, rule: RuleId, rho: string, size: number, window: number) {
  return path.join(data, `${rule}-rho${rho}-L${size}-W${window}`);
}

/** Runs one pool of worker threads; tasks are handed out in order, results come back in any order. */
function pool<T, R>(tasks: T[], workers: number, role: string, onResult: (r: R, task: T) => void): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (tasks.length === 0) return resolve();
    let next = 0, done = 0, failed = false;
    const all: Worker[] = [];
    const retired = new Set<Worker>();
    const stop = (e: Error) => { if (failed) return; failed = true; for (const w of all) void w.terminate(); reject(e); };
    const feed = (w: Worker) => {
      if (next < tasks.length) { const i = next++; w.postMessage({ i, task: tasks[i] }); } else { retired.add(w); void w.terminate(); }
    };
    for (let k = 0; k < Math.min(workers, tasks.length); k += 1) {
      const w = new Worker(new URL(import.meta.url), { workerData: { role } });
      all.push(w);
      w.on('message', (m: { i: number; result?: R; error?: string }) => {
        if (m.error) return stop(new Error(m.error));
        try { onResult(m.result as R, tasks[m.i]); } catch (e) { return stop(e as Error); }
        done += 1;
        if (done === tasks.length) { for (const p of all) void p.terminate(); resolve(); } else feed(w);
      });
      w.on('error', (e) => stop(e instanceof Error ? e : new Error(String(e))));
      // Any exit before the pool retired the worker is a failure, whatever its code (Zcode, team chat 96).
      w.on('exit', (code) => { if (!failed && done < tasks.length && !retired.has(w)) stop(new Error(`a worker exited early with code ${code}`)); });
      feed(w);
    }
  });
}

export async function runAll(rule: RuleId, rho: string, size: number, window: number, first: number, starts: number, workers: number, data: string, planSha256: string | null = null) {
  const dir = dirFor(data, rule, rho, size, window);
  fs.mkdirSync(dir, { recursive: true });
  const ids: number[] = [];
  for (let s = first; s < first + starts; s += 1) ids.push(s);
  const write = (r: StartResult) => {
    const name = `start-${String(r.start).padStart(5, '0')}`;
    fs.writeFileSync(path.join(dir, `${name}.f64`), Buffer.from(r.curves.buffer, r.curves.byteOffset, r.curves.byteLength));
    fs.writeFileSync(path.join(dir, `${name}.json`), `${JSON.stringify({ start: r.start, seed: r.seed, ...r.checks })}\n`);
    if (rule === 'hpp_gas' && (!r.checks.axisReturns || !r.checks.lineMomentumKept)) {
      throw new Error(`exact check failed on hpp_gas start ${r.start}: ${JSON.stringify(r.checks)}: a code error, run stopped`);
    }
  };
  const meta = { rule, rho, size, window, planSha256, modes: MODES, lags: window / 2 + 1, curvesPerStart: CURVES_PER_START, layout: '[m1 f1, m1 f2, m2 f1, m2 f2] x [Crr, CJJ, Re CrJ, Im CrJ], float64 little-endian' };
  fs.writeFileSync(path.join(dir, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`);
  if (workers <= 1) {
    for (const s of ids) write(runStart(rule, rho, size, window, s));
    return;
  }
  const results = new Map<number, StartResult>();
  let nextToWrite = 0;
  await pool<{ rule: RuleId; rho: string; size: number; window: number; start: number }, StartResult>(
    ids.map((start) => ({ rule, rho, size, window, start })), workers, 'dynamic-exponent-run',
    (r) => {
      results.set(r.start, { ...r, curves: new Float64Array(r.curves) });
      while (nextToWrite < ids.length && results.has(ids[nextToWrite])) {
        write(results.get(ids[nextToWrite]) as StartResult);
        results.delete(ids[nextToWrite]);
        nextToWrite += 1;
      }
    },
  );
}

// ---------------------------------------------------------------------------------------------
// analyse: per (rule, rho, L) unit in a worker: mean curves, tau, and tau of every bootstrap resample

export interface Label { channel: 'rr' | 'jj'; mi: number; families: number[] }

interface UnitTask { dir: string; rule: RuleId; rho: string; size: number; window: number; labels: Label[]; resamples: number }

export interface UnitLabelResult {
  tau: number | null;
  lobe: boolean;
  spacing: number | null;
  tauV2: number | null;
  tauResamples: Float64Array; // NaN where censored
  crossImMax: number; // largest |Im C^rJ| over lags, normalised by sqrt(Crr(0) CJJ(0)); a report
  crossReMax: number; // the same for Re, a report (0 for hpp_gas and control A by symmetry)
  crossRJ: Float64Array; // [Re over lags, Im over lags], normalised as above; a report
  withinOneSample: boolean; // |C(2)| < 1/e: the channel decays within one sample, and its tau is not read (report)
  starts: number;
}

const labelKey = (rule: string, rho: string, l: Label) => `${rule}|${rho}|${l.channel}|m${MODES[l.mi]}|f${l.families.join('')}`;

function seedOf(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h;
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * One unit: reads the start files, and for each label forms the per-start curve r_s(l), summed over the
 * label's families. The mean curve is C(l) = sum_s w_s r_s(l) / sum_s w_s r_s(0): a ratio of sums over
 * starts and families, so a family weighs by its r(0) (plan, section 4). Resample r draws N starts with
 * replacement from mulberry32 seeded by FNV-1a of "label|L".
 */
export function analyseUnit(t: UnitTask): Record<string, UnitLabelResult> {
  const meta = JSON.parse(fs.readFileSync(path.join(t.dir, 'meta.json'), 'utf8'));
  const lags: number = meta.lags;
  const files = fs.readdirSync(t.dir).filter((f) => f.endsWith('.f64')).sort();
  const raw = files.map((f) => { const b = fs.readFileSync(path.join(t.dir, f)); return new Float64Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); });
  const n = raw.length;
  const period = (mi: number) => t.size / (Math.SQRT2 * MODES[mi]);
  const out: Record<string, UnitLabelResult> = {};
  for (const label of t.labels) {
    const chan = label.channel === 'rr' ? 0 : 1;
    const per = raw.map((c) => {
      const r = new Float64Array(lags);
      for (const f of label.families) { const base = ((2 * label.mi + f) * 4 + chan) * lags; for (let l = 0; l < lags; l += 1) r[l] += c[base + l]; }
      return r;
    });
    const mean = (w: Float64Array | null) => {
      const acc = new Float64Array(lags);
      for (let s = 0; s < n; s += 1) { const ws = w ? w[s] : 1; if (ws === 0) continue; const r = per[s]; for (let l = 0; l < lags; l += 1) acc[l] += ws * r[l]; }
      const c0 = acc[0];
      for (let l = 0; l < lags; l += 1) acc[l] /= c0;
      return acc;
    };
    const full = mean(null);
    const est = decayTime(full, period(label.mi), t.size / 2);
    const rng = mulberry32(seedOf(`${labelKey(t.rule, t.rho, label)}|${t.size}`));
    const tauResamples = new Float64Array(t.resamples);
    const w = new Float64Array(n);
    for (let r = 0; r < t.resamples; r += 1) {
      w.fill(0);
      for (let i = 0; i < n; i += 1) w[Math.floor(rng() * n)] += 1;
      const e = decayTime(mean(w), period(label.mi), t.size / 2);
      tauResamples[r] = e.tau ?? Number.NaN;
    }
    // C^rJ report for this (mode, families): normalised by sqrt(sum Crr(0) * sum CJJ(0)).
    let rr0 = 0, jj0 = 0;
    const im = new Float64Array(lags), re = new Float64Array(lags);
    for (const c of raw) for (const f of label.families) {
      const b = (2 * label.mi + f) * 4 * lags;
      rr0 += c[b]; jj0 += c[b + lags];
      for (let l = 0; l < lags; l += 1) { re[l] += c[b + 2 * lags + l]; im[l] += c[b + 3 * lags + l]; }
    }
    const norm = Math.sqrt(rr0 * jj0) || 1;
    let crossImMax = 0, crossReMax = 0;
    for (let l = 0; l < lags; l += 1) { crossImMax = Math.max(crossImMax, Math.abs(im[l]) / norm); crossReMax = Math.max(crossReMax, Math.abs(re[l]) / norm); }
    const crossRJ = new Float64Array(2 * lags);
    for (let l = 0; l < lags; l += 1) { crossRJ[l] = re[l] / norm; crossRJ[lags + l] = im[l] / norm; }
    out[labelKey(t.rule, t.rho, label)] = { tau: est.tau, lobe: est.lobe, spacing: est.spacing, tauV2: envelopeCrossing(full, t.size / 2), tauResamples, crossImMax, crossReMax, crossRJ, withinOneSample: lags > 1 && Math.abs(full[1]) < Math.exp(-1), starts: n };
  }
  return out;
}

/** z by least squares from the usable points; null with fewer than three (Zcode, team chat 96). */
export function zFrom(points: { k: number; tau: number | null }[]): number | null {
  const usable = points.filter((p) => p.tau !== null && Number.isFinite(p.tau) && (p.tau as number) > 0) as { k: number; tau: number }[];
  return usable.length >= 3 ? dynamicExponent(usable) : null;
}

const quantile = (sorted: number[], p: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : null);
const sdOf = (xs: number[]) => { if (xs.length < 2) return null; const m = xs.reduce((a, b) => a + b, 0) / xs.length; return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1)); };

export async function analyse(data: string, resamples: number, workers: number) {
  const units: UnitTask[] = [];
  for (const name of fs.readdirSync(data).sort()) {
    const dir = path.join(data, name);
    if (!fs.existsSync(path.join(dir, 'meta.json'))) continue;
    const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
    const famSets = meta.rule === 'control-b' ? [[0], [1]] : [[0, 1]];
    const labels: Label[] = [];
    for (const families of famSets) for (const channel of ['rr', 'jj'] as const) MODES.forEach((_, mi) => labels.push({ channel, mi, families }));
    // Of several runs of one (rule, rho, L), the one with the longest window is read (plan, section 3).
    const same = units.findIndex((u) => u.rule === meta.rule && u.rho === meta.rho && u.size === meta.size);
    const unit = { dir, rule: meta.rule, rho: meta.rho, size: meta.size, window: meta.window, labels, resamples };
    if (same < 0) units.push(unit);
    else if (meta.window > units[same].window) units[same] = unit;
  }
  const perUnit = new Map<string, Record<string, UnitLabelResult>>();
  const key = (u: UnitTask) => `${u.rule}|${u.rho}|${u.size}`;
  if (workers <= 1) for (const u of units) perUnit.set(key(u), analyseUnit(u));
  else await pool<UnitTask, Record<string, UnitLabelResult>>(units, workers, 'dynamic-exponent-analyse', (r, u) => perUnit.set(key(u), r));

  // Assemble each label over the sizes.
  const sizesOf = (rule: string, rho: string) => units.filter((u) => u.rule === rule && u.rho === rho).map((u) => u.size).sort((a, b) => a - b);
  const labels = new Map<string, { rule: string; rho: string; label: Label }>();
  for (const u of units) for (const l of u.labels) labels.set(labelKey(u.rule, u.rho, l), { rule: u.rule, rho: u.rho, label: l });
  const report: Record<string, LabelReport & Record<string, unknown>> = {};
  const zArrays = new Map<string, Float64Array>();
  const crossCurves = new Map<string, Float64Array>();
  for (const [lk, { rule, rho, label }] of labels) {
    const m = MODES[label.mi];
    const sizes = sizesOf(rule, rho);
    const pts = sizes.map((size) => {
      const r = (perUnit.get(`${rule}|${rho}|${size}`) as Record<string, UnitLabelResult>)[lk];
      if (label.channel === 'rr') crossCurves.set(`${lk}|L${size}`, r.crossRJ);
      const window = (units.find((u) => u.rule === rule && u.rho === rho && u.size === size) as UnitTask).window;
      return { size, window, k: (2 * Math.PI * Math.SQRT2 * m) / size, tau: r.tau, lobe: r.lobe, spacing: r.spacing, nominalPeriod: size / (Math.SQRT2 * m), tauV2: r.tauV2, withinOneSample: r.withinOneSample, crossImMax: r.crossImMax, crossReMax: r.crossReMax, starts: r.starts, res: r.tauResamples };
    });
    const z = zFrom(pts);
    const zV2 = zFrom(pts.map((p) => ({ k: p.k, tau: p.tauV2 })));
    const zr = new Float64Array(resamples).fill(Number.NaN);
    for (let r = 0; r < resamples; r += 1) {
      const zz = zFrom(pts.map((p) => ({ k: p.k, tau: Number.isFinite(p.res[r]) ? p.res[r] : null })));
      if (zz !== null) zr[r] = zz;
    }
    zArrays.set(lk, zr);
    const ok = Array.from(zr).filter(Number.isFinite).sort((a, b) => a - b);
    const used = pts.filter((p) => p.tau !== null);
    const branches = new Set(used.map((p) => p.lobe));
    report[lk] = {
      points: pts.map(({ res: _res, ...p }) => p),
      z, zSecondEstimator: zV2, sd: sdOf(ok), interval95: [quantile(ok, 0.025), quantile(ok, 0.975)],
      resamplesWithZ: ok.length, pointsUsed: used.length, censored: pts.length - used.length,
      minTau: used.length ? Math.min(...used.map((p) => p.tau as number)) : null,
      branches: branches.size === 2 ? 'mixed' : branches.has(true) ? 'lobe' : 'monotone',
    };
    console.log(lk, JSON.stringify({ z, sd: report[lk].sd, interval95: report[lk].interval95, pointsUsed: used.length, branches: report[lk].branches }));
  }

  // Decision rules (plan, section 5), m = 1 primary.
  const sizesByRuleRho: Record<string, number[]> = {};
  for (const u of units) (sizesByRuleRho[`${u.rule}|${u.rho}`] ??= []).push(u.size);
  const out = decide(report, zArrays, sizesByRuleRho, REQUIRED_SIZES);
  const hppHashes = [...new Set(units.filter((u) => u.rule === 'hpp_gas').map((u) => JSON.parse(fs.readFileSync(path.join(u.dir, 'meta.json'), 'utf8')).planSha256 as string | null))];
  if (hppHashes.length > 1) throw new Error(`hpp_gas directories carry different plan hashes: ${hppHashes.join(', ')}`);
  fs.writeFileSync(path.join(data, 'summary.json'), `${JSON.stringify({ planSha256: hppHashes[0] ?? null, resamples, report, ...out }, null, 2)}\n`);
  for (const [lk, zr] of zArrays) fs.writeFileSync(path.join(data, `z-${lk.replace(/\|/g, '_')}.f64`), Buffer.from(zr.buffer));
  for (const [lk, c] of crossCurves) fs.writeFileSync(path.join(data, `crossRJ-${lk.replace(/\|/g, '_')}.f64`), Buffer.from(c.buffer));
  console.log(JSON.stringify(out, null, 2));
}

/** The four sizes of the plan; a verdict needs all of them for both hpp_gas and control A at that density. */
export const REQUIRED_SIZES = [64, 128, 256, 512];

export interface LabelReport { z: number | null; sd: number | null; censored: number; branches: 'lobe' | 'monotone' | 'mixed'; minTau?: number | null }

/** A channel with a point of tau under this many steps is fast: reported, not judged (team chat 115). */
export const FAST_TAU_STEPS = 4;

/**
 * The decision rules of the plan, section 5, from the label reports and the z of every resample.
 * Kept apart from the file handling so that every branch has a test (Zcode, team chat 102).
 */
export function decide(
  report: Record<string, LabelReport>,
  zArrays: Map<string, Float64Array>,
  sizesByRuleRho: Record<string, number[]>,
  requiredSizes: number[],
) {
  const decisions: Record<string, any> = {};
  const rhos = [...new Set(Object.keys(report).map((k) => k.split('|')[1]))].sort();
  const complete = (rule: string, rho: string) => requiredSizes.every((L) => (sizesByRuleRho[`${rule}|${rho}`] ?? []).includes(L));
  for (const rho of rhos) {
    const a = report[`control-a|${rho}|rr|m1|f01`];
    if (!a) continue;
    const aValid = a.z !== null && Math.abs(a.z - 2) <= 0.2;
    const aR1 = a.sd !== null && a.sd <= 0.021;
    const aComplete = complete('control-a', rho);
    const d: Record<string, any> = { controlA: { z: a.z, sd: a.sd, valid: aValid, r1: aR1, complete: aComplete } };
    for (const fam of ['f0', 'f1']) {
      const b = report[`control-b|${rho}|rr|m1|${fam}`];
      if (b) d[`controlB_${fam}`] = { z: b.z, sd: b.sd, valid: b.z !== null && Math.abs(b.z - 2) <= 0.2 };
    }
    const za = zArrays.get(`control-a|${rho}|rr|m1|f01`) ?? new Float64Array(0);
    for (const channel of ['rr', 'jj'] as const) {
      const h = report[`hpp_gas|${rho}|${channel}|m1|f01`];
      if (!h) continue;
      const zh = zArrays.get(`hpp_gas|${rho}|${channel}|m1|f01`) ?? new Float64Array(0);
      const deltas: number[] = [];
      for (let r = 0; r < Math.min(zh.length, za.length); r += 1) if (Number.isFinite(zh[r]) && Number.isFinite(za[r])) deltas.push(zh[r] - za[r]);
      deltas.sort((x, y) => x - y);
      const lo = quantile(deltas, 0.025), hi = quantile(deltas, 0.975);
      let verdict: string;
      if (!aComplete || !complete('hpp_gas', rho)) verdict = 'inconclusive: incomplete data';
      else if (h.minTau !== undefined && h.minTau !== null && h.minTau < FAST_TAU_STEPS) verdict = 'not judged: fast channel';
      else if (!aValid) verdict = 'inconclusive: control A not valid at this density';
      else if (!aR1) verdict = 'inconclusive: control A misses R1';
      else if (h.censored > 1) verdict = 'inconclusive: more than one point censored';
      else if (h.sd === null || h.sd > 0.021) verdict = 'inconclusive: channel noise';
      else if (h.branches === 'mixed') verdict = 'inconclusive: mixed branches, examine the curves';
      else if (hi !== null && hi < -0.2) verdict = 'anomalous';
      else if (lo !== null && lo > -0.1) verdict = 'as control';
      else verdict = 'inconclusive';
      d[channel] = { z: h.z, sd: h.sd, delta: h.z !== null && a.z !== null ? h.z - a.z : null, deltaInterval95: [lo, hi], verdict };
    }
    decisions[rho] = d;
  }
  const at025 = decisions['0.25'] ?? {}, at05 = decisions['0.5'] ?? {};
  const anomalous025 = ['rr', 'jj'].some((c) => at025[c]?.verdict === 'anomalous');
  // A fast channel does not count for H1 (team chat 115): H0 needs every judged channel at both densities clean.
  const judged = [at025, at05].flatMap((d) => ['rr', 'jj'].map((c) => d[c]?.verdict as string | undefined)).filter((v) => v !== 'not judged: fast channel');
  const allClean = judged.length > 0 && judged.every((v) => v === 'as control');
  const h1 = anomalous025 ? 'supported' : allClean ? 'rejected' : 'inconclusive';
  const channelsDisagree = Object.values(decisions).some((d: any) => (d.rr?.verdict === 'anomalous' && d.jj?.verdict === 'as control') || (d.jj?.verdict === 'anomalous' && d.rr?.verdict === 'as control'));
  const anomalousAtHalfDensity = ['rr', 'jj'].filter((c) => at05[c]?.verdict === 'anomalous');
  return { decisions, h1, channelsDisagree, anomalousAtHalfDensity };
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  const value = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
  const data = value('--data');
  const usage = 'usage: node scripts/diagonal-dynamic-exponent.ts run --rule hpp_gas|control-a|control-b --rho R --size L --starts N --window T --data <dir> [--first 1] [--workers N|auto] [--plan <file> --plan-sha256 <hex>]\n       node scripts/diagonal-dynamic-exponent.ts analyse --data <dir> [--resamples 10000] [--workers N|auto]';
  if (!data || (cmd !== 'run' && cmd !== 'analyse')) { console.error(usage); process.exit(2); }
  const w = value('--workers') ?? '1';
  if (w !== 'auto' && !/^[1-9][0-9]*$/.test(w)) { console.error(`--workers must be a positive integer or auto (got: ${w})`); process.exit(2); }
  const workers = w === 'auto' ? Math.max(1, os.availableParallelism() - 2) : Number(w);
  if (cmd === 'analyse') return analyse(data, Number(value('--resamples') ?? 10000), workers);
  const rule = value('--rule') as RuleId;
  if (!(rule in RULE_TABLES)) { console.error(`unknown --rule ${String(rule)}`); process.exit(2); }
  const rho = value('--rho') ?? '';
  if (rho !== '0.25' && rho !== '0.5') { console.error(`--rho must be 0.25 or 0.5 (got ${rho})`); process.exit(2); }
  const size = Number(value('--size'));
  const starts = Number(value('--starts'));
  const window = Number(value('--window'));
  const first = Number(value('--first') ?? '1');
  // The freeze rule (plan, section 6): hpp_gas runs only under the frozen plan, checked by its SHA-256.
  let planSha256: string | null = null;
  const planFile = value('--plan'), planHash = value('--plan-sha256');
  if (planFile || planHash) {
    if (!planFile || !planHash) { console.error('--plan and --plan-sha256 go together'); process.exit(2); }
    const actual = crypto.createHash('sha256').update(fs.readFileSync(planFile)).digest('hex');
    if (actual !== planHash.toLowerCase()) { console.error(`the plan file's SHA-256 is ${actual}, not ${planHash}: refused`); process.exit(2); }
    planSha256 = actual;
  }
  if (rule === 'hpp_gas' && !planSha256) { console.error('hpp_gas runs only under the frozen plan: pass --plan <file> --plan-sha256 <hex>'); process.exit(2); }
  console.log(`${planSha256 ? `Plan ${planSha256.slice(0, 12)}…` : 'EXPLORATORY run (no frozen plan)'}: ${rule} rho=${rho} L=${size} window=${window} starts ${first}..${first + starts - 1}, ${workers} worker(s)`);
  const t0 = Date.now();
  await runAll(rule, rho, size, window, first, starts, workers, data, planSha256);
  console.log(`${((Date.now() - t0) / 1000).toFixed(1)} s`);
}

const role = (workerData as { role?: string } | null)?.role;
if (!isMainThread && role === 'dynamic-exponent-run') {
  parentPort?.on('message', ({ i, task }: { i: number; task: { rule: RuleId; rho: string; size: number; window: number; start: number } }) => {
    try {
      const r = runStart(task.rule, task.rho, task.size, task.window, task.start);
      parentPort?.postMessage({ i, result: r }, [r.curves.buffer as ArrayBuffer]);
    } catch (e) {
      parentPort?.postMessage({ i, error: e instanceof Error ? e.message : String(e) });
    }
  });
} else if (!isMainThread && role === 'dynamic-exponent-analyse') {
  parentPort?.on('message', ({ i, task }: { i: number; task: UnitTask }) => {
    try {
      parentPort?.postMessage({ i, result: analyseUnit(task) });
    } catch (e) {
      parentPort?.postMessage({ i, error: e instanceof Error ? e.message : String(e) });
    }
  });
} else if (process.argv[1]?.endsWith('diagonal-dynamic-exponent.ts')) {
  main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
}
