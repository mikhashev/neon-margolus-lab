/**
 * A clavichord voice after Välimäki, Laurson & Erkut (2003), "Commuted Waveguide Synthesis of the
 * Clavichord", Computer Music Journal 27(1):71-82, doi:10.1162/01489260360613353, with the gas of this
 * lab in place of the recordings the paper processes (Mike, team chat 174-179). Read in full from
 * the paper; what comes from it and what does not is marked below.
 *
 * From the paper:
 *  - per key, two coupled string models S1, S2; the output of S1 alone feeds S2 through gc, so there
 *    is no feedback; S2 has a slightly different delay length, so the pair beats (Figure 7);
 *  - each string S(z) = 1 / (1 - F(z) Hl(z) z^-L), F a third-order Lagrange fractional delay and
 *    Hl(z) = gloop (1 + aloop) / (1 + aloop z^-1) (Equations 1-2);
 *  - gloop ≈ 0.989 + 0.000189 k and aloop ≈ -0.514 + 0.0176 k (k <= 23), -0.175 + 0.00225 k (k >= 24),
 *    k = 1 for C2 to 51 for D6 (Equations 4-5);
 *  - attack sharpness: S(z) = gattack + F Hl z^-L / (1 - F Hl z^-L), gattack linear from 2.0 at C2
 *    to 4.0 at D6 (Equation 3), that is the string output plus (gattack - 1) times the excitation;
 *  - release: the loop gain is set to 0.1;
 *  - a soundbox response sample, ringing about five seconds, triggered at a low level with every
 *    note, and a knock sample triggered at the release (Figure 7, "Sample Databases");
 *  - excitation truncated with the right half of a Hanning window;
 *  - an initial pitch glide: a scaler ramping from above 1 to 1 over about 0.1 s, higher for louder
 *    notes; the tones are almost perfectly harmonic, so no dispersion filter.
 *
 * Not from the paper (it uses recordings of one instrument, or gives no value):
 *  - every excitation, soundbox and knock signal is made from the gas (the local particle count,
 *    standardised) instead of an inverse-filtered recording: EXCITATION_SECS, the window lengths and
 *    decays below are chosen by ear;
 *  - the soundbox response is low-passed gas noise decaying by 60 dB in 5 s, drawn from a fresh place
 *    in the gas for every note; the paper triggers one recorded sample, but one synthetic sample with
 *    two pure modes (90 Hz and 340 Hz, the modes named for Figure 6), started every quarter second,
 *    added up into a steady 340 Hz hum (team chat 186), so the modes are gone and no two notes share a
 *    response; its level SOUNDBOX_GAIN and the knock's KNOCK_GAIN were raised by about 17 dB after the
 *    layers were heard apart (team chat 183-184);
 *  - the gas excitation is low-pass filtered, one pole, its cut-off rising with velocity from
 *    EXCITATION_CUTOFF_LOW to EXCITATION_CUTOFF_HIGH, since the unfiltered attack term made the clicks
 *    of team chat 183 (Smith, Physical Audio Signal Processing, on Karplus-Strong: "usually in practice
 *    the white noise is lowpass filtered", and the cut-off "gives an effective dynamic level
 *    control"). The raw gas is not white noise: on the 64x64 lattice 30% of its variance repeats at
 *    the torus period, 58% of its power lies between 1 and 2 kHz, and its strongest line is 1464.8 Hz,
 *    an octave of the torus tone (Zcode, team chat 211 of 2026-12-10; measured again for this note).
 *    The excitation also fades in over EXCITATION_FADE_SECS, since a recorded excitation starts from
 *    silence and a gas burst would start with a step;
 *  - the tuning: the paper's clavichord was "tuned about a whole tone lower than the standard modern
 *    tuning", A4 at 395 Hz, in the Werkmeister system (p. 71); the voice here is equal-tempered with A4
 *    at 440 Hz (noteFrequency in scripts/midi.ts);
 *  - gc, gi, go, the detuning of S2 and the size of the pitch glide (1% at full velocity, about the
 *    2 Hz at 197.5 Hz of Figure 3) are picked values;
 *  - the paper's loop-filter values were measured at 44.1 kHz and are used here at RATE unchanged.
 */
import { RATE, lagrange3 } from './waveguide-probe.ts';

export { lagrange3 };
import type { MidiNote } from './midi.ts';
import { noteFrequency } from './midi.ts';

export const EXCITATION_SECS = 0.03;
export const SOUNDBOX_SECS = 5;
export const SOUNDBOX_GAIN = 0.35;
export const KNOCK_GAIN = 0.5;
export const EXCITATION_FADE_SECS = 0.0015;
export const EXCITATION_CUTOFF_LOW = 1200;
export const EXCITATION_CUTOFF_HIGH = 5000;
const COUPLING = 0.02;
const INPUT_GAIN = 0.5;
const OUTPUT_GAIN = 0.5;

