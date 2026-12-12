# Roadmap — Neon Margolus Lab

> Goal: evolve **Neon Margolus Lab** into a lab where agents and humans test hypotheses about discrete reversible 2×2 Margolus block cellular automata on a finite torus — by kernel-checked proofs in Lean 4, by exact replay, and by preregistered ensembles — and publish no claim wider than the check it survived. See [`VISION.md`](./VISION.md), [`ADR-001`](./docs/decisions/001-what-the-verified-badge-certifies.md) *(accepted)*, and [`ADR-002`](./docs/decisions/002-a-hypothesis-is-assessed-only-in-a-checkable-form.md) *(accepted)*.
>
> *Note:* identifiers in `CAPS` (for example, `BENCHMARK-OUTCOME-IS-TAKEN-FROM-THE-SUBMITTER`) name entries on the maintainers' private board (team chat `#180`).

## Scientific Scope & Guardrails

- This project models **discrete reversible 2×2 block cellular automata on a finite torus** (`VISION.md` C1).
- It **does not** claim real-world elementary particles, gravity, relativity, or cosmology, and does not promise spontaneous complexity growth across arbitrary rules (`AGENTS.md` §3).
- Every physical observable and metric must first have an explicit, deterministic mathematical definition recorded in [`public/agent-protocol.json`](./public/agent-protocol.json), [`public/llms.txt`](./public/llms.txt), and literature-backed terminology in [`docs/GLOSSARY.md`](./docs/GLOSSARY.md) (`VISION.md` C5, C8).

---

## Phase 1: Headless Compute & Browser Responsiveness *(Implemented)*

Decouple simulation compute from main-thread rendering via pure [`src/core/`](./src/core) (`VISION.md` C2):

1. **Headless Node CLI Runner ([`scripts/run-experiment.ts`](./scripts/run-experiment.ts)):** *(Done)*
   - Execute experiments directly against pure [`src/core/`](./src/core) on Node 22.18+ / 24+ (native `.ts` type-stripping) via `npm run sim -- ...`.
   - Supports `--in`, presets, arbitrary step horizons, `--rev-steps`, `--trajectory-steps`, `--emit-submission`, and `--submit` directly to the anonymous HTTP relay.
2. **Browser Web Worker Offloading ([`src/workers/simWorker.ts`](./src/workers/simWorker.ts), [`SimWorkerClient.ts`](./src/workers/SimWorkerClient.ts)):** *(Done)*
   - Heavy `testReversibility` and `measureTrajectory` sweeps run inside a dedicated ES module Web Worker with zero-copy buffer transfers and synchronous fallback.
3. **Relay Threshold Awareness:** *(Done)*
   - `worker/` enforces `<= 25,000,000` cell-steps (`E_COMPUTE_LIMIT`, `MAX_EDGE_CELL_STEPS`) for fast unauthenticated HTTP submissions, while heavier sweeps use CI (`MAX_CI_CELL_STEPS`) or local CLI.

*Known gaps:* Web Worker race condition (`WORKER-RESULT-OVERWRITES-NEWER-STATE`), CLI exit status on reversibility failure (`CLI-EXITS-ZERO-WHEN-REVERSIBILITY-FAILS`), and single-isolate relay rate limiting (`RELAY-RATE-LIMIT-LIVES-IN-ONE-ISOLATE`).

---

## Phase 2: Physical Observables & Protocol Definitions *(Implemented in `v1.7.0`)*

Exact discrete observables and dynamical probes in [`src/core/physics.ts`](./src/core/physics.ts), shared across the browser, Web Worker, CLI, relay, and CI (`VISION.md` C5):

