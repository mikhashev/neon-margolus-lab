import { popcount4 } from './block.ts';
import { MargolusEngine, applyPartitionFast } from './engine.ts';
import { validateRule } from './rules.ts';
import type {
  FieldObservables,
  Phase,
  RuleAlgebraAnalysis,
  TrajectoryResult,
  TrajectorySample,
} from './types.ts';

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x || 1;
}

function lcm(a: number, b: number): number {
  return (a / gcd(a, b)) * b;
}

function binaryEntropyBits(p: number): number {
  if (p <= 0 || p >= 1) return 0;
  return -(p * Math.log2(p) + (1 - p) * Math.log2(1 - p));
}

function round6(n: number): number {
  return Math.round(n * 1_000_000) / 1_000_000;
}

/**
 * Computes algebraic invariants of a 16-entry Margolus lookup table:
 * cycle decomposition, permutation order, parity, fixed points, and Hamming/popcount metrics.
 */
export function analyzeRule(rule: readonly number[]): RuleAlgebraAnalysis {
  const validation = validateRule(rule);
  if (!validation.validStructure) {
    throw new Error(validation.errors[0] ?? 'Invalid rule table.');
  }

  const fixedPoints: number[] = [];
  const outputSet = new Set<number>();
  let hammingSum = 0;
  let absPopDeltaSum = 0;
  let maxAbsPopcountDelta = 0;

  for (let i = 0; i < 16; i += 1) {
    const out = rule[i];
    outputSet.add(out);
    if (out === i) {
      fixedPoints.push(i);
    }
    hammingSum += popcount4(i ^ out);
    const popDelta = Math.abs(popcount4(out) - popcount4(i));
    absPopDeltaSum += popDelta;
    if (popDelta > maxAbsPopcountDelta) {
      maxAbsPopcountDelta = popDelta;
    }
  }

  if (!validation.isReversible) {
    return {
      isReversible: false,
      isParticleConserving: validation.isParticleConserving,
      isSelfInverse: false,
      fixedPoints,
      cycles: null,
      cycleLengths: null,
      order: null,
      parity: null,
      imageSize: outputSet.size,
      meanHammingDistance: round6(hammingSum / 16),
      maxAbsPopcountDelta,
      meanAbsPopcountDelta: round6(absPopDeltaSum / 16),
      validation,
    };
  }

  const visited = new Uint8Array(16);
  const cycles: number[][] = [];
  let order = 1;
  let transpositionCount = 0;

  for (let start = 0; start < 16; start += 1) {
    if (visited[start]) continue;
    const cycle: number[] = [];
    let cur = start;
    while (!visited[cur]) {
      visited[cur] = 1;
      cycle.push(cur);
      cur = rule[cur];
    }
    cycles.push(cycle);
    order = lcm(order, cycle.length);
    transpositionCount += cycle.length - 1;
  }

  const cycleLengths = cycles.map((c) => c.length);

  return {
    isReversible: true,
    isParticleConserving: validation.isParticleConserving,
    isSelfInverse: validation.isSelfInverse,
    fixedPoints,
    cycles,
    cycleLengths,
    order,
    parity: transpositionCount % 2 === 0 ? 'even' : 'odd',
    imageSize: 16,
    meanHammingDistance: round6(hammingSum / 16),
    maxAbsPopcountDelta,
    meanAbsPopcountDelta: round6(absPopDeltaSum / 16),
    validation,
  };
}

