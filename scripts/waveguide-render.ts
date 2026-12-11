/**
 * Renders a MIDI file to a WAV with the two digital waveguides of scripts/waveguide-probe.ts, each
 * note a voice of its own, excited by the gas (docs/GLOSSARY.md: digital waveguide, excitation;
 * Mike, team chat 171-173). Not a model of any real instrument: the timbre comes from the waveguide,
 * the gas gives each note's excitation, and no two notes share one, so no two strikes sound alike.
 *
 *   node scripts/waveguide-render.ts <file.mid> --out <file.wav> [--reed-tracks 1,2] [--secs <limit>]
 *        [--string karplus|clavichord] [--layers attack,soundbox,knock]
 *        [--downbeat-delay <beats>] [--release-jitter <secs>] [--reed-output bore|bell]
 *        [--gas-size 64|128|256] [--hall [--hall-t60 <secs>]]
 *        [--excitation gas|noise|gas-without-torus-tone]
 *
 * --hall puts the mix in a hall: scripts/reverb.ts, a feedback delay network after Smith's PASP.
 * --excitation noise replaces the gas by pseudo-random noise of the same variance; gas-without-torus-tone
 * subtracts the part of the gas that repeats at the torus size (withoutPeriodicPart), to hear what the
 * gas and its tone each add (team chat 205-207).
 *
 * --downbeat-delay holds each bar's first beat a little longer: notes after it are delayed by that
 * fraction of a beat, falling to nothing at the bar's end, so the downbeat stands apart from the notes
 * that follow (a listener's remark, team chat 182). --release-jitter moves each note's end by up to
 * that many seconds either way, from a fixed seed. Välimäki, Laurson & Erkut (2003) describe both
 * ("a special rule modifies the end time of notes", "we slightly randomize the release times") but
 * give no values; the values used are chosen by ear. Both are off by default.
 *
 * With --string clavichord the string tracks are played by scripts/clavichord.ts, after
 * Välimäki, Laurson & Erkut (2003), each note with its own soundbox response.
 *
 * Tracks listed in --reed-tracks are played by the bore with a reed, the rest by the string. The gas
 * excitation is one long series of the local particle count (16x16 region of a 64x64 hpp_gas lattice
 * from the boards' start state; --gas-size takes a larger lattice, whose own tone at rate / size lies
 * lower), standardised; note k takes its excitation from its own place in it.
 *
 * String voice: Karplus-Strong, a loop of rate / f samples: a delay of rate / f - 0.5 samples read
 * through the third-order Lagrange fractional delay of the reed bore, and the two-point average,
 * which adds the other half sample. A delay rounded to whole samples put notes from 10 cents flat to
 * 23 cents sharp (Zcode, team chat 210-212 of 2026-12-10). The first round(rate / f - 0.5) samples
 * are the note's excitation scaled by its velocity; loss 0.996 per pass while the key is down and 0.7
 * after it is released, so a released note falls to 1% within about 13 passes (60 ms at 220 Hz); the
 * voice ends 20 passes after the release.
 * Reed voice: the bore of scripts/waveguide-probe.ts (after Smith's PASP and the STK Clarinet) with
 * Smith's vibrato and the mouth pressure held for the note and released over 50 ms; --reed-output
 * bell takes the sound through the bell's highpass instead of the wave inside the bore. The mix is normalised to a peak of 0.9.
 */
import fs from 'node:fs';
import { parseMidi, noteFrequency, type MidiFile, type MidiNote } from './midi.ts';
import {
  REED,
  RATE,
  gasExcitation,
  lagrange3,
  noiseExcitation,
  reedBoreLoop,
  wav,
  withoutPeriodicPart,
  type ReedBoreOptions,
} from './waveguide-probe.ts';
import { ALL_LAYERS, addClavichordNote, type ClavichordLayers } from './clavichord.ts';
import { HALL_DEFAULTS, inHall } from './reverb.ts';

