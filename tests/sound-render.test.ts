import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { audificationCounts } from '../scripts/audification.ts';
import { gasExcitation as scriptGas } from '../scripts/waveguide-probe.ts';
import { render as scriptRender } from '../scripts/waveguide-render.ts';
import { gasCounts, gasExcitation, noiseExcitation, standardise } from '../src/core/sound/excitation.ts';
import { parseMidi } from '../src/core/sound/midi.ts';
import {
  CLAIMED_SOUND_LIMITS,
  MAX_RENDER_NOTES,
  PCM_SCALE,
  SOUND_VERSION,
  SoundError,
  canonicalPcm,
  checkRenderInput,
  renderMix,
  renderNotes,
  type RenderNotesInput,
} from '../src/core/sound/render.ts';
import { sha256Hex } from '../src/core/sound/sha256.ts';
import { pcmToWav } from '../src/ui/pcmWav.ts';

const NOTES = [
  { pitch: 64, velocity: 90, start: 0.5, end: 1 },
  { pitch: 60, velocity: 100, start: 0, end: 0.5 },
  { pitch: 67, velocity: 80, start: 1, end: 1.6 },
];
const GAS: RenderNotesInput = { instrument: 'clavichord', excitation: 'gas', seed: 0x2545f491, notes: NOTES };

