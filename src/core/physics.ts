import { MargolusEngine } from './engine.ts';
import { createPRNG } from './prng.ts';
import type {
  BlockMomentumResult,
  ComponentTrack,
  ComponentTrackingResult,
  ConnectedComponentSummary,
  ConnectedComponentsResult,
  DensityPerturbationResult,
  LoschmidtEchoResult,
  LoschmidtEchoSample,
  ModeDiffusionResult,
  ModeDiffusionSample,
  PhysicsSnapshotResult,
  StructureFactorMode,
  StructureFactorRadialBin,
  StructureFactorResult,
} from './types.ts';

function round6(n: number): number {
  return Math.round(n * 1_000_000) / 1_000_000;
}

function isPowerOfTwo(n: number): boolean {
  return Number.isInteger(n) && n >= 2 && (n & (n - 1)) === 0;
}

/**
 * In-place iterative Cooley-Tukey radix-2 complex 1D FFT.
 */
export function fft1dRadix2(re: Float64Array, im: Float64Array, inverse = false): void {
  const n = re.length;
  if (!isPowerOfTwo(n) || im.length !== n) {
    throw new Error(`FFT length must be a power of 2 >= 2 (got ${n}).`);
  }

  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    while (j & bit) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      const ti = im[i];
      re[i] = re[j];
      im[i] = im[j];
      re[j] = tr;
      im[j] = ti;
    }
  }

  const sign = inverse ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const angleStep = (sign * 2 * Math.PI) / len;
    const wLenCos = Math.cos(angleStep);
    const wLenSin = Math.sin(angleStep);

    for (let start = 0; start < n; start += len) {
      let wRe = 1;
      let wIm = 0;
      for (let k = 0; k < half; k += 1) {
        const iEven = start + k;
        const iOdd = iEven + half;
        const tRe = wRe * re[iOdd] - wIm * im[iOdd];
        const tIm = wRe * im[iOdd] + wIm * re[iOdd];

        re[iOdd] = re[iEven] - tRe;
        im[iOdd] = im[iEven] - tIm;
        re[iEven] += tRe;
        im[iEven] += tIm;

        const nextWRe = wRe * wLenCos - wIm * wLenSin;
        wIm = wRe * wLenSin + wIm * wLenCos;
        wRe = nextWRe;
      }
    }
  }

  if (inverse) {
    for (let i = 0; i < n; i += 1) {
      re[i] /= n;
      im[i] /= n;
    }
  }
}

/**
 * Computes the exact periodic 2D structure factor S(k) via separable radix-2 2D FFT
 * of mean-subtracted density fluctuations delta_rho(x, y) = c(x, y) - rho.
 */
