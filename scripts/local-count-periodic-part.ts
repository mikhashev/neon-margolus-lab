/**
 * The periodic part of the hpp_gas local particle count, measured against a first-order model fixed in
 * advance (team chat 258-268). The plan is a frozen file outside this repository whose SHA-256 was
 * posted in the team chat before this script was written:
 *
 *   d288c653d75e31c144baede4b3eb7b379f9c69e9483ffd216a6326e01304fccc
 *
 * Amendment 1, frozen the same way before any confirmatory run (team chat 278-292), replaces one
 * clause of H1: at most 10 starts of 40, not 1, may have residual / split-half noise above 2.
 *
 *   b2df3127e631de06a19ff4bdc542d065cb59b269c001630977fdcca4d8a640ef
 *
 * It is not "preregistered" in the sense of docs/GLOSSARY.md (a plan in a commit on main); the file
 * goes into the articles repository later, unchanged. This script follows its Sections 3-5 and cannot
 * change them; where the two differ, the file wins and the difference is a bug here.
 *
 * Model (M1): the count S(t) of a WxW window on an NxN torus, folded over the period N, is
 * m(t) = (W/N)X(t) + (W/N)Y(t) - W^2 M/N^2, where X and Y are the whole-lattice column and row sums
 * under the window, known for every t from the start state through the two counter-propagating streams
 * of ADR-003 item 2 (held by tests/canonical-rules-and-circuits.test.ts). M2 gives the ensemble sizes,
 * M3 the share of each start from its start state alone.
 *
 *   node scripts/local-count-periodic-part.ts --out <dir>
 *        [--config N,W,rho ...] [--starts 40] [--periods 512] [--window edge|origin] [--workers N|auto]
 *
 * --workers runs the independent starts in that many worker threads (`auto`: the machine's logical
 * processors less two); starts.jsonl and summary.json are the same bytes as with one worker.
 *
 * With no --config it runs the ten configurations of the frozen table with its window (edge), starts
 * (40) and periods (512). Any other choice is exploratory and is printed as such.
 * Writes <dir>/starts.jsonl (one line per start) and <dir>/summary.json, and prints the outcomes.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { MargolusEngine } from '../src/core/engine.ts';
import { HPP_GAS_RULE } from '../src/core/rules.ts';

export interface Config {
  size: number;
  window: number;
  density: number;
}

/** The frozen table, Section 4. */
export const FROZEN_CONFIGS: readonly Config[] = [
  { size: 96, window: 8, density: 0.5 },
  { size: 96, window: 8, density: 0.25 },
  { size: 96, window: 16, density: 0.5 },
  { size: 96, window: 32, density: 0.5 },
  { size: 96, window: 32, density: 0.25 },
  { size: 160, window: 8, density: 0.5 },
  { size: 160, window: 8, density: 0.25 },
  { size: 160, window: 16, density: 0.5 },
  { size: 160, window: 32, density: 0.5 },
  { size: 160, window: 32, density: 0.25 },
];
const PLAN_SHA256 = 'd288c653d75e31c144baede4b3eb7b379f9c69e9483ffd216a6326e01304fccc';
const AMENDMENT_SHA256 = 'b2df3127e631de06a19ff4bdc542d065cb59b269c001630977fdcca4d8a640ef';
const FROZEN_STARTS = 40;
const FROZEN_PERIODS = 512;
const BOOTSTRAP_RESAMPLES = 10_000;
const BOOTSTRAP_SEED = 20261210;

const mod = (v: number, n: number) => ((v % n) + n) % n;

/** Section 4: xorshift32 (13, 17, 5) from state s, 64 outputs discarded, cell = output < floor(rho 2^32). */
export function startState(size: number, density: number, seed: number): Uint8Array {
  let s = seed >>> 0;
  const next = () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s;
  };
  for (let i = 0; i < 64; i += 1) next();
  const threshold = Math.floor(density * 2 ** 32);
  const cells = new Uint8Array(size * size);
  for (let i = 0; i < cells.length; i += 1) cells[i] = next() < threshold ? 1 : 0;
  return cells;
}

