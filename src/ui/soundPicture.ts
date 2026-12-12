/**
 * A picture of a rendered sound for the Sound tab (Mike, team chat 175-177 of 2026-12-11): its
 * frequencies over time from 0 to 5 kHz, each column scaled to its own loudest bin as in the showreels
 * (scripts/showreels.ts), and the waveform below; a playhead follows the player. Display only: it is drawn
 * from the canonical PCM and changes nothing.
 */
const FFT_SIZE = 1024;
const MAX_HZ = 5000;
/**
 * A column is scaled to its own loudest bin, but to no less than this log10 power, about 60 dB under a
 * full-scale tone (log10 power 4.8 with this window): silence stays black and a tone at the last bit
 * dark, while a quiet passage still shows its lines.
 */
const SILENCE = -1.2;

export interface SoundPicture {
  columns: number;
  bins: number;
  /** columns x bins, 0..1, column-major */
  spectrogram: Float32Array;
  /** per column: min and max of the waveform, -1..1 */
  waveform: Float32Array;
}

function fft(re: Float64Array, im: Float64Array): void {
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
        const xr = re[i + k + len / 2] * wr - im[i + k + len / 2] * wi;
        const xi = re[i + k + len / 2] * wi + im[i + k + len / 2] * wr;
        re[i + k + len / 2] = re[i + k] - xr;
        im[i + k + len / 2] = im[i + k] - xi;
        re[i + k] += xr;
        im[i + k] += xi;
      }
    }
  }
}

/** The picture of 16-bit little-endian mono PCM at `rate`, `columns` wide. */
export function soundPicture(pcm: Uint8Array, rate: number, columns: number): SoundPicture {
  const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const samples = pcm.byteLength >> 1;
  const sample = (i: number) => (i >= 0 && i < samples ? view.getInt16(i * 2, true) / 32768 : 0);
  const bins = Math.max(1, Math.floor((MAX_HZ * FFT_SIZE) / rate));
  const spectrogram = new Float32Array(columns * bins);
  const waveform = new Float32Array(columns * 2);
  const re = new Float64Array(FFT_SIZE);
  const im = new Float64Array(FFT_SIZE);
  for (let c = 0; c < columns; c += 1) {
    const from = Math.floor((c * samples) / columns);
    const to = Math.max(from + 1, Math.floor(((c + 1) * samples) / columns));
    let lo = 0;
    let hi = 0;
    for (let i = from; i < to; i += 1) {
      const x = sample(i);
      if (x < lo) lo = x;
      if (x > hi) hi = x;
    }
    waveform[2 * c] = lo;
    waveform[2 * c + 1] = hi;
    const centre = (from + to) >> 1;
    for (let i = 0; i < FFT_SIZE; i += 1) {
      re[i] = sample(centre - FFT_SIZE / 2 + i) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FFT_SIZE));
      im[i] = 0;
    }
    fft(re, im);
    let top = 0;
    for (let b = 0; b < bins; b += 1) {
      const m = Math.log10(1e-9 + re[b + 1] * re[b + 1] + im[b + 1] * im[b + 1]);
      spectrogram[c * bins + b] = m;
      if (b === 0 || m > top) top = m;
    }
    // a column scales to its own loudest bin, but never to one below SILENCE: silence stays black
    // (Zcode, team chat 181 of 2026-12-11; scripts/showreels.ts floors it the same way)
    top = Math.max(top, SILENCE);
    for (let b = 0; b < bins; b += 1) {
      // 4 decades below the column's loudest bin is black
      spectrogram[c * bins + b] = Math.max(0, Math.min(1, 1 + (spectrogram[c * bins + b] - top) / 4));
    }
  }
  return { columns, bins, spectrogram, waveform };
}

function heat(v: number): [number, number, number] {
  // near black, through orange, to yellow, as in the showreels
  return [Math.round(255 * Math.min(1, v * 1.5)), Math.round(214 * Math.max(0, (v - 0.4) / 0.6)), Math.round(20 + 40 * (1 - v))];
}

/** Draws the picture: spectrogram on top, waveform below, and the playhead at `fraction` (0..1) of the sound. */
export function drawSoundPicture(canvas: HTMLCanvasElement, pic: SoundPicture, fraction: number, cache?: { image?: ImageData }): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  const specH = Math.round(h * 0.7);
  if (!cache?.image || cache.image.width !== w || cache.image.height !== h) {
    const img = ctx.createImageData(w, h);
    for (let x = 0; x < w; x += 1) {
      const c = Math.min(pic.columns - 1, Math.floor((x * pic.columns) / w));
      for (let y = 0; y < specH; y += 1) {
        const b = Math.min(pic.bins - 1, Math.floor(((specH - 1 - y) * pic.bins) / specH));
        const [r, g, bl] = heat(pic.spectrogram[c * pic.bins + b]);
        const p = 4 * (y * w + x);
        img.data[p] = r;
        img.data[p + 1] = g;
        img.data[p + 2] = bl;
        img.data[p + 3] = 255;
      }
      const mid = specH + (h - specH) / 2;
      const half = (h - specH) / 2 - 2;
      const yTop = Math.round(mid - pic.waveform[2 * c + 1] * half);
      const yBot = Math.round(mid - pic.waveform[2 * c] * half);
      for (let y = specH; y < h; y += 1) {
        const on = y >= yTop && y <= yBot;
        const p = 4 * (y * w + x);
        img.data[p] = on ? 255 : 8;
        img.data[p + 1] = on ? 214 : 12;
        img.data[p + 2] = on ? 64 : 22;
        img.data[p + 3] = 255;
      }
    }
    if (cache) cache.image = img;
    ctx.putImageData(img, 0, 0);
  } else {
    ctx.putImageData(cache.image, 0, 0);
  }
  const x = Math.round(Math.max(0, Math.min(1, fraction)) * (w - 1));
  ctx.fillStyle = 'rgba(90, 220, 255, 0.9)';
  ctx.fillRect(x, 0, 2, h);
}
