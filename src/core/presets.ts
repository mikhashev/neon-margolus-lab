import type { MargolusEngine } from './engine.ts';
import { createPRNG } from './prng.ts';
import type { PresetId, PresetMeta } from './types.ts';

export const PRESETS_META: Record<PresetId, PresetMeta> = {
  single: {
    id: 'single',
    label: 'Single particle',
    summary:
      'A single cell at even coordinates (cx, cy). Under the base rule and phase 0 it shifts by (+1, +1) diagonally each step.',
  },
  colliding: {
    id: 'colliding',
    label: 'Colliding particles',
    summary:
      'Two single cells at (cx-6, cy-6) and (cx+5, cy+5). Under the base rule they converge and collide on step 5 (block code 9 -> 6), scattering 90 degrees to NE and SW.',
  },
  cluster: {
    id: 'cluster',
    label: 'Compact cluster',
    summary:
      'A 12x12 square in the field center, seeded with the chosen density. Useful for observing local interactions, diffusion, and reversibility checks.',
  },
  random: {
    id: 'random',
    label: 'Random field',
    summary:
      'Uniform random fill across the entire torus from seed and density. Good for bulk reversibility and mass-conservation tests.',
  },
  empty: {
    id: 'empty',
    label: 'Empty field',
    summary:
      'All cells set to 0. Ideal for manual drawing while paused and designing custom patterns.',
  },
};

export function applyPreset(
  engine: MargolusEngine,
  preset: PresetId,
  seed: string | number,
  density: number,
): void {
  engine.clear();
  engine.nextPhase = 0;
  engine.stepCount = 0;

  const w = engine.width;
  const h = engine.height;
  const cx = (w >> 1) & ~1;
  const cy = (h >> 1) & ~1;
  const clampedDensity = Math.max(0, Math.min(1, Number.isFinite(density) ? density : 0.2));

  switch (preset) {
    case 'empty': {
      break;
    }
    case 'single': {
      engine.setCell(cx, cy, 1);
      break;
    }
    case 'colliding': {
      const offset = w >= 16 && h >= 16 ? 6 : 2;
      const x1 = (cx - offset + w) % w;
      const y1 = (cy - offset + h) % h;
      const x2 = (cx + offset - 1) % w;
      const y2 = (cy + offset - 1) % h;
      engine.setCell(x1, y1, 1);
      engine.setCell(x2, y2, 1);
      break;
    }
    case 'cluster': {
      const size = Math.min(12, Math.max(4, (Math.min(w, h) >> 1) & ~1));
      const startX = Math.max(0, cx - (size >> 1));
      const startY = Math.max(0, cy - (size >> 1));
      const clusterDensity = Math.max(0.25, Math.min(0.6, clampedDensity > 0 ? clampedDensity : 0.35));
      const rand = createPRNG(`cluster:${String(seed)}:${w}x${h}`);
      for (let dy = 0; dy < size; dy += 1) {
        for (let dx = 0; dx < size; dx += 1) {
          if (rand() < clusterDensity) {
            engine.setCell((startX + dx) % w, (startY + dy) % h, 1);
          }
        }
      }
      // Guarantee a non-empty cluster even on tiny test grids
      if (engine.getLiveCount() === 0) {
        engine.setCell(startX, startY, 1);
        engine.setCell((startX + 1) % w, (startY + 1) % h, 1);
      }
      break;
    }
    case 'random': {
      const rand = createPRNG(`random:${String(seed)}:${w}x${h}`);
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          if (rand() < clampedDensity) {
            engine.setCell(x, y, 1);
          }
        }
      }
      break;
    }
  }
}
