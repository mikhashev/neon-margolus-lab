import type { MargolusEngine } from '../core/engine.ts';
import type { BlockInspection } from '../core/types.ts';

export type CameraMode = 'flat' | '3d';

export interface MarkedRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * What the lab asks of the view that draws the lattice (Mike, team chat 196 of 2026-12-12;
 * name and shape after Zcode, team chat 202-203 of 2026-12-12). Two implementations: SceneController
 * draws with WebGL, NoLatticeView draws nothing, so the lab starts in a browser without WebGL with the
 * tabs, the sound and the agent protocol, and the controller needs no check of which one it holds.
 * A view only shows: it never changes cell state, phase or particle count (AGENTS.md section 2).
 * No three.js types here, so this file and NoLatticeView load without WebGL.
 */
export interface LatticeView {
  /** False for the view that draws nothing. */
  readonly drawsLattice: boolean;
  /** The element that takes the pointer: the WebGL canvas, or the note that stands in its place. */
  readonly domElement: HTMLElement;
  setGridSize(width: number, height: number): void;
  getCameraMode(): CameraMode;
  setCameraMode(mode: CameraMode): void;
  resetView(): void;
  /** The cell under a screen point, or null. */
  pickCell(clientX: number, clientY: number): { x: number; y: number } | null;
  setOrbitEnabled(enabled: boolean): void;
  renderFrame(): void;
  syncFromEngine(engine: MargolusEngine, stepped: boolean): void;
  setTrailsEnabled(enabled: boolean): void;
  clearTrails(): void;
  setShowBlockGrid(show: boolean): void;
  setSelectedBlock(block: BlockInspection | null): void;
  setHoverCell(x: number | null, y: number | null): void;
  setMarkedRegion(region: MarkedRegion | null): void;
}

/**
 * The view for a browser without WebGL: draws nothing and picks no cell. It keeps the camera mode it
 * is given, so getState reports what setView set, as with the drawing view.
 */
export class NoLatticeView implements LatticeView {
  public readonly drawsLattice = false;
  private cameraMode: CameraMode = 'flat';

  constructor(public readonly domElement: HTMLElement) {}

  public setGridSize(): void {}

  public getCameraMode(): CameraMode {
    return this.cameraMode;
  }

  public setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode;
  }

  public resetView(): void {}

  public pickCell(): null {
    return null;
  }

  public setOrbitEnabled(): void {}
  public renderFrame(): void {}
  public syncFromEngine(): void {}
  public setTrailsEnabled(): void {}
  public clearTrails(): void {}
  public setShowBlockGrid(): void {}
  public setSelectedBlock(): void {}
  public setHoverCell(): void {}
  public setMarkedRegion(): void {}
}