/** ADR-003 item 2 from start phase 0: n(x, t) = n0(x - t) where x - t is even, n0(x + t) where it is odd. */
export function transported(n0: ArrayLike<number>, t: number, x: number): number {
  const n = n0.length;
  return mod(x - t, 2) === 0 ? n0[mod(x - t, n)] : n0[mod(x + t, n)];
}

const mean = (v: ArrayLike<number>) => {
  let s = 0;
  for (let i = 0; i < v.length; i += 1) s += v[i];
  return s / v.length;
};
/** Population variance. */
const variance = (v: ArrayLike<number>) => {
  const m = mean(v);
  let s = 0;
  for (let i = 0; i < v.length; i += 1) s += (v[i] - m) ** 2;
  return s / v.length;
};
const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  const h = s.length >> 1;
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
};

export interface StartResult {
  size: number;
  window: number;
  density: number;
  seed: number;
  densityMeasured: number;
  periodicVariance: number;
  totalVariance: number;
  nonPeriodicVariance: number;
  share: number;
  slope: number;
  intercept: number;
  residual: number;
  splitHalfNoise: number;
  predictedPeriodicVariance: number;
  predictedShare: number;
}

/** One start: Section 4 run, Section 5 quantities. Throws on an H0 mismatch, which voids the run. */
export function runStart(config: Config, seed: number, periods: number, windowAt: 'edge' | 'origin'): StartResult {
  const { size: N, window: W, density } = config;
  if (periods % 2 !== 0) throw new Error('periods must be even (split-half noise).');
  const x0 = windowAt === 'edge' ? N - W / 2 : 0;
  const y0 = x0;
  const cells0 = startState(N, density, seed);
  const engine = new MargolusEngine({ width: N, height: N, rule: HPP_GAS_RULE });
  engine.loadState(cells0, 0, 0);

  const col0 = new Float64Array(N);
  const row0 = new Float64Array(N);
  let M = 0;
  for (let y = 0; y < N; y += 1) {
    for (let x = 0; x < N; x += 1) {
      const v = cells0[y * N + x];
      col0[x] += v;
      row0[y] += v;
      M += v;
    }
  }

  // m(phi) from the start state alone (M1).
  const model = new Float64Array(N);
  for (let phi = 0; phi < N; phi += 1) {
    let X = 0;
    let Y = 0;
    for (let k = 0; k < W; k += 1) {
      X += transported(col0, phi, mod(x0 + k, N));
      Y += transported(row0, phi, mod(y0 + k, N));
    }
    model[phi] = (W / N) * X + (W / N) * Y - (W * W * M) / (N * N);
  }

  const steps = periods * N;
  const half = (periods / 2) * N;
  const fold = new Float64Array(N);
  const foldFirst = new Float64Array(N);
  const foldSecond = new Float64Array(N);
  let sum = 0;
  let sumSq = 0;
  const col = new Int32Array(N);
  const row = new Int32Array(N);
  for (let t = 0; t < steps; t += 1) {
    if (t > 0) engine.stepForward();
    const c = engine.cells;
    // H0: every column and row sum where the transport identity puts it.
    col.fill(0);
    row.fill(0);
    for (let y = 0; y < N; y += 1) {
      const base = y * N;
      for (let x = 0; x < N; x += 1) {
        const v = c[base + x];
        col[x] += v;
        row[y] += v;
      }
    }
    for (let i = 0; i < N; i += 1) {
      if (col[i] !== transported(col0, t, i) || row[i] !== transported(row0, t, i)) {
        throw new Error(`H0 mismatch: N=${N} W=${W} rho=${density} seed=${seed} step=${t} line=${i}; the run is void.`);
      }
    }
    let count = 0;
    for (let dy = 0; dy < W; dy += 1) {
      const base = mod(y0 + dy, N) * N;
      for (let dx = 0; dx < W; dx += 1) count += c[base + mod(x0 + dx, N)];
    }
    const phi = t % N;
    fold[phi] += count;
    if (t < half) foldFirst[phi] += count;
    else foldSecond[phi] += count;
    sum += count;
    sumSq += count * count;
  }
  for (let phi = 0; phi < N; phi += 1) {
    fold[phi] /= periods;
    foldFirst[phi] /= periods / 2;
    foldSecond[phi] /= periods / 2;
  }

  const totalVariance = sumSq / steps - (sum / steps) ** 2;
  const periodicVariance = variance(fold);

  // OLS of F on m with a free intercept.
  const mm = mean(model);
  const fm = mean(fold);
  let sxy = 0;
  let sxx = 0;
  for (let phi = 0; phi < N; phi += 1) {
    sxy += (model[phi] - mm) * (fold[phi] - fm);
    sxx += (model[phi] - mm) ** 2;
  }
  const slope = sxy / sxx;
  const intercept = fm - slope * mm;
  let ssr = 0;
  let noise = 0;
  for (let phi = 0; phi < N; phi += 1) {
    ssr += (fold[phi] - (intercept + slope * model[phi])) ** 2;
    noise += ((foldFirst[phi] - foldSecond[phi]) / 2) ** 2;
  }

  const densityMeasured = M / (N * N);
  const predictedPeriodicVariance = variance(model);
  const predictedNonPeriodic = W * W * densityMeasured * (1 - densityMeasured) * (1 - W / N) ** 2;
  return {
    size: N,
    window: W,
    density,
    seed,
    densityMeasured,
    periodicVariance,
    totalVariance,
    nonPeriodicVariance: totalVariance - periodicVariance,
    share: periodicVariance / totalVariance,
    slope,
    intercept,
    residual: ssr / N,
    splitHalfNoise: noise / N,
    predictedPeriodicVariance,
    predictedShare: predictedPeriodicVariance / (predictedPeriodicVariance + predictedNonPeriodic),
  };
}

