/**
 * A 30-second video of the torus tone for a short public post (Mike, team chat 227-229, 322): the
 * hpp_gas lattice the boards play, its local particle count as sound, the column totals that travel
 * round the torus and make the tone (docs/GLOSSARY.md: torus tone; ADR-003 item 2, proved in
 * lean-core/NeonCore/Torus.lean), and the same gas exciting the clavichord model. Layout (c) of team
 * chat 228: the flat lattice, with the torus as an inset.
 *
 *   node scripts/torus-tone-video.ts --out <dir> --prelude <file.wav> [--variant plain|explained|both]
 *
 * <file.wav> is a 16-bit mono render at 46,875 Hz, e.g. from scripts/waveguide-render.ts with
 * --string clavichord --gas-size 256; the score and the exact command are in docs/sound/scores/README.md. Writes <dir>/audio.wav, the caption files and
 * <dir>/torus-tone.mp4 (1080x1080, 30 fps, H.264 + AAC) through ffmpeg. Frames and audio are computed
 * from the boards' start state, so a re-run gives the same pictures and the same sound.
 *
 * What is shown, and how it is labelled on screen:
 *  0-6 s   the gas on a 64x64 torus (picture slowed down), sound: the count of the 16x16 window;
 *  6-12 s  the window and its count, the stream the boards play;
 *  12-18 s the column totals under the lattice, one step per frame, with one even column's total
 *          moving right and one odd column's total moving left, sound: the periodic part of the
 *          count (its fold over 64 steps, repeated), the tone at 46,875 / 64 = 732.4 Hz;
 *  18-30 s the clavichord render, then a closing card.
 * The script stops if a tracked column total ever differs from the value it started with: the
 * picture of the two streams is checked against the identity it shows, frame by frame.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { MargolusEngine } from '../src/core/engine.ts';
import { HPP_GAS_RULE } from '../src/core/rules.ts';
import { boardStartCells } from './board-run.ts';

const VW = 1080;
const VH = 1080;
const FPS = 30;
const SECS = 30;
const FRAMES = FPS * SECS;
const RATE = 46875;
const N = 64;
const WIN = 16;
const SEED = 0x2545f491;

const S1 = 0;
const S2 = 6;
const S3 = 12;
const S4 = 18;
const S5 = 26;

export type RGB = [number, number, number];
export const BG: RGB = [8, 10, 20];
export const ON: RGB = [90, 220, 255];
export const OFF: RGB = [16, 24, 46];
export const WINDOW: RGB = [255, 214, 64];
export const EVEN: RGB = [255, 150, 40];
export const ODD: RGB = [255, 80, 200];
export const DIM: RGB = [120, 132, 160];

export class Canvas {
  readonly px = new Uint8Array(VW * VH * 3);
  clear(c: RGB) {
    for (let i = 0; i < VW * VH; i += 1) {
      this.px[3 * i] = c[0];
      this.px[3 * i + 1] = c[1];
      this.px[3 * i + 2] = c[2];
    }
  }
  set(x: number, y: number, c: RGB) {
    if (x < 0 || y < 0 || x >= VW || y >= VH) return;
    const i = 3 * (y * VW + x);
    this.px[i] = c[0];
    this.px[i + 1] = c[1];
    this.px[i + 2] = c[2];
  }
  rect(x: number, y: number, w: number, h: number, c: RGB) {
    for (let yy = y; yy < y + h; yy += 1) for (let xx = x; xx < x + w; xx += 1) this.set(xx, yy, c);
  }
  frame(x: number, y: number, w: number, h: number, t: number, c: RGB) {
    this.rect(x, y, w, t, c);
    this.rect(x, y + h - t, w, t, c);
    this.rect(x, y, t, h, c);
    this.rect(x + w - t, y, t, h, c);
  }
}

// 5x7 digits for the window count.
const DIGITS: Record<string, string[]> = {
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
};
export function drawNumber(cv: Canvas, n: number, x: number, y: number, scale: number, c: RGB) {
  const s = String(n);
  for (let k = 0; k < s.length; k += 1) {
    const g = DIGITS[s[k]];
    for (let r = 0; r < 7; r += 1)
      for (let q = 0; q < 5; q += 1) if (g[r][q] === '1') cv.rect(x + k * 6 * scale + q * scale, y + r * scale, scale, scale, c);
  }
}

export function gasEngine(): MargolusEngine {
  const engine = new MargolusEngine({ width: N, height: N, rule: HPP_GAS_RULE });
  engine.loadState(boardStartCells(N, N, SEED), 0, 0);
  return engine;
}

function windowCount(cells: Uint8Array): number {
  let c = 0;
  for (let y = 0; y < WIN; y += 1) for (let x = 0; x < WIN; x += 1) c += cells[y * N + x];
  return c;
}

export function columnSums(cells: Uint8Array): number[] {
  const s = new Array<number>(N).fill(0);
  for (let y = 0; y < N; y += 1) for (let x = 0; x < N; x += 1) s[x] += cells[y * N + x];
  return s;
}

function readWav16Mono(file: string): Float64Array {
  const b = fs.readFileSync(file);
  let p = 12;
  let fmtOk = false;
  while (p + 8 <= b.length) {
    const id = b.toString('ascii', p, p + 4);
    const size = b.readUInt32LE(p + 4);
    if (id === 'fmt ') {
      const channels = b.readUInt16LE(p + 10);
      const rate = b.readUInt32LE(p + 12);
      const bits = b.readUInt16LE(p + 22);
      if (channels !== 1 || rate !== RATE || bits !== 16) throw new Error(`${file}: need 16-bit mono at ${RATE} Hz.`);
      fmtOk = true;
    }
    if (id === 'data') {
      if (!fmtOk) throw new Error(`${file}: data before fmt.`);
      const out = new Float64Array(size / 2);
      for (let i = 0; i < out.length; i += 1) out[i] = b.readInt16LE(p + 8 + 2 * i) / 32768;
      return out;
    }
    p += 8 + size + (size % 2);
  }
  throw new Error(`${file}: no data chunk.`);
}

function rms(x: ArrayLike<number>, from: number, to: number): number {
  let s = 0;
  for (let i = from; i < to; i += 1) s += x[i] * x[i];
  return Math.sqrt(s / (to - from));
}

/** The soundtrack, at RATE: raw count (0-12 s), its periodic part (12-18 s), the prelude (18-30 s). */
function soundtrack(preludeFile: string): Float64Array {
  const rawLen = (S3 - S1) * RATE;
  const engine = gasEngine();
  const counts = new Float64Array(rawLen);
  for (let t = 0; t < rawLen; t += 1) {
    if (t > 0) engine.stepForward();
    counts[t] = windowCount(engine.cells);
  }
  const fold = new Float64Array(N);
  const periods = Math.floor(rawLen / N);
  for (let t = 0; t < periods * N; t += 1) fold[t % N] += counts[t] / periods;
  const area = WIN * WIN;
  const out = new Float64Array(SECS * RATE);
  for (let t = 0; t < rawLen; t += 1) out[t] = (2 * counts[t] - area) / area;
  const toneLen = (S4 - S3) * RATE;
  for (let t = 0; t < toneLen; t += 1) out[rawLen + t] = (2 * fold[t % N] - area) / area;
  // One gain for the count and its periodic part, so their loudness ratio is the real one.
  const gas = 0.12 / rms(out, 0, rawLen);
  for (let t = 0; t < rawLen + toneLen; t += 1) out[t] *= gas;
  const prelude = readWav16Mono(preludeFile);
  const pLen = (SECS - S4) * RATE;
  if (prelude.length < pLen) throw new Error(`${preludeFile}: shorter than ${SECS - S4} s.`);
  const pg = 0.12 / rms(prelude, 0, pLen);
  for (let t = 0; t < pLen; t += 1) out[rawLen + toneLen + t] = prelude[t] * pg;
  // 15 ms ramps at the joins and a 1.5 s fade at the end, against clicks.
  const ramp = Math.round(0.015 * RATE);
  for (const j of [rawLen, rawLen + toneLen]) {
    for (let k = 0; k < ramp; k += 1) {
      out[j - 1 - k] *= k / ramp;
      out[j + k] *= k / ramp;
    }
  }
  const fade = Math.round(1.5 * RATE);
  for (let k = 0; k < fade; k += 1) out[out.length - 1 - k] *= k / fade;
  for (let t = 0; t < out.length; t += 1) out[t] = Math.max(-1, Math.min(1, out[t]));
  return out;
}

