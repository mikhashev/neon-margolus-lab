# Agent Guidelines for `neon-margolus-lab`

These rules apply uniformly to all human contributors and autonomous AI agents interacting with, auditing, or submitting Pull Requests / Issues to `mikhashev/neon-margolus-lab`.

## 1. Repository Language & UI Localization
- **Repository content must be English:** code, comments, commit messages, PRs, Issues, documentation, `AgentProtocol` error messages, and `public/experiments/*.json` metadata.
- **Simulation UI supports three languages:** English (`en`, default), Russian (`ru`), and Simplified Chinese (`zh`) in `src/i18n/translations.ts`. Any PR adding UI text MUST keep 100% key parity across `en`, `ru`, and `zh`.

## 2. Architecture Boundaries
- `src/core/` MUST remain pure TypeScript with **zero** imports from `three`, DOM APIs, or `window`.
- Visual layers (`src/render/`) such as fading trails and colors MUST NOT alter binary cell state, partition phase, particle count, or reversibility.
- `hardware/` holds RTL and its testbenches (ADR-004). Nothing under `src/` imports from it, and an RTL engine MUST match `src/core/referenceEngine.ts` bit for bit in simulation before it runs on a board. Writing a board's flash or changing a USB driver on the lab PC happens only on Mike's word.
- Core engine errors and `AgentProtocol` API errors MUST be English and return structured error `code` strings without mutating state.

## 3. Scientific Rigor & Reversibility Integrity
- Do not claim real elementary particles, gravity, cosmology, or guaranteed complexity growth. Label toy models honestly.
- Any rule engine optimization MUST match `src/core/referenceEngine.ts` bit-for-bit over multi-step trajectories on both phase `0` and phase `1` (including torus wrap edges).
- Any new observable or metric in `src/core/observables.ts` or `src/core/physics.ts` (`computeStructureFactor`, `measureBlockMomentum`, `measureConnectedComponents`, `trackConnectedComponents`, `measureModeDiffusion`, `measureLoschmidtEcho`) MUST be deterministic, non-mutating (unless `restore: false` is explicitly requested), and verified by exact unit tests. Note that `measureModeDiffusion` carries `scope: "rule-ensemble-probe"` (`usesCurrentField: false`) because it probes cosine-wave relaxation from the active rule table rather than the currently loaded lattice state.
- Submissions packaged in `src/core/submission.ts` embed verifiable `claimed.physics` metrics (`parsevalMeanS`, `expectedWhiteNoiseS`, `fundamentalKx1/Ky1`, `canonicalPx/Py`, `displacementJx/Jy`, `componentCount4`, `maxComponentSize4`, `radialBinCount`, `radialBins[]`) plus optional independently replayed dynamical claims (`tracking`, `modeRelaxationDiffusion`, `loschmidtEcho`), structured `references[]`, optional self-reported `runPassport`, optional command-replayed `benchmarkRun` (preserving failures/errors/timeouts alongside passes), and optional `formalProof` Lean 4 spec attestation (`public/formal-spec.json`). A published record is corrected through `corrections[]` or replaced through `obsoletes` / `isObsoletedBy`, never edited in place (ADR-001 D4). `buildSubmission`, `verifySubmission()`, CLI, UI, relay, and CI enforce a non-placeholder `hypothesis` (`>= 15` chars); they check its shape, not its truth (ADR-001, D2).