/** mulberry32: the bootstrap's own fixed-seed generator. */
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

type Outcome = 'holds' | 'refuted' | 'undecided';

export interface ConfigSummary {
  size: number;
  window: number;
  density: number;
  starts: number;
  h1: { medianSlope: number; minSlope: number; maxSlope: number; startsAboveTwo: number; medianRatio: number; outcome: Outcome };
  share: { predicted: number; measured: number; deviation: number; interval: [number, number]; halfWidth: number; outcome: Outcome };
  nonPeriodic: { predicted: number; measured: number; deviation: number; outcome: Outcome };
  h3: { meanAbsoluteError: number; pearson: number; outcome: Outcome };
}

export function summarise(rows: StartResult[]): ConfigSummary {
  const { size: N, window: W, density } = rows[0];
  const n = rows.length;
  const slopes = rows.map((r) => r.slope);
  const ratios = rows.map((r) => r.residual / r.splitHalfNoise);
  const startsAboveTwo = ratios.filter((r) => r > 2).length;
  const h1Holds =
    median(slopes) >= 0.95 &&
    median(slopes) <= 1.05 &&
    slopes.every((s) => s >= 0.8 && s <= 1.2) &&
    startsAboveTwo <= 10 && // Amendment 1
    median(ratios) <= 1.25;

  const ratioOfMeans = (rs: StartResult[]) =>
    rs.reduce((s, r) => s + r.periodicVariance, 0) / rs.reduce((s, r) => s + r.totalVariance, 0);
  const predictedShare = (2 * (W / N)) / (1 + W / N);
  const measuredShare = ratioOfMeans(rows);
  const rand = mulberry32(BOOTSTRAP_SEED);
  const boot: number[] = [];
  for (let b = 0; b < BOOTSTRAP_RESAMPLES; b += 1) {
    let p = 0;
    let v = 0;
    for (let i = 0; i < n; i += 1) {
      const r = rows[Math.floor(rand() * n)];
      p += r.periodicVariance;
      v += r.totalVariance;
    }
    boot.push(p / v);
  }
  boot.sort((a, b) => a - b);
  const lo = boot[Math.floor(0.025 * BOOTSTRAP_RESAMPLES)];
  const hi = boot[Math.ceil(0.975 * BOOTSTRAP_RESAMPLES) - 1];
  const halfWidth = (hi - lo) / 2 / predictedShare;
  const shareDeviation = (measuredShare - predictedShare) / predictedShare;
  const shareOutcome: Outcome =
    halfWidth > 0.2 ? 'undecided' : Math.abs(shareDeviation) <= 0.15 ? 'holds' : 'refuted';

  const rhoBar = mean(rows.map((r) => r.densityMeasured));
  const predictedNonPeriodic = W * W * rhoBar * (1 - rhoBar) * (1 - W / N) ** 2;
  const measuredNonPeriodic = mean(rows.map((r) => r.nonPeriodicVariance));
  const npDeviation = (measuredNonPeriodic - predictedNonPeriodic) / predictedNonPeriodic;

  const errors = rows.map((r) => Math.abs(r.share - r.predictedShare));
  const a = rows.map((r) => r.share);
  const b = rows.map((r) => r.predictedShare);
  const ma = mean(a);
  const mb = mean(b);
  let sab = 0;
  let saa = 0;
  let sbb = 0;
  for (let i = 0; i < n; i += 1) {
    sab += (a[i] - ma) * (b[i] - mb);
    saa += (a[i] - ma) ** 2;
    sbb += (b[i] - mb) ** 2;
  }
  const pearson = sab / Math.sqrt(saa * sbb);
  const mae = mean(errors);

  return {
    size: N,
    window: W,
    density,
    starts: n,
    h1: {
      medianSlope: median(slopes),
      minSlope: Math.min(...slopes),
      maxSlope: Math.max(...slopes),
      startsAboveTwo,
      medianRatio: median(ratios),
      outcome: h1Holds ? 'holds' : 'refuted',
    },
    share: {
      predicted: predictedShare,
      measured: measuredShare,
      deviation: shareDeviation,
      interval: [lo, hi],
      halfWidth,
      outcome: shareOutcome,
    },
    nonPeriodic: {
      predicted: predictedNonPeriodic,
      measured: measuredNonPeriodic,
      deviation: npDeviation,
      outcome: Math.abs(npDeviation) <= 0.02 ? 'holds' : 'refuted',
    },
    h3: { meanAbsoluteError: mae, pearson, outcome: mae <= 0.03 && pearson >= 0.9 ? 'holds' : 'refuted' },
  };
}