describe('src/core/sound/sha256.ts', () => {
  it('gives the FIPS 180-4 digests and agrees with node:crypto on every padding length', () => {
    expect(sha256Hex(new Uint8Array())).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex(new TextEncoder().encode('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    for (const n of [1, 55, 56, 63, 64, 65, 119, 1000, 70000]) {
      const bytes = new Uint8Array(n).map((_, i) => (i * 131 + 7) & 0xff);
      expect(sha256Hex(bytes), `length ${n}`).toBe(createHash('sha256').update(bytes).digest('hex'));
    }
  });
});

describe('src/ui/pcmWav.ts', () => {
  it('wraps the PCM bytes unchanged in a 16-bit mono WAV header at the given rate', () => {
    const pcm = new Uint8Array([1, 2, 3, 4, 250, 255]);
    const wav = pcmToWav(pcm, 46875);
    const view = new DataView(wav.buffer);
    expect(new TextDecoder().decode(wav.slice(0, 4))).toBe('RIFF');
    expect(new TextDecoder().decode(wav.slice(8, 16))).toBe('WAVEfmt ');
    expect(view.getUint32(4, true)).toBe(36 + pcm.length);
    expect([view.getUint16(20, true), view.getUint16(22, true), view.getUint32(24, true), view.getUint32(28, true)]).toEqual([1, 1, 46875, 93750]);
    expect([view.getUint16(32, true), view.getUint16(34, true), view.getUint32(40, true)]).toEqual([2, 16, 6]);
    expect(Array.from(wav.slice(44))).toEqual(Array.from(pcm));
  });
});

describe('src/core/sound/excitation.ts', () => {
  it('draws the same gas counts as scripts/audification.ts, the boards’ stream', () => {
    const want = audificationCounts({
      rule: 'hpp_gas', width: 64, height: 64, seed: 0x2545f491, phase: 0,
      region: { x: 0, y: 0, width: 16, height: 16 }, samples: 20000,
    }).counts;
    expect(Array.from(gasCounts(0x2545f491, 20000))).toEqual(want);
  });

  it('refuses a constant series instead of dividing by a zero deviation', () => {
    expect(() => standardise([3, 3, 3])).toThrow(/E_EXCITATION_CONSTANT/);
    expect(() => noiseExcitation(0, 100)).toThrow(/E_EXCITATION_CONSTANT/);
  });
});

describe('src/core/sound/render.ts (ADR-005 D3, D4)', () => {
  it('renders the fixed input to the pinned PCM hash, the same on every run (soundVersion 1)', () => {
    expect(SOUND_VERSION).toBe('1');
    const a = renderNotes(GAS);
    expect(a.pcmSha256).toBe('b49795aae9317a86724357a81c487bf4e6f13b246d3d1eb65e89a38ec2e60675');
    expect(a.sampleCount).toBe(309375); // (1.6 s + 5 s) at 46,875
    expect(a.clippedCount).toBe(0);
    expect(a.periodicShare).toBeCloseTo(0.3, 3);
    expect(sha256Hex(a.pcm)).toBe(a.pcmSha256);
    const noise = renderNotes({ ...GAS, excitation: 'noise', seed: 7 });
    expect(noise.pcmSha256).toBe('9fa2c47487e4281d59b4b7dbfeeb553629a14032610f64b81260e8094d094cfc');
    expect(noise.periodicShare).toBeNull();
  }, 60_000);

  it('does not depend on the order the notes are given in', () => {
    const shuffled = checkRenderInput({ ...GAS, notes: [NOTES[2], NOTES[0], NOTES[1]] });
    expect(shuffled).toEqual(checkRenderInput(GAS));
  });

  it('matches the script chain it replaces to within rounding (ADR-005 D3.6)', () => {
    // The scripts call Math.exp, Math.cos and ** where the module uses its own functions and literals.
    const notes = checkRenderInput(GAS);
    const mine = renderMix(notes, gasExcitation(GAS.seed));
    const theirs = scriptRender(notes.map((n) => ({ ...n, track: 0, channel: 0 })), new Set(), scriptGas(468750, 64), 'clavichord');
    expect(mine.length).toBe(theirs.length);
    let num = 0;
    let den = 0;
    for (let i = 0; i < mine.length; i += 1) {
      num += (mine[i] - theirs[i]) * (mine[i] - theirs[i]);
      den += theirs[i] * theirs[i];
    }
    expect(Math.sqrt(num / den)).toBeLessThan(1e-12);
  }, 60_000);

  it('writes canonical PCM: round(x * 8192) clamped, clipped samples counted, runaway refused', () => {
    const { pcm, clippedCount } = canonicalPcm(new Float64Array([0, 1 / PCM_SCALE, -0.5 / PCM_SCALE, 3.99, 4.5, -5, -4]));
    const view = new DataView(pcm.buffer);
    expect([0, 1, 2, 3, 4, 5, 6].map((i) => view.getInt16(i * 2, true))).toEqual([0, 1, 0, 32686, 32767, -32768, -32768]);
    expect(clippedCount).toBe(2);
    expect(() => canonicalPcm(new Float64Array([0, Number.NaN]))).toThrow(/E_SOUND_RUNAWAY/);
    expect(() => canonicalPcm(new Float64Array([2e6]))).toThrow(/E_SOUND_RUNAWAY/);
  });

  it('refuses bad input with a code and renders nothing', () => {
    const refuse = (patch: Partial<RenderNotesInput>, code: string) => {
      try {
        checkRenderInput({ ...GAS, ...patch } as RenderNotesInput);
        throw new Error('accepted');
      } catch (e) {
        expect(e instanceof SoundError ? e.code : String(e)).toBe(code);
      }
    };
    refuse({ instrument: 'piano' as 'clavichord' }, 'E_SOUND_INSTRUMENT');
    refuse({ excitation: 'pink' as 'gas' }, 'E_SOUND_EXCITATION');
    refuse({ seed: 0 }, 'E_SOUND_SEED');
    refuse({ seed: 1.5 }, 'E_SOUND_SEED');
    refuse({ notes: [] }, 'E_SOUND_NOTES');
    refuse({ notes: Array(MAX_RENDER_NOTES + 1).fill(NOTES[0]) }, 'E_SOUND_NOTES');
    refuse({ notes: [{ pitch: 128, velocity: 90, start: 0, end: 1 }] }, 'E_SOUND_NOTE');
    refuse({ notes: [{ pitch: 60, velocity: 0, start: 0, end: 1 }] }, 'E_SOUND_NOTE');
    refuse({ notes: [{ pitch: 60, velocity: 90, start: 1, end: 1 }] }, 'E_SOUND_NOTE');
    refuse({ notes: [{ pitch: 60, velocity: 90, start: 0, end: 240.5 }] }, 'E_SOUND_NOTE');
    refuse({ notes: [{ pitch: 60, velocity: 90, start: 0, end: Number.POSITIVE_INFINITY }] }, 'E_SOUND_NOTE');
  });

  it('keeps a catalogue sound within 64 notes and 10 s, and a render within 2048 notes and 240 s', () => {
    const notes = (n: number, end: number) => Array.from({ length: n }, () => ({ pitch: 60, velocity: 90, start: 0, end }));
    expect(checkRenderInput({ ...GAS, notes: notes(64, 10) }, CLAIMED_SOUND_LIMITS)).toHaveLength(64);
    expect(() => checkRenderInput({ ...GAS, notes: notes(65, 1) }, CLAIMED_SOUND_LIMITS)).toThrow(/E_SOUND_NOTES/);
    expect(() => checkRenderInput({ ...GAS, notes: notes(1, 10.5) }, CLAIMED_SOUND_LIMITS)).toThrow(/E_SOUND_NOTE/);
    expect(checkRenderInput({ ...GAS, notes: notes(MAX_RENDER_NOTES, 240) })).toHaveLength(MAX_RENDER_NOTES);
  });

  it('renders more than 8 notes past 10 s, and the first notes keep their excitation (soundVersion 1 unchanged)', () => {
    const long = Array.from({ length: 12 }, (_, i) => ({ pitch: 48 + i, velocity: 90, start: 1.2 * i, end: 1.2 * i + 0.9 }));
    const r = renderNotes({ instrument: 'clavichord', excitation: 'noise', seed: 7, notes: long });
    expect(r.sampleCount).toBe(Math.round((1.2 * 11 + 0.9 + 5) * 46875));
    expect(r.soundVersion).toBe('1');
  }, 30_000);
});

/** A one-track Standard MIDI File from raw track bytes; `declared` overrides the track length. */
function smf(track: number[], opts: { division?: number; declared?: number } = {}): Uint8Array {
  const division = opts.division ?? 480;
  const len = opts.declared ?? track.length;
  return new Uint8Array([
    0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, (division >> 8) & 0xff, division & 0xff,
    0x4d, 0x54, 0x72, 0x6b, (len >>> 24) & 0xff, (len >>> 16) & 0xff, (len >>> 8) & 0xff, len & 0xff,
    ...track,
  ]);
}

describe('src/core/sound/midi.ts on files a visitor may load (Anti and Zcode, team chat 149-150 of 2026-12-11)', () => {
  it('stops at the end of the file when a track claims to be longer, without growing memory', () => {
    const started = Date.now();
    const midi = parseMidi(smf([0x00, 0x90, 60, 100, 0x60, 0x80, 60, 0], { declared: 3_000_000 }));
    expect(midi.notes.map((n) => [n.pitch, n.start, n.end])).toEqual([[60, 0, 0.1]]);
    // an event cut off by the end of the file is refused, not read as zeros
    expect(() => parseMidi(smf([0x00, 0x90, 60], { declared: 3_000_000 }))).toThrow(/ends inside an event/);
    expect(Date.now() - started).toBeLessThan(200);
  });

  it('refuses a time division of 0 and a file shorter than a header', () => {
    expect(() => parseMidi(smf([0x00, 0xff, 0x2f, 0x00], { division: 0 }))).toThrow(/time division is 0/);
    expect(() => parseMidi(new Uint8Array([0x4d, 0x54, 0x68, 0x64]))).toThrow(/shorter than a header/);
  });

  it('keeps the first 256 characters of a very long track name', () => {
    const name = Array(300_000).fill(0x41);
    const len = [0x80 | ((name.length >> 14) & 0x7f), 0x80 | ((name.length >> 7) & 0x7f), name.length & 0x7f];
    const midi = parseMidi(smf([0x00, 0xff, 0x03, ...len, ...name, 0x00, 0xff, 0x2f, 0x00]));
    expect(midi.trackNames[0]).toHaveLength(256);
  });

  it('pairs two note-ons of one key in one tick in file order, whatever the engine, and counts unpaired ones', () => {
    // two note-ons of C4 at tick 0 (velocity 100, then 60), offs at 240 and 480, and an extra unpaired D4
    const midi = parseMidi(smf([0x00, 0x90, 60, 100, 0x00, 60, 60, 0x00, 62, 90, 0x81, 0x70, 0x80, 60, 0, 0x81, 0x70, 60, 0, 0x00, 0xff, 0x2f, 0x00]));
    expect(midi.notes.map((n) => [n.velocity, n.end])).toEqual([[100, 0.25], [60, 0.5]]);
    expect(midi.unpairedNotes).toBe(1);
  });
});

describe('src/core/sound/midi.ts', () => {
  it('reads both scores of docs/sound/scores into notes the render accepts', () => {
    for (const [file, count] of [['bach_wtk1_prelude1.mid', 549], ['bach_air_bwv1068_strings_own.mid', 973]] as const) {
      const midi = parseMidi(new Uint8Array(readFileSync(`docs/sound/scores/${file}`)));
      expect(midi.notes).toHaveLength(count);
      const notes = midi.notes.map((n) => ({ pitch: n.pitch, velocity: n.velocity, start: n.start, end: n.end }));
      expect(checkRenderInput({ ...GAS, notes })).toHaveLength(count);
    }
  });
});
