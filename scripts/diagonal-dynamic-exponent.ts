/**
 * The dynamic exponent of diagonal modes in hpp_gas against two controls. Follows the plan
 * `docs/plans/hpp-gas-diagonal-dynamic-exponent.md` (drafts v1-v5 in team chat 70-89 of 2026-12-15;
 * Mike, team chat 68 and 90). Until that plan is frozen by its SHA-256, every run of this script is
 * exploratory, and `hpp_gas` is run only for the two exact code checks (section 4 of the plan).
 *
 * Two subcommands:
 *
 *   node scripts/diagonal-dynamic-exponent.ts run --rule hpp_gas|control-a|control-b --rho 0.25
 *        --size 64 --starts 1000 --window 324 --data <dir> [--workers N|auto] [--first 1]
 *   node scripts/diagonal-dynamic-exponent.ts analyse --data <dir> [--resamples 10000]
 *
 * `run` writes one binary file per start into <dir>/<rule>-rho<rho>-L<size>/: the correlation curves
 * of that start, averaged over its time origins (section 4), as little-endian float64. With one worker
 * or many the files are the same bytes. `analyse` reads them, applies the estimator and the decision
 * rules of section 5, and prints and writes summary.json.
 *
 * Observables (plan, section 4). Samples are taken at even t only, when the partition about to act is
 * phase 0, so a cell's role is fixed by its parities: a = (even x, even y), b = (odd, even),
 * c = (even, odd), d = (odd, odd). Line momentum along (1, 1) is u1 = +n on a, -n on d; along (1, -1)
 * it is u2 = +n on c, -n on b. Family 1 has k = 2 pi (m, m) / L, which is constant on lines
 * x + y = s; family 2 has k = 2 pi (m, -m) / L, constant on lines x - y = c. Each mode is a DFT of
 * line sums. The exact checks: column sums return at t = L (the torus tone) and the line momenta
 * P_c (sum of u1 on x - y = c) and Q_s (sum of u2 on x + y = s) never change (team chat 51-54).
 */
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
export function runStart(rule: RuleId, rho: string, size: number, window: number, start: number): StartResult {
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
      MODES.forEach((m, mi) => {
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
 * 2. For the first n with h_n >= 1/e > h_(n+1): if C changes sign between t_n and t_(n+1), the lobe branch,
 *    tau = t_n + (t_(n+1) - t_n) ln(e h_n) / ln(h_n / h_(n+1)).
 * 3. Otherwise the monotone branch on the forward envelope E(i) = max |C| over samples i .. i + w - 1: the
 *    first sample i >= 1 with E(i) < 1/e, interpolated in log between samples i - 1 and i.
 */
export function decayTime(c: ArrayLike<number>, period: number, envelopeSamples: number): { tau: number | null; lobe: boolean } {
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
      const ia = Math.floor(a.t / 2), ib = Math.floor(b.t / 2);
      let signChange = false;
      for (let s = ia + 1; s <= ib; s += 1) if ((c[s] > 0) !== (c[s - 1] > 0)) { signChange = true; break; }
      if (a.h > 0 && b.h > 0 && signChange) {
        return { tau: a.t + ((b.t - a.t) * Math.log(a.h * Math.E)) / Math.log(a.h / b.h), lobe: true };
      }
      return { tau: monotone(), lobe: false };
    }
  }
  return { tau: monotone(), lobe: false };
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
// run: a pool of worker threads over starts, files written in start order

function dirFor(data: string, rule: RuleId, rho: string, size: number) {
  return path.join(data, `${rule}-rho${rho}-L${size}`);
}

export async function runAll(rule: RuleId, rho: string, size: number, window: number, first: number, starts: number, workers: number, data: string) {
  const dir = dirFor(data, rule, rho, size);
  fs.mkdirSync(dir, { recursive: true });
  const checksFile = path.join(dir, 'checks.jsonl');
  const ids: number[] = [];
  for (let s = first; s < first + starts; s += 1) ids.push(s);
  const write = (r: StartResult) => {
    fs.writeFileSync(path.join(dir, `start-${String(r.start).padStart(5, '0')}.f64`), Buffer.from(r.curves.buffer, r.curves.byteOffset, r.curves.byteLength));
    fs.appendFileSync(checksFile, `${JSON.stringify({ start: r.start, seed: r.seed, ...r.checks })}\n`);
    if (rule === 'hpp_gas' && (!r.checks.axisReturns || !r.checks.lineMomentumKept)) {
      throw new Error(`exact check failed on hpp_gas start ${r.start}: ${JSON.stringify(r.checks)} — a code error, run stopped`);
    }
  };
  const meta = { rule, rho, size, window, modes: MODES, lags: window / 2 + 1, curvesPerStart: CURVES_PER_START, layout: 'family-major over modes: [m1 f1, m1 f2, m2 f1, m2 f2] x [Crr, CJJ, ReCrJ, ImCrJ], float64 LE' };
  fs.writeFileSync(path.join(dir, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`);
  if (workers <= 1) {
    for (const s of ids) write(runStart(rule, rho, size, window, s));
    return;
  }
  const results = new Map<number, StartResult>();
  let nextToWrite = 0;
  const flush = () => {
    while (nextToWrite < ids.length && results.has(ids[nextToWrite])) {
      write(results.get(ids[nextToWrite]) as StartResult);
      results.delete(ids[nextToWrite]);
      nextToWrite += 1;
    }
  };
  await new Promise<void>((resolve, reject) => {
    let next = 0, done = 0, failed = false;
    const pool: Worker[] = [];
    const retired = new Set<Worker>();
    const stop = (e: Error) => { if (failed) return; failed = true; for (const w of pool) void w.terminate(); reject(e); };
    const feed = (w: Worker) => {
      if (next < ids.length) w.postMessage({ rule, rho, size, window, start: ids[next++] });
      else { retired.add(w); void w.terminate(); }
    };
    for (let i = 0; i < Math.min(workers, ids.length); i += 1) {
      const w = new Worker(new URL(import.meta.url), { workerData: { role: 'dynamic-exponent-worker' } });
      pool.push(w);
      w.on('message', (m: { result?: StartResult; error?: string }) => {
        if (m.error) return stop(new Error(m.error));
        const r = m.result as StartResult;
        results.set(r.start, { ...r, curves: new Float64Array(r.curves) });
        try { flush(); } catch (e) { return stop(e as Error); }
        done += 1;
        if (done === ids.length) { for (const p of pool) void p.terminate(); resolve(); } else feed(w);
      });
      w.on('error', (e) => stop(e instanceof Error ? e : new Error(String(e))));
      w.on('exit', (code) => { if (!failed && done < ids.length && code !== 0 && !retired.has(w)) stop(new Error(`a worker exited with code ${code}`)); });
      feed(w);
    }
  });
}

// ---------------------------------------------------------------------------------------------
// analyse: mean curves, tau, z, bootstrap over starts

interface Series { rule: RuleId; rho: string; size: number; window: number; lags: number; starts: Float64Array[] }

function loadSeries(data: string): Series[] {
  const out: Series[] = [];
  for (const name of fs.readdirSync(data).sort()) {
    const dir = path.join(data, name);
    if (!fs.existsSync(path.join(dir, 'meta.json'))) continue;
    const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.f64')).sort();
    const starts = files.map((f) => {
      const b = fs.readFileSync(path.join(dir, f));
      return new Float64Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
    });
    out.push({ rule: meta.rule, rho: meta.rho, size: meta.size, window: meta.window, lags: meta.lags, starts });
  }
  return out;
}

/** Normalised mean curve of one channel: mean over the chosen starts (with weights) and, if asked, both families. */
export function meanCurve(s: Series, weights: Float64Array | null, mi: number, channel: 'rr' | 'jj', families: number[]): Float64Array {
  const { lags } = s;
  const chan = channel === 'rr' ? 0 : 1;
  const acc = new Float64Array(lags);
  let wsum = 0;
  s.starts.forEach((c, i) => {
    const w = weights ? weights[i] : 1;
    if (w === 0) return;
    wsum += w;
    for (const f of families) {
      const base = ((2 * mi + f) * 4 + chan) * lags;
      for (let l = 0; l < lags; l += 1) acc[l] += w * c[base + l];
    }
  });
  const c0 = acc[0];
  for (let l = 0; l < lags; l += 1) acc[l] /= c0;
  void wsum;
  return acc;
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

function analyse(data: string, resamples: number) {
  const all = loadSeries(data);
  const groups = new Map<string, Series[]>();
  for (const s of all) {
    const key = `${s.rule}|${s.rho}`;
    if (!groups.has(key)) groups.set(key, []);
    (groups.get(key) as Series[]).push(s);
  }
  const report: Record<string, unknown> = {};
  for (const [key, list] of groups) {
    list.sort((a, b) => a.size - b.size);
    const familySets = list[0].rule === 'control-b' ? [[0], [1]] : [[0, 1]];
    for (const families of familySets) {
      for (const channel of ['rr', 'jj'] as const) {
        MODES.forEach((m, mi) => {
          const label = `${key}|${channel}|m${m}|f${families.join('')}`;
          const point = list.map((s) => {
            const curve = meanCurve(s, null, mi, channel, families);
            const k = (2 * Math.PI * Math.SQRT2 * m) / s.size;
            const est = decayTime(curve, s.size / (Math.SQRT2 * m), s.size / 2);
            return { size: s.size, k, tau: est.tau, lobe: est.lobe, starts: s.starts.length };
          });
          const usable = point.filter((p) => p.tau !== null && p.tau > 0) as { k: number; tau: number }[];
          const z = usable.length >= 2 ? dynamicExponent(usable) : null;
          // Bootstrap over starts, each size resampled independently.
          const rng = mulberry32(20261216);
          const zs: number[] = [];
          if (z !== null && resamples > 0) {
            for (let r = 0; r < resamples; r += 1) {
              const pts: { k: number; tau: number }[] = [];
              for (const s of list) {
                const n = s.starts.length;
                const w = new Float64Array(n);
                for (let i = 0; i < n; i += 1) w[Math.floor(rng() * n)] += 1;
                const est = decayTime(meanCurve(s, w, mi, channel, families), s.size / (Math.SQRT2 * m), s.size / 2);
                if (est.tau !== null && est.tau > 0) pts.push({ k: (2 * Math.PI * Math.SQRT2 * m) / s.size, tau: est.tau });
              }
              if (pts.length >= 2) zs.push(dynamicExponent(pts));
            }
          }
          zs.sort((a, b) => a - b);
          const q = (p: number) => (zs.length ? zs[Math.min(zs.length - 1, Math.floor(p * zs.length))] : null);
          const mean = zs.length ? zs.reduce((a, b) => a + b, 0) / zs.length : null;
          const sd = zs.length && mean !== null ? Math.sqrt(zs.reduce((a, b) => a + (b - mean) ** 2, 0) / (zs.length - 1)) : null;
          report[label] = { points: point, z, interval95: [q(0.025), q(0.975)], sd, resamples: zs.length, censored: point.filter((p) => p.tau === null).length };
          console.log(label, JSON.stringify(report[label]));
        });
      }
    }
  }
  fs.writeFileSync(path.join(data, 'summary.json'), `${JSON.stringify({ exploratory: true, resamples, report }, null, 2)}\n`);
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  const value = (key: string) => { const i = args.indexOf(key); return i >= 0 ? args[i + 1] : undefined; };
  const data = value('--data');
  if (!data || (cmd !== 'run' && cmd !== 'analyse')) {
    console.error('usage: node scripts/diagonal-dynamic-exponent.ts run --rule hpp_gas|control-a|control-b --rho R --size L --starts N --window T --data <dir> [--first 1] [--workers N|auto]\n       node scripts/diagonal-dynamic-exponent.ts analyse --data <dir> [--resamples 10000]');
    process.exit(2);
  }
  if (cmd === 'analyse') return analyse(data, Number(value('--resamples') ?? 10000));
  const rule = value('--rule') as RuleId;
  if (!(rule in RULE_TABLES)) { console.error(`unknown --rule ${String(rule)}`); process.exit(2); }
  const rho = value('--rho') ?? '';
  if (!/^0\.[0-9]+$/.test(rho)) { console.error(`--rho must look like 0.25 (got ${rho})`); process.exit(2); }
  const size = Number(value('--size'));
  const starts = Number(value('--starts'));
  const window = Number(value('--window'));
  const first = Number(value('--first') ?? '1');
  const w = value('--workers') ?? '1';
  if (w !== 'auto' && !/^[1-9][0-9]*$/.test(w)) { console.error(`--workers must be a positive integer or auto (got: ${w})`); process.exit(2); }
  const workers = w === 'auto' ? Math.max(1, os.availableParallelism() - 2) : Number(w);
  console.log(`EXPLORATORY run (the plan is not frozen): ${rule} rho=${rho} L=${size} window=${window} starts ${first}..${first + starts - 1}, ${workers} worker(s)`);
  const t0 = Date.now();
  await runAll(rule, rho, size, window, first, starts, workers, data);
  console.log(`${((Date.now() - t0) / 1000).toFixed(1)} s`);
}

if (!isMainThread && (workerData as { role?: string } | null)?.role === 'dynamic-exponent-worker') {
  parentPort?.on('message', (t: { rule: RuleId; rho: string; size: number; window: number; start: number }) => {
    try {
      const r = runStart(t.rule, t.rho, t.size, t.window, t.start);
      parentPort?.postMessage({ result: r }, [r.curves.buffer as ArrayBuffer]);
    } catch (e) {
      parentPort?.postMessage({ error: e instanceof Error ? e.message : String(e) });
    }
  });
} else if (process.argv[1]?.endsWith('diagonal-dynamic-exponent.ts')) {
  main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
}
