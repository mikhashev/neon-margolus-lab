/**
 * A listening probe, not a model of any instrument (ROADMAP Phase 10 item 4; Anti, team chat 160;
 * Mike, team chat 165): two simple digital waveguides (docs/GLOSSARY.md), each driven once by an
 * excitation from the gas and once by pseudo-random noise of the same loudness, written as four WAVs
 * so the choice between a string and a bore with a reed is made by ear.
 *
 *   node scripts/waveguide-probe.ts --out-dir <dir> [--secs 2] [--pitch 220]
 *
 * The gas excitation is the local particle count of the 16x16 region at (0, 0) of a 64x64 hpp_gas
 * lattice from the boards' start state (seed 0x2545f491), one step per sample, the counts the boards
 * play (scripts/audification.ts), made zero-mean and unit-variance. The noise is xorshift32 from seed
 * 1, uniform, scaled to unit variance. Both are the same length.
 *
 * String: the Karplus-Strong string (Karplus & Strong 1983), a delay line of round(rate / pitch)
 * samples filled with the first samples of the excitation, fed back through a two-point average and
 * a loss factor of 0.996.
 *
 * Bore with a reed (reedBoreLoop; Mike, team chat 191-193), from two sources read for it:
 *  - Smith, Physical Audio Signal Processing, CCRMA online, section "Single-Reed Instruments" and its
 *    subsections: one delay line holding the round trip; the reed as a reflection coefficient read
 *    from a "reed table", 1 - m (hdc - hdp) clipped at 1 when the reed shuts ("Embouchure and reed
 *    stiffness correspond to the choice of offset hdc and slope m"; no values given there); a one-pole
 *    reflection filter H(z) = (1 + a1) / (1 + a1 z^-1) that "implements the bell or tone-hole losses
 *    as well as the round-trip attenuation losses", a1 = -0.642 (sample rate not stated; used at RATE
 *    unchanged), with vibrato as a1(t) = -0.642 + Av sin(2 pi fv t), Av = 0.03, fv = 5 Hz; the open end
 *    reflects with a sign inversion; the bell's output filter "is highpass, and power complementary
 *    with respect to the bell reflection filter", for pressure H_t = 1 + H_r, here 1 - H(z);
 *  - the STK Clarinet (Cook & Scavone, github.com/thestk/stk, Clarinet.h/.cpp and ReedTable.h):
 *    reed table offset 0.7 and slope -0.3, clipped to [-1, 1]; breath pressure the envelope times
 *    (1 + 0.2 x noise); the delay set to half a period minus the filter's phase delay at the pitch.
 * Ours: the noise is the gas excitation; the delay is read through a third-order Lagrange
 * interpolator (STK interpolates linearly); `output: 'bell'` takes the bell's highpass, which Smith's
 * own implementation leaves out ("There is no transmission filter or tone-hole modeling"), so both
 * are offered and the choice is made by ear. Tone holes and the register hole are not modelled.
 *
 * Every WAV is normalised to the same peak, 0.9 of full scale, 16-bit mono at RATE.
 */
import fs from 'node:fs';
import path from 'node:path';
import { audificationCounts } from './audification.ts';
import * as sound from '../src/core/sound/excitation.ts';

export const RATE = 46875;

/** Zero mean, unit variance: src/core/sound/excitation.ts (ADR-005 D2); a constant series is an error. */
export function standardise(x: readonly number[]): number[] {
  return Array.from(sound.standardise(x));
}

/**
 * The gas excitation. `size` is the side of the square lattice: 64 is the boards' audification run.
 * The count of a region repeats itself after `size` steps, about a quarter of its power at 64x64
 * (correlation 0.26 at lag 64), a tone at rate / size, 732 Hz at 64; a note near it beats with it
 * (team chat 197-200). At 256x256 the tone is at 183 Hz, correlation 0.19 (team chat 203).
 */
