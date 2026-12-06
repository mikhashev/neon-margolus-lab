# Roadmap (`v2.0` — Verifiable Statistical-Mechanics Workbench)

> Goal: evolve **Neon Margolus Lab** from an interactive visualization + reversible sandbox into a **verifiable statistical-mechanics workbench for reversible 2×2 Margolus systems**, built strictly on pure core computation (`src/core/`), explicit mathematical definitions, and reproducible hypothesis testing.

## Scientific Scope & Guardrails

- This project models **discrete reversible 2×2 block cellular automata on a finite torus**.
- It **does not** claim real-world elementary particles, gravity, relativity, or cosmology, and does not promise spontaneous complexity growth across arbitrary rules.
- Every physical observable added in `v2.0` must first have an explicit, unambiguous mathematical definition recorded in [`public/agent-protocol.json`](./public/agent-protocol.json) and [`public/llms.txt`](./public/llms.txt) before any measurements or claims are accepted into the Community Lab Database.

---

## Phase 1: Headless Compute & Browser Responsiveness *(Implemented)*

Before running large statistical sweeps (`512×512`, `10,000+` steps) for spectra and diffusion, compute must be decoupled from main-thread rendering:

1. **Headless Node CLI Runner ([`scripts/run-experiment.ts`](./scripts/run-experiment.ts)):** *(Done)*
   - Execute experiments directly against pure [`src/core/`](./src/core) on Node 22+ with zero browser/DOM overhead via `npm run sim -- ...`.
   - Supports `--in`, presets, arbitrary step horizons (`10,000+` steps on `512×512`), `--rev-steps`, `--trajectory-steps`, `--emit-submission`, and `--submit` directly to the anonymous HTTP relay.
2. **Browser Web Worker Offloading ([`src/workers/simWorker.ts`](./src/workers/simWorker.ts), [`SimWorkerClient.ts`](./src/workers/SimWorkerClient.ts)):** *(Done)*
   - Heavy `testReversibility` and `measureTrajectory` sweeps run inside a dedicated ES module Web Worker with zero-copy buffer transfers and synchronous fallback, keeping the 60 FPS UI responsive on `512×512`.
3. **Relay Threshold Awareness:** *(Done)*
   - `worker/` enforces `<= 25,000,000` cell-steps (`E_COMPUTE_LIMIT`) for fast unauthenticated HTTP submissions, while heavy sweeps use shorter `reversibilityCheckSteps` on the relay or run through CLI / CI directly.

---

## Phase 2: Physical Observables & Protocol Definitions *(Implemented in `v1.7.0`)*

Move from pure lattice statistics (`H_1`, `H_2x2`, neighbor correlation) to exact discrete statistical-mechanics quantities with clear theoretical expectations ([`src/core/physics.ts`](./src/core/physics.ts), offloaded via Web Worker & headless CLI):

### Implementation Summary *(All Complete)*
1. **Formal Protocol Definitions:** Locked exact formulas, Parseval normalization, and coordinate conventions in [`public/agent-protocol.json`](./public/agent-protocol.json) and [`public/llms.txt`](./public/llms.txt) (`v1.7.0`).
2. **2D Torus FFT & Structure Factor $S(k)$:** Pure-TypeScript radix-2 2D FFT (`computeStructureFactor` / `measurePhysics`) verifying exact Parseval mean `1 - rho` and radial binning up to Nyquist corners.
3. **Microscopic Block Velocity & Momentum Conservation:** Active-phase 2×2 canonical momentum `(px, py)` for isolated single-particle codes `1, 2, 4, 8` plus general 1-step `ruleDisplacementCurrent` `(jx, jy)` verified conserved across head-on collisions.
4. **Diffusion Coefficient $D(\rho)$ & Toroidal Components:** Ensemble cosine Fourier mode relaxation $\hat{\rho}(k, t) \propto e^{-D k^2 t}$ (`measureDiffusion`) plus 4/8-connected toroidal BFS component clustering (`components`).
5. **Loschmidt Echo / Damage Spreading:** `measureLoschmidtEcho` contrasting integrable dynamics (`ROTATION_CW_RULE`, 1-bit localization) against nonlinear scrambling (`BASE_RULE`).

---

## Phase 3: Canonical Margolus Rule Families & BBM-CA Circuits *(Implemented in `v1.8.0`)*

Clarified historical BBM-CA identity and added canonical Margolus rule families, BBM-CA circuits, and comparative experiments:

1. **Margolus BBM-CA Identity (`src/core/rules.ts`):** *(Done)*
   - Clarified `BASE_RULE` (`BBM_RULE`, `1↔8, 2↔4, 6↔9`, all other 10 codes fixed) as the exact 16-entry lookup table of Margolus's 1984 Billiard-Ball Model Cellular Automaton (supporting single-cell drift, head-on collisions, 2-cell tandem balls, and stationary mixed-parity 2×2 walls).
2. **Canonical Reversible Rule Catalog (`CANONICAL_RULES`, `resolveRuleName`):** *(Done)*
   - Exported `CRITTERS_RULE` (order-4 universal invertible non-conserving rule with 4-cell period-2 gliders), `HPP_GAS_RULE` (particle-hole symmetric TM/HPP lattice gas supporting undamped cosine waves + nonlinear Loschmidt scrambling), and `SINGLE_ROTATION_RULE` (order-4 slow diffusive gas), wired across the Rule tab UI (`EN` / `RU` / `ZH`), `?rule=` URL param, Node CLI `--rule`, and Agent Protocol `v1.8.0` (`listRules`, `setRule.name`).
3. **Bundled BBM-CA Circuits & Comparative Experiments (`public/experiments/`):** *(Done)*
   - Added 4 verified snapshots: `bbm-mirror-cavity.json` (4-mirror closed optical cavity with exact period 52), `bbm-interaction-gate.json` (2-ball reversible Fredkin-Toffoli lateral-shift gate), `critters-gliders.json` (counter-propagating SE/NW period-2 gliders), and `hpp-lattice-gas.json` (mode-1 undamped acoustic standing wave).

---

## Phase 4: Preregistered Benchmark Studies in the Community Database

Use the existing verifiable infrastructure (`hypothesis` field + deterministic `stateHash` + CI replay + anonymous HTTP relay) to build a curated reference collection in [`public/experiments/community/`](./public/experiments/community):

- **Elastic Collision & Momentum Audit:** Quantitative pre-/post-collision momentum and $S(k)$ checks under `BASE_RULE`.
- **Density-Dependent Diffusion $D(\rho)$:** Empirical curve vs kinetic-theory predictions across $\rho \in [0.02, 0.45]$ on `256×256` and `512×512`.
- **Loschmidt Echo Phase Comparison:** Contrast Hamming damage growth across `BASE_RULE` (BBM-CA), 90° Rotation (order-4 integrable dynamics), and `Critters`.
- **Recurrence Bounds & Entropy Non-Monotonicity:** Extend community findings (such as `golova / meatfucker_bot`'s `H_2x2` transition and torus-period scaling studies).