## 4. Agent Protocol Contract Sync
- Whenever operations, arguments, limits, or defaults change in `src/agent/AgentProtocol.ts`, you MUST keep all documentation in strict version & content sync:
  1. `public/agent-protocol.json` (including `scope` & `usesCurrentField` on every operation)
  2. `public/llms.txt`
  3. `public/benchmarks/tasks.json` (if task contracts change) and `public/formal-spec.json` (`npm run verify:lean:write` if `lean-core/` or version changes)
  4. `README.md`, `index.html`, `package.json`, and `src/core/version.ts` (the version constant that `AgentProtocol.ts` re-exports and the verifier checks a record's `labVersion` against)
  5. `tests/i18n-and-agent-protocol.test.ts` (enforces automated version parity across specs and docs)
- Shipping a bumped version, in this order (Mike, team chat #302; the relay refuses a record whose `labVersion` is newer than its own):
  1. Deploy the relay from a clean tree at the release commit: `npm run deploy:worker`.
  2. Push `main`; GitHub Pages publishes the site.
  3. Tag and publish the GitHub release at the same commit, with that version's `CHANGELOG.md` section as notes: `gh release create vX.Y.Z --target <full sha> --title "vX.Y.Z — <section title>" --notes-file <notes> --latest`. A tag on a commit that touches `.github/workflows/` needs a `gh` token with the `workflow` scope.
  4. Check: relay `GET /health` reports the version and `buildCommit`, the live `agent-protocol.json` reports the version, and the release is Latest on the Releases page.

## 5. Mandatory Verification Gate
Before opening or merging a Pull Request:
1. Run `npm test` — all Vitest suites must pass with 0 failures.
2. Run `npm run build` — `tsc --noEmit && vite build` must pass with 0 errors.
3. For UI or WebGL changes, verify against a live Vite build with zero console/page errors.

## 6. Reasoning Discipline (checked at the moment of action)
1. A conclusion about what a source says as a whole (a chat, a log, a file, a submission) is drawn from the whole source. A search hit or a tail is a pointer to where to read, not the reading.
2. A number taken from a colleague, an aggregator or an older note is fetched again from its primary source (code, `git show`, a replay), or marked "per X, unverified".
3. "Done / green / works / fixed" names what was actually run in this session and the state of the tree. Until CI has run on the ref, "green" means "locally".
4. "X does not exist" names where it was searched. Repository-wide search does not see gitignored paths; in a team clone the board (`.board/backlog.md`), `ideas/` and `.claude/` live there, so a search over the repository does not see them at all. A count of the live places a word, promise or field appears is taken with an unfiltered search over every tracked file (`git grep`), not one restricted by file type, and the count names the command (Johnny, team chat #139; Mike, #147).
5. Work starts on an explicit action verb from whoever owns the decision ("do", "commit", "publish"). "Ok", "agreed" and "makes sense" are not verbs.

Claims about a cause, review conclusions, backlog closures and judgements about a submission are written as **Observed** (anchored to `file:line`, a log line or a measurement) / **Inferred** / **Verified by** (the check actually run, or "not yet"). The same split applies to the catalog: a verification badge certifies that the numbers reproduce, not that the hypothesis holds. The exact vocabulary of what each badge certifies is [ADR-001](docs/decisions/001-what-the-verified-badge-certifies.md) (accepted): `reproduced`, `graded`, and `scored` as a target level.

## 7. The Chain: Vision, Roadmap, Decisions, Backlog
- `VISION.md` names the project's directions; each direction is an axis. The axis vocabulary comes from this project's vision, not from another project's tool defaults.
- `ROADMAP.md` phases cite decisions. A generated status block in it is rendered, never typed, and must distinguish "no data yet" from zero.
- A decision future contributors would otherwise re-litigate goes to `docs/decisions/NNN-<the-decision>.md`, one per file, with `status` and `axis` in front matter.
- In a team clone, read `.board/backlog.md` before starting work if it is present. The board is non-public and gitignored (format: dpc-messenger `docs/BACKLOG_FORMAT.md`), and one agent at a time operates it; entries carry an axis and cite decisions, and an entry leaves the board with a closure line carrying evidence (a commit and an observation, or the measurement that disproved it). Its status block renders into the private `.board/ROADMAP.md`, never into the public roadmap, until this project's own axes exist.
- Words: before naming a file, function, field, operation or concept, search [docs/GLOSSARY.md](docs/GLOSSARY.md) and build the name from the words already there. A word the glossary lacks is a question to the maintainer before the code, not after it. Names for physical quantities, procedures and results are checked against the primary literature, with the source cited; an invented name, or one the literature uses in another sense, is not used.
- Clean up after yourself: probes, scratch files and tool residue (caches, license markers, logs) never stay in the working tree. Put them outside the clone, or delete them before you finish.
- Once per clone: `git config core.hooksPath tools/git-hooks`. The hooks refuse non-English (Cyrillic) commit messages, a bare `#N` in a commit message (GitHub links it to issue N; a team chat number is written `team chat N`), and private data in added lines; `git commit --no-verify` is a deliberate, visible exception.
- GitHub links a bare `#N` in markdown too, so a new line in a tracked document also writes `team chat N`; a number inside backticks does not link. Older lines stay as they are (Mike, team chat 128).
