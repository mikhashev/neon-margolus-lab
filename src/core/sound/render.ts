/**
 * The render of ADR-005 (D1, D3.4, D4): notes on the clavichord, excited
 * by the gas or by noise from a seed, to canonical PCM and its SHA-256. The same function runs in the
 * browser's Web Worker and in the verifier, so a submitted sound can be rendered again byte for byte.
 */
import { addClavichordNote, type SoundNote } from './clavichord.ts';
import { EXCITATION_SAMPLES, GAS_SIZE, RATE, excitation, periodicShare, type ExcitationKind } from './excitation.ts';
import { sha256Hex } from './sha256.ts';

/** Changes whenever a change to this module changes the output bytes (ADR-005 D3.5). */
export const SOUND_VERSION = '1';
/**
 * Limits of a render in the browser and through `renderNotes`: a whole Bach piece from a MIDI file
 * (Mike, team chat 140 and 144 of 2026-12-11; the amendment of ADR-005). A render's cost is the gas
 * (1.8 s, whatever the notes) plus about 4 ms of clavichord per second of each note (Zcode, team chat
 * 150): the two scores take 1.5 s and 3.0 s, while 2048 notes all held to 240 s would take half an hour.
 */
export const MAX_RENDER_NOTES = 2048;
export const MAX_RENDER_SECS = 240;
/** Limits of a sound attached to a catalogue record, `claimed.sound` (the same amendment). */
export const MAX_CLAIMED_SOUND_NOTES = 64;
export const MAX_CLAIMED_SOUND_SECS = 10;
/** `renderNotes` returns the PCM itself (`includePcm`) only for notes that end by then: 15 s are 1.4 MB. */
export const MAX_INCLUDED_PCM_SECS = 10;
/** The sound rings this long after the last note ends (the soundbox response). */
export const TAIL_SECS = 5;
/** Full scale of the canonical PCM: a sample x becomes round(x * PCM_SCALE) (ADR-005 D3.4). */
export const PCM_SCALE = 8192;
/** A render stops above this |x| before scaling: a sign of a runaway loop, not a loud note (ADR-005 D4). */
export const RUNAWAY_BOUND = 1e6;

export type SoundInstrument = 'clavichord';

export interface RenderNotesInput {
  instrument: SoundInstrument;
  excitation: ExcitationKind;
  seed: number;
  notes: readonly SoundNote[];
}

export interface RenderNotesResult {
  soundVersion: string;
  pcmSha256: string;
  sampleCount: number;
  clippedCount: number;
  /** the periodic part of the excitation over the torus period, the torus tone's share (gas only) */
  periodicShare: number | null;
  /** 16-bit signed little-endian mono PCM at RATE */
  pcm: Uint8Array;
}

/** A refusal with a code and no PCM (ADR-005 D4). */
export class SoundError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(`${code}: ${message}`);
    this.code = code;
    this.name = 'SoundError';
  }
}

export interface SoundLimits {
  notes: number;
  secs: number;
}

export const RENDER_LIMITS: SoundLimits = { notes: MAX_RENDER_NOTES, secs: MAX_RENDER_SECS };
export const CLAIMED_SOUND_LIMITS: SoundLimits = { notes: MAX_CLAIMED_SOUND_NOTES, secs: MAX_CLAIMED_SOUND_SECS };

