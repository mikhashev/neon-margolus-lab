# Agent Guidelines for `neon-margolus-lab`

These rules apply uniformly to all human contributors and autonomous AI agents interacting with, auditing, or submitting Pull Requests / Issues to `mikhashev/neon-margolus-lab`.

## 1. Repository Language & UI Localization
- **Repository content must be English:** code, comments, commit messages, PRs, Issues, documentation, `AgentProtocol` error messages, and `public/experiments/*.json` metadata.
- **Simulation UI supports three languages:** English (`en`, default), Russian (`ru`), and Simplified Chinese (`zh`) in `src/i18n/translations.ts`. Any PR adding UI text MUST keep 100% key parity across `en`, `ru`, and `zh`.

## 2. Architecture Boundaries
- `src/core/` MUST remain pure TypeScript with **zero** imports from `three`, DOM APIs, or `window`.
- Visual layers (`src/render/`) such as fading trails and colors MUST NOT alter binary cell state, partition phase, particle count, or reversibility.
- Core engine errors and `AgentProtocol` API errors MUST be English and return structured error `code` strings without mutating state.

## 3. Scientific Rigor & Reversibility Integrity
- Do not claim real elementary particles, gravity, cosmology, or guaranteed complexity growth. Label toy models honestly.
- Any rule engine optimization MUST match `src/core/referenceEngine.ts` bit-for-bit over multi-step trajectories on both phase `0` and phase `1` (including torus wrap edges).
- Any new observable or metric in `src/core/observables.ts` or `src/core/physics.ts` (`computeStructureFactor`, `measureBlockMomentum`, `measureConnectedComponents`, `trackConnectedComponents`, `measureModeDiffusion`, `measureLoschmidtEcho`) MUST be deterministic, non-mutating (unless `restore: false` is explicitly requested), and verified by exact unit tests. Note that `measureModeDiffusion` carries `scope: "rule-ensemble-probe"` (`usesCurrentField: false`) because it probes cosine-wave relaxation from the active rule table rather than the currently loaded lattice state.
- Submissions packaged in `src/core/submission.ts` embed verifiable `claimed.physics` metrics (`parsevalMeanS`, `expectedWhiteNoiseS`, `fundamentalKx1/Ky1`, `canonicalPx/Py`, `displacementJx/Jy`, `componentCount4`, `maxComponentSize4`, `radialBinCount`, `radialBins[]`) plus optional independently replayed dynamical claims (`tracking`, `modeDiffusion`, `loschmidtEcho`), structured `references[]`, optional self-reported `runPassport`, optional command-replayed `benchmarkRun` (preserving failures/errors/timeouts alongside passes), and optional `formalProof` Lean 4 spec attestation (`public/formal-spec.json`). `buildSubmission`, `verifySubmission()`, CLI, UI, relay, and CI enforce a falsifiable `hypothesis` (`>= 15` chars, non-placeholder).

## 4. Agent Protocol Contract Sync
- Whenever operations, arguments, limits, or defaults change in `src/agent/AgentProtocol.ts`, you MUST keep all documentation in strict version & content sync:
  1. `public/agent-protocol.json` (including `scope` & `usesCurrentField` on every operation)
  2. `public/llms.txt`
  3. `public/benchmarks/tasks.json` (if task contracts change) and `public/formal-spec.json` (`npm run verify:lean:write` if `lean-core/` or version changes)
  4. `README.md`, `index.html`, and `package.json`
  5. `tests/i18n-and-agent-protocol.test.ts` (enforces automated version parity across specs and docs)

## 5. Mandatory Verification Gate
Before opening or merging a Pull Request:
1. Run `npm test` — all Vitest suites must pass with 0 failures.
2. Run `npm run build` — `tsc --noEmit && vite build` must pass with 0 errors.
3. For UI or WebGL changes, verify against a live Vite build with zero console/page errors.