export function computeStructureFactor(
  engine: MargolusEngine,
  radialBinCount = 16,
): StructureFactorResult {
  const { width, height, cells } = engine;
  if (!isPowerOfTwo(width) || !isPowerOfTwo(height)) {
    throw new Error(`Structure factor requires power-of-2 dimensions (got ${width}x${height}).`);
  }
  if (!Number.isInteger(radialBinCount) || radialBinCount < 2 || radialBinCount > 128) {
    throw new Error('radialBinCount must be an integer between 2 and 128.');
  }

  const totalCells = width * height;
  const liveCells = engine.getLiveCount();
  const density = liveCells / totalCells;

  if (liveCells === 0) {
    const emptyBins: StructureFactorRadialBin[] = [];
    const kMax = Math.PI * Math.SQRT2;
    for (let b = 0; b < radialBinCount; b += 1) {
      emptyBins.push({
        k: round6(((b + 0.5) / radialBinCount) * kMax),
        meanS: 0,
        modeCount: 0,
      });
    }
    return {
      width,
      height,
      liveCells: 0,
      density: 0,
      expectedWhiteNoiseS: 1,
      parsevalMeanS: 0,
      dcPower: 0,
      fundamentalModes: { kx1: 0, ky1: 0 },
      radialBins: emptyBins,
      topModes: [],
    };
  }

  const reGrid = new Float64Array(totalCells);
  const imGrid = new Float64Array(totalCells);
  for (let i = 0; i < totalCells; i += 1) {
    reGrid[i] = cells[i] - density;
  }

  // Row-wise 1D FFTs
  const rowRe = new Float64Array(width);
  const rowIm = new Float64Array(width);
  for (let y = 0; y < height; y += 1) {
    const rowOff = y * width;
    for (let x = 0; x < width; x += 1) {
      rowRe[x] = reGrid[rowOff + x];
      rowIm[x] = 0;
    }
    fft1dRadix2(rowRe, rowIm, false);
    for (let x = 0; x < width; x += 1) {
      reGrid[rowOff + x] = rowRe[x];
      imGrid[rowOff + x] = rowIm[x];
    }
  }

  // Column-wise 1D FFTs
  const colRe = new Float64Array(height);
  const colIm = new Float64Array(height);
  for (let x = 0; x < width; x += 1) {
    for (let y = 0; y < height; y += 1) {
      const idx = y * width + x;
      colRe[y] = reGrid[idx];
      colIm[y] = imGrid[idx];
    }
    fft1dRadix2(colRe, colIm, false);
    for (let y = 0; y < height; y += 1) {
      const idx = y * width + x;
      reGrid[idx] = colRe[y];
      imGrid[idx] = colIm[y];
    }
  }

  const binSumS = new Float64Array(radialBinCount);
  const binSumK = new Float64Array(radialBinCount);
  const binCounts = new Int32Array(radialBinCount);
  const kMax = Math.PI * Math.SQRT2;

  const topModes: StructureFactorMode[] = [];
  let sumAllS = 0;
  let dcPower = 0;
  let kx1 = 0;
  let ky1 = 0;

  for (let iy = 0; iy < height; iy += 1) {
    const my = iy <= height >> 1 ? iy : iy - height;
    const ky = (2 * Math.PI * my) / height;
    const rowOff = iy * width;

    for (let ix = 0; ix < width; ix += 1) {
      const mx = ix <= width >> 1 ? ix : ix - width;
      const kx = (2 * Math.PI * mx) / width;
      const idx = rowOff + ix;
      const power = reGrid[idx] * reGrid[idx] + imGrid[idx] * imGrid[idx];
      const sVal = power / liveCells;
      sumAllS += sVal;

      if (ix === 0 && iy === 0) {
        dcPower = sVal;
        continue;
      }
      if (ix === 1 && iy === 0) {
        kx1 = sVal;
      }
      if (ix === 0 && iy === 1) {
        ky1 = sVal;
      }

      const kMag = Math.hypot(kx, ky);
      const binIdx = Math.min(
        radialBinCount - 1,
        Math.floor((kMag / kMax) * radialBinCount),
      );
      binSumS[binIdx] += sVal;
      binSumK[binIdx] += kMag;
      binCounts[binIdx] += 1;

      if (topModes.length < 8) {
        topModes.push({ mx, my, k: round6(kMag), S: round6(sVal) });
        topModes.sort((a, b) => b.S - a.S);
      } else if (sVal > topModes[7].S) {
        topModes[7] = { mx, my, k: round6(kMag), S: round6(sVal) };
        topModes.sort((a, b) => b.S - a.S);
      }
    }
  }

  const radialBins: StructureFactorRadialBin[] = [];
  for (let b = 0; b < radialBinCount; b += 1) {
    const count = binCounts[b];
    radialBins.push({
      k: round6(count > 0 ? binSumK[b] / count : ((b + 0.5) / radialBinCount) * kMax),
      meanS: round6(count > 0 ? binSumS[b] / count : 0),
      modeCount: count,
    });
  }

  return {
    width,
    height,
    liveCells,
    density: round6(density),
    expectedWhiteNoiseS: round6(1 - density),
    parsevalMeanS: round6(sumAllS / totalCells),
    dcPower: round6(dcPower),
    fundamentalModes: {
      kx1: round6(kx1),
      ky1: round6(ky1),
    },
    radialBins,
    topModes,
  };
}

/**
 * Evaluates microscopic momentum on the active nextPhase 2x2 partition:
 * 1) Canonical single-particle block momentum for isolated states code in {1, 2, 4, 8}.
 * 2) Exact 1-step rule displacement current (jx, jy) summed over every 2x2 block transition.
 */
export function measureBlockMomentum(engine: MargolusEngine): BlockMomentumResult {
  const { width, height, cells, nextPhase, rule } = engine;
  const liveCells = engine.getLiveCount();

  let n1 = 0;
  let n2 = 0;
  let n4 = 0;
  let n8 = 0;
  let jx = 0;
  let jy = 0;

  for (let by = 0; by < height; by += 2) {
    const y0 = (by + nextPhase) % height;
    const y1 = (by + nextPhase + 1) % height;
    const row0 = y0 * width;
    const row1 = y1 * width;

    for (let bx = 0; bx < width; bx += 2) {
      const x0 = (bx + nextPhase) % width;
      const x1 = (bx + nextPhase + 1) % width;

      const inp =
        cells[row0 + x0] |
        (cells[row0 + x1] << 1) |
        (cells[row1 + x0] << 2) |
        (cells[row1 + x1] << 3);

      if (inp === 1) n1 += 1;
      else if (inp === 2) n2 += 1;
      else if (inp === 4) n4 += 1;
      else if (inp === 8) n8 += 1;

      const out = rule[inp];
      const inX = ((inp >> 1) & 1) + ((inp >> 3) & 1);
      const outX = ((out >> 1) & 1) + ((out >> 3) & 1);
      const inY = ((inp >> 2) & 1) + ((inp >> 3) & 1);
      const outY = ((out >> 2) & 1) + ((out >> 3) & 1);
      jx += outX - inX;
      jy += outY - inY;
    }
  }

  return {
    nextPhase,
    singleParticleCounts: {
      se: n1,
      sw: n2,
      ne: n4,
      nw: n8,
      total: n1 + n2 + n4 + n8,
    },
    canonicalMomentum: {
      px: n1 - n2 + n4 - n8,
      py: n1 + n2 - n4 - n8,
    },
    ruleDisplacementCurrent: {
      jx,
      jy,
      meanVx: liveCells > 0 ? round6(jx / liveCells) : 0,
      meanVy: liveCells > 0 ? round6(jy / liveCells) : 0,
    },
  };
}

