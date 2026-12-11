import type { MargolusEngine } from '../core/engine.ts';
import { measureTrajectory } from '../core/observables.ts';
import {
  type ComponentTrackingOptions,
  type DensityPerturbationOptions,
  type LoschmidtEchoOptions,
  type ModeDiffusionOptions,
  measureDensityPerturbation,
  measureLoschmidtEcho,
  measureModeDiffusion,
  measurePhysicsSnapshot,
  trackConnectedComponents,
} from '../core/physics.ts';
import { runReversibilitySelfTest } from '../core/reversibilityTest.ts';
import { EXCITATION_SAMPLES, GAS_SIZE } from '../core/sound/excitation.ts';
import { renderNotes, type RenderNotesInput, type RenderNotesResult } from '../core/sound/render.ts';
import type {
  ComponentTrackingResult,
  DensityPerturbationResult,
  Locale,
  LoschmidtEchoResult,
  ModeDiffusionResult,
  Phase,
  PhysicsSnapshotResult,
  ReversibilityTestResult,
  TrajectoryResult,
} from '../core/types.ts';
import { AgentProtocolError } from '../agent/AgentProtocol.ts';
import type { SimWorkerRequest, SimWorkerResponse } from './simWorker.ts';

export interface WorkerTrajectoryOutcome {
  result: TrajectoryResult;
  /** True when `restore: false` left `engine` in the final stepped state. */
  stateAdvanced: boolean;
}

/** The full state a worker request started from: cells, phase, step counter and rule. */
interface StartState {
  cells: Uint8Array;
  nextPhase: Phase;
  stepCount: number;
  rule: Uint8Array;
}

