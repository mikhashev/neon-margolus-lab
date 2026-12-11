/**
 * The Standard MIDI File reader now lives in src/core/sound/midi.ts (ADR-005 D2); the scripts import
 * it from here, so their command lines are unchanged.
 */
export { parseMidi, type MidiFile, type MidiNote, type TimeSignature } from '../src/core/sound/midi.ts';

/** Frequency in hertz of a MIDI note number, equal temperament, A4 = 440 Hz. */
export function noteFrequency(pitch: number): number {
  return 440 * 2 ** ((pitch - 69) / 12);
}