const DIRS_4: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

const DIRS_8: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [-1, 1],
  [1, -1],
  [-1, -1],
];

interface CollectedComponents {
  components: ConnectedComponentSummary[];
  totalLiveCells: number;
  maxSize: number;
  isolatedSingletons: number;
  sizeHistogram: Record<string, number>;
}

function collectConnectedComponents(
  engine: MargolusEngine,
  connectivity: 4 | 8,
): CollectedComponents {
  const { width, height, cells } = engine;
  const totalCells = width * height;
  const visited = new Uint8Array(totalCells);
  const queue = new Int32Array(totalCells);
  const dirs = connectivity === 8 ? DIRS_8 : DIRS_4;
  const twoPiOverW = (2 * Math.PI) / width;
  const twoPiOverH = (2 * Math.PI) / height;

  const sizeHistogram: Record<string, number> = {};
  const components: ConnectedComponentSummary[] = [];
  let totalLiveCells = 0;
  let maxSize = 0;
  let isolatedSingletons = 0;

  for (let start = 0; start < totalCells; start += 1) {
    if (cells[start] !== 1 || visited[start] === 1) continue;

    let head = 0;
    let tail = 0;
    queue[tail] = start;
    tail += 1;
    visited[start] = 1;

    let sumCosX = 0;
    let sumSinX = 0;
    let sumCosY = 0;
    let sumSinY = 0;

    while (head < tail) {
      const idx = queue[head];
      head += 1;
      const x = idx % width;
      const y = (idx / width) | 0;

      const ax = x * twoPiOverW;
      const ay = y * twoPiOverH;
      sumCosX += Math.cos(ax);
      sumSinX += Math.sin(ax);
      sumCosY += Math.cos(ay);
      sumSinY += Math.sin(ay);

      for (let d = 0; d < dirs.length; d += 1) {
        const nx = (x + dirs[d][0] + width) % width;
        const ny = (y + dirs[d][1] + height) % height;
        const nIdx = ny * width + nx;
        if (cells[nIdx] === 1 && visited[nIdx] === 0) {
          visited[nIdx] = 1;
          queue[tail] = nIdx;
          tail += 1;
        }
      }
    }

    const size = tail;
    totalLiveCells += size;
    if (size > maxSize) maxSize = size;
    if (size === 1) isolatedSingletons += 1;

    const key = String(size);
    sizeHistogram[key] = (sizeHistogram[key] ?? 0) + 1;

    const rx = Math.hypot(sumCosX / size, sumSinX / size);
    const ry = Math.hypot(sumCosY / size, sumSinY / size);
    const cx = rx > 1e-9 ? round6((((Math.atan2(sumSinX / size, sumCosX / size) / twoPiOverW) + width) % width)) : null;
    const cy = ry > 1e-9 ? round6((((Math.atan2(sumSinY / size, sumCosY / size) / twoPiOverH) + height) % height)) : null;

    components.push({ size, cx, cy });
  }

  components.sort((a, b) => b.size - a.size);

  return {
    components,
    totalLiveCells,
    maxSize,
    isolatedSingletons,
    sizeHistogram,
  };
}

/**
 * Counts toroidal connected components via iterative BFS and computes circular centroids.
 */
export function measureConnectedComponents(
  engine: MargolusEngine,
  connectivity: 4 | 8 = 4,
): ConnectedComponentsResult {
  const collected = collectConnectedComponents(engine, connectivity);
  const componentCount = collected.components.length;
  return {
    connectivity,
    componentCount,
    totalLiveCells: collected.totalLiveCells,
    maxSize: collected.maxSize,
    meanSize: componentCount > 0 ? round6(collected.totalLiveCells / componentCount) : 0,
    isolatedSingletons: collected.isolatedSingletons,
    sizeHistogram: collected.sizeHistogram,
    topComponents: collected.components.slice(0, 16),
  };
}

export interface ComponentTrackingOptions {
  deltaSteps?: number;
  connectivity?: 4 | 8;
  maxMatchDistance?: number;
}

function wrapSignedDelta(a: number, b: number, period: number): number {
  let d = b - a;
  if (d > period / 2) d -= period;
  if (d < -period / 2) d += period;
  return d;
}

/**
 * Tracks equal-mass localized toroidal connected components across `deltaSteps`
 * forward steps via intermediate unwrapping steps so full torus crossings never alias
 * (non-mutating).
 */