/** Section 3, "What the outcomes mean", across configurations. */
export function verdict(summaries: ConfigSummary[]) {
  const pairs: { size: number; window: number; deviation: number; outcome: Outcome }[] = [];
  for (const s of summaries) {
    if (s.density !== 0.25) continue;
    const other = summaries.find((o) => o.size === s.size && o.window === s.window && o.density === 0.5);
    if (!other) continue;
    const deviation = Math.abs(other.share.measured - s.share.measured) / s.share.measured;
    pairs.push({ size: s.size, window: s.window, deviation, outcome: deviation <= 0.15 ? 'holds' : 'refuted' });
  }
  const shareRefuted = summaries.filter((s) => s.share.outcome === 'refuted').length;
  const shareUndecided = summaries.filter((s) => s.share.outcome === 'undecided').length;
  const npRefuted = summaries.filter((s) => s.nonPeriodic.outcome === 'refuted').length;
  const rhoRefuted = pairs.filter((p) => p.outcome === 'refuted').length;
  const m2Refuted = shareRefuted >= 3 || npRefuted >= 2 || rhoRefuted >= 2;
  const m2: Outcome = m2Refuted ? 'refuted' : shareUndecided <= 2 ? 'holds' : 'undecided';
  return {
    m1: summaries.every((s) => s.h1.outcome === 'holds') ? 'supported' : 'refuted where H1 is refuted',
    m3: summaries.every((s) => s.h3.outcome === 'holds') ? 'supported' : 'refuted where H3 is refuted',
    m2: m2 === 'holds' ? 'supported' : m2,
    densityPairs: pairs,
    counts: { shareRefuted, shareUndecided, npRefuted, rhoRefuted },
  };
}

