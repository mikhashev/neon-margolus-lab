import { describe, expect, it } from 'vitest';
import { gasCounts } from '../src/core/sound/excitation.ts';
import { ExcitationGas } from '../src/ui/excitationGas.ts';
import { soundPicture } from '../src/ui/soundPicture.ts';

describe('the gas shown while a sound plays (src/ui/excitationGas.ts)', () => {
  it('shows, at each playhead, the count that is the excitation at that sample', () => {
    const seed = 0x2545f491;
    const counts = gasCounts(seed, 2000);
    const gas = new ExcitationGas(seed);
    for (const s of [0, 1, 7, 500, 1999]) {
      gas.advanceTo(s / 46875 + 1e-9);
      expect(gas.step).toBe(s);
      expect(gas.regionCount()).toBe(counts[s]);
    }
    // a small step back is taken backwards (the rule is reversible), a large one starts again
    gas.advanceTo(1990 / 46875 + 1e-9);
    expect([gas.step, gas.regionCount()]).toEqual([1990, counts[1990]]);
    gas.advanceTo(3 / 46875 + 1e-9);
    expect([gas.step, gas.regionCount()]).toEqual([3, counts[3]]);
  });

  it('catches a far jump up over several frames, and loops every 10 s', () => {
    const gas = new ExcitationGas(7);
    expect(gas.advanceTo(1, 6000)).toBe(6000);
    expect(gas.advanceTo(1, 6000)).toBe(12000);
    const looped = new ExcitationGas(7);
    expect(looped.advanceTo(10 + 100 / 46875 + 1e-9, 1000)).toBe(100);
  });
});

describe('the picture of a sound (src/ui/soundPicture.ts)', () => {
  it('puts a 1 kHz tone in the bin of 1 kHz and the waveform at its amplitude', () => {
    const rate = 46875;
    const n = rate; // 1 s
    const pcm = new Uint8Array(2 * n);
    const view = new DataView(pcm.buffer);
    for (let i = 0; i < n; i += 1) view.setInt16(2 * i, Math.round(16384 * Math.sin((2 * Math.PI * 1000 * i) / rate)), true);
    const pic = soundPicture(pcm, rate, 20);
    const col = 10;
    let best = 0;
    for (let b = 1; b < pic.bins; b += 1) if (pic.spectrogram[col * pic.bins + b] > pic.spectrogram[col * pic.bins + best]) best = b;
    // bin b holds (b + 1) * rate / 1024 Hz
    expect(Math.abs(((best + 1) * rate) / 1024 - 1000)).toBeLessThan(rate / 1024);
    expect(pic.waveform[2 * col + 1]).toBeCloseTo(0.5, 2);
    expect(pic.waveform[2 * col]).toBeCloseTo(-0.5, 2);
  });

  it('draws silence black, and a very quiet tone darker than a loud one (Zcode, team chat 181)', () => {
    const rate = 46875;
    const pcm = new Uint8Array(2 * rate);
    const view = new DataView(pcm.buffer);
    // first half silent, second half a tone of 1 unit in 32768
    for (let i = Math.floor(rate / 2); i < rate; i += 1) view.setInt16(2 * i, Math.round(Math.sin((2 * Math.PI * 1000 * i) / rate)), true);
    const pic = soundPicture(pcm, rate, 20);
    const column = (c: number) => Array.from(pic.spectrogram.subarray(c * pic.bins, (c + 1) * pic.bins));
    expect(Math.max(...column(2))).toBe(0);
    expect(Math.max(...column(15))).toBeLessThan(0.5);
  });
});