export function trackConnectedComponents(
  engine: MargolusEngine,
  opts?: ComponentTrackingOptions,
): ComponentTrackingResult {
  const deltaSteps = opts?.deltaSteps ?? 2;
  if (!Number.isInteger(deltaSteps) || deltaSteps < 1 || deltaSteps > 64) {
    throw new Error('Field "deltaSteps" must be an integer between 1 and 64.');
  }
  const connectivity: 4 | 8 = opts?.connectivity ?? 4;
  if (connectivity !== 4 && connectivity !== 8) {
    throw new Error('Field "connectivity" must be 4 or 8.');
  }
  if (opts?.maxMatchDistance !== undefined && (!Number.isFinite(opts.maxMatchDistance) || opts.maxMatchDistance < 1)) {
    throw new Error('Field "maxMatchDistance" must be a finite number >= 1.');
  }

  const minDim = Math.min(engine.width, engine.height);
  const maxChunk = minDim >= 16 ? 4 : minDim >= 8 ? 2 : 1;
  const unwrapStride = Math.min(deltaSteps, maxChunk);

  const blockMomentumBefore = measureBlockMomentum(engine);
  const beforeList = collectConnectedComponents(engine, connectivity).components.filter(
    (c): c is { size: number; cx: number; cy: number } => c.cx !== null && c.cy !== null,
  );

  interface ActiveTrack {
    mass: number;
    startX: number;
    startY: number;
    currX: number;
    currY: number;
    cumDx: number;
    cumDy: number;
  }

  let activeTracks: ActiveTrack[] = beforeList.map((c) => ({
    mass: c.size,
    startX: c.cx,
    startY: c.cy,
    currX: c.cx,
    currY: c.cy,
    cumDx: 0,
    cumDy: 0,
  }));

  const clone = new MargolusEngine({
    width: engine.width,
    height: engine.height,
    rule: Array.from(engine.rule),
    nextPhase: engine.nextPhase,
    stepCount: engine.stepCount,
  });
  clone.loadState(engine.cells, engine.nextPhase, engine.stepCount);

  let remaining = deltaSteps;
  let lastAfterCount = beforeList.length;

  while (remaining > 0) {
    const chunk = Math.min(remaining, maxChunk);
    remaining -= chunk;
    for (let s = 0; s < chunk; s += 1) {
      clone.stepForward();
    }

    const nextList = collectConnectedComponents(clone, connectivity).components.filter(
      (c): c is { size: number; cx: number; cy: number } => c.cx !== null && c.cy !== null,
    );
    lastAfterCount = nextList.length;

    const perChunkBudget = opts?.maxMatchDistance ?? Math.max(4, chunk * 2 + 2);
    const chunkMaxDistance = Math.min(minDim / 2 - 1e-6, perChunkBudget);

    const candidates: Array<{ bi: number; ai: number; dist: number; dx: number; dy: number }> = [];
    for (let bi = 0; bi < activeTracks.length; bi += 1) {
      const b = activeTracks[bi];
      for (let ai = 0; ai < nextList.length; ai += 1) {
        const a = nextList[ai];
        if (a.size !== b.mass) continue;
        const dx = wrapSignedDelta(b.currX, a.cx, engine.width);
        const dy = wrapSignedDelta(b.currY, a.cy, engine.height);
        const dist = Math.hypot(dx, dy);
        if (dist <= chunkMaxDistance) {
          candidates.push({ bi, ai, dist, dx, dy });
        }
      }
    }
    candidates.sort((u, v) => u.dist - v.dist);

    const usedBefore = new Uint8Array(activeTracks.length);
    const usedAfter = new Uint8Array(nextList.length);
    const survived: ActiveTrack[] = [];

    for (const cand of candidates) {
      if (usedBefore[cand.bi] || usedAfter[cand.ai]) continue;
      usedBefore[cand.bi] = 1;
      usedAfter[cand.ai] = 1;
      const prev = activeTracks[cand.bi];
      const next = nextList[cand.ai];
      survived.push({
        mass: prev.mass,
        startX: prev.startX,
        startY: prev.startY,
        currX: next.cx,
        currY: next.cy,
        cumDx: prev.cumDx + cand.dx,
        cumDy: prev.cumDy + cand.dy,
      });
    }

    activeTracks = survived;
  }

  const blockMomentumAfter = measureBlockMomentum(clone);
  const tracks: ComponentTrack[] = [];
  let totalPx = 0;
  let totalPy = 0;

  for (const t of activeTracks) {
    const vx = t.cumDx / deltaSteps;
    const vy = t.cumDy / deltaSteps;
    const px = t.mass * vx;
    const py = t.mass * vy;
    totalPx += px;
    totalPy += py;
    tracks.push({
      mass: t.mass,
      startX: t.startX,
      startY: t.startY,
      endX: t.currX,
      endY: t.currY,
      dx: round6(t.cumDx),
      dy: round6(t.cumDy),
      vx: round6(vx),
      vy: round6(vy),
      px: round6(px),
      py: round6(py),
      windingX: Math.round((t.startX + t.cumDx - t.currX) / engine.width),
      windingY: Math.round((t.startY + t.cumDy - t.currY) / engine.height),
    });
  }

  tracks.sort((u, v) => v.mass - u.mass || Math.hypot(v.vx, v.vy) - Math.hypot(u.vx, u.vy));

  return {
    deltaSteps,
    unwrapStride,
    connectivity,
    matchedCount: tracks.length,
    unmatchedBefore: beforeList.length - tracks.length,
    unmatchedAfter: lastAfterCount - tracks.length,
    tracks,
    totalTrackedMomentum: {
      px: round6(totalPx),
      py: round6(totalPy),
    },
    blockMomentumBefore,
    blockMomentumAfter,
  };
}

