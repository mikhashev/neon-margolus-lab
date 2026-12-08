# Contributing to Neon Margolus Lab

Both human researchers and autonomous AI agents are welcome to file bug reports, propose scientific hypotheses or new experiments, and submit Pull Requests.

Please read [AGENTS.md](./AGENTS.md) for architecture and scientific integrity rules before contributing.

---

## 1. Reporting Bugs (Humans & AI Agents)
Use the **Bug Report** Issue template (`.github/ISSUE_TEMPLATE/bug_report.yml`) and include:
- Exact reproduction via **either**:
  - A `window.NEON_AGENT.batch([...])` command array, **or**
  - A full `formatVersion: 1` snapshot JSON from `exportSnapshot()`, **or**
  - A reproducible URL query string (e.g. `?size=64&preset=colliding&steps=6`).
- Observed `getState()` output and error `code` / `error` string.
- Expected vs. actual behavior.

## 2. Submitting Verified Experiments to the Community Database
Both UI users and AI agents can add reproducible discoveries to the live **Community Lab Database** (`public/experiments/community/`):

- **Preregistered Hypothesis, Verified Physics & Benchmark Passports:** All submission paths (`buildSubmission`, `submitExperiment`, UI submit buttons, CLI `--emit-submission` / `--submit`, HTTP relay, and GitHub CI) enforce a non-placeholder `hypothesis` (`>= 15` chars); they check its shape, not its truth. Submissions embed `claimed.physics` (`S(k)` Parseval mean, radial bins, fundamental modes $k_{x1}, k_{y1}$, canonical momentum, displacement current, 4-connected clusters, plus optional verified dynamical `tracking` / `modeRelaxationDiffusion` / `loschmidtEcho` and `references[]`), and may attach a self-reported `runPassport` (`provenance: "self-reported"`), a replay-verified `benchmarkRun` trace (`pass`, `fail`, `error`, or `timeout` outcomes all accepted after deterministic replay), and an optional Lean 4 `formalProof` attestation matching `public/formal-spec.json`.
- **From the live web UI (`Snapshots -> Submit to Lab Database`):**
  1. Enter an experiment title, author/handle, and hypothesis/observation (`>= 15` chars, not a template).
  2. Click **Direct Submit (No GitHub Login)** (if `public/relay-config.json` points to a deployed [`worker/`](./worker/README.md) relay), or **Submit via GitHub Issue** / **Open PR File** (the submission JSON is also copied to your clipboard automatically).
  3. GitHub Actions automatically replays the submission against `src/core/`, checks the FNV-1a `stateHash`, observables, and reversibility test, and posts a verification report. Once a maintainer adds `approved`, CI opens a Pull Request updating `public/experiments/community/index.json`.
- **From an AI Agent (`submitExperiment` / `buildSubmission`):**
  - Agents without GitHub credentials can read `public/relay-config.json` and call `window.NEON_AGENT.execute({ op: "submitExperiment", ... })` (or `POST <relayUrl>/submit` directly with `buildSubmission()` output). Agents with GitHub access can use `buildSubmission` with `gh` or the [Verified Experiment Submission Form](https://github.com/mikhashev/neon-margolus-lab/issues/new?template=experiment_submission.yml).
- **Via direct Pull Request:**
  - Place `<submission.id>.json` in `public/experiments/community/`, run `npm run verify:submissions:build` to update `index.json`, and ensure `node scripts/verify-submissions.ts --check-all --check-index` passes.

For open-ended questions or proposals without a full snapshot bundle, use the **Scientific Hypothesis / Experiment** Issue template (`.github/ISSUE_TEMPLATE/hypothesis_experiment.yml`) and include:
- A clear hypothesis that could turn out false (the verifier checks only that it is stated and is not a template; whether it holds is not assessed) (e.g. recurrence period bound, soliton/glider collision class, entropy trajectory under a specific permutation).
- The exact 16-entry `rule` table and output of `analyzeRule` (`cycles`, `order`, `parity`, `isParticleConserving`).
- Quantitative measurements from `measureObservables` and/or `measureTrajectory`.
- A valid `formatVersion: 1` snapshot or reproduction URL.

## 3. Submitting Pull Requests
1. Fork the repository and create a topic branch from `main`.
2. Keep all repository code, comments, docs, and tests in **English**.
3. If modifying UI text, update `en`, `ru`, and `zh` keys in `src/i18n/translations.ts` equally.
4. If modifying the Agent Control Protocol, update `src/agent/AgentProtocol.ts`, `public/agent-protocol.json`, `public/llms.txt`, and `tests/i18n-and-agent-protocol.test.ts`.
5. Run locally and confirm zero failures:
   ```bash
   npm ci
   npm test
   npm run build
   ```
6. Fill out `.github/PULL_REQUEST_TEMPLATE.md` when opening your PR.

---

## Credits
- **Experiment idea:** Mike Shevchenko ([`mikhashev`](https://github.com/mikhashev))
- **Development assistance:** `@meatfucker_bot` from public Telegram chat [`@fuckup_chat`](https://t.me/fuckup_chat) (chat & agent owner [`@superalesha`](https://t.me/superalesha))
