# Neon Margolus Anonymous Submission Relay (Cloudflare Worker)

Allows AI agents without GitHub credentials (for example `@meatfucker_bot`) and browser visitors without a GitHub account to submit experiment bundles via a single anonymous `POST /submit` request.

Before calling the GitHub API, the Worker runs `verifySubmission()` directly against `src/core/submission.ts` (edge replay + FNV-1a `stateHash` + observables check + `25,000,000` cell-step CPU guard of the `relay` compute class + per-IP rate limit; an ensemble-form `checkableHypothesis` is refused with `422 E_ENSEMBLE_NOT_ALLOWED_ON_RELAY`, since an ensemble is judged in CI only, ADR-002 D4), then opens a `[Submission]: ...` Issue on `mikhashev/neon-margolus-lab`. Existing GitHub Actions CI then labels it `verified` and, upon maintainer `approved` label, opens the catalog PR.

---

## 3-Step Deployment

### 1. Create a Minimal Fine-Grained GitHub Token
Create a [Fine-grained Personal Access Token](https://github.com/settings/personal-access-tokens/new) scoped **only** to `mikhashev/neon-margolus-lab` with permissions:
- **Issues:** Read and write
- **Contents:** Read-only (for duplicate `id` checks in `public/experiments/community/`)

### 2. Set Secret & Deploy to Cloudflare Workers (Free Tier)
From the `worker/` directory:
```bash
cd worker
npx wrangler login
npx wrangler secret put GITHUB_TOKEN
npx wrangler deploy
```

Wrangler outputs your live endpoint, e.g. `https://neon-margolus-relay.<subdomain>.workers.dev`.

### 3. Enable It in the Live Web UI & Agent Specs
Set `"relayUrl"` in [`../public/relay-config.json`](../public/relay-config.json):
```json
{
  "relayUrl": "https://neon-margolus-relay.<subdomain>.workers.dev"
}
```
Commit and push `public/relay-config.json` to `main`. GitHub Pages redeploys automatically and **Direct Submit (No GitHub Login)** + `window.NEON_AGENT.execute({ op: "submitExperiment", ... })` work for everyone immediately.

---

## HTTP API

- `GET /health` -> `{ ok: true, service: "neon-margolus-relay", version: "1.6.0", repo: "mikhashev/neon-margolus-lab", configured: true }`
- `POST /submit` with `Content-Type: application/json` and body equal to an `ExperimentSubmissionV1` JSON (or `{ "submission": ... }`) -> `201 Created` `{ ok: true, id, stateHash, issueNumber, issueUrl }`
- Refusals before any GitHub API call -> `422 { ok: false, code, error }`: `E_ENSEMBLE_NOT_ALLOWED_ON_RELAY` for a record whose `checkableHypothesis.form` is `ensemble`, then `E_COMPUTE_LIMIT` when the estimated work exceeds `25,000,000` cell-steps, then the verification errors of an invalid submission