export function measurePhysicsSnapshot(
  engine: MargolusEngine,
  opts?: { connectivity?: 4 | 8; radialBins?: number },
): PhysicsSnapshotResult {
  const connectivity = opts?.connectivity ?? 4;
  const radialBins = opts?.radialBins ?? 16;
  return {
    structureFactor: computeStructureFactor(engine, radialBins),
    momentum: measureBlockMomentum(engine),
    components: measureConnectedComponents(engine, connectivity),
  };
}

/**
 * `amplitudeChangesSign` is set when the normalized mode amplitude falls below this anywhere in the
 * series: the mirror of the 0.15 cutoff of the fit (option 3A of team chat #286, Mike #290).
 */
export const AMPLITUDE_SIGN_CHANGE_THRESHOLD = -0.15;

export interface ModeDiffusionOptions {
  baseDensity?: number;
  amplitude?: number;
  modeIndex?: 1 | 2 | 4;
  steps?: number;
  sampleEvery?: number;
  trials?: number;
  seed?: string;
}

/**
 * Estimates the macroscopic diffusion coefficient D from exponential relaxation
 * of a sinusoidal density wave M(t) = (2 / (W*H)) * sum cos(k*x) c(x,y) ~ M(0) * exp(-D * k^2 * t).
 * Runs in an isolated engine ensemble without mutating the caller's engine.
 */