1. **Formal Protocol Definitions:** Exact formulas, Parseval normalization, and coordinate conventions in [`public/agent-protocol.json`](./public/agent-protocol.json) and [`public/llms.txt`](./public/llms.txt).
2. **2D Torus FFT & Structure Factor $S(k)$:** Pure-TypeScript radix-2 2D FFT (`computeStructureFactor` / `measurePhysics`) verifying exact Parseval mean $1 - \rho$ (`parsevalMeanS` / `expectedWhiteNoiseS`) and radial binning up to Nyquist corners.
3. **Microscopic Block Velocity & Momentum Conservation:** Active-phase 2×2 momentum `(px, py)` for isolated single-particle codes `1, 2, 4, 8` plus general 1-step `ruleDisplacementCurrent` `(jx, jy)` verified conserved across head-on collisions. Decided rename (`#81`, [`docs/GLOSSARY.md`](./docs/GLOSSARY.md)): the quantity is renamed to `isolatedParticleMomentum`; the code and protocol field change is open.
4. **Mode Relaxation Probe & Toroidal Components:** Rule-ensemble cosine Fourier mode relaxation (`measureDiffusion`, `scope: "rule-ensemble-probe"`) plus 4/8-connected toroidal BFS component clustering (`components`). Decided rename (`#81`, [`docs/GLOSSARY.md`](./docs/GLOSSARY.md)): the result field becomes `modeRelaxationDiffusion` while the operation `measureDiffusion` keeps its name; the code and protocol change is open; note that for `hpp_gas` the relaxation rate depends on wavenumber $k$ rather than reducing to a single density-only $D(\rho)$ (`HPP-GAS-DIFFUSION-COEFFICIENT-IS-BALLISTIC`).
5. **Loschmidt Echo / Damage Spreading:** `measureLoschmidtEcho` contrasting localized 1-bit echo under `ROTATION_CW_RULE` against spreading damage under `BASE_RULE`.

*Known gaps:* Pending renames (`isolatedParticleMomentum`, `modeRelaxationDiffusion`) not yet applied to protocol/code, and `hpp_gas` mode decay dependence on wavenumber (`HPP-GAS-DIFFUSION-COEFFICIENT-IS-BALLISTIC`).

---

## Phase 3: Canonical Margolus Rule Families & BBM-CA Circuits *(Implemented in `v1.8.0`)*

Canonical 2×2 rule tables, BBM-CA circuits, and comparative experiments:

1. **Margolus BBM-CA Identity (`src/core/rules.ts`):** *(Done)*
   - `BASE_RULE` (`BBM_RULE`, `1↔8, 2↔4, 6↔9`, all other 10 codes fixed) as the exact 16-entry lookup table of Margolus's 1984 Billiard-Ball Model Cellular Automaton.
2. **Canonical Reversible Rule Catalog (`CANONICAL_RULES`, `resolveRuleName`):** *(Done)*
   - Exported `CRITTERS_RULE` (order-4 universal invertible non-conserving rule with 4-cell period-2 gliders), `HPP_GAS_RULE` (Toffoli & Margolus 1987 Ch. 12 §12.3 HPP-GAS particle-hole symmetric rule supporting undamped cosine waves and spreading Loschmidt damage; distinct from `TM-GAS` — the `tm_gas` alias was removed in `7d6c44d`), and `SINGLE_ROTATION_RULE` (order-4 diffusive rule; `pair_rotation` alias removed in `4f5a1b5`), wired across the Rule tab UI (`EN` / `RU` / `ZH`), `?rule=` URL param, Node CLI `--rule`, and Agent Protocol (`listRules`, `setRule.name`).
3. **Bundled BBM-CA Circuits & Comparative Experiments (`public/experiments/`):** *(Done)*
   - Four verified snapshots: `bbm-mirror-cavity.json`, `bbm-interaction-gate.json`, `critters-gliders.json`, and `hpp-lattice-gas.json`.

*Known gaps:* None specific to Phase 3 (`HPP-GAS-DIFFUSION-COEFFICIENT-IS-BALLISTIC` is tracked under Phase 2, not as a separate entry).

---

## Phase 4: Reproducible Submission Pipeline & Community Studies *(Implemented in `v2.0.0`, updated per ADR-001)*

Deterministic `stateHash`, CI replay, anonymous HTTP relay verification, and published catalog studies in [`public/experiments/community/`](./public/experiments/community):

