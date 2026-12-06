import type { MargolusEngine } from '../core/engine.ts';
import { measureTrajectory } from '../core/observables.ts';
import {
  type ComponentTrackingOptions,
  type LoschmidtEchoOptions,
  type ModeDiffusionOptions,
  measureLoschmidtEcho,
  measureModeDiffusion,
  measurePhysicsSnapshot,
  trackConnectedComponents,
} from '../core/physics.ts';
import { runReversibilitySelfTest } from '../core/reversibilityTest.ts';
import type {
  ComponentTrackingResult,
  Locale,
  LoschmidtEchoResult,
  ModeDiffusionResult,
  Phase,
  PhysicsSnapshotResult,
  ReversibilityTestResult,
  TrajectoryResult,
} from '../core/types.ts';
import type { SimWorkerRequest, SimWorkerResponse } from './simWorker.ts';

export interface WorkerTrajectoryOutcome {
  result: TrajectoryResult;
  finalCells?: Uint8Array;
  finalPhase?: Phase;
  finalStepCount?: number;
}

interface PendingTask {
  resolve: (resp: SimWorkerResponse) => void;
  reject: (err: Error) => void;
}

/**
 * Offloads heavy simulation tasks (reversibility tests, trajectory sweeps,
 * 2D FFT spectra, mode diffusion, and Loschmidt echo) to a module Web Worker
 * when available, falling back cleanly to direct core execution otherwise.
 */
export class SimWorkerClient {
  private worker: Worker | null = null;
  private workerFailed = false;
  private nextId = 1;
  private pending = new Map<number, PendingTask>();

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
        const resp = ev.data;
        const entry = this.pending.get(resp.id);
        if (!entry) return;
        this.pending.delete(resp.id);
        if (!resp.ok) {
          entry.reject(new Error(resp.error));
          return;
        }
        entry.resolve(resp);
      };
      worker.onerror = (ev: ErrorEvent) => {
        const err = new Error(ev.message || 'Simulation Web Worker failed.');
        for (const entry of this.pending.values()) {
          entry.reject(err);
        }
        this.pending.clear();
        this.worker?.terminate();
        this.worker = null;
        this.workerFailed = true;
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
    return new Promise((resolve, reject) => {
      this.pending.set(req.id, { resolve, reject });
      try {
        worker.postMessage(req, transfers);
      } catch (err) {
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
    if (!restore) {
      return {
        result,
        finalCells: engine.cloneCells(),
        finalPhase: engine.nextPhase,
        finalStepCount: engine.stepCount,
      };
    }
    return { result };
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
    } catch {
      return runReversibilitySelfTest(engine, steps, locale);
    }
  }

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

    try {
      const resp = await this.postToWorker(worker, req, [cellsCopy.buffer]);
      if (resp.ok && resp.kind === 'measureTrajectory') {
        return {
          result: resp.result,
          finalCells: resp.finalCells,
          finalPhase: resp.finalPhase,
          finalStepCount: resp.finalStepCount,
        };
      }
      throw new Error('Unexpected worker response for measureTrajectory.');
    } catch {
      return this.runTrajectorySync(engine, steps, sampleEvery, restore);
    }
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
    } catch {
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
    } catch {
      return measureModeDiffusion(engine, options);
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
    } catch {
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
    } catch {
      return trackConnectedComponents(engine, options);
    }
  }

  public dispose(): void {
    for (const entry of this.pending.values()) {
      entry.reject(new Error('Simulation worker disposed.'));
    }
    this.pending.clear();
    this.worker?.terminate();
    this.worker = null;
  }
}