/** Key index of the paper's clavichord, 1 = C2 (MIDI 36) to 51 = D6 (MIDI 86), clamped. */
export function keyIndex(pitch: number): number {
  return Math.max(1, Math.min(51, pitch - 35));
}

export function loopParameters(pitch: number): { gloop: number; aloop: number; gattack: number } {
  const k = keyIndex(pitch);
  return {
    gloop: 0.989 + 0.000189 * k,
    aloop: k <= 23 ? -0.514 + 0.0176 * k : -0.175 + 0.00225 * k,
    gattack: 2 + (2 * (k - 1)) / 50,
  };
}

/** Right half of a Hanning window of n samples: 1 down to 0. */
function rightHann(i: number, n: number): number {
  return i >= n ? 0 : 0.5 * (1 + Math.cos((Math.PI * i) / n));
}

/**
 * One string model driven by `input` (one value per sample): loop delay `delay(i)` samples at sample
 * i (fractional, time-varying), loop filter (gloop, aloop), loop gain 0.1 from sample `release` on.
 */
export function stringModel(
  input: Float64Array,
  delay: (i: number) => number,
  gloop: number,
  aloop: number,
  release: number,
): Float64Array {
  const n = input.length;
  const y = new Float64Array(n);
  let w = 0;
  // the loop filter's phase delay at low frequencies, taken out of the delay line
  const filterDelay = -aloop / (1 + aloop);
  for (let i = 0; i < n; i += 1) {
    const total = delay(i) - filterDelay;
    const l = Math.floor(total - 1);
    const [h0, h1, h2, h3] = lagrange3(total - l);
    const at = (j: number) => (i - j >= 0 ? y[i - j] : 0);
    const u = h0 * at(l) + h1 * at(l + 1) + h2 * at(l + 2) + h3 * at(l + 3);
    const g = i < release ? gloop : 0.1;
    w = g * (1 + aloop) * u - aloop * w;
    y[i] = input[i] + w;
  }
  return y;
}

/** A soundbox response: low-passed gas noise, down 60 dB in SOUNDBOX_SECS. */
export function soundboxSample(gas: readonly number[], offset: number): Float64Array {
  const n = Math.round(SOUNDBOX_SECS * RATE);
  const tau = SOUNDBOX_SECS / Math.log(1000);
  const out = new Float64Array(n);
  let lp = 0;
  for (let i = 0; i < n; i += 1) {
    const t = i / RATE;
    lp += 0.05 * (gas[(offset + i) % gas.length] - lp);
    const fade = Math.min(1, i / (0.003 * RATE));
    out[i] = fade * Math.exp(-t / tau) * lp;
  }
  return out;
}

/** A knock: gas noise decaying with a 20 ms time constant over 0.1 s. */
export function knockSample(gas: readonly number[], offset: number): Float64Array {
  const n = Math.round(0.1 * RATE);
  const out = new Float64Array(n);
  let lp = 0;
  for (let i = 0; i < n; i += 1) {
    lp += 0.2 * (gas[(offset + i) % gas.length] - lp);
    out[i] = lp * Math.exp(-i / (0.02 * RATE));
  }
  return out;
}

export interface ClavichordParts {
  /** the two string models' output */
  strings: Float64Array;
  /** the attack-sharpness term of Equation 3, (gattack - 1) times the excitation */
  attack: Float64Array;
  knock: Float64Array;
  /** where the knock starts, in samples from the note's start */
  knockAt: number;
}

/**
 * The strings and the release knock of one note; addClavichordNote adds its soundbox response.
 */
