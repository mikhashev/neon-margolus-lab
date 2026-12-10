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
 * Bore with a reed: a delay line of rate / pitch / 2 - 0.5 samples (fractional), closed at the reed, as in the
 * single-reed bore models of the physical-modelling literature (after Cook 1992 and Smith 1992). The
 * mouth pressure is an envelope plus 0.2 x excitation; the pressure difference across the reed sets a
 * reflection coefficient, clamp(0.7 - 0.3 x difference, -1, 1); the far end reflects -0.95 times the
 * two-point average. The constants were picked to make the probe sound, not taken from a source.
 *
 * Every WAV is normalised to the same peak, 0.9 of full scale, 16-bit mono at RATE.
 */
import fs from 'node:fs';
import path from 'node:path';
import { audificationCounts } from './audification.ts';

export const RATE = 46875;

/** Zero mean, unit variance. */
export function standardise(x: readonly number[]): number[] {
  const mean = x.reduce((a, b) => a + b, 0) / x.length;
  const sd = Math.sqrt(x.reduce((a, b) => a + (b - mean) ** 2, 0) / x.length) || 1;
  return x.map((v) => (v - mean) / sd);
}

export function gasExcitation(samples: number): number[] {
  const { counts } = audificationCounts({
    rule: 'hpp_gas', width: 64, height: 64, seed: 0x2545f491, phase: 0,
    region: { x: 0, y: 0, width: 16, height: 16 }, samples,
  });
  return standardise(counts);
}

export function noiseExcitation(samples: number, seed = 1): number[] {
  let s = seed >>> 0;
  const out: number[] = [];
  for (let i = 0; i < samples; i += 1) {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    out.push(s / 0xffffffff - 0.5);
  }
  return standardise(out);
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

/**
 * The bore loop shared by the probe and the renderer, driven by the mouth pressure `mouth(i)`.
 *
 * One period is two passes through the bore: the open end inverts the wave, the reed does not. Each
 * pass is the delay D plus the half sample the two-point average adds, so D = rate / pitch / 2 - 0.5,
 * read through a third-order Lagrange fractional delay. A delay rounded to whole samples, and the
 * half sample left out, put notes up to 46 cents flat (team chat 192).
 */
export function reedBoreLoop(mouth: (i: number) => number, pitch: number, samples: number): Float64Array {
  const d = Math.max(2, RATE / pitch / 2 - 0.5);
  const l = Math.floor(d - 1);
  const [h0, h1, h2, h3] = lagrange3(d - l);
  const into = new Float64Array(samples);
  const out = new Float64Array(samples);
  const at = (j: number) => (j >= 0 ? into[j] : 0);
  let last = 0;
  for (let i = 0; i < samples; i += 1) {
    const boreOut = h0 * at(i - l) + h1 * at(i - l - 1) + h2 * at(i - l - 2) + h3 * at(i - l - 3);
    const reflected = -0.95 * 0.5 * (boreOut + last);
    last = boreOut;
    const p = mouth(i);
    const difference = reflected - p;
    const r = Math.max(-1, Math.min(1, 0.7 - 0.3 * difference));
    into[i] = p + difference * r;
    out[i] = boreOut;
  }
  return out;
}

export function reedBore(excitation: readonly number[], pitch: number, samples: number): number[] {
  const attack = Math.round(0.02 * RATE);
  const release = Math.round(0.1 * RATE);
  const mouth = (i: number) => 0.75 * Math.min(1, i / attack, (samples - i) / release) * (1 + 0.2 * excitation[i]);
  return Array.from(reedBoreLoop(mouth, pitch, samples));
}

export function wav(signal: readonly number[]): Buffer {
  let peak = 0;
  for (const v of signal) peak = Math.max(peak, Math.abs(v));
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
