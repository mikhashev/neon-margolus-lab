/**
 * The two excitations of the first sound release (ADR-005 D1.3, D3.3), moved from scripts/waveguide-probe.ts:
 *
 * - the gas: the local particle count of the 16x16 region at (0, 0) of a 64x64 hpp_gas lattice from the
 *   boards' start state (boardStartCells, xorshift32 from the seed, phase 0), one forward step per
 *   sample, standardised;
 * - the noise: xorshift32 from the seed, uniform, standardised.
 *
 * Both are EXCITATION_SAMPLES long whatever the notes: a note's soundbox reads up to 31,337 samples plus
 * 5 s past its offset, and a shorter series would wrap and sound different (Zcode, team chat 56).
 */
import { boardStartCells } from '../boardStart.ts';
import { MargolusEngine } from '../engine.ts';
import { HPP_GAS_RULE } from '../rules.ts';

export const RATE = 46875;
export const EXCITATION_SAMPLES = 468750; // 10 s
export const GAS_SIZE = 64;
export const GAS_REGION = 16;

export type ExcitationKind = 'gas' | 'noise';

/** Zero mean, unit variance; a constant series is an error, not silence (ADR-005 D3.3). */
export function standardise(x: ArrayLike<number>): Float64Array {
  let sum = 0;
  for (let i = 0; i < x.length; i += 1) sum += x[i];
  const mean = sum / x.length;
  let squares = 0;
  for (let i = 0; i < x.length; i += 1) squares += (x[i] - mean) * (x[i] - mean);
  const sd = Math.sqrt(squares / x.length);
  if (!(sd > 0)) throw new Error('E_EXCITATION_CONSTANT: the excitation has no variance.');
  const out = new Float64Array(x.length);
  for (let i = 0; i < x.length; i += 1) out[i] = (x[i] - mean) / sd;
  return out;
}

/** The raw counts of the gas: the start state and samples - 1 forward steps after it. */
export function gasCounts(seed: number, samples: number = EXCITATION_SAMPLES): Uint16Array {
  const engine = new MargolusEngine({ width: GAS_SIZE, height: GAS_SIZE, rule: [...HPP_GAS_RULE] });
  engine.loadState(boardStartCells(GAS_SIZE, GAS_SIZE, seed), 0, 0);
  const counts = new Uint16Array(samples);
  const count = () => {
    let n = 0;
    for (let y = 0; y < GAS_REGION; y += 1) {
      const row = y * GAS_SIZE;
      for (let x = 0; x < GAS_REGION; x += 1) n += engine.cells[row + x];
    }
    return n;
  };
  counts[0] = count();
  for (let t = 1; t < samples; t += 1) {
    engine.stepForward();
    counts[t] = count();
  }
  return counts;
}

export function gasExcitation(seed: number, samples: number = EXCITATION_SAMPLES): Float64Array {
  return standardise(gasCounts(seed, samples));
}

export function noiseExcitation(seed: number, samples: number = EXCITATION_SAMPLES): Float64Array {
  let s = seed >>> 0;
  const out = new Float64Array(samples);
  for (let i = 0; i < samples; i += 1) {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    out[i] = s / 0xffffffff - 0.5;
  }
  return standardise(out);
}

export function excitation(kind: ExcitationKind, seed: number): Float64Array {
  return kind === 'gas' ? gasExcitation(seed) : noiseExcitation(seed);
}

/** The share of the variance of `x` that repeats exactly every `period` samples (the periodic part). */
export function periodicShare(x: ArrayLike<number>, period: number): number {
  let total = 0;
  for (let i = 0; i < x.length; i += 1) total += x[i];
  const mean = total / x.length;
  let variance = 0;
  for (let i = 0; i < x.length; i += 1) variance += (x[i] - mean) * (x[i] - mean);
  variance /= x.length;
  const sum = new Float64Array(period);
  const count = new Float64Array(period);
  for (let i = 0; i < x.length; i += 1) {
    sum[i % period] += x[i];
    count[i % period] += 1;
  }
  let explained = 0;
  for (let k = 0; k < period; k += 1) {
    const d = sum[k] / count[k] - mean;
    explained += count[k] * d * d;
  }
  return explained / x.length / variance;
}
