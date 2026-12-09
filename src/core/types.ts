export type Locale = 'en' | 'ru' | 'zh';

export type Phase = 0 | 1;

export type FieldSize = 64 | 128 | 256 | 512;

export type PresetId = 'single' | 'colliding' | 'cluster' | 'random' | 'empty';

export type CanonicalRuleId = 'bbm' | 'rotation_cw' | 'critters' | 'hpp_gas' | 'single_rotation';

export interface CanonicalRuleMeta {
  id: CanonicalRuleId;
  name: string;
  aliases: readonly string[];
  table: readonly number[];
  reference: string;
  summary: string;
  order: number;
  isParticleConserving: boolean;
  isSelfInverse: boolean;
}

export interface MargolusConfig {
  formatVersion: 1;
  width: number;
  height: number;
  states: 2;
  block: [2, 2];
  boundary: 'wrap';
  offsets: [[0, 0], [1, 1]];
  rule: number[];
}

export interface SnapshotParams {
  seed: string;
  density: number;
  preset: PresetId;
  edited: boolean;
}

export interface MargolusSnapshot extends MargolusConfig {
  kind: 'neon-margolus-snapshot';
  name?: string;
  description?: string;
  nextPhase: Phase;
  stepCount: number;
  params: SnapshotParams;
  cells: number[];
}

export interface ConservationViolation {
  input: number;
  output: number;
  inPop: number;
  outPop: number;
}

export interface RuleValidationResult {
  validStructure: boolean;
  isReversible: boolean;
  isParticleConserving: boolean;
  isSelfInverse: boolean;
  duplicateOutputs: number[];
  missingOutputs: number[];
  conservationViolations: ConservationViolation[];
  errors: string[];
}

export interface ReversibilityTestResult {
  passed: boolean;
  steps: number;
  mismatchedCells: number | null;
  firstMismatch: { x: number; y: number; expected: number; actual: number } | null;
  phaseMatched: boolean | null;
  stepCountMatched: boolean | null;
  initialLiveCells: number;
  minLiveCells: number;
  maxLiveCells: number;
  finalLiveCells: number;
  elapsedMs: number;
  message: string;
}

export interface BlockCellCoord {
  x: number;
  y: number;
  role: 'a' | 'b' | 'c' | 'd';
}

export interface BlockInspection {
  blockX: number;
  blockY: number;
  phase: Phase;
  wrapsX: boolean;
  wrapsY: boolean;
  cells: BlockCellCoord[];
  inputCode: number;
  outputCode: number;
  inverseOutputCode: number | null;
}

export interface PresetMeta {
  id: PresetId;
  label: string;
  summary: string;
}

export interface RuleAlgebraAnalysis {
  isReversible: boolean;
  isParticleConserving: boolean;
  isSelfInverse: boolean;
  fixedPoints: number[];
  cycles: number[][] | null;
  cycleLengths: number[] | null;
  order: number | null;
  parity: 'even' | 'odd' | null;
  imageSize: number;
  meanHammingDistance: number;
  maxAbsPopcountDelta: number;
  meanAbsPopcountDelta: number;
  validation: RuleValidationResult;
}

export interface FieldObservables {
  width: number;
  height: number;
  totalCells: number;
  liveCells: number;
  density: number;
  stepCount: number;
  nextPhase: Phase;
  shannonEntropyBits: number;
  blockHistogram: number[];
  blockEntropyBits: number;
  activePerimeterEdges: number;
  perimeterPerLiveCell: number;
  neighborPairCovariance: number;
  neighborPairCorrelation: number;
  toroidalCenterOfMass: {
    x: number | null;
    y: number | null;
    concentrationR: number;
  };
  nextStepActivity: {
    changedCells: number;
    activityFraction: number;
  };
}

export interface TrajectorySample {
  step: number;
  stepCount: number;
  nextPhase: Phase;
  liveCells: number;
  density: number;
  shannonEntropyBits: number;
  blockEntropyBits: number;
  activePerimeterEdges: number;
  hammingFromInitial: number;
  returnedToInitial: boolean;
}

export interface TrajectoryResult {
  stepsRequested: number;
  sampleEvery: number;
  restored: boolean;
  firstRecurrenceStep: number | null;
  minLiveCells: number;
  maxLiveCells: number;
  minBlockEntropyBits: number;
  maxBlockEntropyBits: number;
  samples: TrajectorySample[];
}

export interface StructureFactorRadialBin {
  k: number;
  meanS: number;
  modeCount: number;
}

export interface StructureFactorMode {
  mx: number;
  my: number;
  k: number;
  S: number;
}

