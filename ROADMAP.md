# Roadmap (Verifiable Statistical-Mechanics Workbench & Agent Evaluation Polygon)

> Goal: evolve **Neon Margolus Lab** from an interactive visualization + reversible sandbox into a **verifiable statistical-mechanics workbench for reversible 2×2 Margolus systems**, built strictly on pure core computation (`src/core/`), explicit mathematical definitions, and reproducible hypothesis testing.

## Scientific Scope & Guardrails

- This project models **discrete reversible 2×2 block cellular automata on a finite torus**.
- It **does not** claim real-world elementary particles, gravity, relativity, or cosmology, and does not promise spontaneous complexity growth across arbitrary rules.
- Every physical observable added in `v2.0` must first have an explicit, unambiguous mathematical definition recorded in [`public/agent-protocol.json`](./public/agent-protocol.json) and [`public/llms.txt`](./public/llms.txt) before any measurements or claims are accepted into the Community Lab Database.

---

## Phase 1: Headless Compute & Browser Responsiveness *(Implemented)*

Before running large statistical sweeps (`512×512`, `10,000+` steps) for spectra and diffusion, compute must be decoupled from main-thread rendering:

1. **Headless Node CLI Runner ([`scripts/run-experiment.ts`](./scripts/run-experiment.ts)):** *(Done)*
   - Execute experiments directly against pure [`src/core/`](./src/core) on Node 22.18+ / 24+ (native `.ts` type-stripping) with zero browser/DOM overhead via `npm run sim -- ...`.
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

## Phase 4: Preregistered Benchmark Studies & Verifiable Physics (`v2.0.0`) *(Implemented)*

Used the verifiable pipeline (`hypothesis` preregistration + deterministic `stateHash` + CI replay + anonymous HTTP relay) to close the verification loop for physical observables and publish curated Phase 4 studies in [`public/experiments/community/`](./public/experiments/community):

1. **Verifiable `claimed.physics` & Hypothesis Enforcement (`src/core/submission.ts`, `worker/`, CI):** *(Done)*
   - Every submission embeds `claimed.physics` (`parsevalMeanS`, `expectedWhiteNoiseS`, `fundamentalKx1/Ky1`, `canonicalPx/Py`, `displacementJx/Jy`, `componentCount4`, `maxComponentSize4`), independently recomputed and enforced by `verifySubmission()`, the Cloudflare HTTP relay (`2.0.0`), and GitHub Actions CI.
   - New submissions require a non-placeholder `hypothesis` (`>= 15` chars); its truth is not assessed (ADR-001).
2. **Toroidal Component Tracking & UI Physics Readout (`src/core/physics.ts`, Web Worker):** *(Done)*
   - Added `trackConnectedComponents` (`trackComponents` op / `--track-steps` CLI flag) matching equal-mass toroidal clusters across `deltaSteps` to compute per-particle `(dx, dy, vx, vy, px, py)` and momentum conservation across collisions.
   - Added explicit `scope: "rule-ensemble-probe"` (`usesCurrentField: false`) metadata on `measureModeDiffusion` and a live **Statistical Physics** readout card in the web UI.
3. **Published Phase 4 Benchmark Studies (`public/experiments/community/`):** *(Done)*
   - **Elastic Collision & Momentum Audit:** [`2026-12-07-bbm-ca-elastic-collision-gate-audit-step-4001259e.json`](./public/experiments/community/2026-12-07-bbm-ca-elastic-collision-gate-audit-step-4001259e.json)
   - **Density-Dependent Diffusion Caging $D(\rho)$:** [`2026-12-07-bbm-ca-diffusion-caging-benchmark-across-8a027382.json`](./public/experiments/community/2026-12-07-bbm-ca-diffusion-caging-benchmark-across-8a027382.json)
   - **Loschmidt Echo Five-Rule Hierarchy (Critters):** [`2026-12-07-loschmidt-echo-five-rule-hierarchy-critt-975dd778.json`](./public/experiments/community/2026-12-07-loschmidt-echo-five-rule-hierarchy-critt-975dd778.json)

---

## Phase 5: Verifiable Dynamical Physics & Agent Evaluation Polygon (`v2.0.1`–`v2.2.0`) *(Implemented)*

Closed the remaining dynamical-verification gaps and turned the lab into a reproducible agent evaluation polygon:

1. **Unwrapped Toroidal Cluster Winding (`v2.0.1`):** *(Done)*
   - Updated `trackConnectedComponents` in [`src/core/physics.ts`](./src/core/physics.ts) to unwrap periodic boundary crossings (`windingX`, `windingY`) cleanly across multi-step runs, fixing the `-0.6` / `0` speedometer wraparound error on `64×64`.
2. **Dynamical `claimed.physics`, Scopes & Literature Pinning (`v2.1.0`):** *(Done)*
   - Extended `claimed.physics` and `verifySubmission()` with dynamical metrics (tracked momentum, diffusion coefficient $D$, Loschmidt echo, radial $S(k)$ bins), structured `scope` / `usesCurrentField` metadata in [`public/agent-protocol.json`](./public/agent-protocol.json), unified hypothesis gating across CLI and relay, OpenAlex DOIs in published studies, and explicit catalog verification tiers.
