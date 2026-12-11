import { describe, expect, it } from 'vitest';
import { MargolusEngine } from '../src/core/engine.ts';
import { LOCAL_PARTICLE_COUNT_MAX_STEPS, measureLocalParticleCount } from '../src/core/observables.ts';
import { referenceApplyPartition } from '../src/core/referenceEngine.ts';
import { resolveRuleName } from '../src/core/rules.ts';
import { computeStateHash } from '../src/core/submission.ts';
import {
  audificationCounts,
  audificationSample,
  audificationWav,
  countsHash,
  expectedAudificationLine,
} from '../scripts/audification.ts';
import { boardStartCells } from '../scripts/board-run.ts';

const W = 24;
const H = 16;

function engineWith(rule: string, seed: number): MargolusEngine {
  const engine = new MargolusEngine({ width: W, height: H, rule: [...resolveRuleName(rule)!.table] });
  engine.loadState(boardStartCells(W, H, seed), 0, 0);
  return engine;
}

function hashOf(engine: MargolusEngine): string {
  return computeStateHash(engine.width, engine.height, engine.nextPhase, engine.rule, engine.cells);
}

describe('measureLocalParticleCount', () => {
  it('counts the region at every step exactly as an independent count over referenceEngine', () => {
    const engine = engineWith('critters', 0x2545f491);
    const region = { x: 19, y: 13, width: 9, height: 7 }; // wraps across both edges
    const steps = 40;
    const result = measureLocalParticleCount(engine, region, steps);

    const table = [...resolveRuleName('critters')!.table];
    let cells = boardStartCells(W, H, 0x2545f491);
    let phase: 0 | 1 = 0;
    const expected: number[] = [];
    const countRegion = (c: Uint8Array) => {
      let n = 0;
      for (let dy = 0; dy < region.height; dy += 1) {
        for (let dx = 0; dx < region.width; dx += 1) {
          n += c[((region.y + dy) % H) * W + ((region.x + dx) % W)];
        }
      }
      return n;
    };
    expected.push(countRegion(cells));
    for (let t = 0; t < steps; t += 1) {
      const next = new Uint8Array(W * H);
      referenceApplyPartition(cells, next, W, H, phase, table);
      cells = next;
      phase = phase === 0 ? 1 : 0;
      expected.push(countRegion(cells));
    }
    expect(result.counts).toEqual(expected);
    expect(result.area).toBe(63);
    expect(result.counts.length).toBe(steps + 1);
  });

  it('over the whole torus gives the particle count, which hpp_gas conserves', () => {
    const engine = engineWith('hpp_gas', 0x9e3779b9);
    const live = engine.getLiveCount();
    const result = measureLocalParticleCount(engine, { x: 0, y: 0, width: W, height: H }, 25);
    expect(new Set(result.counts)).toEqual(new Set([live]));
  });

  it('leaves the engine as it was by default, and stepped with restore: false', () => {
    const engine = engineWith('bbm', 0x1234567);
    const before = hashOf(engine);
    const stepsBefore = engine.stepCount;
    measureLocalParticleCount(engine, { x: 3, y: 2, width: 5, height: 4 }, 17);
    expect(hashOf(engine)).toBe(before);
    expect(engine.stepCount).toBe(stepsBefore);

    const twin = engineWith('bbm', 0x1234567);
    for (let t = 0; t < 17; t += 1) twin.stepForward();
    const result = measureLocalParticleCount(engine, { x: 3, y: 2, width: 5, height: 4 }, 17, false);
    expect(result.restored).toBe(false);
    expect(hashOf(engine)).toBe(hashOf(twin));
  });

  it('puts back a step count and a phase that are not zero', () => {
    // Every other test starts from step 0 on phase 0, where restoring zeros would pass as well
    // (Zcode, team chat 210 of 2026-12-10: two surviving mutants).
    const engine = new MargolusEngine({ width: W, height: H, rule: [...resolveRuleName('critters')!.table] });
    engine.loadState(boardStartCells(W, H, 0x51ed270b), 1, 7);
    const before = hashOf(engine);
    measureLocalParticleCount(engine, { x: 5, y: 3, width: 6, height: 5 }, 11);
    expect(engine.nextPhase).toBe(1);
    expect(engine.stepCount).toBe(7);
    expect(hashOf(engine)).toBe(before);
  });

  it('is deterministic', () => {
    const a = measureLocalParticleCount(engineWith('rotation_cw', 77), { x: 1, y: 1, width: 16, height: 8 }, 30);
    const b = measureLocalParticleCount(engineWith('rotation_cw', 77), { x: 1, y: 1, width: 16, height: 8 }, 30);
    expect(a).toEqual(b);
  });

  it('with no steps gives the count of the current state only', () => {
    const engine = engineWith('hpp_gas', 5);
    expect(measureLocalParticleCount(engine, { x: 0, y: 0, width: 4, height: 4 }, 0).counts.length).toBe(1);
  });

  it('refuses a region larger than the torus or outside it, and a bad step count, without stepping', () => {
    const engine = engineWith('hpp_gas', 5);
    const before = hashOf(engine);
    expect(() => measureLocalParticleCount(engine, { x: 0, y: 0, width: W + 1, height: 1 }, 1)).toThrow(/region.width/);
    expect(() => measureLocalParticleCount(engine, { x: 0, y: 0, width: 0, height: 1 }, 1)).toThrow(/region.width/);
    expect(() => measureLocalParticleCount(engine, { x: 0, y: 0, width: 1, height: 0 }, 1)).toThrow(/region.height/);
    expect(() => measureLocalParticleCount(engine, { x: W, y: 0, width: 1, height: 1 }, 1)).toThrow(/region.x/);
    expect(() => measureLocalParticleCount(engine, { x: 0, y: -1, width: 1, height: 1 }, 1)).toThrow(/region.y/);
    expect(() => measureLocalParticleCount(engine, { x: 0, y: 0, width: 1, height: 1 }, 1.5)).toThrow(/steps/);
    expect(() => measureLocalParticleCount(engine, { x: 0, y: 0, width: 1, height: 1 }, -1)).toThrow(/steps/);
    expect(LOCAL_PARTICLE_COUNT_MAX_STEPS).toBe(1_000_000);
    expect(() =>
      measureLocalParticleCount(engine, { x: 0, y: 0, width: 1, height: 1 }, LOCAL_PARTICLE_COUNT_MAX_STEPS + 1),
    ).toThrow(/steps/);
    expect(hashOf(engine)).toBe(before);
  });
});

