/**
 * A hall for the renders (Mike, team chat 199-201): a feedback delay network (FDN) reverberator after
 * Smith, Physical Audio Signal Processing (CCRMA online), chapter "Artificial Reverberation", read for
 * it. The instruments otherwise sound as if in empty space.
 *
 * From Smith:
 *  - the FDN: x_i(n) = sum_j a_ij s_j(n) + b_i u(n), where s_j is delay line j's output after its
 *    damping filter ("Feedback Delay Networks (FDN)");
 *  - the feedback matrix: Jot's Householder matrix A = I - (2/N) u u^T, u = [1 ... 1], lossless and
 *    computed with 2N - 1 additions and one multiply ("Householder Feedback Matrix");
 *  - mutually prime delay lengths ("Choice of Delay Lengths"; here each length is a distinct prime);
 *    their mean set from the mean free path of the room, 4V/S (Sabine), as d / (c Ts) = mean M_i
 *    ("Mean Free Path"); total delay M >= 0.15 T60 fs, Schroeder's mode density ("Mode Density
 *    Requirement");
 *  - per line a first-order damping filter H_i(z) = g_i / (1 - p_i z^-1) whose gains at DC and at
 *    Nyquist are R0^M_i and Rpi^M_i, R^M = 10^(-3 M / (T60 fs)), so p_i = (R0 - Rpi) / (R0 + Rpi),
 *    g_i = 2 R0 Rpi / (R0 + Rpi) ("First-Order Delay-Filter Design");
 *  - concert-hall impulse responses last about 1.9 s ("Early Reflections", citing Beranek 2004):
 *    the default T60 at DC.
 *
 * Chosen, not from Smith: the room, 50 x 25 x 18 m (V = 22,500 m^3, S = 5,200 m^2, mean free path
 * 17.3 m, a large church or hall), with c = 343 m/s; 16 lines whose lengths spread evenly from 0.6 to
 * 1.4 times the mean before each is moved to the nearest unused prime; T60 at Nyquist 0.3 s; the input
 * fed to every line with gain 1 and the output summed with alternating signs (the SISO pages were not
 * read); the reverberant sound scaled to the energy of the direct sound for an impulse, then mixed in
 * at `wet`. Not modelled: early reflections and Jot's tonal correction filter (its alpha is defined on
 * a page not read), and the hall is mono.
 */
import { RATE } from './waveguide-probe.ts';

export interface HallOptions {
  /** Reverberation time at DC, seconds. */
  t60Dc?: number;
  /** Reverberation time at Nyquist, seconds. */
  t60Nyquist?: number;
  /** Room size, metres: the mean free path is 4V/S. */
  room?: { length: number; width: number; height: number };
  /** Reverberant to direct energy, for an impulse. */
  wet?: number;
  lines?: number;
}

export const HALL_DEFAULTS = {
  t60Dc: 1.9,
  t60Nyquist: 0.3,
  room: { length: 50, width: 25, height: 18 },
  wet: 1,
  lines: 16,
} as const;

const SPEED_OF_SOUND = 343;

function isPrime(n: number): boolean {
  if (n < 2) return false;
  for (let d = 2; d * d <= n; d += 1) if (n % d === 0) return false;
  return true;
}

/** Mean free path 4V/S of a box room, metres (Sabine). */
export function meanFreePath(room: { length: number; width: number; height: number }): number {
  const { length: a, width: b, height: c } = room;
  return (4 * a * b * c) / (2 * (a * b + a * c + b * c));
}

/** N distinct prime delay lengths, in samples, whose mean is near the room's mean free path in samples. */
export function hallDelays(room: HallOptions['room'] = HALL_DEFAULTS.room, lines: number = HALL_DEFAULTS.lines): number[] {
  const mean = (meanFreePath(room!) / SPEED_OF_SOUND) * RATE;
  const used = new Set<number>();
  return Array.from({ length: lines }, (_, i) => {
    const target = Math.round(mean * (0.6 + (0.8 * i) / Math.max(1, lines - 1)));
    for (let step = 0; ; step += 1) {
      for (const m of [target - step, target + step]) {
        if (isPrime(m) && !used.has(m)) {
          used.add(m);
          return m;
        }
      }
    }
  });
}

/** Damping filter of a line of m samples: gain R0^m at DC and Rpi^m at Nyquist (Smith). */
export function dampingFilter(m: number, t60Dc: number, t60Nyquist: number): { g: number; p: number } {
  const r0 = 10 ** ((-3 * m) / (t60Dc * RATE));
  const rpi = 10 ** ((-3 * m) / (t60Nyquist * RATE));
  return { p: (r0 - rpi) / (r0 + rpi), g: (2 * r0 * rpi) / (r0 + rpi) };
}

/** The FDN's reverberant response to `input` (no direct sound), `length` samples long. */
export function fdn(input: ArrayLike<number>, length: number, options: HallOptions = {}): Float64Array {
  const o = { ...HALL_DEFAULTS, ...options };
  const delays = hallDelays(o.room, o.lines);
  const n = delays.length;
  const filters = delays.map((m) => dampingFilter(m, o.t60Dc, o.t60Nyquist));
  const lines = delays.map((m) => new Float64Array(m));
  const state = new Float64Array(n);
  const s = new Float64Array(n);
  const out = new Float64Array(length);
  for (let t = 0; t < length; t += 1) {
    let sum = 0;
    let y = 0;
    for (let i = 0; i < n; i += 1) {
      const raw = lines[i][t % delays[i]];
      state[i] = filters[i].g * raw + filters[i].p * state[i];
      s[i] = state[i];
      sum += s[i];
      y += i % 2 === 0 ? s[i] : -s[i];
    }
    out[t] = y;
    const u = t < input.length ? input[t] : 0;
    const k = (2 / n) * sum;
    for (let i = 0; i < n; i += 1) lines[i][t % delays[i]] = s[i] - k + u;
  }
  return out;
}

/** `dry` in the hall: the direct sound plus the reverberant sound, `tailSecs` longer than `dry`. */
export function inHall(dry: ArrayLike<number>, options: HallOptions = {}, tailSecs = 3): number[] {
  const o = { ...HALL_DEFAULTS, ...options };
  const impulse = fdn([1], Math.round(2 * o.t60Dc * RATE), o);
  const energy = impulse.reduce((a, v) => a + v * v, 0);
  const scale = Math.sqrt(o.wet / energy);
  const length = dry.length + Math.round(tailSecs * RATE);
  const wet = fdn(dry, length, o);
  return Array.from(wet, (v, i) => (i < dry.length ? dry[i] : 0) + scale * v);
}