export function measureModeDiffusion(
  engine: MargolusEngine,
  opts?: ModeDiffusionOptions,
): ModeDiffusionResult {
  const { width, height } = engine;
  const rule = Array.from(engine.rule);

  const baseDensity = opts?.baseDensity ?? 0.25;
  if (typeof baseDensity !== 'number' || !Number.isFinite(baseDensity) || baseDensity < 0.05 || baseDensity > 0.95) {
    throw new Error('Field "baseDensity" must be a finite number between 0.05 and 0.95.');
  }

  const maxAllowedAmp = Math.min(0.45, baseDensity - 0.001, 1 - baseDensity - 0.001);
  const defaultAmp = Math.max(0.01, Math.min(0.12, maxAllowedAmp));
  const amplitude = opts?.amplitude ?? round6(defaultAmp);
  if (
    typeof amplitude !== 'number' ||
    !Number.isFinite(amplitude) ||
    amplitude < 0.01 ||
    baseDensity + amplitude > 1 ||
    baseDensity - amplitude < 0
  ) {
    throw new Error('Field "amplitude" must be >= 0.01 and satisfy 0 <= baseDensity +/- amplitude <= 1.');
  }

  const modeIndex = opts?.modeIndex ?? 1;
  if (modeIndex !== 1 && modeIndex !== 2 && modeIndex !== 4) {
    throw new Error('Field "modeIndex" must be 1, 2, or 4.');
  }

  const steps = opts?.steps ?? 120;
  if (!Number.isInteger(steps) || steps < 10 || steps > 2000) {
    throw new Error('Field "steps" must be an integer between 10 and 2000.');
  }

  const sampleEvery = opts?.sampleEvery ?? 2;
  if (!Number.isInteger(sampleEvery) || sampleEvery < 1 || sampleEvery > steps) {
    throw new Error(`Field "sampleEvery" must be an integer between 1 and ${steps}.`);
  }

  const trials = opts?.trials ?? 4;
  if (!Number.isInteger(trials) || trials < 1 || trials > 16) {
    throw new Error('Field "trials" must be an integer between 1 and 16.');
  }

  const seed = (opts?.seed ?? 'diffusion-1').trim();
  if (seed.length === 0) {
    throw new Error('Field "seed" must not be empty.');
  }

  const k = (2 * Math.PI * modeIndex) / width;
  const cosX = new Float64Array(width);
  for (let x = 0; x < width; x += 1) {
    cosX[x] = Math.cos(k * x);
  }

  const sampleSteps: number[] = [];
  for (let s = 0; s <= steps; s += 1) {
    if (s === 0 || s % sampleEvery === 0 || s === steps) {
      sampleSteps.push(s);
    }
  }
  const ampSums = new Float64Array(sampleSteps.length);
  const totalCells = width * height;

  const projectCosineMode = (cells: Uint8Array): number => {
    let sum = 0;
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      for (let x = 0; x < width; x += 1) {
        if (cells[row + x] === 1) {
          sum += cosX[x];
        }
      }
    }
    return (2 * sum) / totalCells;
  };

  for (let trial = 0; trial < trials; trial += 1) {
    const rand = createPRNG(`${seed}#${trial}`);
    const probe = new MargolusEngine({ width, height, rule });
    const initCells = new Uint8Array(totalCells);
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      for (let x = 0; x < width; x += 1) {
        const p = Math.max(0, Math.min(1, baseDensity + amplitude * cosX[x]));
        if (rand() < p) {
          initCells[row + x] = 1;
        }
      }
    }
    probe.loadState(initCells, 0, 0);

    let samplePtr = 0;
    ampSums[samplePtr] += projectCosineMode(probe.cells);
    samplePtr += 1;

    for (let s = 1; s <= steps; s += 1) {
      probe.stepForward();
      if (samplePtr < sampleSteps.length && s === sampleSteps[samplePtr]) {
        ampSums[samplePtr] += projectCosineMode(probe.cells);
        samplePtr += 1;
      }
    }
  }

  const initialModeAmplitude = ampSums[0] / trials;
  const series: ModeDiffusionSample[] = [];
  for (let i = 0; i < sampleSteps.length; i += 1) {
    const meanAmplitude = ampSums[i] / trials;
    series.push({
      step: sampleSteps[i],
      meanAmplitude: round6(meanAmplitude),
      normalizedAmplitude:
        Math.abs(initialModeAmplitude) > 1e-12
          ? round6(meanAmplitude / initialModeAmplitude)
          : 0,
    });
  }

  // Fit y(t) = ln(M(t) / M(0)) = -lambda * t through origin where M(t) remains well above noise
  const fitX: number[] = [];
  const fitY: number[] = [];
  if (initialModeAmplitude > 1e-9) {
    for (let i = 1; i < series.length; i += 1) {
      const ratio = (ampSums[i] / trials) / initialModeAmplitude;
      if (ratio <= 0.15) break;
      fitX.push(sampleSteps[i]);
      fitY.push(Math.log(ratio));
    }
  }

  let fittedDecayRate = 0;
  let rSquared = 0;
  if (fitX.length >= 2) {
    let sumXX = 0;
    let sumXY = 0;
    let meanY = 0;
    for (let i = 0; i < fitX.length; i += 1) {
      sumXX += fitX[i] * fitX[i];
      sumXY += fitX[i] * fitY[i];
      meanY += fitY[i];
    }
    meanY /= fitY.length;

    const slope = sumXX > 0 ? sumXY / sumXX : 0; // y = slope * t, decayRate = -slope
    fittedDecayRate = Math.max(0, -slope);

    let ssTot = 0;
    let ssRes = 0;
    for (let i = 0; i < fitX.length; i += 1) {
      const pred = -fittedDecayRate * fitX[i];
      ssRes += (fitY[i] - pred) * (fitY[i] - pred);
      ssTot += (fitY[i] - meanY) * (fitY[i] - meanY);
    }
    if (ssTot > 1e-12) {
      rSquared = Math.max(0, Math.min(1, 1 - ssRes / ssTot));
    } else if (ssRes <= 1e-12) {
      rSquared = 1;
    }
  }

  const finalModeAmplitude = ampSums[ampSums.length - 1] / trials;
  const diffusionCoefficientD = k > 0 ? fittedDecayRate / (k * k) : 0;
  // Over the whole series, not the fit window, which stops before an inversion (Anti #288).
  const amplitudeChangesSign =
    initialModeAmplitude > 1e-9 &&
    series.some((sample) => sample.normalizedAmplitude < AMPLITUDE_SIGN_CHANGE_THRESHOLD);

  return {
    scope: 'rule-ensemble-probe',
    usesCurrentField: false,
    width,
    height,
    baseDensity: round6(baseDensity),
    amplitude: round6(amplitude),
    modeIndex,
    wavenumberK: round6(k),
    steps,
    sampleEvery,
    trials,
    seed,
    initialModeAmplitude: round6(initialModeAmplitude),
    finalModeAmplitude: round6(finalModeAmplitude),
    fittedDecayRate: round6(fittedDecayRate),
    diffusionCoefficientD: round6(diffusionCoefficientD),
    rSquared: round6(rSquared),
    amplitudeChangesSign,
    series,
  };
}

export interface DensityPerturbationOptions {
  baseDensity?: number;
  amplitude?: number;
  modeIndices?: [number, number];
  steps?: number;
  sampleEvery?: number;
  trials?: number;
  seed?: string;
}

/** Largest `|m|` and `|n|` the protocol accepts; the probe also keeps at least 4 cells per wavelength. */
export const MAX_DENSITY_PERTURBATION_MODE_INDEX = 16;

/**
 * Why `modeIndices` is refused on a `width` x `height` torus, or `null` when it is two integers, not
 * both 0, with at least 4 cells per wavelength along each axis and |m|, |n| <= 16.
 */
export function modeIndicesProblem(value: unknown, width: number, height: number): string | null {
  const maxM = Math.min(MAX_DENSITY_PERTURBATION_MODE_INDEX, Math.floor(width / 4));
  const maxN = Math.min(MAX_DENSITY_PERTURBATION_MODE_INDEX, Math.floor(height / 4));
  const ok =
    Array.isArray(value) &&
    value.length === 2 &&
    Number.isInteger(value[0]) &&
    Number.isInteger(value[1]) &&
    !(value[0] === 0 && value[1] === 0) &&
    Math.abs(value[0]) <= maxM &&
    Math.abs(value[1]) <= maxN;
  return ok
    ? null
    : `Field "modeIndices" must be two integers [m, n], not both 0, with |m| <= ${maxM} and |n| <= ${maxN}.`;
}

