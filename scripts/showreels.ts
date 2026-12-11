/**
 * Two short videos for X/Twitter (Mike, team chat 37, 43, 105 of 2026-12-11; scenario of the torus tone
 * after Anti, team chat 36; sketches reviewed in team chat 99-104), 1080x1350 (4:5), 30 fps:
 *
 *  torus-tone.mp4  the torus tone: the gas on the torus, its count as sound, the column totals that
 *                  circle the torus (two rings, checked against the proved transport frame by frame),
 *                  the predicted against the measured share of the tone for the 400 starts of the
 *                  confirmatory run, Bach on the same gas, and a call to try the lab;
 *  one-law.mp4     one law of 16 numbers: the rule table, its Lean theorem, the two FPGA boards with the
 *                  hash they share with the browser, the Sound tab and Bach, and the team.
 *
 *   node scripts/showreels.ts --out <dir> --air <air.wav> --starts <starts.jsonl> --boards <photo>
 *        --sound-tab <png> [--only torus-tone|one-law]
 *
 * <air.wav> is the Air rendered by `node scripts/waveguide-render.ts docs/sound/scores/
 * bach_air_bwv1068_strings_own.mid --out <air.wav> --reed-tracks 1` (docs/sound/scores/README.md);
 * <starts.jsonl> is the confirmatory run of the torus tone study (the article's run output); <photo> is
 * Mike's photo of the boards and <png> a screenshot of the Sound tab. Frames and sound are computed
 * from the boards' start state, so a re-run gives the same pictures; the mp4 bytes depend on the
 * ffmpeg build and the Segoe UI and Consolas fonts of this machine.
 *
 * On screen and labelled: the tone's two loudest lines (1464.8 Hz, the loudest for the boards' start
 * state, and 732.4 Hz); the hash d7e816ef089fae5c of the first 46,875 counts, the same in
 * scripts/audification.ts and in both boards' captures (hardware/runs/2026-12-10/); no claim that the
 * boards' speakers were heard. A toy model, labelled as one at the end of each video.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { gasCounts } from '../src/core/sound/excitation.ts';
import { EVEN, ODD, columnSums, drawTorus, gasEngine, torusSplats } from './torus-tone-video.ts';

const W = 1080;
const H = 1350;
const FPS = 30;
const RATE = 46875;
const N = 64;
const BG = [8, 10, 20];
const ON = [90, 220, 255];
const DIM = [120, 132, 160];
const FONT = "fontfile='C\\:/Windows/Fonts/segoeui.ttf'";
const FONTB = "fontfile='C\\:/Windows/Fonts/segoeuib.ttf'";
const MONO = "fontfile='C\\:/Windows/Fonts/consola.ttf'";
const URL_TEXT = 'mikhashev.github.io/neon-margolus-lab';
const TOY = 'A toy model, labelled honestly: not a real gas, not a real instrument.';

class Canvas {
  readonly px = new Uint8Array(W * H * 3);
  clear() {
    for (let i = 0; i < W * H; i += 1) this.px.set(BG, 3 * i);
  }
  set(x: number, y: number, c: readonly number[]) {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const i = 3 * (y * W + x);
    this.px[i] = c[0];
    this.px[i + 1] = c[1];
    this.px[i + 2] = c[2];
  }
  rect(x: number, y: number, w: number, h: number, c: readonly number[]) {
    for (let yy = y; yy < y + h; yy += 1) for (let xx = x; xx < x + w; xx += 1) this.set(xx, yy, c);
  }
}

// ---- sound ------------------------------------------------------------------------------------

function readWav16Mono(file: string): Float64Array {
  const b = fs.readFileSync(file);
  let p = 12;
  let rate = 0;
  let channels = 0;
  while (p + 8 <= b.length) {
    const id = b.toString('ascii', p, p + 4);
    const size = b.readUInt32LE(p + 4);
    if (id === 'fmt ') {
      channels = b.readUInt16LE(p + 10);
      rate = b.readUInt32LE(p + 12);
    }
    if (id === 'data') {
      if (rate !== RATE || channels !== 1) throw new Error(`${file}: need 16-bit mono at ${RATE} Hz.`);
      const out = new Float64Array(size / 2);
      for (let i = 0; i < out.length; i += 1) out[i] = b.readInt16LE(p + 8 + 2 * i) / 32768;
      return out;
    }
    p += 8 + size + (size % 2);
  }
  throw new Error(`${file}: no data chunk.`);
}

function rms(x: ArrayLike<number>, from = 0, to = x.length): number {
  let s = 0;
  for (let i = from; i < to; i += 1) s += x[i] * x[i];
  return Math.sqrt(s / Math.max(1, to - from));
}

function wavBytes(x: Float64Array): Buffer {
  const data = Buffer.alloc(x.length * 2);
  for (let i = 0; i < x.length; i += 1) data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x[i])) * 32767), 2 * i);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVEfmt ', 8);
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

/** The window count of the boards' gas, centred, and its periodic part (the fold over 64 steps, repeated). */
function gasSounds(seconds: number): { count: Float64Array; periodic: Float64Array } {
  const counts = gasCounts(0x2545f491, Math.round(seconds * RATE));
  let mean = 0;
  for (const c of counts) mean += c;
  mean /= counts.length;
  const count = Float64Array.from(counts, (c) => c - mean);
  const fold = new Float64Array(N);
  const periods = Math.floor(count.length / N);
  for (let i = 0; i < periods * N; i += 1) fold[i % N] += count[i] / periods;
  const periodic = Float64Array.from(count, (_c, i) => fold[i % N]);
  return { count, periodic };
}