function computeBlockHistogramAndEntropy(
  cells: Uint8Array,
  width: number,
  height: number,
  phase: Phase,
): { histogram: number[]; entropyBits: number } {
  const histogram = new Array<number>(16).fill(0);
  const numBlocks = (width * height) / 4;

  for (let by = 0; by < height; by += 2) {
    const y0 = (by + phase) % height;
    const y1 = (by + phase + 1) % height;
    const row0 = y0 * width;
    const row1 = y1 * width;
    for (let bx = 0; bx < width; bx += 2) {
      const x0 = (bx + phase) % width;
      const x1 = (bx + phase + 1) % width;
      const code =
        cells[row0 + x0] |
        (cells[row0 + x1] << 1) |
        (cells[row1 + x0] << 2) |
        (cells[row1 + x1] << 3);
      histogram[code] += 1;
    }
  }

  let entropy = 0;
  for (let i = 0; i < 16; i += 1) {
    const count = histogram[i];
    if (count > 0) {
      const p = count / numBlocks;
      entropy -= p * Math.log2(p);
    }
  }

  return { histogram, entropyBits: round6(entropy) };
}

function computeEdgeStats(
  cells: Uint8Array,
  width: number,
  height: number,
): { activePerimeterEdges: number; adjacentLivePairs: number } {
  let activePerimeterEdges = 0;
  let adjacentLivePairs = 0;

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    const nextRow = ((y + 1) % height) * width;
    for (let x = 0; x < width; x += 1) {
      const c = cells[row + x];
      const right = cells[row + ((x + 1) % width)];
      const down = cells[nextRow + x];
      if (c !== right) activePerimeterEdges += 1;
      if (c !== down) activePerimeterEdges += 1;
      if (c === 1 && right === 1) adjacentLivePairs += 1;
      if (c === 1 && down === 1) adjacentLivePairs += 1;
    }
  }

  return { activePerimeterEdges, adjacentLivePairs };
}

/**
 * Computes deterministic physical and information-theoretic observables of the current field state
 * without mutating the engine.
 */
export function measureFieldObservables(engine: MargolusEngine): FieldObservables {
  const { width, height, cells, nextPhase, stepCount } = engine;
  const totalCells = width * height;
  const liveCells = engine.getLiveCount();
  const density = liveCells / totalCells;
  const shannonEntropyBits = round6(binaryEntropyBits(density));

  const { histogram, entropyBits: blockEntropyBits } = computeBlockHistogramAndEntropy(
    cells,
    width,
    height,
    nextPhase,
  );
  const { activePerimeterEdges, adjacentLivePairs } = computeEdgeStats(cells, width, height);

  const totalEdges = 2 * totalCells;
  const rawCovariance = adjacentLivePairs / totalEdges - density * density;
  const neighborPairCovariance = round6(rawCovariance);
  const variance = density * (1 - density);
  const neighborPairCorrelation =
    variance > 0 ? round6(rawCovariance / variance) : 0;
  const perimeterPerLiveCell = liveCells > 0 ? round6(activePerimeterEdges / liveCells) : 0;

  // Toroidal circular center of mass
  let toroidalCenterOfMass: FieldObservables['toroidalCenterOfMass'] = {
    x: null,
    y: null,
    concentrationR: 0,
  };
  if (liveCells > 0) {
    let sumCosX = 0;
    let sumSinX = 0;
    let sumCosY = 0;
    let sumSinY = 0;
    const twoPiOverW = (2 * Math.PI) / width;
    const twoPiOverH = (2 * Math.PI) / height;

    for (let y = 0; y < height; y += 1) {
      const ay = y * twoPiOverH;
      const cosY = Math.cos(ay);
      const sinY = Math.sin(ay);
      const row = y * width;
      for (let x = 0; x < width; x += 1) {
        if (cells[row + x] === 1) {
          const ax = x * twoPiOverW;
          sumCosX += Math.cos(ax);
          sumSinX += Math.sin(ax);
          sumCosY += cosY;
          sumSinY += sinY;
        }
      }
    }

    const meanCosX = sumCosX / liveCells;
    const meanSinX = sumSinX / liveCells;
    const meanCosY = sumCosY / liveCells;
    const meanSinY = sumSinY / liveCells;
    const rx = Math.hypot(meanCosX, meanSinX);
    const ry = Math.hypot(meanCosY, meanSinY);
    const eps = 1e-9;

    const wrappedX =
      rx > eps ? (((Math.atan2(meanSinX, meanCosX) / twoPiOverW) + width) % width) : null;
    const wrappedY =
      ry > eps ? (((Math.atan2(meanSinY, meanCosY) / twoPiOverH) + height) % height) : null;

    toroidalCenterOfMass = {
      x: wrappedX !== null ? round6(wrappedX) : null,
      y: wrappedY !== null ? round6(wrappedY) : null,
      concentrationR: round6((rx + ry) / 2),
    };
  }

  // Non-mutating 1-step forward lookahead activity
  const nextBuf = new Uint8Array(totalCells);
  applyPartitionFast(cells, nextBuf, width, height, nextPhase, engine.rule);
  let changedCells = 0;
  for (let i = 0; i < totalCells; i += 1) {
    if (cells[i] !== nextBuf[i]) {
      changedCells += 1;
    }
  }

  return {
    width,
    height,
    totalCells,
    liveCells,
    density: round6(density),
    stepCount,
    nextPhase,
    shannonEntropyBits,
    blockHistogram: histogram,
    blockEntropyBits,
    activePerimeterEdges,
    perimeterPerLiveCell,
    neighborPairCovariance,
    neighborPairCorrelation,
    toroidalCenterOfMass,
    nextStepActivity: {
      changedCells,
      activityFraction: round6(changedCells / totalCells),
    },
  };
}