describe('scripts/audification.ts', () => {
  it('hashes the counts as FNV-1a over 4 little-endian bytes each', () => {
    expect(countsHash([])).toBe('fnv1a64:cbf29ce484222325');
    // one count of 0 is four zero bytes
    let h = 0xcbf29ce484222325n;
    for (let k = 0; k < 4; k += 1) h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
    expect(countsHash([0])).toBe(`fnv1a64:${h.toString(16).padStart(16, '0')}`);
    expect(countsHash([1, 2])).not.toBe(countsHash([2, 1]));
  });

  it('writes a 16-bit mono WAV with the count centred on half the region', () => {
    const wav = audificationWav([0, 128, 256], 256, 48000);
    expect(wav.length).toBe(44 + 6);
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
    expect(wav.readUInt32LE(24)).toBe(48000);
    expect([wav.readInt16LE(44), wav.readInt16LE(46), wav.readInt16LE(48)]).toEqual([-32768, 0, 32767]);
    expect(wav.readUInt32LE(28)).toBe(96000); // byte rate: rate x 2 bytes, mono
    expect(wav.readUInt16LE(32)).toBe(2); // block align
    expect(wav.readUInt32LE(40)).toBe(6);
  });

  it('rounds the sample of an area that is not a power of two to the nearest integer', () => {
    // (2 * 1 - 3) * 32768 / 3 = -10922.67 and (2 * 2 - 3) * 32768 / 3 = 10922.67
    expect(audificationSample(1, 3)).toBe(-10923);
    expect(audificationSample(2, 3)).toBe(10923);
    expect(audificationSample(0, 3)).toBe(-32768);
    expect(audificationSample(3, 3)).toBe(32767);
  });

  it('refuses a board line for a region of one cell, which the board would centre on 0', () => {
    const o = { rule: 'hpp_gas', width: 16, height: 8, seed: 0x2545f491, phase: 0 as const, samples: 4 };
    expect(() => expectedAudificationLine({ ...o, region: { x: 13, y: 6, width: 1, height: 1 } })).toThrow(/at least 2/);
    expect(() => expectedAudificationLine({ ...o, region: { x: 0, y: 0, width: 3, height: 1 } })).toThrow(/power of two/);
    expect(expectedAudificationLine({ ...o, region: { x: 0, y: 0, width: 2, height: 1 } })).toMatch(/^NMLA /);
  });

  it('starts from the boards\u2019 start state and steps once per sample', () => {
    const o = { rule: 'hpp_gas', width: 32, height: 32, seed: 0x2545f491, phase: 0 as const, region: { x: 0, y: 0, width: 8, height: 8 }, samples: 5 };
    const { counts, area } = audificationCounts(o);
    expect(area).toBe(64);
    expect(counts.length).toBe(5);
    const start = boardStartCells(32, 32, 0x2545f491);
    let n = 0;
    for (let y = 0; y < 8; y += 1) for (let x = 0; x < 8; x += 1) n += start[y * 32 + x];
    expect(counts[0]).toBe(n);
  });
});