/** Lays pieces end to end with gains and crossfades; one gain for count and tone keeps their real ratio. */
function mix(total: number, parts: { from: number; to: number; src: Float64Array; offset?: number; gain: number; fade?: number }[]) {
  const out = new Float64Array(Math.round(total * RATE));
  for (const p of parts) {
    const a = Math.round(p.from * RATE);
    const b = Math.round(p.to * RATE);
    const f = Math.round((p.fade ?? 0.5) * RATE);
    const off = Math.round((p.offset ?? 0) * RATE);
    for (let i = a; i < b && i < out.length; i += 1) {
      const env = Math.min(1, (i - a) / f, (b - i) / f);
      const s = p.src[(off + i - a) % p.src.length];
      out[i] += p.gain * env * s;
    }
  }
  // One scale for the whole track, so nothing clips and the parts keep their loudness ratio.
  let peak = 0;
  for (const v of out) peak = Math.max(peak, Math.abs(v));
  if (peak > 0.89) for (let i = 0; i < out.length; i += 1) out[i] *= 0.89 / peak;
  return out;
}

// ---- pictures -----------------------------------------------------------------------------------

/** A radix-2 FFT in place (re, im of length 2^k). */
function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k += 1) {
        const wr = Math.cos(ang * k);
        const wi = Math.sin(ang * k);
        const ur = re[i + k];
        const ui = im[i + k];
        const vr = re[i + k + len / 2] * wr - im[i + k + len / 2] * wi;
        const vi = re[i + k + len / 2] * wi + im[i + k + len / 2] * wr;
        re[i + k] = ur + vr;
        im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr;
        im[i + k + len / 2] = ui - vi;
      }
    }
  }
}

const SPEC = { x: 40, y: 910, w: 820, h: 200, fmax: 5000, cols: 120 };

/** One spectrogram column per video frame (Hann window of 4096 samples), 0..5 kHz in SPEC.h rows, in dB. */
function spectrogramColumns(audio: Float64Array, frames: number): Float32Array {
  const n = 4096;
  const out = new Float32Array(frames * SPEC.h);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let f = 0; f < frames; f += 1) {
    const at = Math.round((f / FPS) * RATE);
    for (let i = 0; i < n; i += 1) {
      const s = at - n + i;
      re[i] = s >= 0 && s < audio.length ? audio[s] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1))) : 0;
      im[i] = 0;
    }
    fft(re, im);
    for (let r = 0; r < SPEC.h; r += 1) {
      const bin = Math.round((((r + 0.5) * SPEC.fmax) / SPEC.h) * (n / RATE));
      const m = re[bin] * re[bin] + im[bin] * im[bin];
      out[f * SPEC.h + r] = m;
    }
  }
  // Each column against its own loudest bin, so the quiet tone shows as clearly as the loud music.
  for (let f = 0; f < frames; f += 1) {
    let colTop = 1e-30;
    for (let r = 0; r < SPEC.h; r += 1) colTop = Math.max(colTop, out[f * SPEC.h + r]);
    for (let r = 0; r < SPEC.h; r += 1) {
      const i = f * SPEC.h + r;
      out[i] = Math.max(0, Math.min(1, (10 * Math.log10(out[i] / colTop + 1e-12) + 60) / 60));
    }
  }
  return out;
}

