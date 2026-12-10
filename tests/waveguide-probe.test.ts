import { describe, expect, it } from 'vitest';
import {
  RATE,
  gasExcitation,
  noiseExcitation,
  periodicShare,
  pluckedString,
  reedBore,
  reedBoreLoop,
  wav,
  withoutPeriodicPart,
} from '../scripts/waveguide-probe.ts';

const N = Math.round(0.5 * RATE);

/** The lag of the strongest autocorrelation between 60 and 800 samples, and its normalised value. */
function period(signal: readonly number[]): { lag: number; strength: number } {
  const seg = signal.slice(signal.length - 8192);
  const mean = seg.reduce((a, b) => a + b, 0) / seg.length;
  const x = seg.map((v) => v - mean);
  const r0 = x.reduce((a, b) => a + b * b, 0);
  let lag = 0;
  let best = -Infinity;
  for (let l = 60; l < 800; l += 1) {
    let r = 0;
    for (let i = 0; i + l < x.length; i += 1) r += x[i] * x[i + l];
    if (r > best) {
      best = r;
      lag = l;
    }
  }
  return { lag, strength: best / r0 };
}

describe('scripts/waveguide-probe.ts', () => {
  const gas = gasExcitation(N);
  const noise = noiseExcitation(N);

  it('gives both excitations zero mean and unit variance, so they are equally loud', () => {
    for (const e of [gas, noise]) {
      const mean = e.reduce((a, b) => a + b, 0) / e.length;
      const variance = e.reduce((a, b) => a + (b - mean) ** 2, 0) / e.length;
      expect(Math.abs(mean)).toBeLessThan(1e-9);
      expect(variance).toBeCloseTo(1, 9);
    }
  });

  it('makes a string and a reed bore that sound at the asked pitch, whatever drives them', () => {
    for (const e of [gas, noise]) {
      const s = period(pluckedString(e, 220, N));
      expect(s.lag).toBe(Math.round(RATE / 220));
      expect(s.strength).toBeGreaterThan(0.9);
      const r = period(reedBore(e, 220, N));
      expect(Math.abs(RATE / r.lag - 220)).toBeLessThan(5);
      expect(r.strength).toBeGreaterThan(0.9);
    }
  });

  const SCALE = [48, 57, 60, 64, 67, 72, 76, 79, 84]; // C3 to C6
  const hz = (midiPitch: number) => 440 * 2 ** ((midiPitch - 69) / 12);
  /** The steady part of a note, 0.2 s to 0.4 s, without its mean. */
  const steady = (signal: ArrayLike<number>) => {
    const seg = Array.from(signal).slice(Math.round(0.2 * RATE), Math.round(0.4 * RATE));
    const mean = seg.reduce((a, b) => a + b, 0) / seg.length;
    return { mean, x: seg.map((v) => v - mean) };
  };

  /** The amplitude of frequency f in x, by one DFT bin. */
  const level = (x: number[], f: number) => {
    let re = 0;
    let im = 0;
    x.forEach((v, i) => {
      re += v * Math.cos((2 * Math.PI * f * i) / RATE);
      im += v * Math.sin((2 * Math.PI * f * i) / RATE);
    });
    return Math.hypot(re, im);
  };

  it('keeps a reed bore in tune within 3 cents from C3 to C6', () => {
    for (const midiPitch of SCALE) {
      const f = hz(midiPitch);
      const p = RATE / f;
      const { x } = steady(reedBore(noise, f, N));
      const r = (lag: number) => {
        let s = 0;
        for (let i = 0; i + lag < x.length; i += 1) s += x[i] * x[i + lag];
        return s;
      };
      // Ten periods at once, the peak found to a fraction of a sample by a parabola through it.
      const m = 10;
      let lag = 0;
      let best = -Infinity;
      for (let l = Math.round(m * p - p / 3); l <= Math.round(m * p + p / 3); l += 1) {
        const v = r(l);
        if (v > best) {
          best = v;
          lag = l;
        }
      }
      const [a, b, c] = [r(lag - 1), best, r(lag + 1)];
      const period = (lag + (0.5 * (a - c)) / (a - 2 * b + c)) / m;
      expect(Math.abs(1200 * Math.log2(p / period))).toBeLessThan(3);
    }
  });

  it('keeps the third harmonic under the fundamental and falling with pitch when the gas blows', () => {
    let previous = Infinity;
    for (const midiPitch of SCALE) {
      const f = hz(midiPitch);
      const { x } = steady(reedBore(gas, f, N));
      const third = 20 * Math.log10(level(x, 3 * f) / level(x, f));
      expect(third).toBeLessThan(0);
      expect(third).toBeLessThan(previous + 1);
      previous = third;
    }
  });

  it('takes the bell output through a highpass: brighter, the same pitch', () => {
    const mouth = (i: number) => 0.75 * Math.min(1, i / 1000) * (1 + 0.2 * gas[i]);
    const third = (signal: Float64Array) => {
      const { x } = steady(signal);
      return 20 * Math.log10(level(x, 660) / level(x, 220));
    };
    const bell = reedBoreLoop(mouth, 220, N, { output: 'bell' });
    expect(third(bell)).toBeGreaterThan(third(reedBoreLoop(mouth, 220, N)) + 3);
    expect(period(Array.from(bell)).lag).toBe(Math.round(RATE / 220));
  });

  it('finds the part of the gas that repeats at the torus size, and takes it out', () => {
    const share = periodicShare(gas, 64);
    expect(share).toBeGreaterThan(0.2); // 0.30 over 10 s of the 64x64 gas (team chat 211)
    expect(periodicShare(noise, 64)).toBeLessThan(0.01);
    const clean = withoutPeriodicPart(gas, 64);
    expect(periodicShare(clean, 64)).toBeLessThan(1e-9);
    const mean = clean.reduce((a, v) => a + v, 0) / clean.length;
    expect(Math.abs(mean)).toBeLessThan(1e-9);
    expect(clean.reduce((a, v) => a + (v - mean) ** 2, 0) / clean.length).toBeCloseTo(1, 9);
  });

  it('writes several WAVs at one shared scale when asked', () => {
    const quiet = [0, 0.25, -0.25];
    expect(wav(quiet, 0.5).readInt16LE(46)).toBe(Math.round(0.9 * 32767 * 0.5));
    expect(wav(quiet).readInt16LE(46)).toBe(Math.round(0.9 * 32767));
  });

  it('is deterministic and writes 16-bit mono WAVs at the boards’ rate', () => {
    expect(gasExcitation(1000)).toEqual(gasExcitation(1000));
    const w = wav(pluckedString(noise, 220, 1000));
    expect(w.length).toBe(44 + 2000);
    expect(w.readUInt32LE(24)).toBe(RATE);
  });
});