interface Task {
  id: number;
  config: Config;
  seed: number;
}

/**
 * Runs every start of a plan and returns the rows per configuration, in plan and seed order. With
 * more than one worker the independent starts run in worker threads (board entry
 * LAB-RUNS-USE-ONE-CORE-OF-THIRTY-TWO); each start is computed exactly as in the sequential run, and
 * `onRow` receives the rows in the same order either way, so the output files are the same bytes.
 */
export async function runPlan(
  plan: readonly Config[],
  starts: number,
  periods: number,
  windowAt: 'edge' | 'origin',
  workers: number,
  onRow: (row: StartResult) => void = () => {},
): Promise<StartResult[][]> {
  const tasks: Task[] = [];
  plan.forEach((config) => {
    for (let seed = 1; seed <= starts; seed += 1) tasks.push({ id: tasks.length, config, seed });
  });
  const results: (StartResult | undefined)[] = new Array(tasks.length);
  let flushed = 0;
  const flush = () => {
    while (flushed < tasks.length && results[flushed]) {
      onRow(results[flushed] as StartResult);
      flushed += 1;
    }
  };
  if (workers <= 1) {
    for (const t of tasks) {
      results[t.id] = runStart(t.config, t.seed, periods, windowAt);
      flush();
    }
  } else {
    await new Promise<void>((resolve, reject) => {
      let next = 0;
      let done = 0;
      let failed = false;
      const pool: Worker[] = [];
      // Workers the pool stopped itself once the queue ran dry: their exit (code 1 after terminate) is
      // not a crash (Zcode, team chat 39 of 2026-12-11: without this the run aborted on HEAD).
      const retired = new Set<Worker>();
      const stop = (err: Error) => {
        if (failed) return;
        failed = true;
        for (const w of pool) void w.terminate();
        reject(err);
      };
      const feed = (w: Worker) => {
        if (next < tasks.length) w.postMessage({ ...tasks[next++], periods, windowAt });
        else {
          retired.add(w);
          void w.terminate();
        }
      };
      const n = Math.min(workers, tasks.length);
      for (let i = 0; i < n; i += 1) {
        const w = new Worker(new URL(import.meta.url), { workerData: { role: 'local-count-worker' } });
        pool.push(w);
        w.on('message', (m: { id: number; row?: StartResult; error?: string }) => {
          if (m.error) return stop(new Error(m.error));
          results[m.id] = m.row;
          flush();
          done += 1;
          if (done === tasks.length) {
            for (const p of pool) void p.terminate();
            resolve();
          } else feed(w);
        });
        w.on('error', (e) => stop(e instanceof Error ? e : new Error(String(e))));
        w.on('exit', (code) => {
          if (!failed && done < tasks.length && code !== 0 && !retired.has(w)) {
            stop(new Error(`a worker exited with code ${code}`));
          }
        });
        feed(w);
      }
    });
  }
  return plan.map((_, c) => results.slice(c * starts, (c + 1) * starts) as StartResult[]);
}