export function clavichordNote(note: MidiNote, gas: readonly number[], offset: number, glide = true): ClavichordParts {
  const f = noteFrequency(note.pitch);
  const { gloop, aloop, gattack } = loopParameters(note.pitch);
  const held = Math.max(1, Math.round((note.end - note.start) * RATE));
  const period = RATE / f;
  const total = held + Math.round(20 * period);
  const velocity = note.velocity / 127;

  const nExc = Math.round(EXCITATION_SECS * RATE);
  const nFade = Math.round(EXCITATION_FADE_SECS * RATE);
  const fadeIn = (i: number) => (i >= nFade ? 1 : 0.5 * (1 - Math.cos((Math.PI * i) / nFade)));
  const x = new Float64Array(total);
  const cutoff = EXCITATION_CUTOFF_LOW + (EXCITATION_CUTOFF_HIGH - EXCITATION_CUTOFF_LOW) * velocity;
  const alpha = 1 - Math.exp((-2 * Math.PI * cutoff) / RATE);
  let lp = 0;
  for (let i = 0; i < Math.min(nExc, total); i += 1) {
    lp += alpha * (gas[(offset + i) % gas.length] - lp);
    x[i] = velocity * lp * rightHann(i, nExc) * fadeIn(i);
  }

  const glideStart = glide ? 1 + 0.01 * velocity : 1;
  const glideLen = 0.1 * RATE;
  const scaler = (i: number) => (i >= glideLen ? 1 : glideStart + (1 - glideStart) * (i / glideLen));
  const detune0 = 0.0003 + (0.0009 * (keyIndex(note.pitch) - 1)) / 50; // 0.5 to 2 cents, higher notes more
  const delay1 = (i: number) => period / scaler(i);
  const delay2 = (i: number) => (period / scaler(i)) * (1 + detune0 + 0.2 * (scaler(i) - 1));

  const in1 = x.map((v) => INPUT_GAIN * v);
  const s1 = stringModel(in1, delay1, gloop, aloop, held);
  const in2 = new Float64Array(total);
  for (let i = 0; i < total; i += 1) in2[i] = INPUT_GAIN * x[i] + COUPLING * s1[i];
  const s2 = stringModel(in2, delay2, gloop, aloop, held);

  const strings = new Float64Array(total);
  const attack = new Float64Array(total);
  for (let i = 0; i < total; i += 1) {
    strings[i] = OUTPUT_GAIN * (s1[i] + s2[i]);
    attack[i] = (gattack - 1) * x[i] * INPUT_GAIN;
  }
  const knock = knockSample(gas, offset + 7919);
  return { strings, attack, knock: knock.map((v) => KNOCK_GAIN * velocity * v), knockAt: held };
}

/** The layers of a clavichord note that can be heard apart (team chat 181). */
export interface ClavichordLayers {
  attack: boolean;
  soundbox: boolean;
  knock: boolean;
}

export const ALL_LAYERS: ClavichordLayers = { attack: true, soundbox: true, knock: true };

/** A note's strings and the chosen layers (attack, knock, its own soundbox response), mixed in at its start. */
export function addClavichordNote(
  mix: Float64Array,
  note: MidiNote,
  gas: readonly number[],
  offset: number,
  layers: ClavichordLayers = ALL_LAYERS,
): void {
  const at = Math.round(note.start * RATE);
  const parts = clavichordNote(note, gas, offset);
  const velocity = note.velocity / 127;
  for (let i = 0; i < parts.strings.length && at + i < mix.length; i += 1) {
    mix[at + i] += parts.strings[i] + (layers.attack ? parts.attack[i] : 0);
  }
  if (layers.knock) {
    for (let i = 0; i < parts.knock.length && at + parts.knockAt + i < mix.length; i += 1) mix[at + parts.knockAt + i] += parts.knock[i];
  }
  if (layers.soundbox) {
    const soundbox = soundboxSample(gas, offset + 31_337);
    for (let i = 0; i < soundbox.length && at + i < mix.length; i += 1) mix[at + i] += SOUNDBOX_GAIN * velocity * soundbox[i];
  }
}

/**
 * The listening probe of Mike, team chat 176: A3 held for 1 s on the Karplus-Strong string of
 * scripts/waveguide-probe.ts, then on this clavichord voice with the gas and with pseudo-random noise,
 * and the clavichord voice for a short (staccato) note, where the soundbox and the knock stand out.
 *
 *   node scripts/clavichord.ts --out-dir <dir>
 */
async function main(argv: string[]): Promise<number> {
  const i = argv.indexOf('--out-dir');
  const dir = i < 0 ? '' : argv[i + 1];
  if (!dir) {
    console.error('usage: node scripts/clavichord.ts --out-dir <dir>');
    return 2;
  }
  const fs = await import('node:fs');
  const path = await import('node:path');
  const probe = await import('./waveguide-probe.ts');
  const secs = 3;
  const n = secs * RATE;
  const gas = probe.gasExcitation(10 * RATE);
  const noise = probe.noiseExcitation(10 * RATE);
  const held = { track: 0, channel: 0, pitch: 57, velocity: 100, start: 0, end: 1 };
  const short = { ...held, end: 0.15 };
  const one = (note: MidiNote, exc: readonly number[]) => {
    const mix = new Float64Array(n);
    addClavichordNote(mix, note, exc, 1000);
    return Array.from(mix);
  };
  const files: [string, number[]][] = [
    ['1-karplus-strong-gas.wav', probe.pluckedString(gas, 220, n)],
    ['2-clavichord-gas.wav', one(held, gas)],
    ['3-clavichord-noise.wav', one(held, noise)],
    ['4-clavichord-gas-staccato.wav', one(short, gas)],
  ];
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, signal] of files) {
    fs.writeFileSync(path.join(dir, name), probe.wav(signal));
    console.log(`wrote ${path.join(dir, name)}`);
  }
  return 0;
}

if (process.argv[1]?.endsWith('clavichord.ts')) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