function wavBytes(x: Float64Array): Buffer {
  const data = Buffer.alloc(x.length * 2);
  for (let i = 0; i < x.length; i += 1) data.writeInt16LE(Math.round(x[i] * 32767), 2 * i);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVE', 8);
  h.write('fmt ', 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(RATE, 24);
  h.writeUInt32LE(RATE * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

// Torus inset: column x runs round the big circle, row y round the tube.
export interface Splat { x: number; y: number; ux: number; uy: number; uz: number; nx: number; ny: number; nz: number }
export function torusSplats(): Splat[] {
  const R = 1;
  const r = 0.42;
  const out: Splat[] = [];
  for (let y = 0; y < N; y += 1)
    for (let x = 0; x < N; x += 1)
      for (const sy of [0.25, 0.75])
        for (const sx of [0.25, 0.75]) {
          const u = (2 * Math.PI * (x + sx)) / N;
          const v = (2 * Math.PI * (y + sy)) / N;
          out.push({
            x, y,
            ux: (R + r * Math.cos(v)) * Math.cos(u),
            uy: (R + r * Math.cos(v)) * Math.sin(u),
            uz: r * Math.sin(v),
            nx: Math.cos(v) * Math.cos(u),
            ny: Math.cos(v) * Math.sin(u),
            nz: Math.sin(v),
          });
        }
  return out;
}

export function drawTorus(cv: Canvas, splats: Splat[], cells: Uint8Array, spin: number, x0: number, y0: number, size: number,
  highlight: (x: number) => RGB | null, patch: (x: number, y: number) => RGB | null = () => null) {
  const tilt = 1.05;
  const cs = Math.cos(spin);
  const sn = Math.sin(spin);
  const ct = Math.cos(tilt);
  const st = Math.sin(tilt);
  const depth = new Float64Array(size * size).fill(-Infinity);
  const scale = size / 3.0;
  const rad = Math.max(1, Math.round(size / 300));
  for (const p of splats) {
    // Spin about z, then tilt about x; view along -z.
    const ax = cs * p.ux - sn * p.uy;
    const ay = sn * p.ux + cs * p.uy;
    const bx = ax;
    const by = ct * ay - st * p.uz;
    const bz = st * ay + ct * p.uz;
    const nax = cs * p.nx - sn * p.ny;
    const nay = sn * p.nx + cs * p.ny;
    const nbz = st * nay + ct * p.nz;
    const nby = ct * nay - st * p.nz;
    const light = Math.max(0.15, 0.55 * nbz + 0.35 * -nby + 0.25 * nax + 0.2);
    const h = highlight(p.x);
    const pt = patch(p.x, p.y);
    const on = cells[p.y * N + p.x] === 1;
    let base: RGB = h ?? (on ? ON : OFF);
    if (h) base = on ? h : [Math.round(h[0] * 0.6), Math.round(h[1] * 0.6), Math.round(h[2] * 0.6)];
    else if (pt) base = on ? pt : [Math.round(pt[0] * 0.45), Math.round(pt[1] * 0.45), Math.round(pt[2] * 0.45)];
    const c: RGB = [Math.min(255, base[0] * light), Math.min(255, base[1] * light), Math.min(255, base[2] * light)];
    const sx = Math.round(size / 2 + bx * scale);
    const sy = Math.round(size / 2 - by * scale);
    for (let dy = -rad; dy <= rad; dy += 1)
      for (let dx = -rad; dx <= rad; dx += 1) {
        const qx = sx + dx;
        const qy = sy + dy;
        if (qx < 0 || qy < 0 || qx >= size || qy >= size) continue;
        const k = qy * size + qx;
        if (bz > depth[k]) {
          depth[k] = bz;
          cv.set(x0 + qx, y0 + qy, c);
        }
      }
  }
}

function drawWave(cv: Canvas, audio: Float64Array, t: number, color: RGB) {
  const x0 = 36;
  const w = 1008;
  const y0 = 884;
  const h = 156;
  const from = Math.floor(t * RATE);
  const span = Math.round(RATE / FPS);
  cv.rect(x0, y0 + h / 2, w, 1, [40, 46, 70]);
  let prev: number | null = null;
  for (let px = 0; px < w; px += 1) {
    const a = from + Math.floor((px * span) / w);
    const b = Math.max(a + 1, from + Math.floor(((px + 1) * span) / w));
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = a; i < b && i < audio.length; i += 1) {
      lo = Math.min(lo, audio[i]);
      hi = Math.max(hi, audio[i]);
    }
    if (lo === Infinity) continue;
    // Join each column to the last one, so a sparse trace is still a line.
    if (prev !== null) {
      lo = Math.min(lo, prev);
      hi = Math.max(hi, prev);
    }
    prev = audio[Math.min(audio.length - 1, b - 1)];
    const ylo = Math.round(y0 + h / 2 - hi * h * 1.6);
    const yhi = Math.round(y0 + h / 2 - lo * h * 1.6);
    for (let y = Math.max(y0, ylo); y <= Math.min(y0 + h - 1, yhi); y += 1) cv.set(x0 + px, y, color);
  }
}

type Caption = { file: string; from: number; to: number; text: string; style: 'caption' | 'label'; x?: number; y?: number };

function captionFilter(dir: string, prefix: string, items: Caption[]): string {
  const font = "fontfile='C\\:/Windows/Fonts/segoeui.ttf'";
  return items.map((c, i) => {
    const file = `${prefix}-${i + 1}.txt`;
    fs.writeFileSync(path.join(dir, file), c.text, 'utf8');
    const pos = c.style === 'caption'
      ? 'x=36:y=34:fontsize=30:line_spacing=10:fontcolor=white'
      : `x=${c.x ?? 36}:y=${c.y ?? 732}:fontsize=22:fontcolor=0x8890a8`;
    return `drawtext=${font}:textfile=${file}:${pos}:enable='gte(t,${c.from})*lt(t,${c.to})'`;
  }).join(',');
}

function encoder(dir: string, audioFile: string, filter: string, mp4: string) {
  const ff = spawn('ffmpeg', [
    '-y', '-loglevel', 'error',
    '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${VW}x${VH}`, '-r', String(FPS), '-i', '-',
    '-i', audioFile,
    '-vf', filter,
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-pix_fmt', 'yuv420p', '-threads', '1',
    '-c:a', 'aac', '-b:a', '192k', '-ar', '48000',
    '-map_metadata', '-1', '-fflags', '+bitexact', '-flags:v', '+bitexact', '-flags:a', '+bitexact',
    '-shortest', mp4,
  ], { cwd: dir, stdio: ['pipe', 'inherit', 'inherit'] });
  const done = new Promise<number>((resolve) => ff.on('close', (code) => resolve(code ?? 1)));
  return {
    async write(px: Uint8Array) {
      if (!ff.stdin.write(px)) await new Promise((r) => ff.stdin.once('drain', r));
    },
    async end() {
      ff.stdin.end();
      const code = await done;
      if (code !== 0) throw new Error(`ffmpeg exited with ${code}`);
    },
  };
}

const CLOSING = 'A toy model, labelled honestly: not a real gas, not a real instrument.\nOpen source: github.com/mikhashev/neon-margolus-lab';
const BACH = 'J. S. Bach, Prelude in C major, BWV 846.';

/** Variant "plain": the flat lattice with the torus inset, for readers who want the mechanism. */
async function renderPlain(out: string, preludeFile: string) {
  const audio = soundtrack(preludeFile);
  fs.writeFileSync(path.join(out, 'audio.wav'), wavBytes(audio));
  const filter = captionFilter(out, 'plain', [
    { file: '', from: S1, to: S2, style: 'caption', text: 'A reversible lattice gas (HPP rule, Margolus neighbourhood) on a 64×64 torus.\nSound: the particle count of one 16×16 window, one step per sample.' },
    { file: '', from: S2, to: S3, style: 'caption', text: 'That count is what two FPGA boards compute, bit for bit.\nIt sounds like noise, but part of it repeats.' },
    { file: '', from: S3, to: S4, style: 'caption', text: 'Every 2×2 block swaps its column totals, so each total travels round the torus\nand returns after 64 steps: a tone at 46,875 / 64 = 732.4 Hz. Proved in Lean 4.' },
    { file: '', from: S4, to: S5, style: 'caption', text: `The same rule on a 256×256 lattice excites a waveguide model of a clavichord:\n${BACH}` },
    { file: '', from: S5, to: SECS, style: 'caption', text: CLOSING },
    { file: '', from: S1, to: S3, style: 'label', text: 'picture 781× slower than the sound' },
    { file: '', from: S3, to: S4, style: 'label', text: 'column totals, one step per frame' },
    { file: '', from: S2, to: S4, style: 'label', text: 'window count', x: 652, y: 568 },
  ]);
  const enc = encoder(out, 'audio.wav', filter, 'torus-tone.mp4');

  const cv = new Canvas();
  const engine = gasEngine();
  const splats = torusSplats();
  const gx = 36;
  const gy = 150;
  const cell = 9;
  let streamStart: number[] | null = null;
  let streamStep = 0;
  const evenCol = 20;
  const oddCol = 41;

  for (let f = 0; f < FRAMES; f += 1) {
    const t = f / FPS;
    const inStreams = t >= S3 && t < S4;
    // The first frame of the streams segment shows the state it starts from, on phase 0.
    if (f > 0 && !(inStreams && streamStart === null)) {
      const steps = inStreams ? 1 : 2;
      for (let k = 0; k < steps; k += 1) engine.stepForward();
      if (inStreams) streamStep += 1;
    }
    const cells = engine.cells;
    const cols = columnSums(cells);
    if (inStreams && streamStart === null) {
      if (engine.nextPhase !== 0) throw new Error('the streams segment must start on phase 0');
      streamStart = cols.slice();
      streamStep = 0;
    }
    const evenAt = inStreams ? (evenCol + streamStep) % N : -1;
    const oddAt = inStreams ? (((oddCol - streamStep) % N) + N) % N : -1;
    if (inStreams && streamStart) {
      if (cols[evenAt] !== streamStart[evenCol] || cols[oddAt] !== streamStart[oddCol]) {
        throw new Error(`frame ${f}: a tracked column total left its stream`);
      }
    }
    const hl = (x: number): RGB | null => (x === evenAt ? EVEN : x === oddAt ? ODD : null);

    cv.clear(BG);
    for (let y = 0; y < N; y += 1)
      for (let x = 0; x < N; x += 1) {
        let c = cells[y * N + x] ? ON : OFF;
        const h = hl(x);
        if (h) c = cells[y * N + x] ? h : [Math.round(h[0] * 0.35), Math.round(h[1] * 0.35), Math.round(h[2] * 0.35)];
        cv.rect(gx + x * cell, gy + y * cell, cell - 1, cell - 1, c);
      }
    if (t >= S2 && t < S4) cv.frame(gx - 3, gy - 3, WIN * cell + 5, WIN * cell + 5, 3, WINDOW);
    drawTorus(cv, splats, cells, 0.35 * t, 640, 150, 404, (x) => hl(x));
    if (t >= S2 && t < S4) drawNumber(cv, windowCount(cells), 652, 600, 12, WINDOW);
    if (inStreams) {
      for (let x = 0; x < N; x += 1) {
        const hgt = Math.max(1, Math.min(120, Math.round(((cols[x] - 16) / 32) * 120)));
        cv.rect(gx + x * cell, 870 - hgt, cell - 2, hgt, hl(x) ?? DIM);
      }
    }
    drawWave(cv, audio, t, t < S3 ? ON : t < S4 ? EVEN : [220, 200, 255]);
    await enc.write(cv.px);
  }
  await enc.end();
  console.log(`wrote ${path.join(out, 'torus-tone.mp4')} (${FRAMES} frames, ${SECS} s)`);
}

/**
 * Variant "explained", for a viewer far from the mathematics (Mike, team chat 326): the torus fills
 * the frame, the window is a yellow "microphone" patch on it, and one ring's total is followed round.
 * 6-12 s: two steps per frame; each time the orange ring reaches the patch a tick sounds (a click, an
 * illustration, under the real count kept quiet). 12-16.5 s: the picture speeds up to 16 steps per
 * frame and the ticks to the real lap rate, 46,875 / 64 = 732.4 per second (the sound runs ahead of
 * the picture, and the label says so); 16.5-18 s: the real periodic part of the count, the tone.
 */
async function renderExplained(out: string, preludeFile: string) {
  const T1 = 6;
  const T2 = 12;
  const T3 = 16.5;
  const T4 = 18;
  // Simulate the pictures first: the ring positions give the tick times.
  const engine = gasEngine();
  const states: Uint8Array[] = [];
  const ringAt: number[] = [];
  const passes: number[] = [];
  let start: number[] | null = null;
  let k = 0;
  const ring0 = 20;
  for (let f = 0; f < FRAMES; f += 1) {
    const t = f / FPS;
    const tracking = t >= T1 && t < T4;
    if (f > 0 && !(tracking && start === null)) {
      const steps = t < T1 || t >= T4 ? 2 : t < T2 ? 2 : 2 * Math.round(1 + 7 * Math.min(1, (t - T2) / (T3 - T2)) ** 2);
      for (let i = 0; i < steps; i += 1) engine.stepForward();
      if (tracking) k += steps;
    }
    const cols = columnSums(engine.cells);
    if (tracking && start === null) {
      if (engine.nextPhase !== 0) throw new Error('the ring must be followed from phase 0');
      start = cols.slice();
      k = 0;
    }
    const at = tracking ? (ring0 + k) % N : -1;
    if (tracking && start && cols[at] !== start[ring0]) throw new Error(`frame ${f}: the followed ring total left its stream`);
    if (tracking && t < T2 && at === 0 && f > 0) passes.push(t);
    states.push(engine.cells.slice());
    ringAt.push(at);
  }

  // Sound: the real count (0-6 s), quiet count with ticks (6-12 s), ticks speeding up to the real lap
  // rate (12-16.5 s), the real periodic part (16.5-18 s), the prelude (18-30 s).
  const plain = soundtrack(preludeFile);
  const audio = new Float64Array(plain.length);
  for (let i = 0; i < T1 * RATE; i += 1) audio[i] = plain[i];
  for (let i = T1 * RATE; i < T3 * RATE; i += 1) audio[i] = 0.3 * plain[i < T2 * RATE ? i : i - (T2 - T1) * RATE];
  const tick = (at: number, len: number, amp: number) => {
    const n = Math.max(8, Math.round(len * RATE));
    for (let i = 0; i < n; i += 1) {
      const j = Math.round(at * RATE) + i;
      if (j >= audio.length) break;
      audio[j] += amp * Math.sin((2 * Math.PI * 1600 * i) / RATE) * Math.exp((-5 * i) / n);
    }
  };
  for (const t of passes) tick(t, 0.012, 0.45);
  const lap0 = (2 * FPS) / N; // laps per second at two steps per frame
  const lapReal = RATE / N;
  let phase = 0;
  for (let i = T2 * RATE; i < T3 * RATE; i += 1) {
    const u = (i / RATE - T2) / (T3 - T2);
    const rate = lap0 * (lapReal / lap0) ** u;
    phase += rate / RATE;
    if (phase >= 1) {
      phase -= 1;
      tick(i / RATE, Math.min(0.012, 0.8 / rate), 0.4);
    }
  }
  // The real tone: plain[] holds the periodic part from S3 = 12 s; take it from its start.
  const xf = Math.round(0.3 * RATE);
  for (let i = 0; i < (T4 - T3) * RATE; i += 1) {
    const j = Math.round(T3 * RATE) + i;
    const w = Math.min(1, i / xf);
    audio[j] = (1 - w) * audio[j] + w * plain[S3 * RATE + i];
  }
  for (let i = T4 * RATE; i < audio.length; i += 1) audio[i] = plain[i];
  for (let i = 0; i < audio.length; i += 1) audio[i] = Math.max(-1, Math.min(1, audio[i]));
  fs.writeFileSync(path.join(out, 'audio-explained.wav'), wavBytes(audio));

  const filter = captionFilter(out, 'explained', [
    { file: '', from: 0, to: T1, style: 'caption', text: 'A gas of tiny particles lives on the surface of a donut.\nThe yellow patch counts them. Played as sound, the count is a hiss.' },
    { file: '', from: T1, to: 9, style: 'caption', text: 'Slowed down: the particles scatter, but the number in each ring\naround the donut does not. It moves on to the next ring, step by step.' },
    { file: '', from: 9, to: T2, style: 'caption', text: 'So the number in the orange ring goes round and round.\nEvery time it passes the yellow patch, you hear it.' },
    { file: '', from: T2, to: T4, style: 'caption', text: 'At the real pace it goes round 732 times a second.\nThe ticks merge into a note, 732 Hz: the gas sings because the donut is closed.' },
    { file: '', from: T4, to: S5, style: 'caption', text: `The same rule on a bigger lattice, as the breath of a model clavichord:\n${BACH}` },
    { file: '', from: S5, to: SECS, style: 'caption', text: CLOSING },
    { file: '', from: T1, to: T2, style: 'label', text: 'slowed down; the ticks are an illustration', x: 36, y: 846 },
    { file: '', from: T2, to: T3, style: 'label', text: 'speeding up (the sound goes faster than the picture)', x: 36, y: 846 },
    { file: '', from: T3, to: T4, style: 'label', text: 'the real repeating part of the count', x: 36, y: 846 },
  ]);
  const enc = encoder(out, 'audio-explained.wav', filter, 'torus-tone-explained.mp4');
  const cv = new Canvas();
  const splats = torusSplats();
  let flash = 0;
  for (let f = 0; f < FRAMES; f += 1) {
    const t = f / FPS;
    const cells = states[f];
    if (passes.some((p) => Math.abs(p - t) < 0.5 / FPS)) flash = 6;
    const at = ringAt[f];
    const glow = flash > 0;
    if (flash > 0) flash -= 1;
    cv.clear(BG);
    drawTorus(cv, splats, cells, Math.PI / 4 + 0.35 * Math.sin(0.3 * t), 140, 130, 800, (x) => (x === at ? EVEN : null),
      (x, y) => (x < WIN && y < WIN ? (glow ? [255, 240, 160] : WINDOW) : null));
    drawWave(cv, audio, t, t < T1 ? ON : t < T4 ? EVEN : [220, 200, 255]);
    await enc.write(cv.px);
  }
  await enc.end();
  console.log(`wrote ${path.join(out, 'torus-tone-explained.mp4')} (${FRAMES} frames, ${SECS} s, ${passes.length} ticks)`);
}

async function main() {
  const args = process.argv.slice(2);
  const value = (k: string) => {
    const i = args.indexOf(k);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const out = value('--out');
  const preludeFile = value('--prelude');
  const variant = value('--variant') ?? 'plain';
  if (!out || !preludeFile || (variant !== 'plain' && variant !== 'explained' && variant !== 'both')) {
    console.error('usage: node scripts/torus-tone-video.ts --out <dir> --prelude <file.wav> [--variant plain|explained|both]');
    process.exit(2);
  }
  fs.mkdirSync(out, { recursive: true });
  if (variant !== 'explained') await renderPlain(out, preludeFile);
  if (variant !== 'plain') await renderExplained(out, preludeFile);
}

if (process.argv[1]?.endsWith('torus-tone-video.ts')) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