/** Step positions where `series` changes sign, linearly interpolated between samples. */
export function signChangeSteps(series: readonly ModeDiffusionSample[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < series.length; i += 1) {
    const a = series[i - 1].meanAmplitude;
    const b = series[i].meanAmplitude;
    if ((a > 0 && b <= 0) || (a < 0 && b >= 0)) {
      if (a === b) continue;
      out.push(series[i - 1].step + ((series[i].step - series[i - 1].step) * a) / (a - b));
    }
  }
  return out;
}

/**
 * The relaxation of an initial periodic density perturbation along the wave vector
 * `k = (2 pi m / W, 2 pi n / H)`: each of `trials` fields is drawn with probability
 * `baseDensity + amplitude * cos(k . r)`, stepped with the active rule, and projected on that cosine,
 * `M(t) = (2 / (W*H)) * sum c(r) cos(k . r)`. Reports the ensemble-mean series and the period of its
 * oscillation. Like `measureModeDiffusion` it ignores the caller's field and does not mutate it.
 */
export function measureDensityPerturbation(
  engine: MargolusEngine,
  opts?: DensityPerturbationOptions,
): DensityPerturbationResult {
  const { width, height } = engine;
  const rule = Array.from(engine.rule);

  const baseDensity = opts?.baseDensity ?? 0.25;
  if (typeof baseDensity !== 'number' || !Number.isFinite(baseDensity) || baseDensity < 0.05 || baseDensity > 0.95) {
    throw new Error('Field "baseDensity" must be a finite number between 0.05 and 0.95.');
  }
  const maxAllowedAmp = Math.min(0.45, baseDensity - 0.001, 1 - baseDensity - 0.001);
  const amplitude = opts?.amplitude ?? round6(Math.max(0.01, Math.min(0.12, maxAllowedAmp)));
  if (
    typeof amplitude !== 'number' ||
    !Number.isFinite(amplitude) ||
    amplitude < 0.01 ||
    amplitude > 0.45 ||
    baseDensity + amplitude > 1 ||
    baseDensity - amplitude < 0
  ) {
    throw new Error('Field "amplitude" must be >= 0.01, <= 0.45, and satisfy 0 <= baseDensity +/- amplitude <= 1.');
  }

  const modeIndices = opts?.modeIndices ?? [1, 1];
  const modeProblem = modeIndicesProblem(modeIndices, width, height);
  if (modeProblem) throw new Error(modeProblem);
  const [m, n] = modeIndices;

  const steps = opts?.steps ?? 200;
  if (!Number.isInteger(steps) || steps < 10 || steps > 2000) {
    throw new Error('Field "steps" must be an integer between 10 and 2000.');
  }
  const sampleEvery = opts?.sampleEvery ?? 1;
  if (!Number.isInteger(sampleEvery) || sampleEvery < 1 || sampleEvery > steps) {
    throw new Error(`Field "sampleEvery" must be an integer between 1 and ${steps}.`);
  }
  const trials = opts?.trials ?? 4;
  if (!Number.isInteger(trials) || trials < 1 || trials > 16) {
    throw new Error('Field "trials" must be an integer between 1 and 16.');
  }
  const seed = (opts?.seed ?? 'density-perturbation-1').trim();
  if (seed.length === 0) {
    throw new Error('Field "seed" must not be empty.');
  }

  const kx = (2 * Math.PI * m) / width;
  const ky = (2 * Math.PI * n) / height;
  const totalCells = width * height;
  const cosK = new Float64Array(totalCells);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      cosK[y * width + x] = Math.cos(kx * x + ky * y);
    }
  }
  const project = (cells: Uint8Array): number => {
    let sum = 0;
    for (let i = 0; i < totalCells; i += 1) {
      if (cells[i] === 1) sum += cosK[i];
    }
    return (2 * sum) / totalCells;
  };

  const sampleSteps: number[] = [];
  for (let s = 0; s <= steps; s += 1) {
    if (s === 0 || s % sampleEvery === 0 || s === steps) sampleSteps.push(s);
  }
  const ampSums = new Float64Array(sampleSteps.length);

  for (let trial = 0; trial < trials; trial += 1) {
    const rand = createPRNG(`${seed}#${trial}`);
    const probe = new MargolusEngine({ width, height, rule });
    const initCells = new Uint8Array(totalCells);
    for (let i = 0; i < totalCells; i += 1) {
      if (rand() < baseDensity + amplitude * cosK[i]) initCells[i] = 1;
    }
    probe.loadState(initCells, 0, 0);
    let samplePtr = 0;
    ampSums[samplePtr] += project(probe.cells);
    samplePtr += 1;
    for (let s = 1; s <= steps; s += 1) {
      probe.stepForward();
      if (samplePtr < sampleSteps.length && s === sampleSteps[samplePtr]) {
        ampSums[samplePtr] += project(probe.cells);
        samplePtr += 1;
      }
    }
  }

  const initialModeAmplitude = ampSums[0] / trials;
  const series: ModeDiffusionSample[] = sampleSteps.map((step, i) => {
    const meanAmplitude = ampSums[i] / trials;
    return {
      step,
      meanAmplitude: round6(meanAmplitude),
      normalizedAmplitude: Math.abs(initialModeAmplitude) > 1e-12 ? round6(meanAmplitude / initialModeAmplitude) : 0,
    };
  });
  const crossings = signChangeSteps(series);
  const oscillationPeriod =
    crossings.length >= 2
      ? round6((2 * (crossings[crossings.length - 1] - crossings[0])) / (crossings.length - 1))
      : null;

  return {
    scope: 'rule-ensemble-probe',
    usesCurrentField: false,
    width,
    height,
    baseDensity: round6(baseDensity),
    amplitude: round6(amplitude),
    modeIndices: [m, n],
    waveVector: [round6(kx), round6(ky)],
    wavenumberK: round6(Math.hypot(kx, ky)),
    steps,
    sampleEvery,
    trials,
    seed,
    initialModeAmplitude: round6(initialModeAmplitude),
    finalModeAmplitude: round6(ampSums[ampSums.length - 1] / trials),
    oscillationPeriod,
    series,
  };
}

