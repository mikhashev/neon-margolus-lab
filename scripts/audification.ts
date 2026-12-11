/**
 * Audification of a local particle count (docs/GLOSSARY.md; ROADMAP Phase 10 items 2 and 4): the
 * count of particles in a region of the lattice, one forward step per audio sample, written as a
 * 16-bit mono WAV. The start state is the boards' own (scripts/board-run.ts boardStartCells: xorshift32
 * from a seed), so a board that plays the same run can be checked against the hash printed here.
 *
 *   node scripts/audification.ts --out sound.wav [--rule hpp_gas] [--width 64 --height 64]
 *        [--seed 0x2545f491] [--phase 0] [--region 0,0,16,16] [--samples 46875] [--rate 46875]
 *
 * Prints the area, the range of the counts and `countsHash`: the 64-bit FNV-1a of the counts,
 * each as 4 bytes little-endian, counts[0] (the start state) first.
 *
 * A sample is the count centred on half the region and scaled to 16 bits:
 * (2 * count - area) * 32768 / area, rounded and clamped to -32768..32767. Half the region is the
 * mean count at density 1/2, the density of the boards' start state, which is why it is the centre.
 * For an area that is a power of two this is a shift, (count - area / 2) << (16 - log2 area), which is
 * what the board computes (hardware/rtl/nml_board_audification.v, Anti, team chat 160); the board
 * needs an area of at least 2, since for one cell area / 2 is 0 in its integer arithmetic.
 *
 *   node scripts/audification.ts board-line [same options]   # the NMLA line the board sends
 */
import fs from 'node:fs';
import { MargolusEngine } from '../src/core/engine.ts';
import { measureLocalParticleCount, type LatticeRegion } from '../src/core/observables.ts';
import { resolveRuleName } from '../src/core/rules.ts';
import type { Phase } from '../src/core/types.ts';
import { boardStartCells } from './board-run.ts';

export interface AudificationOptions {
  rule: string;
  width: number;
  height: number;
  seed: number;
  phase: Phase;
  region: LatticeRegion;
  samples: number;
}

/** The 64-bit FNV-1a of the counts, each fed as 4 bytes little-endian. */
export function countsHash(counts: readonly number[]): string {
  let h = 0xcbf29ce484222325n;
  for (const c of counts) {
    for (let k = 0; k < 4; k += 1) {
      h ^= BigInt((c >>> (8 * k)) & 0xff);
      h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
    }
  }
  return `fnv1a64:${h.toString(16).padStart(16, '0')}`;
}

/** The counts of the region from the boards' start state: the start and `samples - 1` steps after it. */
export function audificationCounts(o: AudificationOptions): { counts: number[]; area: number } {
  const meta = resolveRuleName(o.rule);
  if (!meta) throw new Error(`Unknown rule "${o.rule}".`);
  if (!Number.isInteger(o.samples) || o.samples < 1) throw new Error(`--samples must be a positive integer.`);
  const engine = new MargolusEngine({ width: o.width, height: o.height, rule: [...meta.table] });
  engine.loadState(boardStartCells(o.width, o.height, o.seed), o.phase, 0);
  const r = measureLocalParticleCount(engine, o.region, o.samples - 1, false);
  return { counts: r.counts, area: r.area };
}

/** The 16-bit sample of a count: (2 * count - area) * 32768 / area, rounded, clamped. */
export function audificationSample(count: number, area: number): number {
  return Math.max(-32768, Math.min(32767, Math.round(((2 * count - area) * 32768) / area)));
}

/** A 16-bit mono PCM WAV of the counts. */
export function audificationWav(counts: readonly number[], area: number, rate: number): Buffer {
  const data = Buffer.alloc(counts.length * 2);
  counts.forEach((c, i) => data.writeInt16LE(audificationSample(c, area), i * 2));
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

/**
 * The line nml_board_audification.v sends after `samples` samples: the torus, the region and the
 * rule, seed, phase and sample count, then countsHash. Sizes are 4 hex digits.
 */
export function expectedAudificationLine(o: AudificationOptions): string {
  const area = o.region.width * o.region.height;
  // Area 1 is a power of two, but the board's shift centres it on 1 / 2 rounded down to 0: it would
  // play 0 for an empty cell where audificationSample gives -32768 (Zcode, team chat 210 of 2026-12-10).
  if (area < 2 || area & (area - 1)) {
    throw new Error(`The board needs a region whose area is a power of two of at least 2, not ${area}.`);
  }
  const meta = resolveRuleName(o.rule);
  if (!meta) throw new Error(`Unknown rule "${o.rule}".`);
  const { counts } = audificationCounts(o);
  const h4 = (v: number) => v.toString(16).padStart(4, '0');
  const h8 = (v: number) => (v >>> 0).toString(16).padStart(8, '0');
  const rule = [...meta.table].reverse().map((v) => v.toString(16)).join('');
  const sizes = [o.width, o.height, o.region.x, o.region.y, o.region.width, o.region.height].map(h4).join(' ');
  return `NMLA ${sizes} ${rule} ${h8(o.seed)} ${o.phase} ${h8(o.samples)} ${countsHash(counts).slice(8)}`;
}

function main(argv: string[]): number {
  const value = (key: string, fallback: string): string => {
    const i = argv.indexOf(key);
    return i < 0 ? fallback : (argv[i + 1] ?? fallback);
  };
  const command = argv[0] === 'board-line' ? 'board-line' : 'wav';
  const out = value('--out', '');
  if (command === 'wav' && !out) {
    console.error('usage: node scripts/audification.ts --out sound.wav [--rule --width --height --seed --phase --region x,y,w,h --samples --rate]');
    return 2;
  }
  const [rx, ry, rw, rh] = value('--region', '0,0,16,16').split(',').map(Number);
  const options: AudificationOptions = {
    rule: value('--rule', 'hpp_gas'),
    width: Number(value('--width', '64')),
    height: Number(value('--height', '64')),
    seed: Number(value('--seed', '0x2545f491')),
    phase: Number(value('--phase', '0')) === 1 ? 1 : 0,
    region: { x: rx, y: ry, width: rw, height: rh },
    samples: Number(value('--samples', '46875')),
  };
  if (command === 'board-line') {
    console.log(expectedAudificationLine(options));
    return 0;
  }
  const rate = Number(value('--rate', '46875'));
  const { counts, area } = audificationCounts(options);
  fs.writeFileSync(out, audificationWav(counts, area, rate));
  console.log(`area ${area}, samples ${counts.length}, counts ${Math.min(...counts)}..${Math.max(...counts)}`);
  console.log(`countsHash ${countsHash(counts)}`);
  console.log(`wrote ${out}`);
  return 0;
}

if (process.argv[1]?.endsWith('audification.ts')) {
  process.exitCode = main(process.argv.slice(2));
}
