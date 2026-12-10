/**
 * One MIDI fragment rendered on four excitations, to hear what the gas adds and what its torus tone
 * adds (Golova via Mike, team chat 205-207): pseudo-random noise, the gas of a 64x64 lattice, that gas
 * without its torus tone (withoutPeriodicPart, processing), and the gas of a 256x256 lattice. The same
 * notes, timing and instruments in all four, every excitation at zero mean and unit variance, and the
 * four WAVs written at one shared scale, so their loudness can be compared too.
 *
 *   node scripts/excitation-compare.ts <file.mid> --out-dir <dir> [--reed-tracks 1] [--secs 40]
 *        [--note <start seconds>,<midi pitch>]
 *
 * Prints, per excitation: the share of its variance that repeats at the torus size, the RMS of the
 * render, and, for the long note named by --note, the level of the note's fundamental, the level of the
 * torus line nearest to it (a multiple of rate / size; rate / 64 for the noise), and the beat depth
 * 2b / (a + b) that those two levels give: how far the sum of the two tones falls on every beat, as a
 * share of its maximum. Measured inside one note: every note takes its excitation from its own place in
 * the gas, so across notes the torus line has no common phase and a whole-file spectrum hides it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { noteFrequency, parseMidi } from './midi.ts';
import { RATE, gasExcitation, noiseExcitation, periodicShare, wav, withoutPeriodicPart } from './waveguide-probe.ts';
import { render } from './waveguide-render.ts';

const EXCITATION_SECS = 10;

/** Amplitude of frequency f in x[from, to), by one DFT bin over a Hann window. */
function amplitude(x: ArrayLike<number>, f: number, from: number, to: number): number {
  let re = 0;
  let im = 0;
  let w = 0;
  for (let i = from; i < to; i += 1) {
    const hann = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i - from)) / (to - from));
    re += hann * x[i] * Math.cos((2 * Math.PI * f * i) / RATE);
    im += hann * x[i] * Math.sin((2 * Math.PI * f * i) / RATE);
    w += hann;
  }
  return (2 * Math.hypot(re, im)) / w;
}

const db = (a: number) => 20 * Math.log10(Math.max(a, 1e-12));

function main(argv: string[]): number {
  const [file, ...rest] = argv;
  const value = (key: string, fallback: string) => {
    const i = rest.indexOf(key);
    return i < 0 ? fallback : (rest[i + 1] ?? fallback);
  };
  const dir = value('--out-dir', '');
  if (!file || !dir) {
    console.error('usage: node scripts/excitation-compare.ts <file.mid> --out-dir <dir> [--reed-tracks 1] [--secs 40] [--note 30,78]');
    return 2;
  }
  const limit = Number(value('--secs', '40'));
  const midi = parseMidi(new Uint8Array(fs.readFileSync(file)));
  const notes = midi.notes.filter((n) => n.start < limit).map((n) => ({ ...n, end: Math.min(n.end, limit) }));
  const reedTracks = new Set(value('--reed-tracks', '1').split(',').filter(Boolean).map(Number));
  const [noteStart, notePitch] = value('--note', '30,78').split(',').map(Number);
  const long = notes.find((n) => n.pitch === notePitch && Math.abs(n.start - noteStart) < 0.05);

  const n = EXCITATION_SECS * RATE;
  const gas64 = gasExcitation(n, 64);
  const cases: { name: string; size: number; excitation: number[] }[] = [
    { name: '1-noise', size: 64, excitation: noiseExcitation(n) },
    { name: '2-gas64', size: 64, excitation: gas64 },
    { name: '3-gas64-without-torus-tone', size: 64, excitation: withoutPeriodicPart(gas64, 64) },
    { name: '4-gas256', size: 256, excitation: gasExcitation(n, 256) },
  ];
  const mixes = cases.map((c) => render(notes, reedTracks, c.excitation));
  let peak = 0;
  for (const m of mixes) for (const v of m) peak = Math.max(peak, Math.abs(v));
  fs.mkdirSync(dir, { recursive: true });
  cases.forEach((c, k) => {
    const mix = mixes[k];
    fs.writeFileSync(path.join(dir, `${c.name}.wav`), wav(mix, peak));
    const scaled = mix.map((v) => (0.9 * v) / peak);
    const rms = Math.sqrt(scaled.reduce((a, v) => a + v * v, 0) / scaled.length);
    let line = '';
    if (long) {
      const f = noteFrequency(long.pitch);
      const step = RATE / c.size;
      const torus = Math.round(f / step) * step;
      const from = Math.round((long.start + 0.5) * RATE);
      const to = Math.round((long.end - 0.2) * RATE);
      const a = amplitude(scaled, f, from, to);
      const b = amplitude(scaled, torus, from, to);
      line = `; note ${f.toFixed(2)} Hz ${db(a).toFixed(1)} dBFS, torus line ${torus.toFixed(2)} Hz ${db(b).toFixed(1)} dBFS (${(db(a) - db(b)).toFixed(1)} dB under), beat depth ${((200 * b) / (a + b)).toFixed(0)}%`;
    }
    console.log(
      `${c.name}: periodic share at ${c.size} ${(100 * periodicShare(c.excitation, c.size)).toFixed(1)}%, render RMS ${db(rms).toFixed(1)} dBFS${line}`,
    );
  });
  return 0;
}

if (process.argv[1]?.endsWith('excitation-compare.ts')) {
  process.exitCode = main(process.argv.slice(2));
}
