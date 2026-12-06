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

## Phase 2: Physical Observables & Protocol Definitions

Move from pure lattice statistics (`H_1`, `H_2x2`, neighbor correlation) to exact discrete statistical-mechanics quantities with clear theoretical expectations.

### Implementation Order
1. **Formal Protocol Definitions:** Lock exact formulas, edge cases, and normalization conventions in [`public/agent-protocol.json`](./public/agent-protocol.json) and [`public/llms.txt`](./public/llms.txt) first.
2. **2D Torus FFT & Structure Factor $S(k)$:**
   - Pure-TypeScript radix-2 2D FFT (free of external dependencies, zero windowing artifacts thanks to periodic $64, 128, 256, 512$ torus sizes).
   - Output both anisotropy-sensitive 2D mode magnitudes and radially binned $S(k)$.
3. **Microscopic Block Velocity & Momentum Conservation:**
   - Under alternating 2×2 partitions, isolated single-cell blocks (`code ∈ {1, 2, 4, 8}`) carry a well-defined diagonal velocity determined by cell position in the active phase (`1 → (+1,+1)`, `8 → (-1,-1)`, `2 → (-1,+1)`, `4 → (+1,-1)`).
   - Compute pre-/post-collision total momentum vectors to quantify elastic scattering vs momentum-transferring collisions cleanly.
4. **Diffusion Coefficient $D(\rho)$ via Mode Relaxation (plus Sparse Tracers):**
   - Because 1-bit Margolus cells are indistinguishable on dense lattices, naive connected-component tracking fails across collisions.
   - Primary physical estimator: initialize a small sinusoidal density perturbation along wavevector $k_1 = 2\pi / L$ and fit Fourier mode relaxation $\hat{\rho}(k_1, t) \propto e^{-D k_1^2 t}$ using the 2D FFT.
   - Secondary estimator (sparse regime): deterministic connected-component counting and low-density tracer tracking.
5. **Loschmidt Echo / Damage Spreading:**
   - Standard reversibility stress test: evolve forward $T$ steps → flip 1 bit at $(x_0, y_0)$ → evolve backward $T$ steps → measure normalized Hamming distance $D_H(t)$ back to $t = 0$ to contrast integrable/localization rules with scrambling/chaotic rules.

---

## Phase 3: Canonical Margolus Rule Families & BBM-CA Circuits

Clarify historical context and add canonical presets & comparative rules:

1. **Clarify Margolus BBM-CA Identity:**
   - Our `BASE_RULE` (`1↔8, 2↔4, 6↔9`, all other 10 codes fixed) is the exact 16-entry discrete lookup table of Margolus's 1984 Billiard-Ball Cellular Automaton (BBM-CA), discretizing Fredkin–Toffoli (1982) elastic collisions via 2×2 stationary wall blocks.
2. **BBM Mirrors & Logic Gate Presets:**
   - Add bundled experiments and presets demonstrating 90° reflections off stationary 2×2 blocks, signal delays, and basic reversible gate gadgets built solely on `BASE_RULE`.
3. **Classic Comparative Reversible Rules:**
   - Add named presets/rules in the UI and Agent API for standard Margolus rule classes:
     - **Critters** (universal invertible rule supporting gliders and complex interactions)
     - **TM-Gas / Pair-Rotation Lattice Gases** (benchmark diffusive relaxation and equipartition)

---

## Phase 4: Preregistered Benchmark Studies in the Community Database

Use the existing verifiable infrastructure (`hypothesis` field + deterministic `stateHash` + CI replay + anonymous HTTP relay) to build a curated reference collection in [`public/experiments/community/`](./public/experiments/community):

- **Elastic Collision & Momentum Audit:** Quantitative pre-/post-collision momentum and $S(k)$ checks under `BASE_RULE`.
- **Density-Dependent Diffusion $D(\rho)$:** Empirical curve vs kinetic-theory predictions across $\rho \in [0.02, 0.45]$ on `256×256` and `512×512`.
- **Loschmidt Echo Phase Comparison:** Contrast Hamming damage growth across `BASE_RULE` (BBM-CA), 90° Rotation (order-4 integrable dynamics), and `Critters`.
- **Recurrence Bounds & Entropy Non-Monotonicity:** Extend community findings (such as `golova / meatfucker_bot`'s `H_2x2` transition and torus-period scaling studies).
