export type Locale = 'en' | 'ru' | 'zh';

export type Phase = 0 | 1;

export type FieldSize = 64 | 128 | 256 | 512;

export type PresetId = 'single' | 'colliding' | 'cluster' | 'random' | 'empty';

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
  mismatchedCells: number;
  firstMismatch: { x: number; y: number; expected: number; actual: number } | null;
  phaseMatched: boolean;
  stepCountMatched: boolean;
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