/**
 * Evolves the automaton forward for `steps` iterations, sampling macroscopic observables
 * and checking exact recurrence to the initial (cells, nextPhase) state.
 * By default (`restore = true`), restores the initial state afterward.
 */
export function measureTrajectory(
  engine: MargolusEngine,
  steps: number,
  sampleEvery = 1,
  restore = true,
): TrajectoryResult {
  if (!Number.isInteger(steps) || steps < 1 || steps > 2000) {
    throw new Error(`Field "steps" must be an integer between 1 and 2000 (got: ${String(steps)}).`);
  }
  if (!Number.isInteger(sampleEvery) || sampleEvery < 1 || sampleEvery > steps) {
    throw new Error(
      `Field "sampleEvery" must be an integer between 1 and ${steps} (got: ${String(sampleEvery)}).`,
    );
  }

  const initialCells = engine.cloneCells();
  const initialPhase = engine.nextPhase;
  const initialStepCount = engine.stepCount;
  const totalCells = engine.width * engine.height;

  const samples: TrajectorySample[] = [];
  let minLiveCells = engine.getLiveCount();
  let maxLiveCells = minLiveCells;
  let minBlockEntropyBits = Infinity;
  let maxBlockEntropyBits = -Infinity;
  let firstRecurrenceStep: number | null = null;

  const evaluateStepMetrics = (
    stepIndex: number,
  ): {
    liveCells: number;
    rawDensity: number;
    blockEntropyBits: number;
  } => {
    const liveCells = engine.getLiveCount();
    const rawDensity = liveCells / totalCells;
    const { entropyBits: blockEntropyBits } = computeBlockHistogramAndEntropy(
      engine.cells,
      engine.width,
      engine.height,
      engine.nextPhase,
    );

    if (liveCells < minLiveCells) minLiveCells = liveCells;
    if (liveCells > maxLiveCells) maxLiveCells = liveCells;
    if (blockEntropyBits < minBlockEntropyBits) minBlockEntropyBits = blockEntropyBits;
    if (blockEntropyBits > maxBlockEntropyBits) maxBlockEntropyBits = blockEntropyBits;

    if (stepIndex === 0 || stepIndex % sampleEvery === 0 || stepIndex === steps) {
      const shannonEntropyBits = round6(binaryEntropyBits(rawDensity));
      const { activePerimeterEdges } = computeEdgeStats(engine.cells, engine.width, engine.height);

      let hammingFromInitial = 0;
      for (let i = 0; i < totalCells; i += 1) {
        if (engine.cells[i] !== initialCells[i]) {
          hammingFromInitial += 1;
        }
      }

      const returnedToInitial =
        stepIndex > 0 && hammingFromInitial === 0 && engine.nextPhase === initialPhase;

      samples.push({
        step: stepIndex,
        stepCount: engine.stepCount,
        nextPhase: engine.nextPhase,
        liveCells,
        density: round6(rawDensity),
        shannonEntropyBits,
        blockEntropyBits,
        activePerimeterEdges,
        hammingFromInitial,
        returnedToInitial,
      });
    }

    return { liveCells, rawDensity, blockEntropyBits };
  };

  evaluateStepMetrics(0);

  for (let s = 1; s <= steps; s += 1) {
    engine.stepForward();
    evaluateStepMetrics(s);

    if (firstRecurrenceStep === null && engine.nextPhase === initialPhase) {
      let identical = true;
      for (let i = 0; i < totalCells; i += 1) {
        if (engine.cells[i] !== initialCells[i]) {
          identical = false;
          break;
        }
      }
      if (identical) {
        firstRecurrenceStep = s;
      }
    }
  }

  if (restore) {
    engine.loadState(initialCells, initialPhase, initialStepCount);
  }

  return {
    stepsRequested: steps,
    sampleEvery,
    restored: restore,
    firstRecurrenceStep,
    minLiveCells,
    maxLiveCells,
    minBlockEntropyBits,
    maxBlockEntropyBits,
    samples,
  };
}

