import { describe, expect, it } from 'vitest';
import { RATE } from '../scripts/waveguide-probe.ts';
import { HALL_DEFAULTS, dampingFilter, fdn, hallDelays, inHall, meanFreePath } from '../scripts/reverb.ts';

const energy = (x: ArrayLike<number>, from: number, to: number) => {
  let e = 0;
  for (let i = Math.round(from * RATE); i < Math.round(to * RATE); i += 1) e += x[i] * x[i];
  return e;
};

describe('scripts/reverb.ts', () => {
  it('takes the mean free path 4V/S of the room and mutually prime delays around it', () => {
    expect(meanFreePath({ length: 50, width: 25, height: 18 })).toBeCloseTo(17.31, 2);
    const delays = hallDelays();
    expect(delays).toHaveLength(16);
    const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
    for (let i = 0; i < delays.length; i += 1) for (let j = i + 1; j < delays.length; j += 1) expect(gcd(delays[i], delays[j])).toBe(1);
    const mean = delays.reduce((a, b) => a + b, 0) / delays.length;
    expect(Math.abs(mean - (17.31 / 343) * RATE) / mean).toBeLessThan(0.01);
    // Schroeder's mode density: total delay at least 0.15 T60 fs.
    expect(delays.reduce((a, b) => a + b, 0)).toBeGreaterThan(0.15 * HALL_DEFAULTS.t60Dc * RATE);
  });

  it('designs each damping filter to the asked gains at DC and at Nyquist', () => {
    const m = 2003;
    const { g, p } = dampingFilter(m, 1.9, 0.3);
    expect(g / (1 - p)).toBeCloseTo(10 ** ((-3 * m) / (1.9 * RATE)), 12);
    expect(g / (1 + p)).toBeCloseTo(10 ** ((-3 * m) / (0.3 * RATE)), 12);
  });

  it('decays by 60 dB in T60 when the losses are the same at every frequency', () => {
    const t60 = 1.2;
    const h = fdn([1], Math.round(3 * RATE), { t60Dc: t60, t60Nyquist: t60 });
    const drop = 10 * Math.log10(energy(h, 0.5, 1.0) / energy(h, 1.5, 2.0));
    expect(Math.abs(drop - 60 / t60)).toBeLessThan(1);
  });

  it('decays faster at high frequencies than at low', () => {
    const h = fdn([1], Math.round(2 * RATE));
    const diff = Array.from(h, (v, i) => (i === 0 ? 0 : v - h[i - 1]));
    const lowShare = (a: number, b: number) => energy(h, a, b) / energy(diff, a, b);
    expect(lowShare(1.0, 1.2)).toBeGreaterThan(4 * lowShare(0.1, 0.3));
  });

  it('keeps the direct sound and adds a tail as loud as asked', () => {
    const dry = new Float64Array(RATE).fill(0);
    dry[0] = 1;
    const wet = inHall(dry, {}, 2);
    expect(wet.length).toBe(3 * RATE);
    expect(wet[0]).toBe(1);
    expect(energy(wet, 0, 3) - 1).toBeGreaterThan(0.95);
    expect(energy(wet, 0, 3) - 1).toBeLessThan(1.05);
  });
});
