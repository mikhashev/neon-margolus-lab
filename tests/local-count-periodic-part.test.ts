import { describe, expect, it } from 'vitest';
import {
  FROZEN_CONFIGS,
  runPlan,
  runStart,
  startState,
  summarise,
  transported,
  verdict,
} from '../scripts/local-count-periodic-part.ts';

describe('scripts/local-count-periodic-part.ts', () => {
  it('keeps the frozen table: ten configurations, predicted shares as written in it', () => {
    expect(FROZEN_CONFIGS.length).toBe(10);
    const shares = FROZEN_CONFIGS.map(({ size, window }) => Number(((2 * (window / size)) / (1 + window / size)).toFixed(4)));
    expect(shares).toEqual([0.1538, 0.1538, 0.2857, 0.5, 0.5, 0.0952, 0.0952, 0.1818, 0.3333, 0.3333]);
  });

  it('draws start states deterministically, nested across densities, near the asked density', () => {
    const a = startState(64, 0.5, 7);
    expect(startState(64, 0.5, 7)).toEqual(a);
    const q = startState(64, 0.25, 7);
    // One generator output per cell: a cell set at 0.25 is set at 0.5.
    for (let i = 0; i < a.length; i += 1) if (q[i] === 1) expect(a[i]).toBe(1);
    const density = (c: Uint8Array) => c.reduce((s, v) => s + v, 0) / c.length;
    expect(Math.abs(density(a) - 0.5)).toBeLessThan(0.03);
    expect(Math.abs(density(q) - 0.25)).toBeLessThan(0.03);
  });

  it('moves line sums as two counter-propagating streams', () => {
    const n0 = [10, 11, 12, 13, 14, 15];
    // Step 1: odd x took n0(x - 1) (x - 1 even), even x took n0(x + 1).
    expect([0, 1, 2, 3, 4, 5].map((x) => transported(n0, 1, x))).toEqual([11, 10, 13, 12, 15, 14]);
    expect([0, 1, 2, 3, 4, 5].map((x) => transported(n0, 6, x))).toEqual(n0);
  });

  it('gives the same rows, in the same order, with worker threads as without', async () => {
    const plan = [{ size: 16, window: 4, density: 0.5 }, { size: 16, window: 4, density: 0.25 }];
    const seqRows: string[] = [];
    const poolRows: string[] = [];
    const seq = await runPlan(plan, 3, 8, 'edge', 1, (r) => seqRows.push(JSON.stringify(r)));
    const pool = await runPlan(plan, 3, 8, 'edge', 3, (r) => poolRows.push(JSON.stringify(r)));
    expect(poolRows).toEqual(seqRows);
    expect(JSON.stringify(pool)).toBe(JSON.stringify(seq));
    expect(seq.map((rows) => rows.length)).toEqual([3, 3]);
  });

  it('finishes when a worker runs out of tasks while another still computes', async () => {
    // The light start ends first and its worker is retired while the heavy one still runs; that
    // retirement used to abort the run (Zcode, team chat 39 of 2026-12-11).
    const plan = [{ size: 8, window: 4, density: 0.5 }, { size: 64, window: 8, density: 0.5 }];
    const seq = await runPlan(plan, 1, 64, 'edge', 1);
    const pool = await runPlan(plan, 1, 64, 'edge', 2);
    expect(JSON.stringify(pool)).toBe(JSON.stringify(seq));
  }, 60_000);

  it('stops the run when a worker dies without an error event', async () => {
    const plan = [{ size: 16, window: 4, density: 0.5 }];
    process.env.NEON_TEST_WORKER_EXIT_AT = '1';
    try {
      await expect(runPlan(plan, 4, 8, 'edge', 2)).rejects.toThrow(/exited with code 1/);
    } finally {
      delete process.env.NEON_TEST_WORKER_EXIT_AT;
    }
  }, 60_000);

  it('runs a small start without an H0 mismatch, on the edge window, and summarises it', () => {
    const rows = [1, 2, 3].map((seed) => runStart({ size: 16, window: 4, density: 0.5 }, seed, 8, 'edge'));
    for (const r of rows) {
      expect(r.periodicVariance).toBeLessThanOrEqual(r.totalVariance);
      expect(r.splitHalfNoise).toBeGreaterThan(0);
      expect(r.predictedShare).toBeGreaterThan(0);
      expect(r.predictedShare).toBeLessThan(1);
    }
    const s = summarise(rows);
    expect(['holds', 'refuted', 'undecided']).toContain(s.share.outcome);
    expect(verdict([s]).densityPairs).toEqual([]);
    expect(() => runStart({ size: 16, window: 4, density: 0.5 }, 1, 7, 'edge')).toThrow('periods must be even');
  });
});
