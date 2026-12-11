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
 *    at 440 Hz (NOTE_FREQUENCY_HZ in src/core/sound/notes.ts);
 *  - gc, gi, go, the detuning of S2 and the size of the pitch glide (1% at full velocity, about the
 *    2 Hz at 197.5 Hz of Figure 3) are picked values;
 *  - the paper's loop-filter values were measured at 44.1 kHz and are used here at RATE unchanged.
 */
import type { MidiNote } from './midi.ts';
import { RATE } from './waveguide-probe.ts';

/**
 * The voice itself lives in src/core/sound/clavichord.ts (ADR-005 D2), where the browser's Web Worker
 * and the verifier run it with the lab's own cos, the excitation filter's coefficients as literals and
 * the decays as running products; the scripts render with the same code.
 */
export {
  ALL_LAYERS,
  EXCITATION_FADE_SECS,
  EXCITATION_SECS,
  KNOCK_GAIN,
  SOUNDBOX_GAIN,
  SOUNDBOX_SECS,
  addClavichordNote,
  clavichordNote,
  keyIndex,
  knockSample,
  lagrange3,
  loopParameters,
  soundboxSample,
  stringModel,
  type ClavichordLayers,
  type ClavichordParts,
} from '../src/core/sound/clavichord.ts';
import { addClavichordNote } from '../src/core/sound/clavichord.ts';

/** The excitation filter's cut-off from velocity 1 to 127; the module holds alpha for each as a literal. */
export const EXCITATION_CUTOFF_LOW = 1200;
export const EXCITATION_CUTOFF_HIGH = 5000;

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