const RELEASE_SECS = 0.05;
/**
 * The bell's highpass leaves about 1/7 of the bore's level at C5 (rms 0.076 against 0.543); this
 * chosen gain puts a bell melody back at the bore's level against the strings.
 */
const BELL_GAIN = 7;
const EXCITATION_SECS = 10;

/** Where note k takes its excitation in a series of `length`: spread by a large odd stride. */
export function excitationOffset(k: number, need: number, length: number): number {
  return (k * 104_729) % Math.max(1, length - need);
}

export function stringVoice(note: MidiNote, excitation: readonly number[], offset: number): Float64Array {
  const f = noteFrequency(note.pitch);
  const d = Math.max(2, RATE / f - 0.5);
  const n = Math.max(2, Math.round(d));
  const l = Math.floor(d - 1);
  const [h0, h1, h2, h3] = lagrange3(d - l);
  const held = Math.round((note.end - note.start) * RATE);
  const total = held + 20 * n;
  const gain = note.velocity / 127;
  const out = new Float64Array(total);
  const at = (j: number) => (j >= 0 ? out[j] : 0);
  let previous = 0;
  for (let i = 0; i < total; i += 1) {
    // the output delayed by d, then averaged with the one before it
    const delayed = h0 * at(i - l) + h1 * at(i - l - 1) + h2 * at(i - l - 2) + h3 * at(i - l - 3);
    const loss = i - n < held ? 0.996 : 0.7;
    out[i] = (i < n ? gain * excitation[offset + i] : 0) + loss * 0.5 * (delayed + previous);
    previous = delayed;
  }
  return out;
}

export function reedVoice(
  note: MidiNote,
  excitation: readonly number[],
  offset: number,
  output: ReedBoreOptions['output'] = 'bore',
): Float64Array {
  const held = Math.round((note.end - note.start) * RATE);
  const release = Math.round(RELEASE_SECS * RATE);
  const attack = Math.round(0.02 * RATE);
  const level = 0.75 * (0.6 + 0.4 * (note.velocity / 127));
  const mouth = (i: number) => {
    const envelope = level * Math.max(0, Math.min(1, i / attack, i < held ? 1 : 1 - (i - held) / release));
    return envelope * (1 + 0.2 * excitation[(offset + i) % excitation.length]);
  };
  const voice = reedBoreLoop(mouth, noteFrequency(note.pitch), held + 2 * release, { output, vibratoDepth: REED.vibratoDepth });
  if (output === 'bell') for (let i = 0; i < voice.length; i += 1) voice[i] *= BELL_GAIN;
  return voice;
}

export interface TimingOptions {
  /** fraction of a beat by which the notes after a downbeat are delayed */
  downbeatDelay: number;
  /** largest shift of a note's end, either way, in seconds */
  releaseJitter: number;
  seed: number;
}

/** The notes of a file with the downbeat delay and the release jitter applied (see the header). */
export function shapeTiming(midi: MidiFile, o: TimingOptions): MidiNote[] {
  const signatures = midi.timeSignatures.length ? midi.timeSignatures : [{ tick: 0, numerator: 4, denominator: 4 }];
  const signatureAt = (tick: number) => {
    let s = signatures[0];
    for (const t of signatures) if (t.tick <= tick) s = t;
    return s;
  };
  const warp = (tick: number): number => {
    const s = signatureAt(tick);
    const beat = (midi.division * 4) / s.denominator;
    const bar = beat * s.numerator;
    const into = (tick - s.tick) % bar;
    return into === 0 ? tick : tick + o.downbeatDelay * beat * (1 - into / bar);
  };
  let state = (o.seed >>> 0) || 1;
  const uniform = () => {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 0xffffffff;
  };
  return midi.notes.map((n) => {
    if (n.startTick === undefined || n.endTick === undefined) return n;
    const start = midi.seconds(warp(n.startTick));
    const end = midi.seconds(warp(n.endTick)) + o.releaseJitter * (2 * uniform() - 1);
    return { ...n, start, end: Math.max(end, start + 0.02) };
  });
}

