import { describe, expect, it } from 'vitest';
import { renderNotes } from '../src/core/sound/render.ts';
import { LISTENING_RMS_DB, listeningVolume, pcmRmsDb } from '../src/ui/soundLevel.ts';

function pcm16(values: number[]): Uint8Array {
  const out = new Uint8Array(values.length * 2);
  const view = new DataView(out.buffer);
  values.forEach((v, i) => view.setInt16(2 * i, v, true));
  return out;
}

describe('one RMS level for listening (Mike, team chat 217)', () => {
  it('measures RMS in dB re full scale', () => {
    expect(pcmRmsDb(pcm16([16384, -16384, 16384, -16384]))).toBeCloseTo(-6.0206, 3);
    expect(pcmRmsDb(pcm16([0, 0, 0]))).toBe(-Infinity);
    expect(pcmRmsDb(new Uint8Array(0))).toBe(-Infinity);
  });

  it('turns a louder sound down to the level and never turns a quieter one up', () => {
    expect(listeningVolume(-20)).toBeCloseTo(10 ** (-10 / 20), 12);
    expect(listeningVolume(LISTENING_RMS_DB)).toBe(1);
    expect(listeningVolume(-40)).toBe(1);
    expect(listeningVolume(-Infinity)).toBe(1);
  });

  it("brings Golova's two renders of one phrase to the same level, the gas one being 5.2 dB louder", () => {
    // team chat 215: 16 notes, seed 0x2545f491; pcmSha256 1d6c2030... (gas) and 1739f08f... (noise)
    const notes = Array.from({ length: 16 }, (_, i) => ({
      pitch: [48, 55, 60, 64, 67, 64, 60, 55, 50, 57, 62, 65, 69, 65, 62, 57][i],
      velocity: [80, 90, 100][i % 3],
      start: i * 0.4,
      end: i * 0.4 + 0.7,
    }));
    const gas = renderNotes({ instrument: 'clavichord', excitation: 'gas', seed: 0x2545f491, notes });
    const noise = renderNotes({ instrument: 'clavichord', excitation: 'noise', seed: 0x2545f491, notes });
    expect(gas.pcmSha256.startsWith('1d6c20306f3936ae')).toBe(true);
    expect(noise.pcmSha256.startsWith('1739f08ff278e04e')).toBe(true);
    const gasDb = pcmRmsDb(gas.pcm);
    const noiseDb = pcmRmsDb(noise.pcm);
    expect(gasDb - noiseDb).toBeCloseTo(5.19, 1);
    const heard = (db: number) => db + 20 * Math.log10(listeningVolume(db));
    expect(heard(gasDb)).toBeCloseTo(LISTENING_RMS_DB, 9);
    expect(heard(noiseDb)).toBeCloseTo(LISTENING_RMS_DB, 9);
  });
});