function drawSpectrogram(cv: Canvas, cols: Float32Array, frame: number) {
  const pxPerCol = SPEC.w / SPEC.cols;
  for (let c = 0; c < SPEC.cols; c += 1) {
    const f = frame - SPEC.cols + 1 + c;
    for (let r = 0; r < SPEC.h; r += 1) {
      const u = f >= 0 ? cols[f * SPEC.h + r] : 0;
      const col = [Math.round(255 * Math.min(1, u * 1.6)), Math.round(255 * Math.max(0, u * 1.4 - 0.35)), Math.round(255 * Math.max(0, 0.45 - u) + 40 * u)];
      const x0 = SPEC.x + Math.floor(c * pxPerCol);
      const x1 = SPEC.x + Math.floor((c + 1) * pxPerCol);
      for (let x = x0; x < x1; x += 1) cv.set(x, SPEC.y + SPEC.h - 1 - r, col);
    }
  }
}

function drawWave(cv: Canvas, audio: Float64Array, t: number, scale: number, color: readonly number[]) {
  const x0 = 40;
  const w = 1000;
  const y0 = 1140;
  const h = 170;
  cv.rect(x0, y0 + h / 2, w, 1, [40, 46, 70]);
  const at = Math.round(t * RATE);
  const span = 640;
  const yOf = (v: number) => Math.round(y0 + h / 2 - Math.max(-1, Math.min(1, v * scale)) * h * 0.45);
  let prev = yOf(audio[at] ?? 0);
  for (let px = 0; px < w; px += 1) {
    const y = yOf(audio[at + Math.floor((px * span) / w)] ?? 0);
    for (let yy = Math.min(prev, y); yy <= Math.max(prev, y); yy += 1) {
      cv.set(x0 + px, yy, color);
      cv.set(x0 + px, yy + 1, color);
    }
    prev = y;
  }
}

// ---- captions and encoding --------------------------------------------------------------------------

type Text = { from: number; to: number; text: string; size: number; y: number; x?: string; font?: string; color?: string };

function textFilter(dir: string, prefix: string, items: Text[]): string {
  return items.map((c, i) => {
    const file = `${prefix}-${i + 1}.txt`;
    fs.writeFileSync(path.join(dir, file), c.text, 'utf8');
    const fade = `alpha='if(lt(t,${c.from + 0.4}),(t-${c.from})/0.4,if(gt(t,${c.to - 0.4}),(${c.to}-t)/0.4,1))'`;
    return `drawtext=${c.font ?? FONTB}:textfile=${file}:fontsize=${c.size}:line_spacing=${Math.round(c.size / 4)}:fontcolor=${c.color ?? 'white'}:x=${c.x ?? '(w-text_w)/2'}:y=${c.y}:${fade}:enable='gte(t,${c.from})*lt(t,${c.to})'`;
  }).join(',');
}

// The account mark in the top right corner of every frame (Mike, team chat 108-109 of 2026-12-11):
// the X logo, filled from the outline X publishes for linking to an account, and the handle.
const HANDLE = '@mikeshev4enko';
const X_LOGO: [number, number][][] = [
  [[714.163, 519.284], [1160.89, 0], [1055.03, 0], [667.137, 450.887], [357.328, 0], [0, 0], [468.492, 681.821], [0, 1226.37],
    [105.866, 1226.37], [515.491, 750.218], [842.672, 1226.37], [1200, 1226.37], [714.137, 519.284]],
  [[569.165, 687.828], [521.697, 619.934], [144.011, 79.6944], [306.615, 79.6944], [611.412, 515.685], [658.88, 583.579],
    [1055.08, 1150.3], [892.476, 1150.3]],
];