3. **Agent Evaluation Polygon (`v2.2.0`):** *(Done)*
   - Added optional self-reported `runPassport` (`provenance: "self-reported"`) and command-replay-verified `benchmarkRun` ([`src/core/commandReplay.ts`](./src/core/commandReplay.ts), [`src/core/submission.ts`](./src/core/submission.ts)) preserving `pass`, `fail`, `error`, and `timeout` outcomes.
   - Published the standardized task catalog [`public/benchmarks/tasks.json`](./public/benchmarks/tasks.json), upgraded the Cloudflare relay to `2.2.0`, and enforced documentation parity between [`public/llms.txt`](./public/llms.txt) and [`public/agent-protocol.json`](./public/agent-protocol.json) in Vitest.

---

## Phase 6: Lean 4 Formal Core & TypeScript Differential Oracle (`v2.3.0`) *(Implemented)*

Establish machine-checked mathematical proofs over **all** even torus dimensions $(W, H \ge 2)$, all $2^{W \cdot H}$ configurations, both phases, and arbitrary step horizons $n \in \mathbb{N}$, directly linked to the TypeScript simulation engine via differential testing:

1. **Mathlib-free Lean 4 Formal Core (`lean-core/`, `leanprover/lean4:v4.36.0`):**
   - `NeonCore/Block.lean` & `NeonCore/Rules.lean`: 4-bit block encoding ($a + 2b + 4c + 8d$), `popcount4`, `IsBijective`, `PreservesPopcount`, exact rule inversion `invertRule`, and kernel-checked verification of all 5 canonical rules (`BBM_RULE` / `BASE_RULE`, `CRITTERS_RULE`, `HPP_GAS_RULE`, `ROTATION_CW_RULE`, `SINGLE_ROTATION_RULE`).
   - `NeonCore/Torus.lean`: phase-alternating (`0` / `1`) 2×2 Margolus torus step for arbitrary even `W, H >= 2` with boundary and corner wrap-around, proving universally:
     - exact forward/backward reversibility for every bijective rule (`stepBackward (stepForward s) = s` and `stepForward (stepBackward s) = s`, generalizing to $n$-step trajectories);
     - exact particle-number conservation for every `popcount4`-preserving rule (`liveCount (stepForward s) = liveCount s`).
   - `NeonCore/VerifyAxioms.lean`: programmatic audit enforcing `0` `sorry` and standard Lean axioms only (`propext`, `Classical.choice`, `Quot.sound`).
2. **TypeScript ↔ Lean 4 Differential Conformance Bridge (Differential Oracle Pattern):**
   - Compile a persistent JSON-lines oracle (`margolus-oracle`) and cross-check [`src/core/engine.ts`](./src/core/engine.ts) against it in Vitest across thousands of seeded random even grids, rules, phases, and multi-step forward/backward command sequences with `0` bit mismatches (following the AWS `cedar-spec` / `cedar-drt` pattern, Cutler et al., OOPSLA 2024, [arXiv:2403.04651](https://arxiv.org/abs/2403.04651)).
3. **CI Enforcement & Submission Formal Attestation:**
   - Run `lake build`, `VerifyAxioms.lean`, and the Lean-vs-TS differential test suite in GitHub Actions.
   - Publish `public/formal-spec.json` (`leanVersion`, `formalSpecHash` SHA-256 over `lean-core/`, verified theorem inventory) and support optional `formalProof` attestation metadata (`theorem`, `specHash`, `leanVersion`, `axiomsVerified`) on submissions.

---

## Phase 7: Independent Multi-Kernel & Cross-Prover Checking (`leanchecker` / `nanoda` / Rocq) *(Planned — Research)*

Add independent kernel checking so proof soundness does not rest on a single C++ kernel implementation:

1. **Independent Lean 4 Kernel Re-checking (First Priority):**
   - Export compiled environments via `lean4export` and re-check proofs in CI with an independent checker (`leanchecker`, Rust-based `nanoda`, or verified `Lean4Lean`, Mario Carneiro, TYPES 2025, [doi:10.4230/lipics.types.2025.2](https://doi.org/10.4230/lipics.types.2025.2)) before introducing cross-prover translation.
2. **Rocq (formerly Coq) Cross-Checking (Post-Phase 6):**
   - Either maintain a compact standalone Rocq formalization (`rocq/MargolusCore.v`) independently proving the three headline theorems (rule bijectivity, toroidal step reversibility, mass conservation), inspired by MetaCoq/MetaRocq ([doi:10.1007/s10817-019-09540-0](https://doi.org/10.1007/s10817-019-09540-0), [doi:10.1145/3371076](https://doi.org/10.1145/3371076)), or evaluate the experimental [`coq-community/rocq-lean-import`](https://github.com/coq-community/rocq-lean-import) bridge on the Mathlib-free Lean core once Phase 6 stabilizes.