function captureStartState(engine: MargolusEngine): StartState {
  return {
    cells: engine.cloneCells(),
    nextPhase: engine.nextPhase,
    stepCount: engine.stepCount,
    rule: new Uint8Array(engine.rule),
  };
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function stateChangedError(): AgentProtocolError {
  return new AgentProtocolError(
    'E_STATE_CHANGED',
    'The field changed while measureTrajectory(restore: false) ran (an edit, step, rule or state load arrived meanwhile); its final state was not applied and the current field was kept. Run it again.',
  );
}

function stateUnchangedSince(engine: MargolusEngine, start: StartState): boolean {
  return (
    engine.nextPhase === start.nextPhase &&
    engine.stepCount === start.stepCount &&
    sameBytes(engine.rule, start.rule) &&
    sameBytes(engine.cells, start.cells)
  );
}

interface PendingTask {
  resolve: (resp: SimWorkerResponse) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout> | null;
}

/**
 * The computation inside the worker threw. The same inputs would throw the same error on the main
 * thread, so it is passed on with its code instead of being run again there.
 */
class WorkerComputationError extends Error {
  constructor(
    message: string,
    public readonly code?: string,
  ) {
    super(message);
  }
}

/** The worker gave no answer in time; it was stopped. Running the same work on the main thread would freeze the page. */
class WorkerTimeoutError extends Error {}

/** Worker failures that are passed to the caller rather than answered by a direct run. */
function isTerminalWorkerError(err: unknown): err is WorkerComputationError | WorkerTimeoutError {
  return err instanceof WorkerComputationError || err instanceof WorkerTimeoutError;
}

function toCallerError(err: WorkerComputationError | WorkerTimeoutError): Error {
  if (err instanceof WorkerComputationError && err.code) {
    return new AgentProtocolError(err.code, err.message);
  }
  return new Error(err.message);
}

/**
 * A request is taken as hung when it runs longer than `baseMs` plus its cell-steps at
 * `minCellStepsPerSecond`, a throughput far below any measured one (about 3.9e8 cell-steps/s in
 * Node per Johnny, team chat #96), so slow machines are not cut off.
 */
export interface SimWorkerTimeouts {
  baseMs: number;
  minCellStepsPerSecond: number;
}

export const DEFAULT_SIM_WORKER_TIMEOUTS: SimWorkerTimeouts = {
  baseMs: 30_000,
  minCellStepsPerSecond: 10_000_000,
};

/** Crashes after which the session stops starting workers and runs every measurement directly. */
const MAX_WORKER_CRASHES = 2;

/** An upper estimate of the cell-steps a request runs, for its time limit. */
function estimateRequestCellSteps(req: SimWorkerRequest): number {
  // a sound runs the 64x64 gas for the whole excitation, whatever its notes (ADR-005 D3.3)
  if (req.kind === 'renderNotes') return EXCITATION_SAMPLES * GAS_SIZE * GAS_SIZE;
  const cells = req.width * req.height;
  switch (req.kind) {
    case 'testReversibility':
      return 2 * req.steps * cells;
    case 'measureTrajectory':
      return req.steps * cells;
    case 'measurePhysics':
      return 64 * cells;
    case 'measureDiffusion':
      return (req.options?.trials ?? 4) * (req.options?.steps ?? 120) * cells;
    case 'measureDensityPerturbation':
      return (req.options?.trials ?? 4) * (req.options?.steps ?? 200) * cells;
    case 'measureLoschmidtEcho':
      return 4 * (req.options?.steps ?? 100) * cells;
    case 'trackComponents':
      return (req.options?.deltaSteps ?? 2) * cells + 64 * cells;
  }
}

/**
 * Offloads heavy simulation tasks (reversibility tests, trajectory sweeps,
 * 2D FFT spectra, mode diffusion, and Loschmidt echo) to a module Web Worker
 * when available, falling back cleanly to direct core execution otherwise.
 */
export class SimWorkerClient {
  private worker: Worker | null = null;
  private workerFailed = false;
  private workerCrashes = 0;
  private nextId = 1;
  private pending = new Map<number, PendingTask>();

  constructor(private readonly timeouts: SimWorkerTimeouts = DEFAULT_SIM_WORKER_TIMEOUTS) {}

  /** Stops the current worker and rejects what it still owed; the next request starts a new one. */
  private stopWorker(errorFor: (id: number) => Error): void {
    const owed = [...this.pending.entries()];
    this.pending.clear();
    this.worker?.terminate();
    this.worker = null;
    for (const [id, entry] of owed) {
      if (entry.timer !== null) clearTimeout(entry.timer);
      entry.reject(errorFor(id));
    }
  }

  public isWorkerActive(): boolean {
    return this.worker !== null && !this.workerFailed;
  }

  private ensureWorker(): Worker | null {
    if (this.workerFailed || typeof Worker === 'undefined') {
      return null;
    }
    if (this.worker) {
      return this.worker;
    }
    try {
      const worker = new Worker(new URL('./simWorker.ts', import.meta.url), {
        type: 'module',
      });
      worker.onmessage = (ev: MessageEvent<SimWorkerResponse>) => {
        if (worker !== this.worker) return;
        const resp = ev.data;
        const entry = this.pending.get(resp.id);
        if (!entry) return;
        this.pending.delete(resp.id);
        if (entry.timer !== null) clearTimeout(entry.timer);
        if (!resp.ok) {
          entry.reject(new WorkerComputationError(resp.error, resp.code));
          return;
        }
        entry.resolve(resp);
      };
      worker.onerror = (ev: ErrorEvent) => {
        if (worker !== this.worker) return;
        const err = new Error(ev.message || 'Simulation Web Worker failed.');
        this.stopWorker(() => err);
        // One crash restarts the worker on the next request; a second one keeps the session on
        // direct runs, so a worker that cannot run is not started over and over.
        this.workerCrashes += 1;
        if (this.workerCrashes >= MAX_WORKER_CRASHES) this.workerFailed = true;
      };
      this.worker = worker;
      return worker;
    } catch {
      this.workerFailed = true;
      return null;
    }
  }

  private postToWorker(
    worker: Worker,
    req: SimWorkerRequest,
    transfers: Transferable[],
  ): Promise<SimWorkerResponse> {
    const limitMs = Math.ceil(
      this.timeouts.baseMs + (estimateRequestCellSteps(req) / this.timeouts.minCellStepsPerSecond) * 1000,
    );
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (worker !== this.worker || !this.pending.has(req.id)) return;
        const seconds = Math.round(limitMs / 1000);
        this.stopWorker((id) =>
          id === req.id
            ? new WorkerTimeoutError(
                `The simulation worker gave no answer to ${req.kind} within ${seconds} s and was stopped; the next request starts a new one. Run it again, or with fewer steps or a smaller field.`,
              )
            : new Error('The simulation worker was stopped because another request ran out of time.'),
        );
      }, limitMs);
      this.pending.set(req.id, { resolve, reject, timer });
      try {
        worker.postMessage(req, transfers);
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(req.id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  private nextRequestId(): number {
    const id = this.nextId;
    this.nextId += 1;
    return id;
  }

  private runTrajectorySync(
    engine: MargolusEngine,
    steps: number,
    sampleEvery: number,
    restore: boolean,
  ): WorkerTrajectoryOutcome {
    const result = measureTrajectory(engine, steps, sampleEvery, restore);
    return { result, stateAdvanced: !restore };
  }

  public async runReversibility(
    engine: MargolusEngine,
    steps: number,
    locale: Locale,
  ): Promise<ReversibilityTestResult> {
    const worker = this.ensureWorker();
    if (!worker) {
      return runReversibilitySelfTest(engine, steps, locale);
    }

    const cellsCopy = engine.cloneCells();
    const req: SimWorkerRequest = {
      id: this.nextRequestId(),
      kind: 'testReversibility',
      width: engine.width,
      height: engine.height,
      rule: Array.from(engine.rule),
      cells: cellsCopy,
      nextPhase: engine.nextPhase,
      stepCount: engine.stepCount,
      steps,
      locale,
    };

    try {
      const resp = await this.postToWorker(worker, req, [cellsCopy.buffer]);
      if (resp.ok && resp.kind === 'testReversibility') {
        return resp.result;
      }
      throw new Error('Unexpected worker response for testReversibility.');
    } catch (err) {
      if (isTerminalWorkerError(err)) throw toCallerError(err);
      return runReversibilitySelfTest(engine, steps, locale);
    }
  }

  /**
   * Measures a trajectory. With `restore: false` the engine ends in the final stepped state.
   *
   * On the worker path the main thread keeps running while the worker steps a copy, so the
   * field may be edited, stepped, re-ruled or reloaded in the meantime. The worker's final
   * state is then applied only if the engine still holds the exact state the request started
   * from; otherwise nothing is applied and the call fails with `E_STATE_CHANGED`, so a later
   * edit is never silently overwritten by an older result.
   */
  public async runTrajectory(
    engine: MargolusEngine,
    steps: number,
    sampleEvery: number,
    restore: boolean,
  ): Promise<WorkerTrajectoryOutcome> {
    const worker = this.ensureWorker();
    if (!worker) {
      return this.runTrajectorySync(engine, steps, sampleEvery, restore);
    }

    const start = captureStartState(engine);
    const cellsCopy = engine.cloneCells();
    const req: SimWorkerRequest = {
      id: this.nextRequestId(),
      kind: 'measureTrajectory',
      width: engine.width,
      height: engine.height,
      rule: Array.from(engine.rule),
      cells: cellsCopy,
      nextPhase: engine.nextPhase,
      stepCount: engine.stepCount,
      steps,
      sampleEvery,
      restore,
    };

    let resp: SimWorkerResponse;
    try {
      resp = await this.postToWorker(worker, req, [cellsCopy.buffer]);
      if (!resp.ok || resp.kind !== 'measureTrajectory') {
        throw new Error('Unexpected worker response for measureTrajectory.');
      }
    } catch (err) {
      if (isTerminalWorkerError(err)) throw toCallerError(err);
      // The worker failed; the direct run starts from the engine as it is now, so it would
      // measure a start other than the one requested if the field changed meanwhile (Anti #281).
      if (!restore && !stateUnchangedSince(engine, start)) {
        throw stateChangedError();
      }
      return this.runTrajectorySync(engine, steps, sampleEvery, restore);
    }

    if (restore) {
      return { result: resp.result, stateAdvanced: false };
    }
    if (
      !resp.finalCells ||
      resp.finalPhase === undefined ||
      resp.finalStepCount === undefined
    ) {
      throw new Error('Worker response for measureTrajectory(restore: false) has no final state.');
    }
    if (!stateUnchangedSince(engine, start)) {
      throw stateChangedError();
    }
    engine.loadState(resp.finalCells, resp.finalPhase, resp.finalStepCount);
    return { result: resp.result, stateAdvanced: true };
  }

  public async runPhysics(
    engine: MargolusEngine,
    connectivity: 4 | 8 = 4,
    radialBins = 16,
  ): Promise<PhysicsSnapshotResult> {
    const worker = this.ensureWorker();
    if (!worker) {
      return measurePhysicsSnapshot(engine, { connectivity, radialBins });
    }

    const cellsCopy = engine.cloneCells();
    const req: SimWorkerRequest = {
      id: this.nextRequestId(),
      kind: 'measurePhysics',
      width: engine.width,
      height: engine.height,
      rule: Array.from(engine.rule),
      cells: cellsCopy,
      nextPhase: engine.nextPhase,
      stepCount: engine.stepCount,
      connectivity,
      radialBins,
    };

    try {
      const resp = await this.postToWorker(worker, req, [cellsCopy.buffer]);
      if (resp.ok && resp.kind === 'measurePhysics') {
        return resp.result;
      }
      throw new Error('Unexpected worker response for measurePhysics.');
    } catch (err) {
      if (isTerminalWorkerError(err)) throw toCallerError(err);
      return measurePhysicsSnapshot(engine, { connectivity, radialBins });
    }
  }

  public async runDiffusion(
    engine: MargolusEngine,
    options?: ModeDiffusionOptions,
  ): Promise<ModeDiffusionResult> {
    const worker = this.ensureWorker();
    if (!worker) {
      return measureModeDiffusion(engine, options);
    }

    const cellsCopy = engine.cloneCells();
    const req: SimWorkerRequest = {
      id: this.nextRequestId(),
      kind: 'measureDiffusion',
      width: engine.width,
      height: engine.height,
      rule: Array.from(engine.rule),
      cells: cellsCopy,
      nextPhase: engine.nextPhase,
      stepCount: engine.stepCount,
      options,
    };

    try {
      const resp = await this.postToWorker(worker, req, [cellsCopy.buffer]);
      if (resp.ok && resp.kind === 'measureDiffusion') {
        return resp.result;
      }
      throw new Error('Unexpected worker response for measureDiffusion.');
    } catch (err) {
      if (isTerminalWorkerError(err)) throw toCallerError(err);
      return measureModeDiffusion(engine, options);
    }
  }

  /** A sound (ADR-005): rendered in the worker, so the page keeps running for the 2 s it takes. */
  public async runRenderNotes(input: RenderNotesInput): Promise<RenderNotesResult> {
    const worker = this.ensureWorker();
    if (!worker) {
      return renderNotes(input);
    }
    const req: SimWorkerRequest = { id: this.nextRequestId(), kind: 'renderNotes', input };
    try {
      const resp = await this.postToWorker(worker, req, []);
      if (resp.ok && resp.kind === 'renderNotes') {
        return resp.result;
      }
      throw new Error('Unexpected worker response for renderNotes.');
    } catch (err) {
      if (isTerminalWorkerError(err)) throw toCallerError(err);
      return renderNotes(input);
    }
  }

  public async runDensityPerturbation(
    engine: MargolusEngine,
    options?: DensityPerturbationOptions,
  ): Promise<DensityPerturbationResult> {
    const worker = this.ensureWorker();
    if (!worker) {
      return measureDensityPerturbation(engine, options);
    }

    const cellsCopy = engine.cloneCells();
    const req: SimWorkerRequest = {
      id: this.nextRequestId(),
      kind: 'measureDensityPerturbation',
      width: engine.width,
      height: engine.height,
      rule: Array.from(engine.rule),
      cells: cellsCopy,
      nextPhase: engine.nextPhase,
      stepCount: engine.stepCount,
      options,
    };

    try {
      const resp = await this.postToWorker(worker, req, [cellsCopy.buffer]);
      if (resp.ok && resp.kind === 'measureDensityPerturbation') {
        return resp.result;
      }
      throw new Error('Unexpected worker response for measureDensityPerturbation.');
    } catch (err) {
      if (isTerminalWorkerError(err)) throw toCallerError(err);
      return measureDensityPerturbation(engine, options);
    }
  }

  public async runLoschmidtEcho(
    engine: MargolusEngine,
    options?: LoschmidtEchoOptions,
  ): Promise<LoschmidtEchoResult> {
    const worker = this.ensureWorker();
    if (!worker) {
      return measureLoschmidtEcho(engine, options);
    }

    const cellsCopy = engine.cloneCells();
    const req: SimWorkerRequest = {
      id: this.nextRequestId(),
      kind: 'measureLoschmidtEcho',
      width: engine.width,
      height: engine.height,
      rule: Array.from(engine.rule),
      cells: cellsCopy,
      nextPhase: engine.nextPhase,
      stepCount: engine.stepCount,
      options,
    };

    try {
      const resp = await this.postToWorker(worker, req, [cellsCopy.buffer]);
      if (resp.ok && resp.kind === 'measureLoschmidtEcho') {
        return resp.result;
      }
      throw new Error('Unexpected worker response for measureLoschmidtEcho.');
    } catch (err) {
      if (isTerminalWorkerError(err)) throw toCallerError(err);
      return measureLoschmidtEcho(engine, options);
    }
  }

  public async runTrackComponents(
    engine: MargolusEngine,
    options?: ComponentTrackingOptions,
  ): Promise<ComponentTrackingResult> {
    const worker = this.ensureWorker();
    if (!worker) {
      return trackConnectedComponents(engine, options);
    }

    const cellsCopy = engine.cloneCells();
    const req: SimWorkerRequest = {
      id: this.nextRequestId(),
      kind: 'trackComponents',
      width: engine.width,
      height: engine.height,
      rule: Array.from(engine.rule),
      cells: cellsCopy,
      nextPhase: engine.nextPhase,
      stepCount: engine.stepCount,
      options,
    };

    try {
      const resp = await this.postToWorker(worker, req, [cellsCopy.buffer]);
      if (resp.ok && resp.kind === 'trackComponents') {
        return resp.result;
      }
      throw new Error('Unexpected worker response for trackComponents.');
    } catch (err) {
      if (isTerminalWorkerError(err)) throw toCallerError(err);
      return trackConnectedComponents(engine, options);
    }
  }

  public dispose(): void {
    this.stopWorker(() => new Error('Simulation worker disposed.'));
  }
}