/** The logo as a white RGBA picture `height` pixels high (PAM), filled even-odd with 4x4 samples a pixel. */
function writeXLogo(file: string, height: number) {
  const scale = height / 1226.37;
  const width = Math.ceil(1200 * scale);
  const inside = (x: number, y: number) => {
    let odd = false;
    for (const poly of X_LOGO) {
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
        const [xi, yi] = poly[i];
        const [xj, yj] = poly[j];
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) odd = !odd;
      }
    }
    return odd;
  };
  const px = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let hits = 0;
      for (let sy = 0; sy < 4; sy += 1) for (let sx = 0; sx < 4; sx += 1) if (inside((x + (sx + 0.5) / 4) / scale, (y + (sy + 0.5) / 4) / scale)) hits += 1;
      px.set([255, 255, 255, Math.round((hits / 16) * 255)], 4 * (y * width + x));
    }
  }
  fs.writeFileSync(file, Buffer.concat([Buffer.from(`P7\nWIDTH ${width}\nHEIGHT ${height}\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n`), px]));
  return width;
}

/** The overlay and the text filter of the account mark, right-aligned 40 pixels from the edge. */
function watermark(dir: string): { image: { file: string; filter: string }; text: string } {
  const logoH = 30;
  const logoW = writeXLogo(path.join(dir, 'x-logo.pam'), logoH);
  fs.writeFileSync(path.join(dir, 'handle.txt'), HANDLE, 'utf8');
  const textW = 262; // the handle's ink width in Segoe UI Bold at 32 px (rows 40-66), measured on a rendered frame
  const x = W - 40 - textW;
  return {
    image: { file: path.join(dir, 'x-logo.pam'), filter: `format=rgba|overlay=${x - 14 - logoW}:38` },
    text: `drawtext=${FONTB}:textfile=handle.txt:fontsize=32:fontcolor=white:shadowcolor=0x00000099:shadowx=2:shadowy=2:x=${x}:y=40`,
  };
}

