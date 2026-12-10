import { describe, expect, it } from 'vitest';
import {
  clavichordNote,
  keyIndex,
  lagrange3,
  loopParameters,
  soundboxSample,
  stringModel,
} from '../scripts/clavichord.ts';
import { RATE, noiseExcitation } from '../scripts/waveguide-probe.ts';

function lagOf(signal: ArrayLike<number>, from: number): number {
  const x = Array.from(signal).slice(from, from + 8192);
  const mean = x.reduce((a, b) => a + b, 0) / x.length;
  const c = x.map((v) => v - mean);
  let best = -Infinity;
  let lag = 0;
  for (let l = 20; l < 1200; l += 1) {
    let r = 0;
    for (let i = 0; i + l < c.length; i += 1) r += c[i] * c[i + l];
    if (r > best) {
      best = r;
      lag = l;
    }
  }
  return lag;
}

describe('scripts/clavichord.ts (after Välimäki, Laurson & Erkut 2003)', () => {
  it('takes the loop filter and attack sharpness from the paper’s Equations 3-5', () => {
    expect(keyIndex(36)).toBe(1); // C2
    expect(keyIndex(86)).toBe(51); // D6
    const low = loopParameters(36);
    expect(low.gloop).toBeCloseTo(0.989 + 0.000189, 12);
    expect(low.aloop).toBeCloseTo(-0.514 + 0.0176, 12);
    expect(low.gattack).toBeCloseTo(2, 12);
    const high = loopParameters(86);
    expect(high.aloop).toBeCloseTo(-0.175 + 0.00225 * 51, 12);
    expect(high.gattack).toBeCloseTo(4, 12);
    expect(loopParameters(58).aloop).toBeCloseTo(-0.514 + 0.0176 * 23, 12); // k = 23, lower branch
    expect(loopParameters(59).aloop).toBeCloseTo(-0.175 + 0.00225 * 24, 12); // k = 24, upper branch
  });

  it('uses third-order Lagrange interpolation that is exact on whole delays', () => {
    expect(lagrange3(1).map((v) => Math.round(v * 1e12) / 1e12 + 0)).toEqual([0, 1, 0, 0]);
    expect(lagrange3(2).map((v) => Math.round(v * 1e12) / 1e12 + 0)).toEqual([0, 0, 1, 0]);
    for (const d of [1.1, 1.5, 1.9]) expect(lagrange3(d).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
  });

  it('tunes a string model to a fractional period and damps it at the release', () => {
    const input = new Float64Array(RATE);
    const noise = noiseExcitation(500);
    for (let i = 0; i < 500; i += 1) input[i] = noise[i];
    const { gloop, aloop } = loopParameters(57);
    const period = RATE / 220; // 213.07 samples, not a whole number
    const y = stringModel(input, () => period, gloop, aloop, Math.round(0.5 * RATE));
    expect(Math.abs(RATE / lagOf(y, 5000) - 220)).toBeLessThan(1.5);
    const rms = (a: number, b: number) => Math.sqrt(Array.from(y.slice(a, b)).reduce((s, v) => s + v * v, 0) / (b - a));
    const release = Math.round(0.5 * RATE);
    expect(rms(release + 500, release + 1500)).toBeLessThan(1e-3 * rms(release - 1000, release));
  });

  it('sounds a note at its pitch after the initial glide, and stays finite', () => {
    const gas = noiseExcitation(RATE * 2);
    const note = { track: 0, channel: 0, pitch: 57, velocity: 127, start: 0, end: 1 };
    const { strings } = clavichordNote(note, gas, 0);
    expect(strings.every(Number.isFinite)).toBe(true);
    expect(Math.abs(RATE / lagOf(strings, Math.round(0.3 * RATE)) - 220)).toBeLessThan(2);
  });

  it('makes a soundbox sample that rings about five seconds, down 60 dB at the end', () => {
    const s = soundboxSample(noiseExcitation(RATE * 6), 0);
    expect(s.length).toBe(5 * RATE);
    const rms = (a: number, b: number) => Math.sqrt(Array.from(s.slice(a, b)).reduce((t, v) => t + v * v, 0) / (b - a));
    const ratio = rms(s.length - 2000, s.length) / rms(1000, 3000);
    expect(20 * Math.log10(ratio)).toBeLessThan(-50);
    expect(20 * Math.log10(ratio)).toBeGreaterThan(-70);
  });
});