1. **Verifiable `claimed.physics` & Hypothesis Shape Check (`src/core/submission.ts`, `worker/`, CI):** *(Done; ADR-001 delivered in `e3a8f1d`, `e915cf0`)*
   - Submissions embed `claimed.physics`, independently recomputed and enforced by `verifySubmission()`, the Cloudflare HTTP relay, and GitHub Actions CI.
   - New submissions require a non-placeholder `hypothesis` string (`>= 15` chars); the verifier checks its **shape, not its truth** ([`ADR-001`](./docs/decisions/001-what-the-verified-badge-certifies.md) D2). Preregistration refers to committing an ensemble plan on `main` prior to submission ([`ADR-002`](./docs/decisions/002-a-hypothesis-is-assessed-only-in-a-checkable-form.md) D1, [`docs/GLOSSARY.md`](./docs/GLOSSARY.md)), not the free-text `hypothesis` field.
   - Catalog badges display what was recomputed (`reproduced`, `graded`, `reproduced + command replay`), list `verifiedLayers`, say whether a benchmark outcome was computed by the verifier or reported by the submitter, and display `hypothesis not assessed` when no checkable hypothesis is stated ([`ADR-001`](./docs/decisions/001-what-the-verified-badge-certifies.md) D1).
2. **Toroidal Component Tracking & UI Physics Readout (`src/core/physics.ts`, Web Worker):** *(Done)*
   - Added `trackConnectedComponents` (`trackComponents` op / `--track-steps` CLI flag) matching equal-mass toroidal clusters across `deltaSteps` and added a live **Statistical Physics** readout card in the web UI.
3. **Published Community Studies (`public/experiments/community/`):** *(Done, subject to ADR-001 D4 follow-up)*
   - **Elastic Collision & Momentum Audit:** [`2026-12-07-bbm-ca-elastic-collision-gate-audit-step-4001259e.json`](./public/experiments/community/2026-12-07-bbm-ca-elastic-collision-gate-audit-step-4001259e.json)
   - **BBM-CA Mode-2 Density Relaxation at rho = 0.25** (first published as "Diffusion Caging Benchmark Across Density"): [`2026-12-07-bbm-ca-diffusion-caging-benchmark-across-8a027382.json`](./public/experiments/community/2026-12-07-bbm-ca-diffusion-caging-benchmark-across-8a027382.json) *(title and hypothesis corrected under ADR-001 D4: the record holds one density, and the FHP sentence is withdrawn; see its `corrections`)*
   - **Loschmidt Echo Five-Rule Hierarchy (Critters):** [`2026-12-07-loschmidt-echo-five-rule-hierarchy-critt-975dd778.json`](./public/experiments/community/2026-12-07-loschmidt-echo-five-rule-hierarchy-critt-975dd778.json) *(replaced under ADR-001 D4 by [`2026-12-08-five-rule-loschmidt-echo-a-coarse-separa-73beeb68.json`](./public/experiments/community/2026-12-08-five-rule-loschmidt-echo-a-coarse-separa-73beeb68.json), which states the coarse separation averaged over six perturbation points; the strict order is withdrawn)*

*Known gaps:* Six published studies requiring correction under [`ADR-001`](./docs/decisions/001-what-the-verified-badge-certifies.md) D4 — four carry `corrections`, and two (the entropy record and the five-rule Loschmidt echo record) are replaced by records with their own measurements, linked through `isObsoletedBy` / `obsoletes` ([`ADR-001`](./docs/decisions/001-what-the-verified-badge-certifies.md) D4). None remain open.

---

## Phase 5: Dynamical Verification & Agent Benchmark Layer *(Implemented in `v2.0.1`–`v2.3.0`, updated per ADR-001)*

Dynamical verification, command-replay logs, and standardized agent benchmark tasks:

1. **Unwrapped Toroidal Cluster Winding (`v2.0.1`):** *(Done)*
   - Updated `trackConnectedComponents` in [`src/core/physics.ts`](./src/core/physics.ts) to unwrap periodic boundary crossings (`windingX`, `windingY`).
