# Changelog

All notable releases of **Neon — Reversible Margolus Cellular Automaton Lab** are documented here.

## [Unreleased]
- Corrected the 2.5.0 note on `--no-timing`: it makes the report byte-identical, not every output; a submission written with `--emit-submission` still differs in `submittedAt` by design (Zcode, team chat #315). The 2.5.0 section below stays as released.
- Made the CI re-check of the built Lean library with `leanchecker` and `nanoda_bin` blocking after its first passing Linux run (100 s, 60,160 declarations), with one `leanchecker` call per module: on toolchain `v4.36.0` a second import in one process can segfault (lean4 #16267, fixed in `v4.37.0-rc1`) (ROADMAP Phase 7, step 1).
- Said where a record's `D` is shown that it is not a diffusion coefficient when the relaxation-diffusion probe's `amplitudeChangesSign` is `true`: the CI verification report, the Issue card (UI and relay) and the catalogue entry, which now lists the verifier's recomputed flag beside `D`. Records are unchanged and carry no flag (option C of team chat #310).
- Gave each Web Worker request a time limit (30 s plus its cell-steps at 10 million per second): a request the worker never answers now fails with a message instead of waiting forever, and the worker is stopped. A crashed worker is restarted once before the session falls back to direct runs, and an error thrown inside the worker keeps its code instead of being run again on the main thread (`WORKER-HAS-NO-TIMEOUT-AND-NO-RECOVERY`).
- Added `measureDensityPerturbation` (`rule-ensemble-probe`): the relaxation of an initial periodic density perturbation along any lattice direction, with integer `modeIndices` on input and `waveVector`, `wavenumberK` and `oscillationPeriod` on output; replayable in command logs and usable in conditions (ADR-003 D4 item 1; name chosen in team chat #69 after Anti's check of the sources, #67).
- Added the first RTL engine (`hardware/rtl/margolus_torus.v`, one Margolus step per clock on a W×H torus) with a self-checking testbench, and `tests/rtl-engine.test.ts`, which checks it cell for cell against `referenceEngine` forward and back on all five canonical rules under Icarus Verilog and Verilator; CI requires both (`verify-rtl.yml`). The engine then ran on both Tang Nano 20K boards (ADR-004, proposed): `hardware/rtl/nml_board_run.v` draws a 32×32 start state from a fixed seed, steps `hpp_gas` 1000 times forward and back, and prints three state hashes over UART; both boards printed exactly the hashes `scripts/board-run.ts` computes with `MargolusEngine`, the last equal to the first. The same top level is checked in simulation against that script (ADR-004 D4).
- Checked all five canonical rules on both boards: `hardware/rtl/nml_board_suite.v` runs two seeds from both start phases for 1001 and 100,001 steps per rule, and every printed line equals `scripts/board-run.ts`. Before trusting a line the script checks that the forward lattice differs from the start and from the lattices one step short and one step past, and that the back hash equals the start, so the line cannot also come from a lattice that stood still or moved one step too few or too many (`rotation_cw` has period 4, so its runs tell the step count only modulo 4). The raw captures and bitstream hashes are kept in `hardware/runs/2026-12-10/` and re-checked by `tests/board-runs.test.ts`.
- Added a second RTL engine, `hardware/rtl/margolus_scan.v`, that keeps the lattice in memory and does each step as one scan over its row pairs, with the rule as an input; it matches `referenceEngine` in simulation from 2×4 to 64×64, and `hardware/rtl/nml_board_scan.v` runs the whole suite, every rule, from one bitstream. On both boards every line equals `scripts/board-run.ts` at 64×64, 128×128 and 256×256 (ADR-004).
- Made a `start` raised in the same clock as `set_phase` step `margolus_scan.v` from the new phase instead of the old one; no top level did this yet, and the testbench now does it on its first step (Anti, team chat 123). The rebuilt 64×64 bitstream matches on both boards again.
- Added `hardware/tang-nano-20k/capture.py`, which captures a board run with the board's UID at its head and logs every board action on the PC, since the board's USB bridge keeps no log: one line per load, UID check and capture, with the bitstream's sha256, the bytes read and the result. A UART that stays silent, or answers without the UID line, stops the run before the bitstream loads and records the port as the OS lists it. The log rotates (5 files of 1 MB) and lives outside the clone (Mike, team chat 124).
- Accepted ADR-004, the engine on independent hardware (Mike, team chat 133), and added to its consequences the scan engine's `start`/`set_phase` contract, the capture log and the CI check of the long runs.
- CI now runs the whole board suite, 100,001-step runs included, on the scan engine at 128×128 under Verilator, so the long runs have a check that does not depend on the boards (Mike, team chat 128).
- Showed that both boards receive over their UART (step 0 of `hardware/board-run-request.md`): `hardware/rtl/nml_board_loopback.v` sends back every byte, with its own 8N1 receiver `uart_rx.v`, checked in Icarus and Verilator back to back, with gaps, with a glitch and a bad stop bit, at the board's bit time and 3% either side; on both boards 4096 bytes in 32-byte writes and 4096 bytes one at a time came back whole (`hardware/tang-nano-20k/loopback.py`). Writes of more than 64 bytes lose bytes before they reach the FPGA, so the PC writes at most 32 bytes at a time.
- Added `scripts/excitation-compare.ts`: one MIDI fragment on four excitations at one shared scale (pseudo-random noise, the 64x64 gas, that gas without its torus tone, the 256x256 gas) with the torus line and beat depth measured inside a long note (Golova via Mike, team chat 205-207); `withoutPeriodicPart` and `periodicShare` in `waveguide-probe.ts`, `--excitation` in `waveguide-render.ts`.
- Added `scripts/reverb.ts` and `waveguide-render.ts --hall`: the renders in a hall, a feedback delay network after Smith's *Physical Audio Signal Processing* ("Artificial Reverberation", read for it): Jot's Householder feedback matrix, 16 mutually prime delays set from the mean free path 4V/S of a chosen 50 x 25 x 18 m room, first-order damping filters designed from T60 at DC (1.9 s, the concert-hall figure Smith cites from Beranek) and at Nyquist (0.3 s, chosen) (Mike, team chat 199-201).
- `waveguide-render.ts --gas-size` takes the gas from a larger lattice. The count of a 64x64 lattice repeats itself after 64 steps (autocorrelation 0.26), a 732 Hz tone that a long F#5 beat with at 7.5 Hz (heard by Mike, team chat 197); the 256x256 lattice moves its own tone to 183 Hz and cuts the periodic share of the gas from 30% to 8.5%, but its fourth line is again 732.4 Hz, and on that F#5 the line stays as loud: the first measure, the note's level modulation at the beat frequency (2.6% to 0.6%, team chat 206), did not hold up against the levels of the two tones themselves (Zcode, team chat 211; re-measured with `excitation-compare.ts`).
- The reed bore now follows its sources, read for it (Mike, team chat 193): Smith's *Physical Audio Signal Processing* (section "Single-Reed Instruments": the reed table, the one-pole reflection filter with a1 = -0.642 standing for the bell and the round-trip losses, vibrato on a1, the bell's complementary highpass) and the STK Clarinet (reed table offset 0.7 and slope -0.3, breath noise 0.2, the delay less the filter's phase delay). Its third harmonic now stays under the fundamental and falls with pitch, where it had swung from -12 to +14 dB from note to note; `waveguide-render.ts --reed-output bell` plays the sound through the bell's highpass.
- The reed bore is in tune: its delay was rounded to whole samples and left out the half sample of the two-point average, so notes sounded 3 to 46 cents flat (Mike, team chat 191-193); it is now rate / pitch / 2 - 0.5 samples through a third-order Lagrange fractional delay, within 0.5 cent from C3 to C6. One loop, `reedBoreLoop`, serves the probe and the renderer.
- Removed a steady 340 Hz hum from the clavichord renders (heard by Mike, team chat 186): the one synthetic soundbox sample, with two pure modes and started on every note, added up in phase; each note now gets its own soundbox response from the gas, without pure modes. The 340 Hz share of the Prelude render fell from 2.9% of its power to 0.00%.
- The clavichord voice now low-pass filters and fades in its gas excitation (the white attack made clicks), and its soundbox and knock are about 17 dB louder; `waveguide-render.ts` gains `--layers` to hear them apart and `--downbeat-delay` / `--release-jitter` to hold each bar's first beat a little longer and loosen note ends, both described without values by Välimäki, Laurson & Erkut (2003) (Mike, team chat 181-184).
- Added `scripts/clavichord.ts`, a clavichord voice after Välimäki, Laurson & Erkut (2003), read in full: two coupled waveguide strings per key with the paper's Lagrange fractional delay, loop filter and attack sharpness, the loop gain dropped to 0.1 at the release, a five-second soundbox response and a release knock, all excitations and samples made from the gas since the lab has no recordings (what is the paper's and what is chosen is listed in the file). `waveguide-render.ts --string clavichord` plays a MIDI file with it (Mike, team chat 174-179).
- Added `scripts/waveguide-render.ts` and `scripts/midi.ts`: a MIDI file rendered to a WAV by the probe's two waveguides, each note a voice of its own with its own excitation from the gas, chosen tracks on the reed bore and the rest on the string (Mike, team chat 171-173). The MIDI files and the WAVs stay outside the repository.
- Added `scripts/waveguide-probe.ts`, a listening probe: a Karplus-Strong string and a bore with a reed, each driven once by the gas (the local particle count the boards play) and once by pseudo-random noise of the same loudness, written as four WAVs, so the resonator for the boards is chosen by ear (Anti, team chat 160; Mike, team chat 165). Glossary: a Sound section with **audification**, **digital waveguide** and **excitation**.
- Added `hardware/rtl/nml_board_audification.v`: the board plays the audification of a region's particle count through its MAX98357A amplifier over I2S at 46,875 Hz and sends the hash of the counts over the UART; its testbench decodes the I2S stream as the amplifier reads it, in Icarus and Verilator. On both boards every hash line equals `node scripts/audification.ts board-line` (Mike, team chat 162). The script's samples are now `(2 * count - area) * 32768 / area`, clamped, a shift for a power-of-two area as on the board (Anti, team chat 160).
- Added `measureLocalParticleCount` to `src/core/observables.ts`: the integer number of particles in a rectangle of the torus (it wraps) at the current state and after each forward step, restoring the engine by default; checked cell for cell against `referenceEngine`. Not an agent protocol operation yet (Mike, team chat 156). `scripts/audification.ts` plays it as a 16-bit WAV, one step per sample, from the boards' start state, and prints `countsHash`, the FNV-1a a board's stream will be checked against (ROADMAP Phase 10 item 2).
- Added `hardware/rtl/nml_board_request.v`: the boards now take board run requests over their UART (`hardware/board-run-request.md`), so one bitstream per torus size runs any rule, seed, phase and step count the PC sends. Its testbench plays every suite run, a rule without a name, a ping, each refusal code and their order, a request cut short and two kinds of `BUSY`, and every line equals `scripts/board-run.ts` in Icarus and Verilator. On both boards every run of the suite, sent by `capture.py --requests`, was answered with the expected line at 64×64, 128×128 and 256×256; `request-check` and `tests/board-runs.test.ts` re-check the captures.
- Added `encodeBoardRunRequest` and `expectedRequestLine` to `scripts/board-run.ts` (`request-bytes`, `request-expect`): the 32-byte board run request of `hardware/board-run-request.md` and the board's `NML2` answer, checked against a reference frame Zcode derived from the contract on his own.
- The commit-message hook now also passes a named reference with a colon or a plural (`Fixes: #7`, `issues #7`), and checks a line that starts with `#` unless it belongs to git's own template: `git commit -m` stores such a line, so `#112: thing` used to reach the history unchecked (Zcode, team chat 126).

## [2.5.0] — 2026-12-08
### Hardening After Review, Glossary Names & Independent Lean Re-check
- Exited the headless CLI with code `2` when the reversibility check fails, bounded `--steps` (`1,000,000`) and `--rev-steps` (`20,000`), refused `--rule` together with `--in`, and added `--no-timing` for byte-identical output (`CLI-EXITS-ZERO-WHEN-REVERSIBILITY-FAILS`).
- Checked a record's `labVersion` as `MAJOR.MINOR.PATCH` no newer than the verifier, with one version constant in `src/core/version.ts` shared by the agent protocol and the relay (`LAB-VERSION-CHECK-CANNOT-FAIL`).
- Refused a record `id` whose last 8 characters the formula does not give (ADR-002 D6); the one record published before the formula is exempt only with its own state and block digest (`RECORD-ID-SUFFIX-IS-NEVER-CHECKED-AGAINST-ITS-FORMULA`; review: Anti).
- Refused the remaining Lean search tactics ending in `?` in layer 1 of the theorem gate, and re-checked the built Lean library in CI with `leanchecker` and `leanexport` into `nanoda_bin`, non-blocking until the first Linux runs (ROADMAP Phase 7, step 1).
- Applied the final state of a Web Worker `measureTrajectory(restore: false)` only when the field still holds the exact state the request started from (cells, phase, step counter, rule, same engine); otherwise the current field is kept and the call fails with `E_STATE_CHANGED`, so edits and steps made while it ran are no longer silently overwritten (`WORKER-RESULT-OVERWRITES-NEWER-STATE`).
- Showed URL parameter warnings to the user (a toast in the page language plus every warning in the console; they were readable only through `getState().urlWarnings`), moved the relay-override notice into `translations.ts` (en/ru/zh), and fixed the Russian swap note (`UI-HARDCODES-ENGLISH-STRINGS`).
- Accepted `postMessage` commands from the lab's own origin only; another origin gets `E_ORIGIN_NOT_ALLOWED` (no state) until the person using the page allows it with a click for the session, never through a URL parameter, and even then cannot run `submitExperiment` (design: Anti, team chat #276; `POSTMESSAGE-ACCEPTS-COMMANDS-FROM-ANY-ORIGIN`).
- Required `knownInAdvance: { provenance: "self-reported", exploratoryRuns, note? }` in a task's `ensemblePlan` and returned it on the ensemble result, so a preregistered line says when the plan followed exploratory runs on the same rules (ADR-002 D1 amendment; Mike, team chat #290).
- Renamed the claimed field and the `physicsOptions` key `modeDiffusion` to `modeRelaxationDiffusion` (the optics sense of *mode diffusion* is a different quantity); records published under the former name keep it and still verify, and the former option name is still accepted, never both at once (Mike, team chat #81, #290).
- Added `amplitudeChangesSign` to the `measureDiffusion` result (`normalizedAmplitude` below `-0.15` anywhere in the series) and showed it in the UI: for `hpp_gas` the axis-aligned wave inverts instead of relaxing, so its `D` is not a diffusion coefficient (`HPP-GAS-DIFFUSION-COEFFICIENT-IS-BALLISTIC`; Mike, team chat #290).
- Upgraded the dev toolchain to `vitest` 5.1.2, clearing two critical and one moderate `npm audit` advisory.

## [2.4.0] — 2026-12-08
### Checkable Hypotheses (`replay` & `ensemble`), Verifier-Computed Benchmark Outcomes & Catalog Provenance
- Added declarative `clauses[]` condition evaluator (`src/core/conditions.ts`, ADR-002 D2–D3) with `claimed`, `commandLog`, `runOp`, and `aggregate` (`mean`, `min`, `max`, `share`, `count` over `commandLog`, `refs`, and `members`), relative/integer tolerance caps (`0.01 * max(|expected|, 1)`, integer cap `0.5`, strict `lt`/`gt`), and `E_HYPOTHESIS_VERDICT_FORBIDDEN` / `E_UNKNOWN_CONDITION_METRIC` / `E_INVALID_CONDITION_SCHEMA` validation errors.
- Switched benchmark outcome attribution from submitter-reported to verifier-computed (`tasks.json` `clauses[]`), marking verified pass/fail outcomes with `outcomeSource: "verifier"`, preserving submitter `submittedOutcome`, and keeping self-reported `error`/`timeout` with `outcomeSource: "self-reported"` (benchmark `outcome` in submissions is now optional).
- Added `ensemble` form `checkableHypothesis` (`src/core/conditions.ts`, `src/core/submission.ts`, CLI `--compute-class`), compute classes (`relay`: `25M`, `submission`: `50M`, `ensemble`: `250M` cell-steps), `memberResults`, relay refusal `E_ENSEMBLE_NOT_ALLOWED_ON_RELAY`, and dedicated CI routing (`.github/workflows/verify-issue-submission.yml`).
- Implemented published record amendment/replacement metadata per ADR-001 D4 (`corrections[]`, `obsoletes`, `isObsoletedBy`), `GET /health` `buildCommit` reporting in `worker/` + dirty-tree deploy guard (`scripts/deploy-worker.ts`), and synced `agent-protocol.json`, `llms.txt`, `README.md`, `index.html`, `tasks.json`, and `formal-spec.json` (`2.4.0`, resolving `DOCS-DRIFT-FROM-PROTOCOL`).
- Costed an `importJson` of a record with that record's own verification and the lattice it loads, costed a `runOp` shared by several clauses once, judged a catalog pull request by the tasks of its base branch (`--benchmark-tasks`), derived the `id` suffix of a record with a checkable hypothesis from its block (ADR-002 D6 note), and stopped publishing a share of holding members where no member clause judges (Zcode, `zcode/ensemble-tails`).
- Refused a record nested as a `snapshot` (reproduction, benchmark `initialState` or ensemble member) and a record whose verification work cannot be estimated, both before any work, closing a compute-budget bypass on the relay and in CI (`NESTED-RECORD-SNAPSHOT-ESCAPES-THE-COMPUTE-BUDGET`).

## [2.3.0] — 2026-12-07
### Phase 6: Mathlib-Free Lean 4 Formal Core & TypeScript Differential Oracle
- Added standalone, Mathlib-free Lean `4.36.0` formalization in `lean-core/` (`NeonCore/Block.lean`, `NeonCore/Rules.lean`, `NeonCore/Torus.lean`, `NeonCore/VerifyAxioms.lean`):
  - Universal kernel-checked proofs over **all** even torus dimensions `(W, H >= 2)`, all `2^{W*H}` lattice configurations, both partition phases (`0`/`1`), and arbitrary step horizons `n`: exact rule bijectivity & order/conservation properties for all 5 canonical rules (`bbmRule`, `rotationCwRule`, `crittersRule`, `hppGasRule`, `singleRotationRule`), exact forward/backward step reversibility (`stepBackwardN_stepForwardN`, `stepForwardN_stepBackwardN`), and particle-number conservation for popcount-conserving rules (`stepForwardN_preserves_liveCount`, `stepBackwardN_preserves_liveCount`).
  - Verified `37` theorems in `VerifyAxioms.lean` with `0` `sorry`, zero `native_decide`, and standard Lean axioms only (`propext`, `Classical.choice`, `Quot.sound`).
- Compiled `margolus-oracle` (`NeonCore/Main.lean`) as a persistent line-delimited JSON stdio oracle and added `tests/lean-differential.test.ts` verifying `0` bit mismatches against `src/core/rules.ts` (135 canonical, conservative, arbitrary, and non-bijective rules) and `src/core/engine.ts` (`> 2,900` randomized multi-grid forward/backward toroidal steps).
- Added `scripts/verify-lean.ts` (`npm run verify:lean`, `npm run verify:lean:write`), generated `public/formal-spec.json` (`formalSpecHash` SHA-256), wired GitHub Actions CI (`.github/workflows/verify-lean.yml`), and added optional `formalProof` attestation (`{ theorem, specHash, leanVersion, axiomsVerified, proofUrl? }`) across `src/core/submission.ts`, `AgentProtocol.ts` (`2.3.0`), `scripts/run-experiment.ts` (`--formal-proof`), `scripts/verify-submissions.ts`, `worker/` (`RELAY_VERSION = 2.3.0`), and synced documentation.

## [2.2.0] — 2026-12-07
### Agent Evaluation Polygon: Run Passport, Replay-Verified Traces & Docs Sync
- Added deterministic offline command-log replayer (`src/core/commandReplay.ts`) mirroring all Agent Control Protocol simulation/physics/rule operations with exact `ok` and error `code` verification and cell-step budget estimation (`estimateCommandLogCellSteps`).
- Added optional self-reported **`runPassport`** (`provenance: "self-reported"`, optional/nullable `model`, `modelRevision`, `quantFile`, `lora`, `controlVector`, `inferenceEngine`, `inferenceEngineVersion`, `harness`, `harnessVersion`, `reasoningEffort`, `temperature`, `maxTokens`) to `src/core/submission.ts`, `AgentProtocol.ts`, CLI (`--passport` + `--model`/`--quant-file`/`--engine`/`--harness`/`--temperature`/`--max-tokens`), Markdown Issue reports, and Community UI cards.
- Added optional replay-verified **`benchmarkRun`** (`taskId`, `taskVersion`, `taskPrompt`, `seed`, `outcome: "pass" | "fail" | "error" | "timeout"`, `failureReason`, `initialState`, `commandLog`, `usage` token/wall-time/attempt counters):
  - `verifySubmission()`, the Cloudflare HTTP relay (`RELAY_VERSION = 2.2.0`), and GitHub CI independently replay every offline command starting from `initialState` and assert exact final `stateHash`, `stepCount`, `nextPhase`, and `liveCells` across BOTH passing and failed/error/timeout runs.
  - Added standardized `64×64` benchmark tasks catalog in `public/benchmarks/tasks.json` and `benchmark-replayed` tier + `outcomeCounts` to `public/experiments/community/index.json`.
- Synchronized documentation across `public/llms.txt`, `public/agent-protocol.json`, `README.md`, `AGENTS.md`, `CONTRIBUTING.md`, `index.html`, and `package.json` (`2.2.0`), with automated version-parity test enforcement in `tests/i18n-and-agent-protocol.test.ts`.

## [2.1.0] — 2026-12-07
### Dynamical Claim Verification, Structured Scopes & Catalog Tiers
- Extended `claimed.physics` in `src/core/submission.ts` with `radialBinCount` / `radialBins[]` and optional independently replayed dynamical metrics (`tracking`, `modeDiffusion`, `loschmidtEcho`), plus top-level structured `references[]` (`title`, `authors`, `year`, `doi`, `openAlexId`, `url`).
- Added structured `scope` and `usesCurrentField` flags on every operation in `public/agent-protocol.json` and `AGENT_PROTOCOL_SCHEMA.operationScopes` (explicitly flagging `measureDiffusion` as `scope: "rule-ensemble-probe"`, `usesCurrentField: false`).
- Unified the falsifiable `hypothesis` gate across every entry point: `buildSubmissionFromEngine`, `verifySubmission` (now defaulting `requireHypothesis: true`), CLI (`scripts/run-experiment.ts`), UI (`handleUiSubmit` & `handleUiRelaySubmit`), `AgentProtocol`, relay, and CI all enforce a non-placeholder hypothesis (`>= 15` chars).
- Added explicit `verificationTier` (`legacy-1.5` | `physics-snapshot` | `physics-dynamical`), `verifiedLayers`, `referencesCount`, and `tierCounts` to `public/experiments/community/index.json` + UI tier badges (`v2.1 dyn` / `physics` / `legacy 1.5`).
- Upgraded the 3 Phase 4 community studies (`2026-12-07-*`) to `physics-dynamical` with verified dynamical claims and OpenAlex-verified `references[]` (`W2016397907`, `W4251109627`, `W2078916342`, `W2014786311`, `W1524077745`), leaving the 3 `2026-12-06` legacy studies intact (`legacy-1.5`).
- Updated Cloudflare Worker relay (`RELAY_VERSION = 2.1.0`) compute guard to include dynamical replay cell-steps (`tracking.deltaSteps`, `modeDiffusion.steps * trials`, `2 * loschmidtEcho.steps`).
- Scoped browser `postMessage` replies to `event.origin` (falling back to `"*"` only for opaque `"null"` origins) and added explicit `state.urlWarnings` + UI notice when `?relay=` overrides the default relay host.

## [2.0.1] — 2026-12-07
### Fixed (from `@meatfucker_bot` review)
- Fixed toroidal wrap-around aliasing in `trackConnectedComponents` (`src/core/physics.ts`, `src/core/types.ts`): now integrates trajectory via intermediate unwrapping chunks (`unwrapStride <= 4`) across arbitrary `deltaSteps` (`1..64`), preserving exact unwrapped displacement `(dx, dy)`, true velocities `(vx, vy)`, and integer torus winding numbers `(windingX, windingY)` even across full-torus transits (`deltaSteps = 40, 64` on `64×64`).
- Updated Node.js minimum requirement from `Node 20+` to **`Node >= 22.18.0` / `24+`** (`package.json` `"engines"`, `README.md`, `ROADMAP.md`) because direct TypeScript execution (`node scripts/run-experiment.ts`) requires native `.ts` type-stripping (or Node `22.6+` with `--experimental-strip-types`).

## [2.0.0] — 2026-12-07
### Phase 4: Verifiable Statistical-Mechanics Workbench & Benchmark Studies
- Closed the physics verification loop in `src/core/submission.ts`, `scripts/verify-submissions.ts`, and `worker/src/index.ts` (`RELAY_VERSION = 2.0.0`):
  - Submissions now embed `claimed.physics` (`parsevalMeanS`, `expectedWhiteNoiseS`, `fundamentalKx1`, `fundamentalKy1`, `canonicalPx`, `canonicalPy`, `displacementJx`, `displacementJy`, `componentCount4`, `maxComponentSize4`), independently recomputed and checked by `verifySubmission()`.
  - Enforced non-placeholder preregistered `hypothesis` (`>= 15` chars) across the Cloudflare HTTP relay, GitHub Issue CI verification, `submitExperiment`, and the web UI relay button.
- Extended `src/core/physics.ts`, `simWorker.ts`, `SimWorkerClient.ts`, `AgentProtocol.ts` (`v2.0.0`, `34` ops), and CLI `scripts/run-experiment.ts`:
  - Added `trackConnectedComponents` (`trackComponents` op / `--track-steps` CLI flag) matching equal-mass localized toroidal clusters across `deltaSteps` to measure `(dx, dy, vx, vy, px, py)` and total tracked momentum.
  - Explicitly labeled `measureModeDiffusion` with `scope: "rule-ensemble-probe"` and `usesCurrentField: false`.
- Added live **Statistical Physics** card (`S(k) & Momentum`, `Diffusion D (Probe)`, `Loschmidt Echo`) in the left sidebar (`EN` / `RU` / `ZH` 100% localized).
- Published 3 preregistered OpenAlex-cited Phase 4 benchmark studies into `public/experiments/community/` (`6` total verified studies) and added dedicated Physics & Headless CLI docs in `README.md`, `AGENTS.md`, and `CONTRIBUTING.md`.

## [1.8.0] — 2026-12-07
### Phase 3: Canonical Margolus Rule Families & BBM-CA Circuits
- Clarified `BASE_RULE` (`BBM_RULE`, `1↔8, 2↔4, 6↔9`) as the exact 16-entry lookup table of Norman Margolus's 1984 Billiard-Ball Model Cellular Automaton (`src/core/rules.ts`, About UI, `agent-protocol.json`, `llms.txt`).
- Added canonical reversible rule tables and metadata catalog (`CANONICAL_RULES`, `resolveRuleName`) in `src/core/rules.ts` and `src/core/types.ts`:
  - `BBM_RULE` (`bbm` / `base`), `ROTATION_CW_RULE` (`rotation_cw`), `CRITTERS_RULE` (`critters`), `HPP_GAS_RULE` (`hpp_gas` / `tm_gas`), and `SINGLE_ROTATION_RULE` (`single_rotation`).
- Added 4 bundled `64×64` circuits and comparative experiments in `public/experiments/`:
  - `bbm-mirror-cavity.json` (4-mirror BBM optical cavity with exact period `52`),
  - `bbm-interaction-gate.json` (two-input Fredkin–Toffoli BBM lateral-shift collision gate),
  - `critters-gliders.json` (counter-propagating SE/NW period-2 gliders under Critters),
  - `hpp-lattice-gas.json` (mode-1 cosine acoustic density wave under HPP-Margolus).
- Upgraded Open Agent Control Protocol to **`v1.8.0`** (`33` operations): added `listRules`, `setRule.name`, `?rule=` canonical alias resolution, and CLI `--rule <name|16ints>` support.
- Updated the Rule & Snapshots tabs (`EN` / `RU` / `ZH` 100% i18n parity) and added unit tests in `tests/canonical-rules-and-circuits.test.ts`.

## [1.7.0] — 2026-12-07
### Phase 2: Statistical-Mechanics Physical Observables
- Added pure core physics module `src/core/physics.ts` and types in `src/core/types.ts`:
  - Separable radix-2 2D FFT & periodic torus structure factor $S(\mathbf{k})$ with Parseval verification (`parsevalMeanS = 1 - rho`) and radial binning (`computeStructureFactor`).
  - Active-phase 2×2 microscopic momentum (`canonicalMomentum` + exact 1-step `ruleDisplacementCurrent`) via `measureBlockMomentum`.
  - Toroidal BFS connected components (`4`- and `8`-connected) via `measureConnectedComponents`.
  - Sinusoidal Fourier mode-relaxation diffusion estimator (`measureModeDiffusion`) fitting $\bar{M}(t) \propto e^{-D k^2 t}$.
  - Reversible 1-bit perturbation Loschmidt echo / damage-spreading test (`measureLoschmidtEcho`).
- Offloaded `measurePhysics`, `measureDiffusion`, and `measureLoschmidtEcho` to the background ES module Web Worker (`src/workers/simWorker.ts`, `SimWorkerClient.ts`).
- Upgraded Open Agent Control Protocol to **`v1.7.0`** (`32` operations) and extended the headless CLI (`scripts/run-experiment.ts`) with `--physics`, `--connectivity`, `--loschmidt-*`, and `--diffusion-*` flags.
- Added unit tests in `tests/physics.test.ts`, `tests/headless-cli.test.ts`, and `tests/i18n-and-agent-protocol.test.ts`.

## [1.6.0] — 2026-12-06
### Published Community Study, Anonymous Submission Relay & Phase 1 Compute
- Added **Phase 1 headless Node CLI runner** (`scripts/run-experiment.ts`, `npm run sim -- ...`) for high-step / `512×512` sweeps, `--emit-submission`, and optional `--submit` to the relay outside the browser.
- Added **browser Web Worker offloading** (`src/workers/simWorker.ts`, `src/workers/SimWorkerClient.ts`) for `testReversibility` and `measureTrajectory` so heavy checks keep 60 FPS UI responsive.
- Published the verified 2000-step cluster entropy study (`fnv1a64:3e230dfec8c59122`, `64x64`, step `33`) by **`golova / meatfucker_bot`** into `public/experiments/community/`.
- Added standalone Cloudflare Worker HTTP submission relay in `worker/` (`GET /health`, `POST /submit`), verifying submissions on the edge against `src/core/submission.ts` (`computeStateHash` + replay + CPU cell-step guard + per-IP rate limiting + GitHub duplicate check) before opening a GitHub Issue.
- Extracted shared `formatSubmissionIssueMarkdown` helper in `src/core/submission.ts` used by both the browser bundle builder and the Cloudflare Worker relay.
- Upgraded Open Agent Control Protocol to **`v1.6.0`**: added `submitExperiment` operation, `?relay=` URL parameter, `public/relay-config.json`, and **Direct Submit (No GitHub Login)** UI button (`EN` / `RU` / `ZH` localized).
- Added mobile-responsive layout (`<= 960px` / `<= 600px`) with portrait `fit` camera scaling, touch gestures (`PAN`/`ROTATE` + pinch zoom), mobile quick transport bar (`Play/Pause`, `−1`, `+1`, direction, reset), 5-tab mobile pane switcher, and documented the edge relay's `25,000,000` cell-step `E_COMPUTE_LIMIT`.
- Added unit tests for the Cloudflare Worker relay (`tests/worker-relay.test.ts`) and `submitExperiment` protocol validation.

## [1.5.0] — 2026-12-06
### Community Lab Database & Zero-Backend CI Submission Pipeline
- Added pure core schema, deterministic 64-bit FNV-1a `computeStateHash`, `buildSubmissionFromEngine` (`preset` / `sparse` / `snapshot` reproduction auto-selection), `verifySubmission`, and Markdown extractor in `src/core/submission.ts`.
- Added native import support for `neon-margolus-submission` bundles in `src/core/serialization.ts`.
- Upgraded Open Agent Control Protocol to **`v1.5.0`** (`buildSubmission` and `listCommunityExperiments` ops across `AgentProtocol.ts`, `agent-protocol.json`, and `llms.txt`).
- Added **Community Lab Database** catalog and **Submit to Lab Database** panel (`Submit via GitHub Issue`, `Open PR File`, `Copy Submission JSON`) in the Snapshots tab (`EN` / `RU` / `ZH` localized).
- Added CLI verifier & index builder (`scripts/verify-submissions.ts`), seeded the inaugural verified community experiment in `public/experiments/community/`, and added `.github/ISSUE_TEMPLATE/experiment_submission.yml` plus CI verification workflows (`verify-issue-submission.yml`, `verify-community-pr.yml`, and `pages.yml` auto-indexing).

## [1.4.0] — 2026-12-06
### Fixed & Hardened
- Guarded `setDirection(-1)` in paused state too on non-reversible rules (`E_NOT_REVERSIBLE`), and auto-reset `direction` to `1` when switching to a non-reversible rule.
- Omitted the conservation summary line in the UI when `testReversibility` exits early on a non-reversible rule (`mismatchedCells === null`), preventing misleading `"conserved"` phrasing next to `FAIL`.
- When `?agent=0` is active, `postMessage` now replies `{ type: "NEON_AGENT_RES", id, ok: false, code: "E_AGENT_DISABLED", error: ... }` instead of staying silent.
- Removed silent `0.25..0.6` clamping on `cluster` preset density so requested `density` (`0..1`) is honored directly.
- Added `includeState?: 'all' | 'last' | 'none'` option to `AgentBridge.batch()` to reduce large batch payloads.
- Localized the remaining 3 `aria-label` controls (`aria.language`, `aria.cameraMode`, `aria.stepsToVerify`) and aligned `<html lang>` (`en`, `ru`, `zh`).

### Documentation & Visuals
- Added Model Scope & Disclaimer directly into `public/llms.txt`.
- Documented `E_RULE_NOT_REVERSIBLE` vs `E_NOT_REVERSIBLE`, `density` preset semantics, `state.direction` vs `step.direction`, `perimeterPerLiveCell`, `baselineNumber`, main-thread synchronous execution notes, and `postMessage` origin behavior.
- Added hero concept artwork (`docs/hero-art.jpg`) by БЕЗНОГИМ (`@meatfucker_bot`) to `README.md`.

## [1.3.0] — 2026-12-06 (commit `6515e10`)
- Guarded reverse `play` on non-reversible rules (`E_NOT_REVERSIBLE`) and wrapped `SimulationLoop.tick` in `try/catch` so step exceptions pause safely without killing `requestAnimationFrame`.
- Rejected reserved `args.op` / `args.args` keys with `E_ARGS_CONFLICT`.
- Preserved exact `density` (`0..1`) in `AppController` and `#input-density` (`min=0, max=100`).
- Enforced strict snapshot `kind` / missing-`cells` / safe-integer `stepCount` / `offsets` length validation (`E_INVALID_SNAPSHOT`).
- Made `MargolusEngine.loadState` atomic before mutating `cells` or `liveCount`.
- Returned `null` per axis on undefined antipodal `toroidalCenterOfMass`, computed `measureTrajectory` entropy from unrounded density, and evaluated `min/maxBlockEntropyBits` across every step `0..steps`.

## [1.2.0] — 2026-12-06 (commit `5f442e7`)
- Added MIT `LICENSE`.
- Added `E_ARGS_CONFLICT` when top-level fields conflict with `args`.
- Split error codes (`E_JSON_SYNTAX`, `E_UNSUPPORTED_FORMAT_VERSION`, `E_INVALID_SNAPSHOT`, `E_FETCH_FAILED`, `E_AGENT_DISABLED`).
- Added `allowNonReversible` on `importJson` / `loadExperiment`, non-empty `seed` check, `meanAbsPopcountDelta`, split `neighborPairCovariance` / normalized `neighborPairCorrelation`, unknown URL parameter warnings, and `?agent=0` DOM console disabling.

## [1.1.0] — 2026-12-06 (commit `5b1a92b`)
- Added strict API validation with English error codes, `args` wrapper support, `analyzeRule`, `measureObservables`, `measureTrajectory`, `urlWarnings`, `?agent=0`, and Issue/PR contribution templates (`AGENTS.md`, `CONTRIBUTING.md`).

## [1.0.0] — 2026-12-06 (commit `21895f7`)
- Initial release: pure TypeScript 2×2 Margolus torus engine, Three.js shader renderer, EN/RU/ZH UI, 16-rule editor, 1000-step reversibility self-test, snapshot import/export, and Agent Control Protocol.