async function main() {
  const args = process.argv.slice(2);
  const value = (key: string) => {
    const i = args.indexOf(key);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const out = value('--out');
  if (!out) {
    console.error('usage: node scripts/local-count-periodic-part.ts --out <dir> [--config N,W,rho ...] [--starts 40] [--periods 512] [--window edge|origin] [--workers N|auto]');
    process.exit(2);
  }
  const configs: Config[] = [];
  args.forEach((a, i) => {
    if (a !== '--config') return;
    const [size, window, density] = args[i + 1].split(',').map(Number);
    configs.push({ size, window, density });
  });
  const starts = Number(value('--starts') ?? FROZEN_STARTS);
  const periods = Number(value('--periods') ?? FROZEN_PERIODS);
  const windowAt = (value('--window') ?? 'edge') as 'edge' | 'origin';
  const w = value('--workers') ?? '1';
  if (w !== 'auto' && !/^[1-9][0-9]*$/.test(w)) {
    console.error(`--workers must be a positive integer or auto (got: ${w})`);
    process.exit(2);
  }
  const workers = w === 'auto' ? Math.max(1, os.availableParallelism() - 2) : Number(w);
  const frozen = configs.length === 0 && starts === FROZEN_STARTS && periods === FROZEN_PERIODS && windowAt === 'edge';
  const plan = configs.length > 0 ? configs : [...FROZEN_CONFIGS];
  console.log(frozen ? 'Confirmatory run: the frozen table.' : 'EXPLORATORY run: not the frozen plan.');
  console.log(`${workers} worker${workers === 1 ? '' : 's'}`);

  fs.mkdirSync(out, { recursive: true });
  const startsFile = path.join(out, 'starts.jsonl');
  fs.writeFileSync(startsFile, '');
  const t0 = Date.now();
  const rowsByConfig = await runPlan(plan, starts, periods, windowAt, workers, (r) => {
    fs.appendFileSync(startsFile, `${JSON.stringify(r)}\n`);
  });
  const summaries: ConfigSummary[] = [];
  for (const rows of rowsByConfig) {
    const s = summarise(rows);
    summaries.push(s);
    console.log(
      `N=${s.size} W=${s.window} rho=${s.density}: ` +
        `H1 ${s.h1.outcome} (slope median ${s.h1.medianSlope.toFixed(4)}, ${s.h1.minSlope.toFixed(3)}..${s.h1.maxSlope.toFixed(3)}, ` +
        `residual/noise median ${s.h1.medianRatio.toFixed(3)}, above 2: ${s.h1.startsAboveTwo}); ` +
        `share ${s.share.outcome} (${s.share.measured.toFixed(4)} vs ${s.share.predicted.toFixed(4)}, ${(100 * s.share.deviation).toFixed(1)}%, ` +
        `half-width ${(100 * s.share.halfWidth).toFixed(1)}%); ` +
        `V_np ${s.nonPeriodic.outcome} (${s.nonPeriodic.measured.toFixed(3)} vs ${s.nonPeriodic.predicted.toFixed(3)}, ${(100 * s.nonPeriodic.deviation).toFixed(2)}%); ` +
        `H3 ${s.h3.outcome} (MAE ${(100 * s.h3.meanAbsoluteError).toFixed(2)} pp, r ${s.h3.pearson.toFixed(4)})`,
    );
  }
  const v = verdict(summaries);
  console.log(`M1: ${v.m1}. M2: ${v.m2}. M3: ${v.m3}.`, JSON.stringify(v.counts));
  for (const p of v.densityPairs) {
    console.log(`  rho pair N=${p.size} W=${p.window}: ${(100 * p.deviation).toFixed(1)}% ${p.outcome}`);
  }
  console.log(`${((Date.now() - t0) / 1000).toFixed(0)} s`);
  fs.writeFileSync(
    path.join(out, 'summary.json'),
    `${JSON.stringify({ frozen, planSha256: PLAN_SHA256, amendmentSha256: AMENDMENT_SHA256, plan, starts, periods, windowAt, bootstrap: { resamples: BOOTSTRAP_RESAMPLES, seed: BOOTSTRAP_SEED }, summaries, verdict: v }, null, 2)}\n`,
  );
}

if (!isMainThread && (workerData as { role?: string } | null)?.role === 'local-count-worker') {
  parentPort?.on('message', (t: Task & { periods: number; windowAt: 'edge' | 'origin' }) => {
    // For the test of a worker that dies without an error event: exit at this task id.
    if (process.env.NEON_TEST_WORKER_EXIT_AT === String(t.id)) process.exit(1);
    try {
      parentPort?.postMessage({ id: t.id, row: runStart(t.config, t.seed, t.periods, t.windowAt) });
    } catch (e) {
      parentPort?.postMessage({ id: t.id, error: e instanceof Error ? e.message : String(e) });
    }
  });
} else if (process.argv[1]?.endsWith('local-count-periodic-part.ts')) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
