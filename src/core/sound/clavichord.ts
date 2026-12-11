/**
 * The clavichord voice of the first sound release (ADR-005 D1.1), moved from scripts/clavichord.ts, where
 * its sources are listed: Välimäki, Laurson & Erkut (2003), "Commuted Waveguide Synthesis of the
 * Clavichord", Computer Music Journal 27(1):71-82, with the gas in place of the recordings. The chain is
 * the script's; only the arithmetic changed (ADR-005 D3): the cosine windows use the lab's own cos, the
 * excitation filter's coefficient and the two exponential decays are literals computed to 90 digits, and
 * the decays are a running product instead of Math.exp per sample.
 */
import { cos } from './math.ts';
import { noteFrequency } from './notes.ts';
import { RATE } from './excitation.ts';

/** A note: MIDI pitch 0-127, velocity 1-127, start and end in seconds. */
export interface SoundNote {
  pitch: number;
  velocity: number;
  start: number;
  end: number;
}

export const EXCITATION_SECS = 0.03;
export const SOUNDBOX_SECS = 5;
export const SOUNDBOX_GAIN = 0.35;
export const KNOCK_GAIN = 0.5;
export const EXCITATION_FADE_SECS = 0.0015;
const COUPLING = 0.02;
const INPUT_GAIN = 0.5;
const OUTPUT_GAIN = 0.5;
const PI = 3.141592653589793;

/**
 * The excitation filter's one-pole coefficient by velocity v = 0..127: 1 - exp(-2 pi c / RATE), c = 1200 +
 * 3800 v / 127 Hz (EXCITATION_CUTOFF_LOW to _HIGH of scripts/clavichord.ts), to 90 digits, rounded once.
 */
export const EXCITATION_ALPHA_BY_VELOCITY: readonly number[] = [
  0.1485798371411968, 0.15198777585464177, 0.15538207377499627, 0.15876278550160963,
  0.16212996541528887, 0.16548366767917363, 0.16882394623960736, 0.172150854827005,
  0.17546444695671742, 0.17876477592989204, 0.1820518948343304, 0.1853258565453421,
  0.1885867137265951, 0.19183451883096322, 0.1950693241013695, 0.19829118157162687,
  0.2015001430672749, 0.20469626020641363, 0.20787958440053375, 0.21105016685534367,
  0.2142080585715932, 0.21735331034589378, 0.2204859727715358, 0.22360609623930225,
  0.22671373093827935, 0.22980892685666388, 0.23289173378256725, 0.2359622013048164,
  0.23902037881375143, 0.2420663155020201, 0.24510006036536908, 0.24812166220343215,
  0.2511311696205151, 0.2541286310263777, 0.2571140946370122, 0.2600876084754189,
  0.2630492203723789, 0.2659989779672233, 0.26893692870859953, 0.27186311985523454,
  0.274777598476695, 0.2776804114541446, 0.280571605481098, 0.2834512270641719,
  0.28631932252383335, 0.2891759379951444, 0.29202111942850484, 0.2948549125903907,
  0.2976773630640909, 0.3004885162504403, 0.30328841736854995, 0.30607711145653455,
  0.3088546433722369, 0.3116210577939495, 0.31437639922113314, 0.31712071197513275,
  0.31985404019989033, 0.3225764278626551, 0.32528791875469065, 0.3279885564919793,
  0.3306783845159238, 0.33335744609404616, 0.33602578432068353, 0.33868344211768125,
  0.34133046223508373, 0.34396688725182156, 0.34659275957639685, 0.3492081214475652,
  0.3518130149350151, 0.35440748194004473, 0.356991564196236, 0.35956530327012587,
  0.3621287405618747, 0.3646819173059326, 0.36722487457170244, 0.3697576532642006,
  0.3722802941247149, 0.3747928377314599, 0.37729532450022973, 0.3797877946850482,
  0.3822702883788162, 0.3847428455139567, 0.38720550586305713, 0.389658309039509,
  0.3921012944981452, 0.3945345015358747, 0.39695796929231464, 0.3993717367504198,
  0.40177584273710987, 0.40417032592389374, 0.4065552248274918, 0.40893057781045544,
  0.411296423081784, 0.41365279869753957, 0.41599974256145905, 0.4183372924255638,
  0.420665485890767, 0.42298436040747855, 0.42529395327620734, 0.42759430164816115,
  0.42988544252584465, 0.43216741276365417, 0.4344402490684708, 0.4367039880002507,
  0.43895866597261324, 0.4412043192534269, 0.4434409839653922, 0.4456686960866234,
  0.44788749145122664, 0.4500974057498766, 0.4522984745303908, 0.454490733198301,
  0.4566742170174231, 0.4588489611104241, 0.46101500045938726, 0.46317236990637456,
  0.46532110415398764, 0.46746123776592535, 0.4695928051675404, 0.4717158406463925,
  0.4738303783528004, 0.4759364523003909, 0.4780340963666461, 0.4801233442934484,
  0.482204229687623, 0.48427678602147883, 0.4863410466333469, 0.4883970447281161,
];