function encoder(dir: string, audioFile: string, pictures: { file: string; filter: string }[], textChain: string, mp4: string, frames: number) {
  const mark = watermark(dir);
  const images = [...pictures, mark.image];
  textChain = `${textChain},${mark.text}`;
  const inputs = ['-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${W}x${H}`, '-r', String(FPS), '-i', '-', '-i', audioFile];
  let graph = '[0:v]null[v0]';
  images.forEach((img, k) => {
    inputs.push('-loop', '1', '-i', img.file);
    // shortest=1: a looped picture must not keep the video going after the last piped frame
    graph += `;[${k + 2}:v]${img.filter.split('|')[0]}[im${k}];[v${k}][im${k}]${img.filter.split('|')[1]}:shortest=1[v${k + 1}]`;
  });
  graph += `;[v${images.length}]${textChain}[vout]`;
  const ff = spawn('ffmpeg', [
    '-y', '-loglevel', 'error', ...inputs,
    '-filter_complex', graph, '-map', '[vout]', '-map', '1:a', '-frames:v', String(frames),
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

// ---- the torus tone ------------------------------------------------------------------------------

async function torusTone(out: string, air: Float64Array, startsFile: string) {
  const T = { hook: 0, reveal: 9, proof: 27, music: 47, cta: 80, end: 96 };
  const frames = T.end * FPS;
  const { count, periodic } = gasSounds(T.proof + 1);
  const gasGain = 0.16 / rms(count);
  const airAt = 31; // the long F#5 of the Air
  const audio = mix(T.end, [
    { from: 0, to: T.reveal + 2, src: count, gain: gasGain, fade: 0.3 },
    { from: T.reveal, to: T.proof + 3, src: periodic, gain: gasGain, offset: T.reveal, fade: 2 },
    { from: T.proof, to: T.music + 1, src: periodic, gain: gasGain * 0.4, offset: T.proof, fade: 2 },
    { from: T.music - 1, to: T.end, src: air, gain: 0.16 / rms(air, airAt * RATE, (airAt + 20) * RATE), offset: airAt - 16, fade: 1.5 },
  ]);
  fs.writeFileSync(path.join(out, 'torus-tone-audio.wav'), wavBytes(audio));
  const cols = spectrogramColumns(audio, frames);

  const rows = fs.readFileSync(startsFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { predictedShare: number; share: number });
  if (rows.length !== 400) throw new Error(`${startsFile}: expected the 400 confirmatory starts, found ${rows.length}.`);

  const texts: Text[] = [
    { from: 0.5, to: T.reveal - 0.2, text: "Random particles shouldn't sing.\nThis toy gas hums.", size: 56, y: 700 },
    { from: T.reveal, to: T.reveal + 9, text: "Particles collide and scatter,\nbut each ring's particle count\nis handed on, whole, to the next ring.", size: 46, y: 660 },
    { from: T.reveal + 9, to: T.proof, text: 'Two streams of ring totals circle the torus\nand come back every 64 steps:\nthat repetition is the tone.', size: 42, y: 660 },
    { from: T.reveal + 1, to: T.music, text: '1465 Hz', size: 34, y: 1022, x: '868', font: FONT, color: '0xff9628' },
    { from: T.reveal + 1, to: T.music, text: 'loudest', size: 24, y: 1056, x: '868', font: FONT, color: '0xff9628' },
    { from: T.reveal + 1, to: T.music, text: '732 Hz', size: 34, y: 1080, x: '868', font: FONT, color: '0xffd640' },
    { from: T.proof, to: T.music, text: 'Predicted before the run, then measured:\n400 starts, each dot one start.\nProved in Lean 4 for every state.', size: 42, y: 690 },
    { from: T.proof + 1, to: T.music, text: 'predicted share of the tone', size: 28, y: 632, x: '300', font: FONT, color: '0x8890a8' },
    { from: T.proof + 1, to: T.music, text: 'measured', size: 28, y: 40, x: '60', font: FONT, color: '0x8890a8' },
    { from: T.proof + 3, to: T.music, text: 'Lean 4  ·  66 theorems  ·  0 sorry', size: 32, y: 110, x: '200', font: FONTB, color: '0x5adcff' },
    { from: T.music, to: T.cta, text: 'The same gas breathes into\na clavichord and a reed.\nJ. S. Bach, Air.', size: 46, y: 680 },
    { from: T.cta, to: T.end, text: 'Try it yourself:\nopen the lab, press Sound.', size: 54, y: 640 },
    { from: T.cta + 0.5, to: T.end, text: URL_TEXT, size: 44, y: 800, color: '0xffd640' },
    { from: T.cta + 6, to: T.end, text: TOY, size: 24, y: 1320, font: FONT, color: '0x8890a8' },
    { from: 0.5, to: T.end, text: 'frequencies over time, 0 to 5 kHz', size: 24, y: 878, x: '40', font: FONT, color: '0x8890a8' },
  ];
  const enc = encoder(out, 'torus-tone-audio.wav', [], textFilter(out, 'torus-tone', texts), 'torus-tone.mp4', frames);

  const splats = torusSplats();
  const engine = gasEngine();
  const cv = new Canvas();
  let ringStart: number[] | null = null;
  let n = 0;
  const even = 20;
  const odd = 41;
  for (let f = 0; f < frames; f += 1) {
    const t = f / FPS;
    if (f > 0) {
      engine.stepForward();
      engine.stepForward();
    }
    if (t >= T.reveal && ringStart === null) {
      if (engine.nextPhase !== 0) throw new Error('the rings must be followed from phase 0');
      ringStart = columnSums(engine.cells);
      n = 0;
    } else if (ringStart) n += 2;
    // From phase 0 the total of even column e is at column e + n after n steps, that of odd column o at
    // o - n (lean-core/NeonCore/Torus.lean, stepForwardN_colSum); stop if the picture ever disagrees.
    const atEven = (even + n) % N;
    const atOdd = (((odd - n) % N) + N) % N;
    if (ringStart) {
      const cols = columnSums(engine.cells);
      if (cols[atEven] !== ringStart[even] || cols[atOdd] !== ringStart[odd]) throw new Error(`frame ${f}: a ring total left its stream`);
    }
    cv.clear();
    const rings = ringStart !== null && t < T.music;
    if (t < T.proof || t >= T.music) {
      const spin = 0.4 + 0.12 * t;
      drawTorus(cv as never, splats, engine.cells, spin, 160, -40, 760, (x: number) => (rings && x === atEven ? EVEN : rings && x === atOdd ? ODD : null));
    } else {
      const x0 = 170;
      const y0 = 80; // the diagonal's top end stays clear of the account mark
      const sz = 540;
      cv.rect(x0, y0 + sz, sz, 2, DIM);
      cv.rect(x0, y0, 2, sz, DIM);
      for (let i = 0; i < sz; i += 1) cv.rect(x0 + i, y0 + sz - i, 2, 2, [60, 70, 100]);
      const shown = Math.min(rows.length, Math.round(((t - T.proof) / 8) * rows.length));
      for (let k = 0; k < shown; k += 1) {
        const px = x0 + Math.round(rows[k].predictedShare * sz);
        const py = y0 + sz - Math.round(rows[k].share * sz);
        cv.rect(px - 3, py - 3, 7, 7, EVEN);
      }
    }
    drawSpectrogram(cv, cols, f);
    drawWave(cv, audio, t, 2.5, t < T.reveal ? ON : t < T.music ? EVEN : [255, 214, 64]);
    await enc.write(cv.px);
  }
  await enc.end();
  console.log(`wrote ${path.join(out, 'torus-tone.mp4')} (${frames} frames, ${T.end} s)`);
}

// ---- one law, 16 numbers ---------------------------------------------------------------------------

async function oneLaw(out: string, air: Float64Array, boards: string, soundTab: string) {
  const T = { law: 0, lean: 13, boards: 28, bach: 45, team: 63, end: 78 };
  const frames = T.end * FPS;
  const airAt = 0;
  const audio = mix(T.end, [{ from: 0, to: T.end, src: air, gain: 0.16 / rms(air, 0, 60 * RATE), offset: airAt, fade: 2 }]);
  // Quieter under the words, full from the Sound tab on.
  for (let i = 0; i < audio.length; i += 1) {
    const t = i / RATE;
    audio[i] *= t < T.bach - 2 ? 0.35 : t < T.bach ? 0.35 + (0.65 * (t - (T.bach - 2))) / 2 : 1;
  }
  fs.writeFileSync(path.join(out, 'one-law-audio.wav'), wavBytes(audio));
  const cols = spectrogramColumns(audio, frames);
  fs.writeFileSync(path.join(out, 'one-law-code.txt'), [
    'theorem hppGasRule_column_period_anyPhase',
    '    (s : State bx by_) (x : Fin (2 * (bx + 1))) :',
    '    colSum (stepForwardN hppGasRule (2 * (bx + 1)) s).grid x',
    '      = colSum s.grid x',
  ].join('\n'), 'utf8');
  fs.writeFileSync(path.join(out, 'one-law-hashes.txt'), [
    'browser (TypeScript)   d7e816ef089fae5c',
    'board 1 (Verilog)      d7e816ef089fae5c',
    'board 2 (Verilog)      d7e816ef089fae5c',
  ].join('\n'), 'utf8');
  const texts: Text[] = [
    { from: 0.5, to: T.lean, text: 'One law: 16 numbers.\nEach 2x2 block becomes another.\nThat is the whole rule.', size: 52, y: 760 },
    { from: T.lean, to: T.boards, text: 'Proved in Lean 4.\n66 theorems, 0 sorry.', size: 50, y: 160 },
    { from: T.lean + 3, to: T.boards, text: 'leanchecker  OK      nanoda  OK', size: 40, y: 760, color: '0x4ade80' },
    { from: T.boards, to: T.bach, text: 'Bit for bit on two small FPGA boards:\nthe same count, the same hash.', size: 44, y: 790 },
    { from: T.bach, to: T.team, text: 'The same rule breathes into a clavichord.\nJ. S. Bach, Air.  Press Sound and hear it.', size: 40, y: 690 },
    { from: T.bach, to: T.team, text: 'frequencies over time, 0 to 5 kHz', size: 24, y: 878, x: '40', font: FONT, color: '0x8890a8' },
    { from: T.team, to: T.end, text: 'Built and checked by one human\nand AI agents in D-PC Messenger.\nTry it: open the lab, press Sound.', size: 46, y: 640 },
    { from: T.team + 0.5, to: T.end, text: URL_TEXT, size: 40, y: 900, color: '0xffd640' },
    { from: T.team + 4, to: T.end, text: TOY, size: 24, y: 1320, font: FONT, color: '0x8890a8' },
  ];
  const code = `drawbox=x=40:y=430:w=1000:h=240:color=0x141c34:t=fill:enable='gte(t,${T.lean + 1})*lt(t,${T.boards})',drawtext=${MONO}:textfile=one-law-code.txt:fontsize=27:line_spacing=14:fontcolor=0x5adcff:x=62:y=460:enable='gte(t,${T.lean + 1})*lt(t,${T.boards})'`;
  const hashes = `drawtext=${MONO}:textfile=one-law-hashes.txt:fontsize=32:line_spacing=16:fontcolor=0x5adcff:x=(w-text_w)/2:y=960:enable='gte(t,${T.boards + 3})*lt(t,${T.bach})'`;
  const images = [
    { file: path.resolve(boards), filter: `scale=1000:-1,crop=1000:640:0:360|overlay=40:100:enable='gte(t,${T.boards})*lt(t,${T.bach})'` },
    { file: path.resolve(soundTab), filter: `scale=-1:560|overlay=(W-w)/2:100:enable='gte(t,${T.bach})*lt(t,${T.team})'` },
  ];
  const enc = encoder(out, 'one-law-audio.wav', images, `${textFilter(out, 'one-law', texts)},${code},${hashes}`, 'one-law.mp4', frames);

  const table = [0, 8, 4, 12, 2, 10, 9, 14, 1, 6, 5, 13, 3, 11, 7, 15];
  const splats = torusSplats();
  const engine = gasEngine();
  const cv = new Canvas();
  for (let f = 0; f < frames; f += 1) {
    const t = f / FPS;
    if (f > 0) {
      engine.stepForward();
      engine.stepForward();
    }
    cv.clear();
    if (t < T.lean) {
      const lit = Math.min(16, Math.floor((t / 6) * 16) + 1); // the 16 entries appear one by one
      for (let i = 0; i < lit; i += 1) {
        const gx = 90 + (i % 4) * 240;
        const gy = 120 + Math.floor(i / 4) * 150;
        const draw = (c: number, ox: number) => {
          for (let b = 0; b < 4; b += 1) cv.rect(gx + ox + (b % 2) * 34, gy + Math.floor(b / 2) * 34, 30, 30, (c >> b) & 1 ? ON : [24, 32, 60]);
        };
        draw(i, 0);
        cv.rect(gx + 76, gy + 32, 26, 4, DIM);
        draw(table[i], 110);
      }
    }
    if (t >= T.bach && t < T.team) {
      drawSpectrogram(cv, cols, f);
      drawWave(cv, audio, t, 2.5, [255, 214, 64]);
    }
    if (t >= T.team) drawTorus(cv as never, splats, engine.cells, 0.4 + 0.12 * t, 290, 60, 500, () => null);
    await enc.write(cv.px);
  }
  await enc.end();
  console.log(`wrote ${path.join(out, 'one-law.mp4')} (${frames} frames, ${T.end} s)`);
}

async function main() {
  const args = process.argv.slice(2);
  const value = (k: string) => {
    const i = args.indexOf(k);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const out = value('--out');
  const airFile = value('--air');
  const starts = value('--starts');
  const boards = value('--boards');
  const soundTab = value('--sound-tab');
  const only = value('--only');
  if (!out || !airFile || !starts || !boards || !soundTab || (only && only !== 'torus-tone' && only !== 'one-law')) {
    console.error('usage: node scripts/showreels.ts --out <dir> --air <air.wav> --starts <starts.jsonl> --boards <photo> --sound-tab <png> [--only torus-tone|one-law]');
    process.exit(2);
  }
  fs.mkdirSync(out, { recursive: true });
  const air = readWav16Mono(airFile);
  if (only !== 'one-law') await torusTone(out, air, starts);
  if (only !== 'torus-tone') await oneLaw(out, air, boards, soundTab);
}

if (process.argv[1]?.endsWith('showreels.ts')) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
