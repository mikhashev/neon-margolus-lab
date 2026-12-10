import { describe, expect, it } from 'vitest';
import { RATE, gasExcitation, noiseExcitation, pluckedString, reedBore, wav } from '../scripts/waveguide-probe.ts';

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

  it('keeps a reed bore in tune within 2 cents from C3 to C6', () => {
    for (const midiPitch of [48, 57, 60, 64, 67, 72, 76, 79, 84]) {
      const f = 440 * 2 ** ((midiPitch - 69) / 12);
      const p = RATE / f;
      const seg = Array.from(reedBore(noise, f, N)).slice(Math.round(0.2 * RATE), Math.round(0.4 * RATE));
      const mean = seg.reduce((a, b) => a + b, 0) / seg.length;
      const x = seg.map((v) => v - mean);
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
      expect(Math.abs(1200 * Math.log2(p / period))).toBeLessThan(2);
    }
  });

  it('is deterministic and writes 16-bit mono WAVs at the boards’ rate', () => {
    expect(gasExcitation(1000)).toEqual(gasExcitation(1000));
    const w = wav(pluckedString(noise, 220, 1000));
    expect(w.length).toBe(44 + 2000);
    expect(w.readUInt32LE(24)).toBe(RATE);
  });
});
