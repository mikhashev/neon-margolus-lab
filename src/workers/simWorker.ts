import { MargolusEngine } from '../core/engine.ts';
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

export type SimWorkerRequest =
  | {
      id: number;
      kind: 'renderNotes';
      /** ADR-005: a sound from its own notes and seed; the lattice on screen is not used */
      input: RenderNotesInput;
    }
  | {
      id: number;
      kind: 'testReversibility';
      width: number;
      height: number;
      rule: number[];
      cells: Uint8Array;
      nextPhase: Phase;
      stepCount: number;
      steps: number;
      locale: Locale;
    }
  | {
      id: number;
      kind: 'measureTrajectory';
      width: number;
      height: number;
      rule: number[];
      cells: Uint8Array;
      nextPhase: Phase;
      stepCount: number;
      steps: number;
      sampleEvery: number;
      restore: boolean;
    }
  | {
      id: number;
      kind: 'measurePhysics';
      width: number;
      height: number;
      rule: number[];
      cells: Uint8Array;
      nextPhase: Phase;
      stepCount: number;
      connectivity: 4 | 8;
      radialBins: number;
    }
  | {
      id: number;
      kind: 'measureDiffusion';
      width: number;
      height: number;
      rule: number[];
      cells: Uint8Array;
      nextPhase: Phase;
      stepCount: number;
      options?: ModeDiffusionOptions;
    }
  | {
      id: number;
      kind: 'measureDensityPerturbation';
      width: number;
      height: number;
      rule: number[];
      cells: Uint8Array;
      nextPhase: Phase;
      stepCount: number;
      options?: DensityPerturbationOptions;
    }
  | {
      id: number;
      kind: 'measureLoschmidtEcho';
      width: number;
      height: number;
      rule: number[];
      cells: Uint8Array;
      nextPhase: Phase;
      stepCount: number;
      options?: LoschmidtEchoOptions;
    }
  | {
      id: number;
      kind: 'trackComponents';
      width: number;
      height: number;
      rule: number[];
      cells: Uint8Array;
      nextPhase: Phase;
      stepCount: number;
      options?: ComponentTrackingOptions;
    };

export type SimWorkerResponse =
  | {
      id: number;
      kind: 'renderNotes';
      ok: true;
      result: RenderNotesResult;
    }
  | {
      id: number;
      kind: 'testReversibility';
      ok: true;
      result: ReversibilityTestResult;
    }
  | {
      id: number;
      kind: 'measureTrajectory';
      ok: true;
      result: TrajectoryResult;
      finalCells?: Uint8Array;
      finalPhase?: Phase;
      finalStepCount?: number;
    }
  | {
      id: number;
      kind: 'measurePhysics';
      ok: true;
      result: PhysicsSnapshotResult;
    }
  | {
      id: number;
      kind: 'measureDiffusion';
      ok: true;
      result: ModeDiffusionResult;
    }
  | {
      id: number;
      kind: 'measureDensityPerturbation';
      ok: true;
      result: DensityPerturbationResult;
    }
  | {
      id: number;
      kind: 'measureLoschmidtEcho';
      ok: true;
      result: LoschmidtEchoResult;
    }
  | {
      id: number;
      kind: 'trackComponents';
      ok: true;
      result: ComponentTrackingResult;
    }
  | {
      id: number;
      ok: false;
      error: string;
      /** The structured code of the error the computation threw, when it carried one. */
      code?: string;
    };

interface WorkerScopeLike {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  onmessage: ((ev: MessageEvent<SimWorkerRequest>) => void) | null;
}

const workerScope = globalThis as unknown as WorkerScopeLike;

function createRehydratedEngine(req: Exclude<SimWorkerRequest, { kind: 'renderNotes' }>): MargolusEngine {
  const engine = new MargolusEngine({
    width: req.width,
    height: req.height,
    rule: req.rule,
    nextPhase: req.nextPhase,
    stepCount: req.stepCount,
  });
  engine.loadState(req.cells, req.nextPhase, req.stepCount);
  return engine;
}

workerScope.onmessage = (ev: MessageEvent<SimWorkerRequest>) => {
  const req = ev.data;
  try {
    if (req.kind === 'renderNotes') {
      const result = renderNotes(req.input);
      workerScope.postMessage(
        { id: req.id, kind: 'renderNotes', ok: true, result } satisfies SimWorkerResponse,
        [result.pcm.buffer],
      );
      return;
    }
    const engine = createRehydratedEngine(req);

    if (req.kind === 'testReversibility') {
      const result = runReversibilitySelfTest(engine, req.steps, req.locale);
      workerScope.postMessage({
        id: req.id,
        kind: 'testReversibility',
        ok: true,
        result,
      } satisfies SimWorkerResponse);
      return;
    }

    if (req.kind === 'measurePhysics') {
      const result = measurePhysicsSnapshot(engine, {
        connectivity: req.connectivity,
        radialBins: req.radialBins,
      });
      workerScope.postMessage({
        id: req.id,
        kind: 'measurePhysics',
        ok: true,
        result,
      } satisfies SimWorkerResponse);
      return;
    }

    if (req.kind === 'measureDiffusion') {
      const result = measureModeDiffusion(engine, req.options);
      workerScope.postMessage({
        id: req.id,
        kind: 'measureDiffusion',
        ok: true,
        result,
      } satisfies SimWorkerResponse);
      return;
    }

    if (req.kind === 'measureDensityPerturbation') {
      const result = measureDensityPerturbation(engine, req.options);
      workerScope.postMessage({
        id: req.id,
        kind: 'measureDensityPerturbation',
        ok: true,
        result,
      } satisfies SimWorkerResponse);
      return;
    }

    if (req.kind === 'measureLoschmidtEcho') {
      const result = measureLoschmidtEcho(engine, req.options);
      workerScope.postMessage({
        id: req.id,
        kind: 'measureLoschmidtEcho',
        ok: true,
        result,
      } satisfies SimWorkerResponse);
      return;
    }

    if (req.kind === 'trackComponents') {
      const result = trackConnectedComponents(engine, req.options);
      workerScope.postMessage({
        id: req.id,
        kind: 'trackComponents',
        ok: true,
        result,
      } satisfies SimWorkerResponse);
      return;
    }

    const result = measureTrajectory(engine, req.steps, req.sampleEvery, req.restore);
    if (!req.restore) {
      const finalCells = engine.cloneCells();
      workerScope.postMessage(
        {
          id: req.id,
          kind: 'measureTrajectory',
          ok: true,
          result,
          finalCells,
          finalPhase: engine.nextPhase,
          finalStepCount: engine.stepCount,
        } satisfies SimWorkerResponse,
        [finalCells.buffer],
      );
      return;
    }

    workerScope.postMessage({
      id: req.id,
      kind: 'measureTrajectory',
      ok: true,
      result,
    } satisfies SimWorkerResponse);
  } catch (err) {
    const code = (err as { code?: unknown } | null)?.code;
    workerScope.postMessage({
      id: req.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      ...(typeof code === 'string' ? { code } : {}),
    } satisfies SimWorkerResponse);
  }
};