export function gasExcitation(samples: number, size = 64): number[] {
  // The boards' lattice is the module's gas (ADR-005 D2); other sizes count with the audification script.
  if (size === sound.GAS_SIZE) return Array.from(sound.gasExcitation(0x2545f491, samples));
  const { counts } = audificationCounts({
    rule: 'hpp_gas', width: size, height: size, seed: 0x2545f491, phase: 0,
    region: { x: 0, y: 0, width: 16, height: 16 }, samples,
  });
  return standardise(counts);
}

/**
 * The gas without its torus tone: the mean waveform over all periods of `period` samples (the part of
 * the count that repeats exactly at the torus size) subtracted, then standardised again. Processing,
 * not raw gas; made to hear what the tone adds (Golova via Mike, team chat 205-207).
 */
export function withoutPeriodicPart(x: readonly number[], period: number): number[] {
  const sum = new Float64Array(period);
  const count = new Float64Array(period);
  x.forEach((v, i) => {
    sum[i % period] += v;
    count[i % period] += 1;
  });
  return standardise(x.map((v, i) => v - sum[i % period] / count[i % period]));
}

/** The share of the variance of `x` that repeats exactly every `period` samples. */
export function periodicShare(x: readonly number[], period: number): number {
  const mean = x.reduce((a, b) => a + b, 0) / x.length;
  const variance = x.reduce((a, b) => a + (b - mean) ** 2, 0) / x.length;
  const sum = new Float64Array(period);
  const count = new Float64Array(period);
  x.forEach((v, i) => {
    sum[i % period] += v;
    count[i % period] += 1;
  });
  let explained = 0;
  for (let k = 0; k < period; k += 1) explained += count[k] * (sum[k] / count[k] - mean) ** 2;
  return explained / x.length / variance;
}

/** xorshift32 noise of the same variance: src/core/sound/excitation.ts (ADR-005 D2). */
export function noiseExcitation(samples: number, seed = 1): number[] {
  return Array.from(sound.noiseExcitation(seed, samples));
}

export function pluckedString(excitation: readonly number[], pitch: number, samples: number): number[] {
  const n = Math.round(RATE / pitch);
  const line = excitation.slice(0, n);
  const out: number[] = [];
  let prev = line[n - 1];
  for (let i = 0; i < samples; i += 1) {
    const y = line[i % n];
    out.push(y);
    line[i % n] = 0.996 * 0.5 * (y + prev);
    prev = y;
  }
  return out;
}

/** Third-order Lagrange interpolation coefficients for a delay d (best for 1 <= d <= 2). */
export function lagrange3(d: number): [number, number, number, number] {
  return [
    (-(d - 1) * (d - 2) * (d - 3)) / 6,
    (d * (d - 2) * (d - 3)) / 2,
    (-d * (d - 1) * (d - 3)) / 2,
    (d * (d - 1) * (d - 2)) / 6,
  ];
}

/** Smith's reflection-filter coefficient, the reed table of the STK Clarinet, and Smith's vibrato. */
export const REED = { a1: -0.642, tableOffset: 0.7, tableSlope: -0.3, vibratoDepth: 0.03, vibratoHz: 5 } as const;

export interface ReedBoreOptions {
  /** 'bore': the wave arriving back at the reed; 'bell': that wave through the bell's highpass 1 - H(z). */
  output?: 'bore' | 'bell';
  /** Smith's vibrato depth Av on a1, 0 for none. */
  vibratoDepth?: number;
}

/**
 * The bore loop shared by the probe and the renderer, driven by the mouth pressure `mouth(i)` (see
 * the head of this file for the sources).
 *
 * One period is two passes through the bore: the open end inverts the wave, the reed does not. Each
 * pass is the delay D plus the phase delay of H(z) at the pitch, so D = rate / pitch / 2 minus that,
 * read through a third-order Lagrange fractional delay. A delay rounded to whole samples, with the
 * filter's delay left out, put notes up to 46 cents flat (team chat 192).
 */