export interface LoschmidtEchoOptions {
  steps?: number;
  sampleEvery?: number;
  x?: number;
  y?: number;
}

/**
 * Performs a 1-bit Loschmidt echo (damage-spreading) test on a reversible rule:
 * evolves forward T steps, flips 1 cell at (x, y) in a sibling clone, steps both
 * backward T steps, and records Hamming divergence vs reverseStep. Does not mutate caller engine.
 */
export function measureLoschmidtEcho(
  engine: MargolusEngine,
  opts?: LoschmidtEchoOptions,
): LoschmidtEchoResult {
  if (!engine.inverseRule) {
    throw new Error('Loschmidt echo requires a reversible rule (bijection 0..15).');
  }

  const { width, height } = engine;
  const totalCells = width * height;
  const steps = opts?.steps ?? 100;
  if (!Number.isInteger(steps) || steps < 1 || steps > 2000) {
    throw new Error('Field "steps" must be an integer between 1 and 2000.');
  }

  const sampleEvery = opts?.sampleEvery ?? 1;
  if (!Number.isInteger(sampleEvery) || sampleEvery < 1 || sampleEvery > steps) {
    throw new Error(`Field "sampleEvery" must be an integer between 1 and ${steps}.`);
  }

  const px = opts?.x ?? (width >> 1);
  const py = opts?.y ?? (height >> 1);
  if (!Number.isInteger(px) || px < 0 || px >= width || !Number.isInteger(py) || py < 0 || py >= height) {
    throw new Error(`Perturbation coordinates (${String(px)}, ${String(py)}) are out of bounds for ${width}x${height}.`);
  }

  const rule = Array.from(engine.rule);
  const forwardRef = new MargolusEngine({
    width,
    height,
    rule,
    nextPhase: engine.nextPhase,
    stepCount: engine.stepCount,
  });
  forwardRef.loadState(engine.cells, engine.nextPhase, engine.stepCount);

  for (let s = 0; s < steps; s += 1) {
    forwardRef.stepForward();
  }

  const forwardPerturbed = new MargolusEngine({
    width,
    height,
    rule,
    nextPhase: forwardRef.nextPhase,
    stepCount: forwardRef.stepCount,
  });
  forwardPerturbed.loadState(forwardRef.cells, forwardRef.nextPhase, forwardRef.stepCount);
  const curBit = forwardPerturbed.getCell(px, py);
  forwardPerturbed.setCell(px, py, curBit === 1 ? 0 : 1);

  const samples: LoschmidtEchoSample[] = [];
  let maxHamming = 0;
  let damageSum = 0;
  let evalCount = 0;

  const computeHamming = (): number => {
    const a = forwardRef.cells;
    const b = forwardPerturbed.cells;
    let diff = 0;
    for (let i = 0; i < totalCells; i += 1) {
      if (a[i] !== b[i]) diff += 1;
    }
    return diff;
  };

  const recordAt = (revStep: number): number => {
    const h = computeHamming();
    const frac = h / totalCells;
    if (h > maxHamming) maxHamming = h;
    damageSum += frac;
    evalCount += 1;

    if (revStep === 0 || revStep % sampleEvery === 0 || revStep === steps) {
      samples.push({
        reverseStep: revStep,
        hammingDistance: h,
        damageFraction: round6(frac),
      });
    }
    return h;
  };

  let finalHamming = recordAt(0);
  for (let r = 1; r <= steps; r += 1) {
    forwardRef.stepBackward();
    forwardPerturbed.stepBackward();
    finalHamming = recordAt(r);
  }

  return {
    steps,
    sampleEvery,
    perturbCoord: { x: px, y: py },
    initialPerturbationBits: 1,
    finalHammingDistance: finalHamming,
    finalDamageFraction: round6(finalHamming / totalCells),
    maxHammingDistance: maxHamming,
    meanDamageFraction: round6(damageSum / Math.max(1, evalCount)),
    samples,
  };
}
