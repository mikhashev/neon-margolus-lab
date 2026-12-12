import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MargolusEngine } from '../src/core/engine.ts';
import { BASE_RULE } from '../src/core/rules.ts';
import { NoLatticeView, type LatticeView } from '../src/render/LatticeView.ts';

// The lab starts without WebGL with a lattice view that draws nothing (Mike, team chat 196 of
// 2026-12-12; Zcode, team chat 203 item 5). AppController needs a DOM, so the view is tested alone.
describe('the lattice view without WebGL', () => {
  it('draws nothing, picks no cell and leaves the engine as it was', () => {
    const element = {} as HTMLElement;
    const view: LatticeView = new NoLatticeView(element);
    const engine = new MargolusEngine({ width: 16, height: 16, rule: BASE_RULE });
    engine.setCell(3, 4, 1);
    const before = { cells: Array.from(engine.cells), step: engine.stepCount, phase: engine.nextPhase };

    expect(view.drawsLattice).toBe(false);
    expect(view.domElement).toBe(element);
    view.setGridSize(32, 32);
    view.syncFromEngine(engine, true);
    view.setTrailsEnabled(true);
    view.clearTrails();
    view.setShowBlockGrid(true);
    view.setSelectedBlock(null);
    view.setHoverCell(1, 2);
    view.setMarkedRegion({ x: 0, y: 0, width: 4, height: 4 });
    view.setOrbitEnabled(false);
    view.resetView();
    view.renderFrame();
    expect(view.pickCell(10, 10)).toBeNull();

    expect({ cells: Array.from(engine.cells), step: engine.stepCount, phase: engine.nextPhase }).toEqual(before);
  });

  it('keeps the camera mode it is given, so getState reports what setView set', () => {
    const view: LatticeView = new NoLatticeView({} as HTMLElement);
    expect(view.getCameraMode()).toBe('flat');
    view.setCameraMode('3d');
    expect(view.getCameraMode()).toBe('3d');
    view.resetView();
    expect(view.getCameraMode()).toBe('3d');
  });
});

describe('where three.js is imported', () => {
  it('only the two files of the drawing view import three, so the rest loads without WebGL', () => {
    const found: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.ts$/.test(entry.name) && /from ['"]three(\/[^'"]*)?['"]/.test(fs.readFileSync(full, 'utf8'))) {
          found.push(path.relative('.', full).split(path.sep).join('/'));
        }
      }
    };
    walk('src');
    expect(found.sort()).toEqual(['src/render/FieldRenderer.ts', 'src/render/SceneController.ts']);
  });
});