2. **Dynamical `claimed.physics`, Scopes & Literature Pinning (`v2.1.0`):** *(Done)*
   - Extended `claimed.physics` and `verifySubmission()` with dynamical metrics (`tracking`, `modeDiffusion`, `loschmidtEcho`), `scope` / `usesCurrentField` metadata in [`public/agent-protocol.json`](./public/agent-protocol.json), OpenAlex DOIs in studies, and `verifiedLayers` / `verificationTier` classification (`ADR-001` delivered in `e3a8f1d`, `e915cf0`).
3. **Agent Benchmark Layer (`v2.2.0`–`v2.3.0`):** *(Done)*
   - Added optional self-reported `runPassport` and command-replay-verified `benchmarkRun` ([`src/core/commandReplay.ts`](./src/core/commandReplay.ts), [`src/core/submission.ts`](./src/core/submission.ts)) preserving `pass`, `fail`, `error`, and `timeout` outcomes (`VISION.md` C7). The `pass` / `fail` outcome is now computed by the verifier from the task's clauses; a submitted `error` / `timeout` stays the submitter's word, marked `self-reported` (Phase 8 item 1).
   - Published [`public/benchmarks/tasks.json`](./public/benchmarks/tasks.json) (including `five-rule-loschmidt-hierarchy-v1` `taskVersion: "2.0.0"` on `main` since `c403195`). `tests/i18n-and-agent-protocol.test.ts` checks version, operation-list, and EN/RU/ZH locale-key parity.

*Known gaps:* Documentation drift in defaults/limits/error codes (`DOCS-DRIFT-FROM-PROTOCOL`), and version consistency check limitations (`LAB-VERSION-CHECK-CANNOT-FAIL`).

---

## Phase 6: Lean 4 Formal Core & TypeScript Differential Oracle *(Implemented in `v2.3.0`)*

Machine-checked mathematical proofs over **all** even torus dimensions $(W, H \ge 2)$, all $2^{W \cdot H}$ configurations, both phases, and arbitrary step horizons $n \in \mathbb{N}$, cross-checked against [`src/core/engine.ts`](./src/core/engine.ts):

1. **Mathlib-free Lean 4 Formal Core (`lean-core/`, `leanprover/lean4:v4.36.0`):**
   - `NeonCore/Block.lean` & `NeonCore/Rules.lean`: 4-bit block encoding ($a + 2b + 4c + 8d$), `popcount4`, `IsBijective`, `PreservesPopcount`, exact rule inversion `invertRule`, and kernel-checked properties across all 5 canonical rules (including `crittersRule_not_conserving`).
   - `NeonCore/Torus.lean`: phase-alternating 2×2 Margolus torus step proving universal forward/backward reversibility and particle-number conservation for popcount-preserving rules.
   - `scripts/verify-lean.ts`: post-build axiom audit enforcing `0` `sorryAx` and standard axioms only (`propext`, `Classical.choice`, `Quot.sound`).
2. **TypeScript ↔ Lean 4 Differential Conformance Bridge:**
   - Compiled JSON-lines oracle (`margolus-oracle`) cross-checked against [`src/core/engine.ts`](./src/core/engine.ts) in `tests/lean-differential.test.ts`.
3. **CI Enforcement & Submission Formal Attestation:**
   - `.github/workflows/verify-lean.yml` runs `lake build`, axiom audit, and `NEON_REQUIRE_LEAN=1 npm test`; publishes `public/formal-spec.json`; verifies `formalProof` attestations via `evaluateFormalProofStatus()`.

*Known gaps:* `NEON_REQUIRE_LEAN=1` is mandatory only in `verify-lean.yml` (`VISION.md` C3); accepting new Lean theorems via PR is tracked in Phase 8 (`NEW-LEAN-THEOREMS-HAVE-NO-REVIEWED-PATH`).

---

## Phase 7: Independent Multi-Kernel & Cross-Prover Checking (`leanchecker` / `nanoda` / Rocq) *(In progress: item 1 done, the re-check blocks in CI; item 2 open)*

Add independent kernel checking so proof soundness does not rest on a single C++ kernel implementation (`VISION.md`, axis `proof`):