export function reedBoreLoop(
  mouth: (i: number) => number,
  pitch: number,
  samples: number,
  options: ReedBoreOptions = {},
): Float64Array {
  const { output = 'bore', vibratoDepth = 0 } = options;
  const w = (2 * Math.PI * pitch) / RATE;
  const filterDelay = Math.atan2(-REED.a1 * Math.sin(w), 1 + REED.a1 * Math.cos(w)) / w;
  const d = Math.max(2, RATE / pitch / 2 - filterDelay);
  const l = Math.floor(d - 1);
  const [h0, h1, h2, h3] = lagrange3(d - l);
  const into = new Float64Array(samples);
  const out = new Float64Array(samples);
  const at = (j: number) => (j >= 0 ? into[j] : 0);
  let filtered = 0;
  for (let i = 0; i < samples; i += 1) {
    const boreOut = h0 * at(i - l) + h1 * at(i - l - 1) + h2 * at(i - l - 2) + h3 * at(i - l - 3);
    const a1 = REED.a1 + vibratoDepth * Math.sin((2 * Math.PI * REED.vibratoHz * i) / RATE);
    filtered = (1 + a1) * boreOut - a1 * filtered;
    const p = mouth(i);
    const difference = -filtered - p;
    const r = Math.max(-1, Math.min(1, REED.tableOffset + REED.tableSlope * difference));
    into[i] = p + difference * r;
    out[i] = output === 'bore' ? boreOut : boreOut - filtered;
  }
  return out;
}

export function reedBore(excitation: readonly number[], pitch: number, samples: number): number[] {
  const attack = Math.round(0.02 * RATE);
  const release = Math.round(0.1 * RATE);
  const mouth = (i: number) => 0.75 * Math.min(1, i / attack, (samples - i) / release) * (1 + 0.2 * excitation[i]);
  return Array.from(reedBoreLoop(mouth, pitch, samples));
}

/** 16-bit mono WAV at RATE, `scalePeak` (default: the signal's own peak) mapped to 0.9 of full scale. */
export function wav(signal: readonly number[], scalePeak?: number): Buffer {
  let peak = scalePeak ?? 0;
  if (scalePeak === undefined) for (const v of signal) peak = Math.max(peak, Math.abs(v));
  peak ||= 1;
  const data = Buffer.alloc(signal.length * 2);
  signal.forEach((v, i) => data.writeInt16LE(Math.round((0.9 * 32767 * v) / peak), i * 2));
  const h = Buffer.alloc(44);
  h.write('RIFF', 0, 'ascii');
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVEfmt ', 8, 'ascii');
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(RATE, 24);
  h.writeUInt32LE(RATE * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36, 'ascii');
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

function main(argv: string[]): number {
  const value = (key: string, fallback: string) => {
    const i = argv.indexOf(key);
    return i < 0 ? fallback : (argv[i + 1] ?? fallback);
  };
  const dir = value('--out-dir', '');
  if (!dir) {
    console.error('usage: node scripts/waveguide-probe.ts --out-dir <dir> [--secs 2] [--pitch 220]');
    return 2;
  }
  const samples = Math.round(Number(value('--secs', '2')) * RATE);
  const pitch = Number(value('--pitch', '220'));
  const gas = gasExcitation(samples);
  const noise = noiseExcitation(samples);
  fs.mkdirSync(dir, { recursive: true });
  const files: [string, number[]][] = [
    ['1-string-gas.wav', pluckedString(gas, pitch, samples)],
    ['2-string-noise.wav', pluckedString(noise, pitch, samples)],
    ['3-reed-bore-gas.wav', reedBore(gas, pitch, samples)],
    ['4-reed-bore-noise.wav', reedBore(noise, pitch, samples)],
  ];
  for (const [name, signal] of files) {
    fs.writeFileSync(path.join(dir, name), wav(signal));
    console.log(`wrote ${path.join(dir, name)}`);
  }
  return 0;
}

if (process.argv[1]?.endsWith('waveguide-probe.ts')) {
  process.exitCode = main(process.argv.slice(2));
}