/** Per-sample factor of the soundbox decay, 60 dB in SOUNDBOX_SECS: exp(-ln 1000 / (5 RATE)), to 90 digits. */
export const SOUNDBOX_DECAY_PER_SAMPLE = 0.9999705273451369;
/** Per-sample factor of the knock decay, a 20 ms time constant: exp(-1 / (0.02 RATE)), to 90 digits. */
export const KNOCK_DECAY_PER_SAMPLE = 0.9989339020200045;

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

/** Third-order Lagrange interpolation coefficients for a delay d (best for 1 <= d <= 2). */
export function lagrange3(d: number): [number, number, number, number] {
  return [
    (-(d - 1) * (d - 2) * (d - 3)) / 6,
    (d * (d - 2) * (d - 3)) / 2,
    (-d * (d - 1) * (d - 3)) / 2,
    (d * (d - 1) * (d - 2)) / 6,
  ];
}

/** Right half of a Hanning window of n samples: 1 down to 0. */
function rightHann(i: number, n: number): number {
  return i >= n ? 0 : 0.5 * (1 + cos((PI * i) / n));
}

/**
 * One string model driven by `input`: loop delay `delay(i)` samples at sample i (fractional,
 * time-varying), loop filter (gloop, aloop), loop gain 0.1 from sample `release` on.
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
export function soundboxSample(gas: ArrayLike<number>, offset: number): Float64Array {
  const n = Math.round(SOUNDBOX_SECS * RATE);
  const out = new Float64Array(n);
  let lp = 0;
  let decay = 1;
  for (let i = 0; i < n; i += 1) {
    lp += 0.05 * (gas[(offset + i) % gas.length] - lp);
    const fade = Math.min(1, i / (0.003 * RATE));
    out[i] = fade * decay * lp;
    decay *= SOUNDBOX_DECAY_PER_SAMPLE;
  }
  return out;
}

/** A knock: gas noise decaying with a 20 ms time constant over 0.1 s. */
export function knockSample(gas: ArrayLike<number>, offset: number): Float64Array {
  const n = Math.round(0.1 * RATE);
  const out = new Float64Array(n);
  let lp = 0;
  let decay = 1;
  for (let i = 0; i < n; i += 1) {
    lp += 0.2 * (gas[(offset + i) % gas.length] - lp);
    out[i] = lp * decay;
    decay *= KNOCK_DECAY_PER_SAMPLE;
  }
  return out;
}

/** The parts of one note before mixing: the two strings, the attack term and the release knock. */
export interface ClavichordParts {
  /** the two string models' output */
  strings: Float64Array;
  /** the attack-sharpness term of Equation 3, (gattack - 1) times the excitation */
  attack: Float64Array;
  /** the release knock, scaled by KNOCK_GAIN and the velocity */
  knock: Float64Array;
  /** where the knock starts, in samples from the note's start */
  knockAt: number;
}

/** The layers of a note that can be heard apart in the scripts' listening tests (team chat 181 of 2026-12-10). */
export interface ClavichordLayers {
  attack: boolean;
  soundbox: boolean;
  knock: boolean;
}

export const ALL_LAYERS: ClavichordLayers = { attack: true, soundbox: true, knock: true };

/** The strings, the attack term and the release knock of one note; addClavichordNote adds its soundbox response. */
export function clavichordNote(note: SoundNote, gas: ArrayLike<number>, offset: number): ClavichordParts {
  const f = noteFrequency(note.pitch);
  const { gloop, aloop, gattack } = loopParameters(note.pitch);
  const held = Math.max(1, Math.round((note.end - note.start) * RATE));
  const period = RATE / f;
  const total = held + Math.round(20 * period);
  const velocity = note.velocity / 127;

  const nExc = Math.round(EXCITATION_SECS * RATE);
  const nFade = Math.round(EXCITATION_FADE_SECS * RATE);
  const fadeIn = (i: number) => (i >= nFade ? 1 : 0.5 * (1 - cos((PI * i) / nFade)));
  const x = new Float64Array(total);
  const alpha = EXCITATION_ALPHA_BY_VELOCITY[note.velocity];
  let lp = 0;
  for (let i = 0; i < Math.min(nExc, total); i += 1) {
    lp += alpha * (gas[(offset + i) % gas.length] - lp);
    x[i] = velocity * lp * rightHann(i, nExc) * fadeIn(i);
  }

  const glideStart = 1 + 0.01 * velocity;
  const glideLen = 0.1 * RATE;
  const scaler = (i: number) => (i >= glideLen ? 1 : glideStart + (1 - glideStart) * (i / glideLen));
  const detune0 = 0.0003 + (0.0009 * (keyIndex(note.pitch) - 1)) / 50;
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
  const knock = knockSample(gas, offset + 7919).map((v) => KNOCK_GAIN * velocity * v);
  return { strings, attack, knock, knockAt: held };
}

/**
 * Adds one note to `mix`: its two strings, the attack term, the release knock and its soundbox
 * response; `layers` leaves parts out for the scripts' listening tests (a render uses them all).
 */
export function addClavichordNote(
  mix: Float64Array,
  note: SoundNote,
  gas: ArrayLike<number>,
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