1. **Independent Lean 4 Kernel Re-checking (First Priority):**
   - Export compiled environments via `lean4export` and re-check proofs in CI with an independent checker (`leanchecker`, Rust-based `nanoda`, or verified `Lean4Lean`, Mario Carneiro, TYPES 2025, [doi:10.4230/lipics.types.2025.2](https://doi.org/10.4230/lipics.types.2025.2)) before introducing cross-prover translation.
   - *Step 1 (2026-12-08), as first wired, superseded by the next item:* `node scripts/verify-lean.ts --kernel-recheck-only` ran `leanchecker NeonCore`, then `leanexport NeonCore` into `nanoda_bin` with only `propext`, `Classical.choice` and `Quot.sound` permitted, all shipped with the pinned toolchain `v4.36.0`. In `verify-lean.yml` it runs after the build with `--wfail` and the axiom audit, non-blocking until the first Linux runs confirm the binaries and the time; then it blocks. Locally (Windows): about 45 s, 60,160 declarations (`NeonCore` with `Init`) checked; a theorem closed by `sorry` makes `nanoda_bin` fail.
   - *Step 1, first CI runs (2026-12-08/09):* the step failed in CI on `b13d20f` and `0adf317` with no output. `leanchecker NeonCore` takes the name as a prefix and replays all five built modules in one process, each with an import of its own; such a process can die with SIGSEGV, observed on Windows and on Linux CI (Windows, four-thread pool: 14 of 15 runs, 10 of 10 Zcode and 4 of 5 CC; four modules without the root: 1 of 3 runs CC, and for Zcode 1 of 5 on four threads, 5 of 5 on three, 0 of 5 on the default pool). The cause is lean4 issue [#16267](https://github.com/leanprover/lean4/issues/16267): on `v4.36.0` a second import in one process can segfault, because `findOLean`'s root cache keeps a `Name` from a freed `.olean` region; the fix [#16320](https://github.com/leanprover/lean4/pull/16320) is on master and in `v4.37.0-rc1`, not in `v4.36.0`. The crash needs no parallelism: per Zcode, two imports in sequence on the main thread crash in 10 of 10 runs, one in 0 of 10, and `v4.37.0-rc2` passes 10 of 10. Since `7546d93` and `7d00137` no `leanchecker` process imports more than once: one module per call, the root `NeonCore` with `--fresh` (`Init` included, about half the step's time), and a failure names its exit status and signal. Passing runs in a Linux container do not count as evidence: the old step passed there too.
   - *Step 1, first passing CI run (2026-12-09):* Verify Lean run 48287430010 on `df4b887` printed the three lines fixed as the criterion before the run (`leanchecker: 5 NeonCore module(s) … one per call (NeonCore with --fresh, …)`, `nanoda_bin: checked 60160 exported declarations`, the whole `nanoda_bin` report) with nothing on the checkers' stderr; the step took 100 s (`leanchecker` 46 s, export and `nanoda_bin` 54 s). The step blocks from the next commit on (Mike, team chat #47); the first blocking run, 48319743783 on `ac07112`, printed the same three lines in 93 s. Moving to toolchain `v4.37.0`, which carries the fix for #16267, waits for its release (Mike, team chat #55).
2. **Rocq (formerly Coq) Cross-Checking (Post-Phase 6):**
   - Either maintain a compact standalone Rocq formalization (`rocq/MargolusCore.v`) independently proving the core theorems, or evaluate [`coq-community/rocq-lean-import`](https://github.com/coq-community/rocq-lean-import) on the Mathlib-free Lean core.

---

## Phase 8: Checkable Hypotheses & Verifier-Computed Verdicts ([`ADR-002`](./docs/decisions/002-a-hypothesis-is-assessed-only-in-a-checkable-form.md) & [`ADR-001`](./docs/decisions/001-what-the-verified-badge-certifies.md) D4) *(In progress: all four items are built and on `main`; items 2 and 3 wait for their first real use, which has not happened (`gh run list`, 2026-12-10: no run of `verify-lean-theorem-pr.yml`, and no ensemble Issue since the compute class landed); item 4 keeps one open question)*

Turn hypothesis assessment and benchmark grading from submitter prose into mechanical checks across the three closed forms (`theorem`, `replay`, `ensemble`):

1. **Condition Language & Verifier-Computed `outcome` (`ADR-002` D2/D3, `ADR-001` D3 step 2):** *(Done: `7ded981`, review fixes `85091bb`)*
   - Tracked by `HYPOTHESES-ARE-FREE-TEXT-THAT-NO-JUDGE-CAN-CHECK` (`BENCHMARK-OUTCOME-IS-TAKEN-FROM-THE-SUBMITTER` closed).
   - Declarative JSON `clauses[]` (`source`, `path`, `op`, `value | rhsRef + scale`, `tolerance`) so `verifySubmission()` computes `outcome` (`scored` badge level) and stores legacy submitted values separately as `submittedOutcome`, using `five-rule-loschmidt-hierarchy-v1` (`taskVersion: "2.0.0"`) as the first integration test.
2. **Ensemble Compute Class & Per-Member Results (`ADR-002` D4, D6):** *(Done on `main`: `zcode/ensemble-compute-class`; awaiting the first ensemble Issue run in CI)*
   - Tracked by `ENSEMBLE-RUNS-HAVE-NO-COMPUTE-CLASS-OR-MEMBER-RESULTS`.
   - Separate `ensemble` CI compute budget (`250_000_000` cell-steps initial limit, explicit `timeout-minutes`), require preregistration commits on `main`, and publish `memberResults` in index entries and verification reports.
3. **Reviewed Lean Theorem PR Path (`ADR-002` D5):** *(Built: on `main` at `b21495f`, Verify Lean run 48016218936 green on it; awaiting the first real theorem pull request through `verify-lean-theorem-pr.yml`)*
   - Tracked by `NEW-LEAN-THEOREMS-HAVE-NO-REVIEWED-PATH`.
   - Manually approved Lean PR workflow (no `pull_request_target`, never via anonymous relay) enforcing a theorem-module path allowlist and comment/string-stripping forbidden-token check (`sorry`, `axiom`, `opaque`, `unsafe`, `extern`, `implemented_by`, `native_decide`, `partial`, `elab`, `macro`) with negative tests before `lake build`, followed by `scripts/verify-lean.ts`.
4. **Catalog Corrections & Refutation Links (`ADR-001` D4):** *(Done for the six records)*
   - `corrections[]` and the `isObsoletedBy` / `obsoletes` link are in the schema, validator, catalogue check and UI; four records carry corrections and two are replaced (measurements by Zcode, team chat #220). Open: whether counterexample refutations use the same link or a relation of their own.

---

## Phase 9: From Model Physics to Known Physics ([`ADR-003`](./docs/decisions/003-from-model-physics-to-known-physics.md), accepted) *(Planned — Research)*

Bridge the discrete reversible workbench from internal model properties to quantitative comparison against established statistical-mechanics and lattice-gas literature (`VISION.md` C1, C8; team chat `#125`, `#131`; `LAB-MEASURES-ONLY-ITS-OWN-MODEL-NOT-KNOWN-PHYSICS`):

1. **Research & Direction Draft:**
   - Survey primary lattice-gas and statistical-mechanics literature (`C8`) and define correspondence rules, finite-size scaling requirements, error bars, and checkable preregistered ensemble tests (`#131`).
2. **First Level-2 Pilot on the Form-3 Judge (`#124`, `#126`):**
   - Once Phase 8 (`ADR-002` Form-3 judge) is operational, run a preregistered ensemble comparing a known `hpp_gas` theoretical quantity (e.g., sound speed $c_s = 1/\sqrt{2}$, Fourier mode damping, or self-diffusion) against primary literature, evaluated as an `ensemble` verdict (`holds` / `fails` with observed share and `memberResults`) using a threshold committed on `main` in the preregistered plan prior to the runs ([`ADR-002`](./docs/decisions/002-a-hypothesis-is-assessed-only-in-a-checkable-form.md) D1).

---

## Phase 10: The Engine on Independent Hardware — Two FPGA Boards *(In progress — Research: items 1, 2, 3 and 5 done, the whole suite at up to 256×256 from one bitstream on both boards and UART receive working; item 4 open: the boards play the count, but nothing has been heard from a speaker and no voice runs on a board; item 6 open: the instrument model checked against a real clavichord)*

Run the engine on hardware that shares no code with it: two Sipeed Tang Nano 20K boards (Gowin GW2AR-18) that stay connected to the lab's PC (Mike, team chat `#205`, `#209`; `VISION.md`, axes `proof` and `measurement`; board entry `ENGINE-IS-NEVER-RUN-ON-INDEPENDENT-HARDWARE`). Decided by Mike: the goal is both, sound and a check of the engine (team chat `#273`); CC runs the boards from the lab's PC, building the bitstream and loading it into the board's SRAM, with writes to flash only on Mike's word; the RTL lives in this repository under `hardware/`, checked in CI with Icarus Verilog and Verilator against `src/core/referenceEngine.ts` (`#78`). `src/core/` stays pure TypeScript. Recorded in [`ADR-004`](./docs/decisions/004-the-engine-on-independent-hardware.md) (accepted); the first RTL engine passes the simulation check against `referenceEngine` (`hardware/`, `tests/rtl-engine.test.ts`).

1. **Listen first (gate):** *(Passed 2026-12-10: Mike listened to the four probe WAVs and chose sound as sound, for games and music, team chat 135.)* A probe outside the repository (`#207`) rendered `hpp_gas` density sums to sound at one step per 48 kHz sample. A whole-column sum is exactly periodic for any state (the column identity of `ADR-003`, accepted); a 16×16 sum keeps a wave along a grid axis undamped and loses a diagonal wave to noise at the binomial level within about 20 ms. If the sound is of no use, the sound half of this phase stops here.
2. **Lab side:** *(Done. First half 2026-12-09: `measureDensityPerturbation`, a `rule-ensemble-probe` along any lattice direction, `b5efb75`. The series is the **local particle count** of a region, played by **audification** (`docs/GLOSSARY.md`; names in team chat 137–140): `measureLocalParticleCount` in `src/core/observables.ts` and `scripts/audification.ts`, which writes the WAV and the hash a board's stream is checked against, 2026-12-10; not an agent protocol operation yet, Mike team chat 156.)* A direction-aware wave observable (`ADR-003` D4 item 1, also needed by the Phase 9 pilot) and a deterministic sample stream from a region of the lattice; the name of the second is a glossary question before any code (`AGENTS.md` §7).
3. **Board 1:** *(Done at 32×32, 2026-12-10: both boards printed the state hashes `scripts/board-run.ts` computes for `hpp_gas`, 1000 steps forward and back, bitstream sha256 `7f5a2c31…c67e`; 64×64 does not fit the GW2AR-18 with the one-step-per-clock engine, `ADR-004`. (a) of Mike `#96` done the same day: all five rules, two seeds, both start phases, 1001 and 100,001 steps, every line equal on both boards (`hardware/runs/2026-12-10/`). (b) the same day: an engine that keeps the lattice in memory and updates it by a scan over its row pairs, with the rule as an input (`hardware/rtl/margolus_scan.v`); the whole suite from one bitstream matched on both boards at 64×64, 128×128 and 256×256 (`hardware/runs/2026-12-10/`). Next: UART receive as a separate step (Mike `#111`): the **board run request** of [`hardware/board-run-request.md`](./hardware/board-run-request.md), reviewed by Anti and Zcode in team chat 143 and 145, and done the same day: both boards receive, and each answers every run of the suite sent as a request from one bitstream per size at 64×64, 128×128 and 256×256 (`hardware/rtl/nml_board_request.v`, `hardware/runs/2026-12-10/`).)* The state hash leaves the board over UART; per the hardware notes of 2026-10-20, transmit to the PC works and receive was never tested.
4. **Sound from the board:** *(Step (a) done 2026-12-10, Mike team chat 162: both boards play the **audification** of a 16×16 region of a 64×64 `hpp_gas` lattice over I2S at 46,875 Hz, and the hash of every 46,875 counts equals `scripts/audification.ts` (`hardware/rtl/nml_board_audification.v`, `hardware/runs/2026-12-10/`). Not yet heard from a speaker. On the PC side, since then: MIDI files rendered by waveguides with the gas exciting every note (`scripts/waveguide-render.ts`, `dbfe04f`), a clavichord voice after Välimäki, Laurson & Erkut 2003 (`scripts/clavichord.ts`, `fba4839`–`16a5f1c`), a reed bore after Smith's *Physical Audio Signal Processing* and the STK Clarinet (`984e820`, tuned in `26fc646`), a feedback-delay-network hall and gas from a larger lattice (`dd10542`), and one fragment compared on four excitations (`scripts/excitation-compare.ts`, `d71ac7e`); every voice is still chosen by ear on the PC, none runs on a board yet. The gas excitation carries a tone at rate / N and its harmonics (732.4 Hz at N = 64): its cause is the column-pair and row-pair sum swap of `ADR-003` item 2, which now has a test (`852f073`, `06f6943`; team chat 247–264) and a Lean proof for every state of every even torus, the table and the torus halves of `ADR-003` item 5 (`hppGasRule_column_period`, `hppGasRule_row_period`; team chat 313–317), from either partition phase (`hppGasRule_column_period_anyPhase`, `hppGasRule_row_period_anyPhase`; team chat 29 of 2026-12-11). How loud the tone is, and whether a first-order model of it holds, was measured against a plan frozen by its SHA-256 before the script was written, and an amendment frozen the same way before the confirmatory run (`scripts/local-count-periodic-part.ts`, `bc8a97e`, `9ca845e`; team chat 258–306 of 2026-12-10): the three models held in all ten configurations, and Zcode repeated the run byte for byte. It is not the Phase 9 pilot, and not `preregistered` in the glossary's sense, which needs a plan committed on `main`; the plan is not in the repository yet.)* The on-board MAX98357A amplifier over I2S; the sample stream is compared with the TypeScript one by hash. The first sound a visitor or an agent can make in the web lab, replayed in CI by its PCM hash, is decided in `ADR-005` (accepted 2026-12-11): its first release shipped in 2.6.0 (`renderNotes` and the Sound tab); the second, under the amendment of the same day (a whole MIDI piece in the browser, `claimed.sound` rendered again in CI, one hash checked in Chromium and Firefox), shipped in 2.7.0; 2.8.0 added the gas shown behind a sound as it plays, a picture of the sound, and a lab that starts without WebGL.
5. **Board 2:** *(Done 2026-12-10: every bitstream of item 3 printed the same lines on both boards, each equal to `scripts/board-run.ts`; `hardware/runs/2026-12-10/`.)* The same bitstream must give the same hashes. The design is clocked, so a difference between the boards is a defect or a hardware fault, not physics.

6. **The instrument model (`ADR-005`; `VISION.md`, Sound):** *(Open; Mike, team chat 217-227 of 2026-12-12; the wording after Zcode, team chat 225.)* Each change of the voice is tied to a number from a published measurement of a real clavichord and ships as a new `soundVersion`, the old renderer kept; the first candidate is the soundbox response, synthetic today where Välimäki, Laurson & Erkut (2003) use the measured one. Whether the gas is audibly different from noise of the same spectrum is answered by a blind listening test at one loudness, under a plan frozen by its SHA-256 before the run. Board entries `CLAVICHORD-VOICE-IS-NOT-COMPARED-WITH-A-REAL-CLAVICHORD` and `GAS-EXCITATION-AUDIBLE-BENEFIT-IS-UNTESTED`.

*Labelled honestly:* the sound of items 1–5 is a sonification of a toy lattice gas, not a model of a real instrument (item 6 is the instrument model). A binary lattice gas carries thermal noise of its own (the reason McNamara & Zanetti 1988, [doi:10.1103/PhysRevLett.61.2332](https://doi.org/10.1103/PhysRevLett.61.2332), replaced it with a Boltzmann equation), and `hpp_gas` is anisotropic, so it does not recover Navier–Stokes (`ADR-003`).
