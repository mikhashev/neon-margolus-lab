/**
 * The time correlation function of Margolus, Toffoli and Vichniac (Phys. Rev. Lett. 56, 1694, 1986,
 * p. 1695), nu(t), for hpp_gas and control A at densities 0.25 and 0.5: the exploratory plan
 * `docs/plans/hpp-gas-site-autocorrelation.md`. In the Margolus form of HPP a cell of the partition about
 * to act is one direction of one site, so their sum over sites and directions is a sum over cells:
 *
 *   nu(l) = < (1/N) sum_x [n(x, t' + l) - rho_hat] [n(x, t') - rho_hat] >_t' ,
 *
 * with rho_hat = M / N the start's own density, time origins t' and lags l even (the partition about to
 * act is then phase 0, so every cell keeps its role). The tail exponent is the least-squares slope of
 * log nu against log l over the plan's fit lags; the readings of the plan, section 3, are `readSite`.
 *
 *   node scripts/site-autocorrelation.ts run --rule hpp_gas|control-a --rho 0.25|0.5 --starts 100
 *        --data <dir> [--workers N] [--plan <file> --plan-sha256 <hex>]
 *   node scripts/site-autocorrelation.ts analyse --data <dir> [--resamples 10000]
 *
 * `run` writes <dir>/<rule>-rho<rho>.jsonl, one line per start: seed, rho_hat, nu(l) for l = 0, 2, ...,
 * MAX_LAG, and the exact checks (mass kept; for hpp_gas every line momentum kept at every sample).
 * Sizes are fixed by the plan: L = 512, T = 4096 steps, MAX_LAG = 256.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { applyPartitionFast } from '../src/core/engine.ts';
import { startState } from './local-count-periodic-part.ts';
import { RULE_TABLES, type RuleId, startSeed, newLineSums, lineSums } from './diagonal-dynamic-exponent.ts';

export const SIZE = 512;
export const STEPS = 4096;
export const MAX_LAG = 256;
/** Fit lags in steps, about four per octave from 16 to 192, where the 1986 curve is clean (plan, section 3). */
export const FIT_LAGS = [16, 20, 24, 28, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192] as const;
/** Section 3, readings. */
export const R1_BAND = [-0.64, -0.52] as const;
export const R2B_BANDS = { minusHalf: [-0.55, -0.45], minusOne: [-1.1, -0.9] } as const;
export const R3_BAND = [-1.2, -0.8] as const;
export const RULES = ['hpp_gas', 'control-a'] as const;
type SiteRule = (typeof RULES)[number];

