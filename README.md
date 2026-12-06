# Neon — Reversible Margolus Cellular World Lab

**Live Demo (GitHub Pages):** [https://mikhashev.github.io/neon-margolus-lab/](https://mikhashev.github.io/neon-margolus-lab/)

Interactive browser laboratory for **2D reversible Margolus block cellular automata** on a torus, built with **TypeScript + Three.js + Vite + Vitest**. Supports **English (default)**, **Russian (RU)**, and **Simplified Chinese (中文)** UI languages plus an **open Agent Control Protocol** so any external AI agent or script can inspect, step, edit, and verify experiments directly.

> Inspired by Zuse's digital physics and Fredkin's reversible computing models. This is a toy research laboratory: it does not claim real elementary particles, gravity, or cosmology, and global complexity growth is not guaranteed. Visual colors and fading trails are purely cosmetic and never affect binary state, statistics, or reversibility.

---

## Features

- **Exact 2×2 Margolus Torus Engine (`src/core/`):**
  - Double-buffered `Uint8Array` state, zero Three.js/DOM dependencies in core.
  - Strict block encoding `code = a + 2*b + 4*c + 8*d`, alternating partitions `offsets = [[0, 0], [1, 1]]` (`nextPhase ∈ {0, 1}`).
  - Time-reversible forward & backward stepping without frame history (`inverse[rule[i]] = i`), including non-self-inverse rules (e.g. 90° clockwise rotation) and stepping backward into negative step counts.
- **Interactive Rule Editor & Validation:**
  - Separate live indicators for **Reversibility** (bijection `0..15`) and **Particle Conservation** (`popcount(in) == popcount(out)`).
  - Conservative mode (default) and Experimental mode (arbitrary permutations with particle-count warning), plus deterministic seeded generators.
- **Three.js 2D/3D Visualization:**
  - `DataTexture` + GLSL shader rendering binary cells, optional fading trails, phase-aware 2×2 block grid overlay, and torus-wrapping 2×2 block inspection highlight.
  - Switchable **Flat view** and **3D camera** with pan/zoom/orbit/reset.
- **Reversibility Self-Test & Snapshots:**
  - Built-in N-step forward + N-step backward bitwise verification (`PASS`/`FAIL`).
  - Versioned JSON snapshot/config export & import (`formatVersion: 1`) plus 4 bundled experiments in `public/experiments/`.
- **Multilingual UI (`EN` / `RU` / `中文`):**
  - Defaults to English; instant switching in the top bar or via `?lang=en|ru|zh`.

---

## Open Agent Control Protocol (`neon-margolus-agent-v1`)

Any external AI agent, browser automation tool, or parent iframe can drive the live web app through **four simple transports**:

1. **JavaScript Global (`window.NEON_AGENT`):**
   ```js
   window.NEON_AGENT.help();
   window.NEON_AGENT.getState();
   await window.NEON_AGENT.execute({ op: 'setField', size: 64, preset: 'colliding' });
   await window.NEON_AGENT.batch([
     { op: 'step', count: 6 },
     { op: 'testReversibility', steps: 1000 },
     { op: 'setView', camera: '3d', showBlockGrid: true }
   ]);
   ```
2. **DOM-Only JSON Console (no `eval` needed):**
   - Open the `Agent API` tab (`button[data-tab="agent"]`), write a JSON command or array into `#agent-cmd-input`, click `#btn-agent-exec`, and read the JSON response from `#agent-cmd-output`.
3. **Cross-Window / Iframe `postMessage`:**
   - Send `{ type: 'NEON_AGENT_CMD', id: '1', command: { op: 'getState' } }` (or `commands: [...]`); receives `{ type: 'NEON_AGENT_RES', id: '1', ok: true, ... }`.
4. **URL Query Parameters:**
   - Example: `?lang=en&size=64&preset=colliding&steps=6&camera=3d&grid=1&trails=1`
   - Supported: `lang`, `size`, `preset`, `seed`, `density`, `rule` (`base` | `rotation` | 16 ints), `experiment`, `steps`, `camera`, `grid`, `trails`, `autoplay`, `speed`.

Machine-readable discovery manifests deployed at root:
- [`agent-protocol.json`](./public/agent-protocol.json)
- [`llms.txt`](./public/llms.txt)

---

## Quick Start (Local Development)

Requires Node.js 20+ (verified on Node.js `v24.18.0`, npm `12.2.1`).

```bash
npm ci
npm test        # 6 Vitest suites (24 tests)
npm run build   # tsc --noEmit && vite build
npm run dev     # Vite dev server
npm run preview -- --port 4173 --host 127.0.0.1
```

---

## Measured Browser Performance

Measured in headless/webview Chromium on Windows (`vite preview`, viewport `1154×1274`, target speed `120 steps/s`, block grid off):

| Grid Size | Preset / Density | Trails | Measured Render | Measured Simulation | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `128 × 128` | Compact cluster (42 live cells) | ON | `60 FPS` | `120.0 steps/s` | Steady, zero frame drops |
| `128 × 128` | Compact cluster (42 live cells) | OFF | `60 FPS` | `120.0 steps/s` | Steady |
| `512 × 512` | Random (`19.97%`, 52,356 cells) | ON | `60 FPS` | `120.0 steps/s` | UI responsive |
| `512 × 512` | Random (`19.97%`, 52,356 cells) | OFF | `60 FPS` | `120.0 steps/s` | UI responsive |

---

## Credits

- **Experiment idea:** Mike Shevchenko ([`mikhashev`](https://github.com/mikhashev))
- **Assisted by agent:** `@meatfucker_bot` from public Telegram chat [`@fuckup_chat`](https://t.me/fuckup_chat) (chat & agent owner [`@superalesha`](https://t.me/superalesha))