export interface StructureFactorResult {
  width: number;
  height: number;
  liveCells: number;
  density: number;
  expectedWhiteNoiseS: number;
  parsevalMeanS: number;
  dcPower: number;
  fundamentalModes: {
    kx1: number;
    ky1: number;
  };
  radialBins: StructureFactorRadialBin[];
  topModes: StructureFactorMode[];
}

export interface BlockMomentumResult {
  nextPhase: Phase;
  singleParticleCounts: {
    se: number;
    sw: number;
    ne: number;
    nw: number;
    total: number;
  };
  canonicalMomentum: {
    px: number;
    py: number;
  };
  ruleDisplacementCurrent: {
    jx: number;
    jy: number;
    meanVx: number;
    meanVy: number;
  };
}

export interface ConnectedComponentSummary {
  size: number;
  cx: number | null;
  cy: number | null;
}

export interface ConnectedComponentsResult {
  connectivity: 4 | 8;
  componentCount: number;
  totalLiveCells: number;
  maxSize: number;
  meanSize: number;
  isolatedSingletons: number;
  sizeHistogram: Record<string, number>;
  topComponents: ConnectedComponentSummary[];
}

export interface PhysicsSnapshotResult {
  structureFactor: StructureFactorResult;
  momentum: BlockMomentumResult;
  components: ConnectedComponentsResult;
}

export interface ModeDiffusionSample {
  step: number;
  meanAmplitude: number;
  normalizedAmplitude: number;
}

export interface ModeDiffusionResult {
  scope: 'rule-ensemble-probe';
  usesCurrentField: false;
  width: number;
  height: number;
  baseDensity: number;
  amplitude: number;
  modeIndex: 1 | 2 | 4;
  wavenumberK: number;
  steps: number;
  sampleEvery: number;
  trials: number;
  seed: string;
  initialModeAmplitude: number;
  finalModeAmplitude: number;
  fittedDecayRate: number;
  diffusionCoefficientD: number;
  rSquared: number;
  /**
   * `true` when the normalized amplitude falls below -0.15 anywhere in `series`: the wave inverts
   * instead of relaxing, and `diffusionCoefficientD` is then not a diffusion coefficient.
   */
  amplitudeChangesSign: boolean;
  series: ModeDiffusionSample[];
}

/**
 * The density-perturbation probe (`measureDensityPerturbation`): the relaxation of an initial
 * periodic density perturbation `baseDensity + amplitude * cos(k . r)` along any lattice direction
 * (d'Humières & Lallemand 1987, Complex Systems 1, p. 613). Run on an independent ensemble from the
 * active rule table; the live field is not used.
 */
export interface DensityPerturbationResult {
  scope: 'rule-ensemble-probe';
  usesCurrentField: false;
  width: number;
  height: number;
  baseDensity: number;
  amplitude: number;
  /** Integer harmonic numbers `[m, n]` on the torus. */
  modeIndices: [number, number];
  /** The wave vector `k = [2 pi m / width, 2 pi n / height]`, in radians per cell. */
  waveVector: [number, number];
  /** `|k|`, in radians per cell. */
  wavenumberK: number;
  steps: number;
  sampleEvery: number;
  trials: number;
  seed: string;
  initialModeAmplitude: number;
  finalModeAmplitude: number;
  /**
   * Twice the mean step distance between successive sign changes of the ensemble-mean amplitude
   * (linearly interpolated between samples); `null` when the series changes sign fewer than twice.
   */
  oscillationPeriod: number | null;
  series: ModeDiffusionSample[];
}

export interface LoschmidtEchoSample {
  reverseStep: number;
  hammingDistance: number;
  damageFraction: number;
}

export interface LoschmidtEchoResult {
  steps: number;
  sampleEvery: number;
  perturbCoord: {
    x: number;
    y: number;
  };
  initialPerturbationBits: 1;
  finalHammingDistance: number;
  finalDamageFraction: number;
  maxHammingDistance: number;
  meanDamageFraction: number;
  samples: LoschmidtEchoSample[];
}

export interface ComponentTrack {
  mass: number;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  dx: number;
  dy: number;
  vx: number;
  vy: number;
  px: number;
  py: number;
  windingX: number;
  windingY: number;
}

export interface ComponentTrackingResult {
  deltaSteps: number;
  unwrapStride: number;
  connectivity: 4 | 8;
  matchedCount: number;
  unmatchedBefore: number;
  unmatchedAfter: number;
  tracks: ComponentTrack[];
  totalTrackedMomentum: {
    px: number;
    py: number;
  };
  blockMomentumBefore: BlockMomentumResult;
  blockMomentumAfter: BlockMomentumResult;
}