const popcount = (v: number) => {
  v = v - ((v >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return (Math.imul((v + (v >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24);
};

const pack = (cells: Uint8Array, out: Uint32Array) => {
  out.fill(0);
  for (let i = 0; i < cells.length; i += 1) if (cells[i]) out[i >>> 5] |= 1 << (i & 31);
};

export interface SiteStart {
  start: number;
  seed: number;
  rhoHat: number;
  /** nu at lags 0, 2, ..., maxLag. */
  nu: number[];
  massKept: boolean;
  lineMomentumKept: boolean | null;
}

/** One start: `steps` steps from a Bernoulli(rho) start at phase 0, nu(l) for even l up to maxLag. */
export function runSiteStart(rule: SiteRule, rho: string, start: number, size = SIZE, steps = STEPS, maxLag = MAX_LAG): SiteStart {
  if (steps % 2 !== 0 || maxLag % 2 !== 0 || maxLag > steps) throw new Error('steps and maxLag must be even, maxLag <= steps');
  const table = RULE_TABLES[rule as RuleId];
  const seed = startSeed(rule as RuleId, rho, size, start);
  let src: Uint8Array = startState(size, Number(rho), seed);
  let dst: Uint8Array = new Uint8Array(src.length);
  const cellsN = size * size;
  const words = Math.ceil(cellsN / 32);
  const lagSamples = maxLag / 2;
  const ring = Array.from({ length: lagSamples + 1 }, () => new Uint32Array(words));
  const overlap = new Float64Array(lagSamples + 1);
  const count = new Float64Array(lagSamples + 1);
  let mass0 = 0;
  for (let i = 0; i < cellsN; i += 1) mass0 += src[i];
  let massKept = true;
  const sums = newLineSums(size);
  let p0: Int32Array | null = null, q0: Int32Array | null = null;
  let lineKept: boolean | null = rule === 'hpp_gas' ? true : null;
  for (let t = 0; t <= steps; t += 1) {
    if (t % 2 === 0) {
      const i = t / 2;
      const cur = ring[i % (lagSamples + 1)];
      pack(src, cur);
      let mass = 0;
      for (let w = 0; w < words; w += 1) mass += popcount(cur[w]);
      if (mass !== mass0) massKept = false;
      if (lineKept !== null) {
        lineSums(src, size, sums);
        if (!p0 || !q0) { p0 = sums.lineP.slice(); q0 = sums.lineQ.slice(); }
        else if (lineKept) for (let c = 0; c < size; c += 1) if (sums.lineP[c] !== p0[c] || sums.lineQ[c] !== q0[c]) { lineKept = false; break; }
      }
      for (let j = 0; j <= Math.min(i, lagSamples); j += 1) {
        const old = ring[(i - j) % (lagSamples + 1)];
        let s = 0;
        for (let w = 0; w < words; w += 1) s += popcount(cur[w] & old[w]);
        overlap[j] += s;
        count[j] += 1;
      }
    }
    if (t === steps) break;
    applyPartitionFast(src, dst, size, size, (t % 2) as 0 | 1, table);
    const tmp = src; src = dst; dst = tmp;
  }
  const rhoHat = mass0 / cellsN;
  const nu = Array.from(overlap, (o, j) => o / (count[j] * cellsN) - rhoHat * rhoHat);
  return { start, seed, rhoHat, nu, massKept, lineMomentumKept: lineKept };
}

/** Least-squares slope of log nu against log lag over FIT_LAGS; null if any nu <= 0. */
export function tailSlope(nu: ArrayLike<number>, fitLags: readonly number[] = FIT_LAGS): number | null {
  const xs: number[] = [], ys: number[] = [];
  for (const l of fitLags) {
    const v = nu[l / 2];
    if (!(v > 0)) return null;
    xs.push(Math.log(l));
    ys.push(Math.log(v));
  }
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length, my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let sxy = 0, sxx = 0;
  for (let k = 0; k < xs.length; k += 1) { sxy += (xs[k] - mx) * (ys[k] - my); sxx += (xs[k] - mx) ** 2; }
  return sxy / sxx;
}

const ALL_LAGS = [16, 20, 24, 28, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256];

/** Local slopes over 16-32, 32-64, 64-128, 128-192 and 128-256 (the last two overlap; report only). */
export function octaveSlopes(nu: ArrayLike<number>): (number | null)[] {
  return [[16, 32], [32, 64], [64, 128], [128, 192], [128, 256]].map(([a, b]) => tailSlope(nu, ALL_LAGS.filter((l) => l >= a && l <= b)));
}

/** An interval read against a band: inside, wholly outside, or neither. */
export function against(interval: readonly number[] | null, band: readonly number[]): 'inside' | 'outside' | 'neither' | 'none' {
  if (!interval) return 'none';
  const [lo, hi] = interval;
  if (lo >= band[0] && hi <= band[1]) return 'inside';
  if (hi < band[0] || lo > band[1]) return 'outside';
  return 'neither';
}

export interface SiteReadings {
  r1: 'agrees with the 1986 curve' | 'disagrees with the 1986 curve' | 'not resolved' | 'no data';
  r2: 'falls more slowly at half filling' | 'falls faster at half filling' | 'no difference resolved' | 'no data';
  r2b: 'near -1/2' | 'near -1' | 'another exponent' | 'no data';
  r3: { '0.25': 'inside' | 'outside' | 'neither' | 'none'; '0.5': 'inside' | 'outside' | 'neither' | 'none' };
  controlNote: boolean;
  /** R1 disagrees: R2 is reported with the note "at 0.25 the function does not match the 1986 curve". */
  curveNote: boolean;
}

/** The readings of the plan, section 3, from the slope intervals and the interval of the contrast. */
export function readSite(intervals: Record<string, readonly number[] | null>, contrast: readonly number[] | null): SiteReadings {
  const i1 = intervals['hpp_gas|0.25'] ?? null;
  const r1a = against(i1, R1_BAND);
  const r1 = !i1 ? 'no data' : r1a === 'inside' ? 'agrees with the 1986 curve' : r1a === 'outside' ? 'disagrees with the 1986 curve' : 'not resolved';
  const r2 = !contrast ? 'no data' : contrast[0] > 0 ? 'falls more slowly at half filling' : contrast[1] < 0 ? 'falls faster at half filling' : 'no difference resolved';
  const i2 = intervals['hpp_gas|0.5'] ?? null;
  const r2b = !i2 ? 'no data' : against(i2, R2B_BANDS.minusHalf) === 'inside' ? 'near -1/2' : against(i2, R2B_BANDS.minusOne) === 'inside' ? 'near -1' : 'another exponent';
  const r3 = { '0.25': against(intervals['control-a|0.25'] ?? null, R3_BAND), '0.5': against(intervals['control-a|0.5'] ?? null, R3_BAND) };
  const controlNote = r3['0.25'] !== 'inside' || r3['0.5'] !== 'inside';
  return { r1, r2, r2b, r3, controlNote, curveNote: r1 === 'disagrees with the 1986 curve' };
}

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

const fileFor = (data: string, rule: string, rho: string) => path.join(data, `${rule}-rho${rho}.jsonl`);

export function readStarts(file: string): SiteStart[] {
  return fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as SiteStart);
}

/** Ensemble nu (mean over starts, weights w), its tail slope and octave slopes. */
export function ensemble(starts: SiteStart[], w: Float64Array | null = null) {
  const n = starts[0].nu.length;
  const acc = new Float64Array(n);
  let total = 0;
  starts.forEach((s, k) => {
    const ws = w ? w[k] : 1;
    if (ws === 0) return;
    total += ws;
    for (let j = 0; j < n; j += 1) acc[j] += ws * s.nu[j];
  });
  for (let j = 0; j < n; j += 1) acc[j] /= total;
  return acc;
}

const quantile = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];

export function analyseSite(data: string, resamples: number) {
  const out: Record<string, unknown> = {};
  const slopeArrays: Record<string, Float64Array> = {};
  for (const rule of RULES) for (const rho of ['0.25', '0.5']) {
    const file = fileFor(data, rule, rho);
    if (!fs.existsSync(file)) continue;
    const starts = readStarts(file);
    const failed = starts.filter((s) => !s.massKept || s.lineMomentumKept === false).length;
    if (failed > 0) throw new Error(`${file}: ${failed} start(s) failed an exact check; the run is void (plan, section 3)`);
    const key = `${rule}|${rho}`;
    const full = ensemble(starts);
    const rng = mulberry32(seedOf(key));
    const res = new Float64Array(resamples);
    const w = new Float64Array(starts.length);
    for (let r = 0; r < resamples; r += 1) {
      w.fill(0);
      for (let i = 0; i < starts.length; i += 1) w[Math.floor(rng() * starts.length)] += 1;
      res[r] = tailSlope(ensemble(starts, w)) ?? Number.NaN;
    }
    slopeArrays[key] = res;
    const ok = Array.from(res).filter(Number.isFinite).sort((a, b) => a - b);
    out[key] = {
      starts: starts.length,
      planSha256: JSON.parse(fs.readFileSync(path.join(data, `${rule}-rho${rho}.meta.json`), 'utf8')).planSha256 ?? null,
      slope: tailSlope(full),
      interval95: ok.length ? [quantile(ok, 0.025), quantile(ok, 0.975)] : null,
      resamplesWithSlope: ok.length,
      octaveSlopes: octaveSlopes(full),
      nu: Array.from(full),
    };
  }
  const a = slopeArrays['hpp_gas|0.5'], b = slopeArrays['hpp_gas|0.25'];
  let contrast: number[] | null = null;
  if (a && b) {
    const d = Array.from(a, (x, r) => x - b[r]).filter(Number.isFinite).sort((x, y) => x - y);
    if (d.length) contrast = [quantile(d, 0.025), quantile(d, 0.975)];
    const fa = (out['hpp_gas|0.5'] as { slope: number }).slope, fb = (out['hpp_gas|0.25'] as { slope: number }).slope;
    out.contrast = { slopeDifference: fa - fb, interval95: contrast };
  }
  const intervals: Record<string, readonly number[] | null> = {};
  for (const [k, v] of Object.entries(out)) if (k.includes('|')) intervals[k] = (v as { interval95: number[] | null }).interval95;
  out.readings = readSite(intervals, contrast);
  return { report: out, slopeArrays };
}

/** Pool of worker threads; any early exit is an error. */
function pool<T, R>(tasks: T[], workers: number, onResult: (r: R, task: T) => void): Promise<void> {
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
      const w = new Worker(new URL(import.meta.url), { workerData: { role: 'site-autocorrelation-run' } });
      all.push(w);
      w.on('message', (m: { i: number; result?: R; error?: string }) => {
        if (m.error) return stop(new Error(m.error));
        try { onResult(m.result as R, tasks[m.i]); } catch (e) { return stop(e as Error); }
        done += 1;
        if (done === tasks.length) { for (const p of all) void p.terminate(); resolve(); } else feed(w);
      });
      w.on('error', (e) => stop(e instanceof Error ? e : new Error(String(e))));
      w.on('exit', (code) => { if (!failed && done < tasks.length && !retired.has(w)) stop(new Error(`a worker exited early with code ${code}`)); });
      feed(w);
    }
  });
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  const value = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
  const data = value('--data');
  if (!data || (cmd !== 'run' && cmd !== 'analyse')) {
    console.error('usage: node scripts/site-autocorrelation.ts run --rule hpp_gas|control-a --rho 0.25|0.5 --starts N --data <dir> [--workers N] [--plan <file> --plan-sha256 <hex>]\n       node scripts/site-autocorrelation.ts analyse --data <dir> [--resamples 10000]');
    process.exit(2);
  }
  if (cmd === 'analyse') {
    const resamples = Number(value('--resamples') ?? 10000);
    if (!Number.isInteger(resamples) || resamples < 1) { console.error(`--resamples must be a positive integer (got ${String(value('--resamples'))})`); process.exit(2); }
    const { report, slopeArrays } = analyseSite(data, resamples);
    fs.writeFileSync(path.join(data, 'summary.json'), `${JSON.stringify(report, null, 2)}\n`);
    for (const [k, a] of Object.entries(slopeArrays)) fs.writeFileSync(path.join(data, `slope-${k.replace('|', '_')}.json`), `${JSON.stringify(Array.from(a))}\n`);
    for (const [k, v] of Object.entries(report)) {
      if (!k.includes('|')) { console.log(k, JSON.stringify(v)); continue; }
      const r = v as { slope: number; interval95: number[] | null; octaveSlopes: (number | null)[] };
      console.log(k, 'slope', r.slope?.toFixed(4), 'interval', r.interval95?.map((x) => x.toFixed(4)).join('..'), 'octaves', r.octaveSlopes.map((x) => x?.toFixed(3)).join(' / '));
    }
    return;
  }
  const rule = value('--rule') as SiteRule;
  if (!RULES.includes(rule)) { console.error(`--rule must be hpp_gas or control-a (got ${String(rule)})`); process.exit(2); }
  const rho = value('--rho') ?? '';
  if (rho !== '0.25' && rho !== '0.5') { console.error(`--rho must be 0.25 or 0.5 (got ${rho})`); process.exit(2); }
  const starts = Number(value('--starts'));
  if (!Number.isInteger(starts) || starts < 1) { console.error(`--starts must be a positive integer (got ${String(value('--starts'))})`); process.exit(2); }
  const workers = Number(value('--workers') ?? '1');
  if (!Number.isInteger(workers) || workers < 1) { console.error(`--workers must be a positive integer (got ${String(value('--workers'))})`); process.exit(2); }
  const planFile = value('--plan'), planHash = value('--plan-sha256');
  let planSha256: string | null = null;
  if (planFile || planHash) {
    if (!planFile || !planHash) { console.error('--plan and --plan-sha256 go together'); process.exit(2); }
    const actual = crypto.createHash('sha256').update(fs.readFileSync(planFile)).digest('hex');
    if (actual !== planHash.toLowerCase()) { console.error(`the plan file's SHA-256 is ${actual}, not ${planHash}: refused`); process.exit(2); }
    planSha256 = actual;
  }
  if (rule === 'hpp_gas' && !planSha256) { console.error('hpp_gas runs only under the frozen plan: pass --plan <file> --plan-sha256 <hex>'); process.exit(2); }
  fs.mkdirSync(data, { recursive: true });
  const file = fileFor(data, rule, rho);
  if (fs.existsSync(file)) { console.error(`${file} exists: refused`); process.exit(2); }
  console.log(`${planSha256 ? `Plan ${planSha256.slice(0, 12)}…` : 'EXPLORATORY run (no frozen plan)'}: ${rule} rho=${rho} L=${SIZE} T=${STEPS} starts 1..${starts}, ${workers} worker(s)`);
  const t0 = Date.now();
  const results: SiteStart[] = new Array(starts);
  const tasks = Array.from({ length: starts }, (_, k) => ({ rule, rho, start: k + 1 }));
  await pool<typeof tasks[number], SiteStart>(tasks, workers, (r, task) => { results[task.start - 1] = r; });
  fs.writeFileSync(file, results.map((r) => JSON.stringify(r)).join('\n') + '\n');
  fs.writeFileSync(path.join(data, `${rule}-rho${rho}.meta.json`), `${JSON.stringify({ rule, rho, size: SIZE, steps: STEPS, maxLag: MAX_LAG, planSha256 })}\n`);
  console.log(`${((Date.now() - t0) / 1000).toFixed(1)} s`);
}

const role = (workerData as { role?: string } | null)?.role;
if (!isMainThread && role === 'site-autocorrelation-run') {
  parentPort?.on('message', ({ i, task }: { i: number; task: { rule: SiteRule; rho: string; start: number } }) => {
    try {
      const r = runSiteStart(task.rule, task.rho, task.start);
      // A failed exact check is a code or engine error: it stops the run (plan, section 3).
      if (!r.massKept || r.lineMomentumKept === false) throw new Error(`start ${task.start}: an exact check failed (mass ${r.massKept}, line momentum ${r.lineMomentumKept})`);
      parentPort?.postMessage({ i, result: r });
    } catch (e) {
      parentPort?.postMessage({ i, error: e instanceof Error ? e.message : String(e) });
    }
  });
} else if (process.argv[1]?.endsWith('site-autocorrelation.ts')) {
  main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
}