/** A rectangle of the torus: its corner cell and its size; it wraps across the edges. */
export interface LatticeRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LocalParticleCountResult {
  region: LatticeRegion;
  /** cells in the region */
  area: number;
  steps: number;
  /** counts[t] is the number of particles in the region after t forward steps, t = 0..steps */
  counts: number[];
  restored: boolean;
}

export const LOCAL_PARTICLE_COUNT_MAX_STEPS = 1_000_000;

/**
 * The local particle count (docs/GLOSSARY.md): the integer number of particles in `region` at the
 * current state and after each of `steps` forward steps. It is a count, not a density; the local
 * density is counts[t] / area. The region is a rectangle that wraps across the torus. With
 * `restore` (the default) the engine is put back in the state it had, step count included.
 */
export function measureLocalParticleCount(
  engine: MargolusEngine,
  region: LatticeRegion,
  steps: number,
  restore = true,
): LocalParticleCountResult {
  const { width: W, height: H } = engine;
  const field = (name: string, value: number, min: number, max: number) => {
    if (!Number.isInteger(value) || value < min || value > max) {
      throw new Error(`Field "${name}" must be an integer between ${min} and ${max} (got: ${String(value)}).`);
    }
  };
  field('region.width', region.width, 1, W);
  field('region.height', region.height, 1, H);
  field('region.x', region.x, 0, W - 1);
  field('region.y', region.y, 0, H - 1);
  field('steps', steps, 0, LOCAL_PARTICLE_COUNT_MAX_STEPS);

  const initialCells = engine.cloneCells();
  const initialPhase = engine.nextPhase;
  const initialStepCount = engine.stepCount;

  const offsets = new Int32Array(region.width * region.height);
  let k = 0;
  for (let dy = 0; dy < region.height; dy += 1) {
    const row = ((region.y + dy) % H) * W;
    for (let dx = 0; dx < region.width; dx += 1) {
      offsets[k] = row + ((region.x + dx) % W);
      k += 1;
    }
  }
  const count = (): number => {
    let n = 0;
    for (let i = 0; i < offsets.length; i += 1) n += engine.cells[offsets[i]];
    return n;
  };

  const counts: number[] = [count()];
  for (let t = 1; t <= steps; t += 1) {
    engine.stepForward();
    counts.push(count());
  }

  if (restore) engine.loadState(initialCells, initialPhase, initialStepCount);
  return {
    region: { x: region.x, y: region.y, width: region.width, height: region.height },
    area: offsets.length,
    steps,
    counts,
    restored: restore,
  };
}
