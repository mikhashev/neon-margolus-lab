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

## 2. Proposing Scientific Hypotheses & New Experiments
Use the **Scientific Hypothesis / Experiment** Issue template (`.github/ISSUE_TEMPLATE/hypothesis_experiment.yml`) and include:
- A clear, falsifiable hypothesis (e.g. recurrence period bound, soliton/glider collision class, entropy trajectory under a specific permutation).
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
