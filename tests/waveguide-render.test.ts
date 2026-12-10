import { describe, expect, it } from 'vitest';
import { noteFrequency, parseMidi } from '../scripts/midi.ts';
import { RATE, noiseExcitation } from '../scripts/waveguide-probe.ts';
import { excitationOffset, reedVoice, render, stringVoice } from '../scripts/waveguide-render.ts';

/** A format-0 file: tempo 120 bpm (then 60 bpm from tick 960), C4 for a quarter, E4 by running status. */
function smallMidi(): Uint8Array {
  const track = [
    0x00, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20, // tempo 500000 us per quarter
    0x00, 0xff, 0x03, 0x04, 0x74, 0x65, 0x73, 0x74, // track name "test"
    0x00, 0x90, 60, 100, // C4 on
    0x83, 0x60, 0x80, 60, 0, // after 480 ticks: C4 off
    0x00, 0x90, 64, 80, // E4 on
    0x83, 0x60, 64, 0, // running status: E4 velocity 0 = off, at tick 960
    0x00, 0xff, 0x51, 0x03, 0x0f, 0x42, 0x40, // tempo 1000000 at tick 960
    0x00, 0x90, 67, 90, // G4 on at 960
    0x83, 0x60, 0x80, 67, 0, // off at 1440: half a quarter... one quarter at 60 bpm = 1 s
    0x00, 0xff, 0x2f, 0x00,
  ];
  const header = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0x01, 0xe0];
  const len = track.length;
  return new Uint8Array([...header, 0x4d, 0x54, 0x72, 0x6b, (len >>> 24) & 255, (len >>> 16) & 255, (len >>> 8) & 255, len & 255, ...track]);
}

function lagOf(signal: ArrayLike<number>, from: number): number {
  const x = Array.from(signal).slice(from, from + 4096);
  let best = -Infinity;
  let lag = 0;
  for (let l = 20; l < 1200; l += 1) {
    let r = 0;
    for (let i = 0; i + l < x.length; i += 1) r += x[i] * x[i + l];
    if (r > best) {
      best = r;
      lag = l;
    }
  }
  return lag;
}

describe('scripts/midi.ts', () => {
  it('reads notes, running status, velocity-0 note-offs, tempo changes and the track name', () => {
    const midi = parseMidi(smallMidi());
    expect(midi.division).toBe(480);
    expect(midi.trackNames).toEqual(['test']);
    expect(midi.notes.map((n) => [n.pitch, n.velocity, n.start, n.end])).toEqual([
      [60, 100, 0, 0.5],
      [64, 80, 0.5, 1],
      [67, 90, 1, 2],
    ]);
  });

  it('refuses a file that is not MIDI', () => {
    expect(() => parseMidi(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]))).toThrow(/MThd/);
  });

  it('tunes A4 to 440 Hz and an octave to a factor of two', () => {
    expect(noteFrequency(69)).toBe(440);
    expect(noteFrequency(81) / noteFrequency(69)).toBeCloseTo(2, 12);
  });
});

describe('scripts/waveguide-render.ts', () => {
  const excitation = noiseExcitation(RATE * 4);

  it('sounds a string note at its pitch and damps it after the key is released', () => {
    const note = { track: 0, channel: 0, pitch: 57, velocity: 100, start: 0, end: 0.5 }; // A3, 220 Hz
    const v = stringVoice(note, excitation, 0);
    expect(Math.abs(RATE / lagOf(v, 2000) - 220)).toBeLessThan(2);
    const rms = (a: number, b: number) => Math.sqrt(Array.from(v.slice(a, b)).reduce((s, x) => s + x * x, 0) / (b - a));
    const held = Math.round(0.5 * RATE);
    expect(rms(held + 4000, held + 5000)).toBeLessThan(0.01 * rms(held - 1000, held));
  });

  it('sounds a reed note near its pitch', () => {
    const note = { track: 1, channel: 0, pitch: 57, velocity: 100, start: 0, end: 1 };
    const v = reedVoice(note, excitation, 0);
    expect(Math.abs(RATE / lagOf(v, 20000) - 220)).toBeLessThan(5);
  });

  it('gives every note its own place in the excitation', () => {
    const offsets = new Set(Array.from({ length: 500 }, (_, k) => excitationOffset(k, 300, RATE * 10)));
    expect(offsets.size).toBe(500);
  });

  it('mixes the notes of a file into one signal as long as the piece and a second', () => {
    const midi = parseMidi(smallMidi());
    const mix = render(midi.notes, new Set(), excitation);
    expect(mix.length).toBe(Math.round(3 * RATE));
    expect(mix.every(Number.isFinite)).toBe(true);
  });
});