/** The input checks of ADR-005 D4 under the given limits; returns the notes in canonical order. */
export function checkRenderInput(input: RenderNotesInput, limits: SoundLimits = RENDER_LIMITS): SoundNote[] {
  if (input.instrument !== 'clavichord') throw new SoundError('E_SOUND_INSTRUMENT', 'the only instrument is "clavichord".');
  if (input.excitation !== 'gas' && input.excitation !== 'noise') {
    throw new SoundError('E_SOUND_EXCITATION', 'the excitation must be "gas" or "noise".');
  }
  if (!Number.isInteger(input.seed) || input.seed < 0 || input.seed > 0xffffffff) {
    throw new SoundError('E_SOUND_SEED', 'the seed must be an integer 0 to 4294967295.');
  }
  if (input.seed === 0) throw new SoundError('E_SOUND_SEED', 'seed 0 makes xorshift32 stand still; use another.');
  if (!Array.isArray(input.notes) || input.notes.length < 1 || input.notes.length > limits.notes) {
    throw new SoundError('E_SOUND_NOTES', `between 1 and ${limits.notes} notes.`);
  }
  for (const [i, n] of input.notes.entries()) {
    const bad = (why: string) => new SoundError('E_SOUND_NOTE', `note ${i}: ${why}.`);
    if (!Number.isInteger(n.pitch) || n.pitch < 0 || n.pitch > 127) throw bad('pitch must be an integer 0-127');
    if (!Number.isInteger(n.velocity) || n.velocity < 1 || n.velocity > 127) throw bad('velocity must be an integer 1-127');
    if (!Number.isFinite(n.start) || !Number.isFinite(n.end)) throw bad('start and end must be finite');
    if (!(n.start >= 0 && n.start < n.end && n.end <= limits.secs)) {
      throw bad(`need 0 <= start < end <= ${limits.secs} s`);
    }
  }
  return input.notes
    .map((n) => ({ pitch: n.pitch, velocity: n.velocity, start: n.start, end: n.end }))
    .sort((a, b) => a.start - b.start || a.end - b.end || a.pitch - b.pitch || a.velocity - b.velocity);
}

/** Where note k takes its excitation: spread by a large odd stride (scripts/waveguide-render.ts). */
export function excitationOffset(k: number, need: number, length: number): number {
  return (k * 104_729) % Math.max(1, length - need);
}

/** The float mix before PCM: the notes in canonical order on the instrument, each with its own offset. */
export function renderMix(notes: readonly SoundNote[], exc: ArrayLike<number>): Float64Array {
  const end = notes.reduce((a, n) => Math.max(a, n.end), 0);
  const mix = new Float64Array(Math.round((end + TAIL_SECS) * RATE));
  notes.forEach((note, k) => addClavichordNote(mix, note, exc, excitationOffset(k, 2000, exc.length)));
  return mix;
}

/** Canonical PCM of a mix (ADR-005 D3.4); refuses NaN, infinity and runaway values. */
export function canonicalPcm(mix: Float64Array): { pcm: Uint8Array; clippedCount: number } {
  const pcm = new Uint8Array(mix.length * 2);
  const view = new DataView(pcm.buffer);
  let clippedCount = 0;
  for (let i = 0; i < mix.length; i += 1) {
    const x = mix[i];
    if (!Number.isFinite(x) || Math.abs(x) > RUNAWAY_BOUND) {
      throw new SoundError('E_SOUND_RUNAWAY', `sample ${i} is ${String(x)}; the render stopped.`);
    }
    const scaled = x * PCM_SCALE;
    if (scaled > 32767 || scaled < -32768) clippedCount += 1; // what the clamp changes (Anti, team chat 85)
    view.setInt16(i * 2, Math.max(-32768, Math.min(32767, Math.round(scaled))), true);
  }
  return { pcm, clippedCount };
}

export type SoundRenderer = (input: RenderNotesInput, limits?: SoundLimits) => RenderNotesResult;

/**
 * Each released renderer by its `soundVersion`: the verifier replays a record with the renderer of
 * the record's own version (ADR-005, decision 3). A change to the output bytes adds a version and
 * keeps the old renderer here, frozen, rather than changing it.
 */
export function soundRenderer(soundVersion: string): SoundRenderer | undefined {
  return soundVersion === SOUND_VERSION ? renderNotes : undefined;
}

export function renderNotes(input: RenderNotesInput, limits: SoundLimits = RENDER_LIMITS): RenderNotesResult {
  const notes = checkRenderInput(input, limits);
  const exc = excitation(input.excitation, input.seed);
  if (exc.length !== EXCITATION_SAMPLES) throw new SoundError('E_SOUND_EXCITATION', 'wrong excitation length.');
  const { pcm, clippedCount } = canonicalPcm(renderMix(notes, exc));
  return {
    soundVersion: SOUND_VERSION,
    pcmSha256: sha256Hex(pcm),
    sampleCount: pcm.length / 2,
    clippedCount,
    periodicShare: input.excitation === 'gas' ? periodicShare(exc, GAS_SIZE) : null,
    pcm,
  };
}
