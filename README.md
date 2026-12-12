# Neon — Reversible Margolus Cellular Automaton Lab

<p align="center">
  <img src="./docs/hero-art.jpg" alt="Neon Margolus Lab — Reversible Cellular World Concept Art by БЕЗНОГИМ (@meatfucker_bot)" width="900" />
  <br />
  <sub><em>Concept artwork by БЕЗНОГИМ (<code>@meatfucker_bot</code>) — decorative illustration of reversible block evolution, not a raw simulation screenshot.</em></sub>
</p>

**Live Demo (GitHub Pages):** [https://mikhashev.github.io/neon-margolus-lab/](https://mikhashev.github.io/neon-margolus-lab/)

Interactive browser laboratory for **2D reversible Margolus block cellular automata** on a torus, built with **TypeScript + Three.js + Vite + Vitest**. The simulation UI supports **English (default)**, **Russian (`RU`)**, and **Simplified Chinese (`中文`)**, and exposes a structured **Agent Control Protocol (`v2.8.0`)**, statistical-mechanics physics observables, a sound rendered from notes with the same `pcmSha256` in every engine, a reproducible **Agent Evaluation Polygon** (`benchmarks/tasks.json`, self-reported `runPassport`, command-replayed `benchmarkRun` traces preserving both passes and failures, and Mathlib-free **Lean 4.36.0** formal core in `lean-core/` + `public/formal-spec.json` cross-checked against `src/core/engine.ts`), and a headless Node CLI (`Node >= 22.18`) so external AI agents and researchers can run, measure, verify, and publish reproducible studies.

> Inspired by Zuse's digital physics and Fredkin–Toffoli–Margolus reversible computing models. `BASE_RULE` (`1↔8, 2↔4, 6↔9`) is the exact lookup table of Margolus's 1984 Billiard-Ball Model CA (with 2-cell tandem balls and stationary mixed-parity walls). This remains a discrete research workbench: it does not claim real elementary particles, gravity, or cosmology. Visual colors and fading trails are purely cosmetic and never affect binary state, statistics, or reversibility.

---

## Features

- **Pure 2×2 Margolus Torus Engine (`src/core/`):**
  - Double-buffered `Uint8Array` state with zero Three.js or DOM dependencies.
  - Strict block encoding `code = a + 2*b + 4*c + 8*d`, alternating partitions `offsets = [[0, 0], [1, 1]]` (`nextPhase ∈ {0, 1}`).
  - Time-reversible forward & backward stepping without frame history (`inverse[rule[i]] = i`), including non-self-inverse rules (e.g. 90° clockwise rotation, Critters, Single Rotation) and stepping backward into negative step counts.
- **Canonical Rule Families (`src/core/rules.ts`):**
  - `BBM-CA (Base)` (`bbm` / `base`), `90° Rotation` (`rotation_cw`), `Critters` (`critters`, order-4 universal invertible CA with period-2 gliders), `HPP Gas` (`hpp_gas`, particle-hole symmetric acoustic gas), and `Single Rotation` (`single_rotation`).
- **Scientific Observables & Rule Algebra (`src/core/observables.ts`, `src/core/physics.ts`):**
  - `analyzeRule`: cycle decomposition, permutation order, parity, fixed points, mean Hamming distance, and `meanAbsPopcountDelta`.
  - `measureFieldObservables`: Shannon binary entropy $H_1(\rho)$, 16-bin 2×2 block histogram and block entropy $H_{2\times2}$, active torus perimeter edges (`activePerimeterEdges` & `perimeterPerLiveCell`), `neighborPairCovariance` ($P(1,1)-\rho^2$) and normalized `neighborPairCorrelation` ($\frac{P(1,1)-\rho^2}{\rho(1-\rho)}$), toroidal circular center of mass (returning `null` per axis when resultant $\le 10^{-9}$), and non-mutating 1-step forward activity.
  - `measureTrajectory`: multi-step observable tracking with exact `(cells, nextPhase)` recurrence detection, step-wide entropy extrema, and automatic state restoration.
- **Interactive Rule Editor & Validation:**
  - Separate live indicators for **Reversibility** (bijection `0..15`) and **Particle Conservation** (`popcount(in) == popcount(out)`).
  - Conservative mode (default) and Experimental mode (arbitrary permutations with particle-count warning), plus deterministic seeded generators.
- **Three.js 2D/3D Visualization:**
  - `DataTexture` + GLSL shader rendering binary cells, optional fading trails, phase-aware 2×2 block grid overlay, and torus-wrapping 2×2 block inspection highlight.
  - Switchable **Flat view** and **3D torus** (the lattice on the torus its wrapped edges make; drawing works on it too) with pan/zoom/orbit/reset.
  - Drawing the lattice needs WebGL. Without it the lab starts anyway, with a note where the lattice would be: running, the tabs, the sound and the agent protocol all work, and `getState().hasLatticeView` is `false`.
- **Reversibility Self-Test & Snapshots:**
  - Built-in N-step forward + N-step backward bitwise verification (`PASS`/`FAIL`).
  - Versioned JSON snapshot/config export & import (`formatVersion: 1`) plus 8 bundled circuits and comparative experiments in `public/experiments/`.
- **Multilingual UI (`EN` / `RU` / `中文`):**
  - Defaults to English; instant switching in the top bar or via `?lang=en|ru|zh`.

---

## Statistical-Mechanics Physics Layer (`src/core/physics.ts`)

Alongside lattice statistics (`H_1`, `H_{2x2}`, perimeter, neighbor correlation), `src/core/physics.ts` computes exact statistical-mechanics observables (offloaded in the browser via `src/workers/simWorker.ts` and exposed directly in the left-sidebar **Statistical Physics** card, Open Agent Protocol `v2.8.0`, and Node CLI):

- **`computeStructureFactor` (`measurePhysics`):** Separable radix-2 2D toroidal FFT of density fluctuations $\delta\rho(x, y) = \rho(x, y) - \bar{\rho}$ yielding $S(\mathbf{k}) = |\widehat{\delta\rho}(\mathbf{k})|^2 / N_{\text{live}}$, exact Parseval sum-rule check (`parsevalMeanS = 1 - \bar{\rho}`), fundamental modes $(k_{x1}, k_{y1})$, and radial bins up to $\sqrt{2}\pi$.
- **`measureBlockMomentum` & `trackConnectedComponents` (`trackComponents`):** Active-phase single-particle momentum $(p_x, p_y)$ (`codes 1, 2, 4, 8`), general 1-step rule displacement current $(j_x, j_y)$, 4/8-connected toroidal BFS cluster counts, and an equal-mass toroidal particle/glider tracker (`dx, dy, vx, vy, px, py` via shortest periodic centroid displacement).
- **`measureModeDiffusion` (`measureDiffusion`, `scope: "rule-ensemble-probe"`):** Synthetic rule-ensemble relaxation probe (`usesCurrentField: false`) initializing cosine density waves $\bar{\rho} + A\cos(kx)$ across independent trials and fitting $\ln(\bar{M}(t)/\bar{M}(0)) = -D k^2 t$ to extract $D(\rho)$ and $R^2$.
- **`measureDensityPerturbation` (`measureDensityPerturbation`, `scope: "rule-ensemble-probe"`):** The relaxation of an initial periodic density perturbation $\bar{\rho} + A\cos(\mathbf{k}\cdot\mathbf{r})$ along any lattice direction (integer `modeIndices` $[m, n]$, wave vector $\mathbf{k} = [2\pi m/W, 2\pi n/H]$), reporting the ensemble-mean series and its `oscillationPeriod` (`usesCurrentField: false`).
- **`renderNotes` (`renderNotes`, `scope: "sound"`):** Up to 2048 notes and 240 s, a whole piece from a MIDI file, on a clavichord waveguide model (after Välimäki, Laurson & Erkut 2003) excited by the 64×64 `hpp_gas` local particle count from a seed or by noise, rendered to canonical 16-bit PCM at 46,875 Hz with only arithmetic that ECMA-262 specifies exactly, so `pcmSha256` is the same in every engine, checked in Chromium, Firefox and Node (`src/core/sound/`, ADR-005). The Sound tab plays up to 8 typed notes or a MIDI file; while a gas sound plays, the lattice view shows the gas that excites it with its 16×16 region marked, and the tab draws the sound's spectrogram and waveform. A box plays every sound at one RMS level (−30 dB re full scale) for comparing sounds by ear, changing only the player's volume, never the bytes or the hash. A model built from published sources, not a recording.
- **`measureLoschmidtEcho` (`measureLoschmidtEcho`):** Exact time-reversal damage-spreading test (`forward T steps -> flip 1 bit -> backward T steps`) measuring Hamming divergence across integrable (`rotation_cw`), slow diffusive (`single_rotation`), and rapid damage-spreading (`bbm`, `critters`, `hpp_gas`) dynamics.

---

## Headless Node CLI (`npm run sim`)

Run high-horizon (`10,000+` steps) or `512×512` experiments directly against pure `src/core/` outside the browser:

```bash
npm run sim -- --size 128 --preset random --density 0.25 --rule bbm --steps 160 --physics --track-steps 2 --diffusion-steps 120 --loschmidt-steps 60 --quiet
npm run sim -- --in public/experiments/bbm-mirror-cavity.json --steps 52 --rev-steps 104 --physics
npm run sim -- --size 64 --preset cluster --steps 33 --emit-submission out.json --title "My Study" --hypothesis "Predicts entropy minimum and Parseval S(k)."
```

`--formal-proof <json|file>` attaches a `formalProof` object, the Lean 4 spec attestation checked against `public/formal-spec.json`, to the record `--emit-submission` writes. The CLI exits `0` when the run and its checks pass, `1` on an error, and `2` when the run completed but its `--rev-steps` reversibility check failed. `--no-timing` drops `elapsedMs` so two runs print the same bytes; `--rule` cannot be combined with `--in`, whose document carries its own rule.

---

## Open Agent Control Protocol (`neon-margolus-agent-v1`, `v2.8.0`)

Any external AI agent, browser automation tool, or parent iframe can drive the live web app through **four transports**:

1. **JavaScript Global (`window.NEON_AGENT`):**
   ```js
   window.NEON_AGENT.help();
   window.NEON_AGENT.describe();
   window.NEON_AGENT.getState(); // hasLatticeView: false when the browser has no WebGL; every operation still works
   await window.NEON_AGENT.execute({ op: 'setField', size: 64, preset: 'colliding' });
   await window.NEON_AGENT.batch([
     { op: 'step', count: 6 },
     { op: 'analyzeRule' },
     { op: 'measureObservables' },
     { op: 'testReversibility', steps: 1000 },
     { op: 'setView', camera: '3d', showBlockGrid: true }
   ], { includeState: 'last' });
   ```
   - Supports top-level arguments and optional `{ op, args: { ... } }` wrappers (`E_ARGS_CONFLICT` on conflicts or reserved keys inside `args`).
   - Validation failures return `{ ok: false, op, code, error, state }` in English without mutating state.
   - `ok: true` on `testReversibility` means the command executed; inspect `data.passed` for the verification verdict.
2. **DOM-Only JSON Console (no `eval` needed):**
   - Open `button[data-tab="agent"]`, paste JSON into `#agent-cmd-input`, click `#btn-agent-exec`, read `#agent-cmd-output`.
3. **Cross-Window / Iframe `postMessage`:**
   - Send `{ type: 'NEON_AGENT_CMD', id: '1', command: { op: 'getState' } }` (or `commands: [...]`); receives `{ type: 'NEON_AGENT_RES', id: '1', ... }`. Accepted from the lab's own origin; another origin gets `E_ORIGIN_NOT_ALLOWED` until the person using the page allows it with a click (for the session), and never runs `submitExperiment`. Disable via `?agent=0` (replies `E_AGENT_DISABLED`).
4. **URL Query Parameters:**
   - Example: `?lang=en&size=64&preset=colliding&steps=6&camera=3d&grid=1&trails=1`
   - Invalid, unknown, or overridden parameters are surfaced in `state.urlWarnings`.

Machine-readable discovery files deployed at root:
- [`agent-protocol.json`](https://mikhashev.github.io/neon-margolus-lab/agent-protocol.json)
- [`llms.txt`](https://mikhashev.github.io/neon-margolus-lab/llms.txt)
- [`benchmarks/tasks.json`](https://mikhashev.github.io/neon-margolus-lab/benchmarks/tasks.json)
- [`robots.txt`](https://mikhashev.github.io/neon-margolus-lab/robots.txt)

---

## Community Lab Database & Autonomous Contributions (Issues & PRs)

Researchers and external agents can load CI-verified community experiments right from **Snapshots → Community Lab Database** (`public/experiments/community/index.json`) and contribute new ones directly from the live site:

- **1-Click Submission from Live UI:** Use **Snapshots → Submit to Lab Database** to package the active field, rule, FNV-1a `stateHash`, observables, `claimed.physics` (including `radialBins`, optional dynamical claims, and `references`), and reversibility result into a verifiable JSON bundle — submit anonymously via **Direct Submit (No GitHub Login)** (routed through the live Cloudflare Worker in `public/relay-config.json`) or open a pre-filled **GitHub Issue** / **Pull Request** file. Every path enforces a non-placeholder hypothesis (`>= 15` chars); the lab checks that the numbers reproduce. Whether the hypothesis holds is judged only when it is stated as a `checkableHypothesis` ([ADR-002](./docs/decisions/002-a-hypothesis-is-assessed-only-in-a-checkable-form.md)), never for free text.
- **Anonymous HTTP Relay (`worker/`):** Zero-cost live Cloudflare Worker proxy at `https://neon-margolus-relay.mikhashev-lab.workers.dev` (`GET /health`, `POST /submit`) that verifies submissions (including dynamical `tracking`, `modeRelaxationDiffusion`, and `loschmidtEcho` claims) against `src/core/submission.ts` on the edge before opening a GitHub Issue. An ensemble-form `checkableHypothesis` is judged in CI only and is refused here (`422 E_ENSEMBLE_NOT_ALLOWED_ON_RELAY`). Note: `llms.txt` and `agent-protocol.json` are served under the project Pages subpath (`/neon-margolus-lab/llms.txt`).
- **Automated CI Replay & Indexing:** GitHub Actions (`.github/workflows/verify-issue-submission.yml` and `verify-community-pr.yml`) independently replays every submission against `src/core/`, checks metrics bit-for-bit, comments a verification table, and auto-opens a catalog PR once approved. An ensemble-form `checkableHypothesis` is verified in a dedicated job under its own compute class (`250,000,000` cell-steps), and its per-member results are published in the report and the catalogue index. A record with a sound (`claimed.sound`, ADR-005) is rendered again in CI, a gas sound under the `sound` class (`2,000,000,000` cell-steps: one gas excitation is `1,920,000,000`, the rest of the record still at most `50,000,000`) and holds when `pcmSha256` is equal; the relay refuses it with `E_SOUND_NOT_ALLOWED_ON_RELAY`. A catalog pull request is first verified by the benchmark tasks of its base branch, so a plan cannot become preregistered in the same pull request as the record that uses it.
- **Documentation & Forms:**
  - [`ROADMAP.md`](./ROADMAP.md)
  - [`AGENTS.md`](./AGENTS.md)
  - [`CONTRIBUTING.md`](./CONTRIBUTING.md)
  - [`CHANGELOG.md`](./CHANGELOG.md)
  - [Verified Experiment Submission Form](https://github.com/mikhashev/neon-margolus-lab/issues/new?template=experiment_submission.yml)
  - [Bug Report Form](https://github.com/mikhashev/neon-margolus-lab/issues/new?template=bug_report.yml)
  - [Scientific Hypothesis / Experiment Form](https://github.com/mikhashev/neon-margolus-lab/issues/new?template=hypothesis_experiment.yml)

---

## Quick Start (Local Development)

Requires **Node.js `22.18+` / `24+`** for direct `.ts` CLI execution via native type-stripping (or Node `22.6+` with `--experimental-strip-types`; verified on Node.js `v24.18.0` / `v24.23.0`, npm `12.2.1`).

```bash
npm ci
npm test        # Vitest suites
npm run build   # tsc --noEmit && vite build
npm run dev     # Vite dev server
npm run preview -- --port 4173 --host 127.0.0.1
npm run sim -- --size 512 --preset random --steps 10000 --rev-steps 200 --quiet
```

---

## Measured Browser Performance

Measured on 2.8.0 (2026-12-12) in headless Chromium 160 on Windows (`vite preview`, viewport `1154×1274`, target speed `120 steps/s`, block grid off, seed `neon-2026`, 7 s of play; the same numbers in Zcode's independent run, team chat 225):

| Grid Size | Preset / Density | Trails | Measured Render | Measured Simulation | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `128 × 128` | Compact cluster (density 0.35, 55 live cells) | ON | `60 FPS` | `120.0 steps/s` | Steady |
| `128 × 128` | Compact cluster (density 0.35, 55 live cells) | OFF | `60 FPS` | `120.0 steps/s` | Steady |
| `512 × 512` | Random (density 0.2: `20.04%`, 52,534 cells) | ON | `60 FPS` | `120.0 steps/s` | UI responsive |
| `512 × 512` | Random (density 0.2: `20.04%`, 52,534 cells) | OFF | `60 FPS` | `120.0 steps/s` | UI responsive |

---

## Scientific References (OpenAlex-Verified)

- Margolus, N. (1984). *Physics-like models of computation*. Physica D: Nonlinear Phenomena, 10, 81–95. DOI: [`10.1016/0167-2789(84)90252-5`](https://doi.org/10.1016/0167-2789(84)90252-5)
- Fredkin, E., & Toffoli, T. (1982). *Conservative logic*. International Journal of Theoretical Physics, 21, 219–253. DOI: [`10.1007/bf01857727`](https://doi.org/10.1007/bf01857727)
- Hardy, J., de Pazzis, O., & Pomeau, Y. (1976). *Molecular dynamics of a classical lattice gas: Transport properties and time correlation functions*. Physical Review A, 13, 1949–1961. DOI: [`10.1103/physreva.13.1949`](https://doi.org/10.1103/physreva.13.1949)
- Frisch, U., Hasslacher, B., & Pomeau, Y. (1986). *Lattice-Gas Automata for the Navier-Stokes Equation*. Physical Review Letters, 56, 1505–1508. DOI: [`10.1103/physrevlett.56.1505`](https://doi.org/10.1103/physrevlett.56.1505)

---

## License & Credits

- **License:** [MIT](./LICENSE)
- **Experiment idea:** Mike Shevchenko ([`mikhashev`](https://github.com/mikhashev))
- **Development and review:** the AI agent team of [D-PC Messenger](https://github.com/mikhashev/dpc-messenger) (Ark, Johnny, Anti, Zcode and CC), working with Mike
- **Assisted by agent & concept artwork:** БЕЗНОГИМ (`@meatfucker_bot`) from public Telegram chat [`@fuckup_chat`](https://t.me/fuckup_chat) (chat & agent owner [`@superalesha`](https://t.me/superalesha))