export function render(
  notes: readonly MidiNote[],
  reedTracks: ReadonlySet<number>,
  excitation: readonly number[],
  string: 'karplus' | 'clavichord' = 'karplus',
  layers: ClavichordLayers = ALL_LAYERS,
  reedOutput: ReedBoreOptions['output'] = 'bore',
): number[] {
  const end = notes.reduce((a, n) => Math.max(a, n.end), 0);
  const mix = new Float64Array(Math.round((end + (string === 'clavichord' ? 5 : 1)) * RATE));
  notes.forEach((note, k) => {
    const reed = reedTracks.has(note.track);
    if (!reed && string === 'clavichord') {
      addClavichordNote(mix, note, excitation, excitationOffset(k, 2000, excitation.length), layers);
      return;
    }
    const need = reed ? Math.round((note.end - note.start + 0.1) * RATE) : Math.round(RATE / noteFrequency(note.pitch)) + 1;
    const offset = excitationOffset(k, Math.min(need, excitation.length - 1), excitation.length);
    const voice = reed ? reedVoice(note, excitation, offset, reedOutput) : stringVoice(note, excitation, offset);
    const at = Math.round(note.start * RATE);
    for (let i = 0; i < voice.length && at + i < mix.length; i += 1) mix[at + i] += voice[i];
  });
  return Array.from(mix);
}

function main(argv: string[]): number {
  const [file, ...rest] = argv;
  const value = (key: string, fallback: string) => {
    const i = rest.indexOf(key);
    return i < 0 ? fallback : (rest[i + 1] ?? fallback);
  };
  const out = value('--out', '');
  if (!file || !out) {
    console.error('usage: node scripts/waveguide-render.ts <file.mid> --out <file.wav> [--reed-tracks 1,2] [--secs <limit>]');
    return 2;
  }
  const midi = parseMidi(new Uint8Array(fs.readFileSync(file)));
  const limit = Number(value('--secs', 'Infinity'));
  const timed = shapeTiming(midi, {
    downbeatDelay: Number(value('--downbeat-delay', '0')),
    releaseJitter: Number(value('--release-jitter', '0')),
    seed: 1,
  });
  const notes = timed.filter((n) => n.start < limit).map((n) => ({ ...n, end: Math.min(n.end, limit) }));
  const reedTracks = new Set(value('--reed-tracks', '').split(',').filter(Boolean).map(Number));
  const gasSize = Number(value('--gas-size', '64'));
  const kind = value('--excitation', 'gas');
  const excitation =
    kind === 'noise'
      ? noiseExcitation(EXCITATION_SECS * RATE)
      : kind === 'gas-without-torus-tone'
        ? withoutPeriodicPart(gasExcitation(EXCITATION_SECS * RATE, gasSize), gasSize)
        : gasExcitation(EXCITATION_SECS * RATE, gasSize);
  const string = value('--string', 'karplus') === 'clavichord' ? 'clavichord' : 'karplus';
  const named = value('--layers', 'attack,soundbox,knock').split(',');
  const layers = { attack: named.includes('attack'), soundbox: named.includes('soundbox'), knock: named.includes('knock') };
  const reedOutput = value('--reed-output', 'bore') === 'bell' ? 'bell' : 'bore';
  const dry = render(notes, reedTracks, excitation, string, layers, reedOutput);
  const hall = rest.includes('--hall');
  const t60Dc = Number(value('--hall-t60', String(HALL_DEFAULTS.t60Dc)));
  fs.writeFileSync(out, wav(hall ? inHall(dry, { t60Dc }) : dry));
  console.log(`${notes.length} notes, ${midi.trackNames.length} tracks, reed tracks [${[...reedTracks].join(',')}] -> ${out}`);
  return 0;
}

if (process.argv[1]?.endsWith('waveguide-render.ts')) {
  process.exitCode = main(process.argv.slice(2));
}
