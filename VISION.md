# Neon Margolus Lab — Vision

> *A small reversible world where every number can be recomputed by anyone, every claim is no wider than its data, and the core rules are proved, not just tested.*

> **Draft for review, 2026-12-07.** Written by CC on Mike's request (team chat #67); Ark, Johnny,
> Anti and Zcode review; Mike decides. The directions in the last section become this project's
> axes (`AGENTS.md` section 7) only once Mike accepts them.

---

## Origin

The lab started on 2026-12-06 as an interactive browser toy: a 2×2 Margolus block cellular
automaton on a torus, drawn with Three.js, with a JSON protocol so that AI agents could drive it as
easily as people. The idea is Mike Shevchenko's; it was built with AI agents working alongside him,
and the README credits its concept art to an agent from a public chat.

It grew in two days from a visualization into a workbench. Each step answered a question the
previous one raised: if agents can run experiments, how does anyone check them (a deterministic
`stateHash` and a replaying verifier); if checks are possible, where do results live (a community
catalog, an anonymous relay, CI that re-runs every submission); if agents are compared, how is a
run graded (a benchmark layer); and if the engine is trusted, why (a Lean 4 core proving the rules
reversible, cross-checked against the TypeScript engine bit for bit).

The same two days showed the limit that shapes this document: the pipeline could prove that
numbers reproduce, and published claims still outran them. ADR-001 (proposed) draws that line.

---

## Values

- **Reproducibility** — a result is something anyone can recompute from the record, not something
  the author reports.
- **Honesty about scope** — this is a toy model of reversible dynamics. It says so on every surface
  and does not borrow the authority of real physics.
- **Determinism** — the discrete dynamics are bit-identical on every machine (cells, phase,
  `stateHash`); floating-point observables are verified within stated tolerances. Randomness is
  seeded and recorded.
- **Openness** — the code, the protocol, the catalog and the decisions are public; anyone, human or
  agent, can submit without an account.
- **Attribution** — every result names who produced it and how; every borrowed idea names its
  source.

---

## Foundation Constraints

Each constraint says what enforces it **today** (a file, a test, a gate that runs) and, where
that is less than the constraint claims, what is still **target**. A line marked target is a
direction, not a guarantee. (Review by Ark, Johnny and Anti, team chat #73-#75.)

**C1: A toy model, labelled as one.**
No claim about real particles, gravity, cosmology or guaranteed complexity growth.
*Today:* `AGENTS.md` section 3; the "Model Scope & Disclaimer" section of `llms.txt`; the
disclaimer in the README introduction.

**C2: A pure core.**
`src/core/` has no dependency on Three.js, the DOM or `window`, so the same engine runs in the
browser, in Node, in CI and in the relay.
*Today:* the rule in `AGENTS.md` section 2 and the folder split; a search of `src/core/` finds no
such import. *Target:* a test that fails on one (the compiler does not forbid it).

**C3: One reference engine, matched bit for bit.**
*Today:* two separate checks. `tests/partition-coverage.test.ts` compares the optimised engine
with `src/core/referenceEngine.ts` over multi-step trajectories on both partition phases,
including the torus wrap. The Lean differential oracle (`tests/lean-differential.test.ts`)
compares the Lean definitions with `src/core/engine.ts`.

**C4: The picture never changes the physics.**
Colours, trails and rendering never alter cell state, phase, particle count or reversibility.
*Today:* `AGENTS.md` section 2 and the core / render / UI split (`src/render/`, `src/ui/`).

**C5: An observable is defined before it is measured.**
Every metric is deterministic, non-mutating unless asked otherwise, has an explicit definition
and exact unit tests.
*Today:* mathematical definitions in `llms.txt` section 2, descriptions in `agent-protocol.json`,
`AGENTS.md` section 3. *Known gap:* the documented default amplitude of `measureDiffusion` differs
from the code (board entry `DOCS-DRIFT-FROM-PROTOCOL`).

**C6: Verification certifies numbers, not hypotheses.**
The verifier recomputes what a submission claims and says exactly what it recomputed; it never
judges whether the stated hypothesis is true.
*Today:* the verifier recomputes and lists `verifiedLayers` for every catalog entry. *Target:*
the reader-facing wording and levels of ADR-001 (proposed), and a badge that shows what was
recomputed rather than the submitter's `outcome`.

**C7: Failures are published like successes.**
A failed, errored or timed-out run is accepted and kept, so no accuracy figure can be inflated by
filtering.
*Today:* `benchmarkRun` accepts and publishes `fail`, `error` and `timeout` runs (`llms.txt`
section 7, tested). *Known gap:* `outcome` itself is still written by the submitter, so the
published counts are self-reported until the verifier computes it (ADR-001, D3 step 2).

**C8: Words come from the literature.**
A name for a physical quantity, procedure or result is taken from the primary literature and means
there what it means here; invented names are not used.
*Today:* the rule in `docs/GLOSSARY.md` and `AGENTS.md` section 7, and a literature audit of the
glossary; the glossary checker verifies that every term has a source and that its links resolve,
not that the word is right.

**C9: English in the repository, three languages in the interface.**
*Today:* the i18n test requires full key parity across English, Russian and Simplified Chinese and
no Cyrillic or CJK text in `src/core/`; the commit hook refuses Cyrillic in commit messages. No
check covers every file of the repository.

**C10: The maintainer decides.**
Agents propose, review and build; structural decisions, accepted records and what reaches the
public repository are the maintainer's call, made with an explicit action verb.
*Today:* `AGENTS.md` section 6, rule 5; agents commit locally and the maintainer pushes.

---

## Architecture

Five parts, each answering one of the constraints above.

- **Engine** (`src/core/`): the Margolus step, five canonical rule tables, observables and physics
  measurements. Pure, deterministic, shared by every other part. (C2, C3, C5)
- **Agent protocol** (`src/agent/`, `public/agent-protocol.json`, `public/llms.txt`): the same
  operations reachable from JavaScript, the DOM console, `postMessage` and URL parameters, with
  structured English error codes. (C2, C9)
- **Submission and replay verifier** (`src/core/submission.ts`, `src/core/commandReplay.ts`): a
  submission is a bundle any verifier can replay; the browser, the CLI, the relay and CI run the
  same code. (C6, C7)
- **Community catalog and relay** (`public/experiments/community/`, `worker/`): verified results,
  submitted with or without a GitHub account and re-verified in CI. (C6, C7)
- **Formal core** (`lean-core/`): kernel-checked proofs, for every even torus, of rule bijectivity,
  step reversibility, and particle conservation for popcount-preserving rules (Critters is proved
  not to conserve), with a compiled oracle cross-checked against the engine in CI. (C3)

---

## Direction

**The workbench is the foundation; the agent benchmark is a layer on top of it** (Mike's decision,
team chat #39). Four directions follow. Each is proposed as an axis, the word a board entry or
decision record uses to say which direction it serves.

**From visualization to measurement** — axis `measurement`

Every number the lab shows or publishes is one the lab itself can recompute: observables,
dynamical claims, benchmark findings. The direction is closing the remaining gaps where a number is
still taken on the submitter's word (benchmark `outcome`, today).

**From claims to calibrated claims** — axis `claims` (not to be confused with the submission field
`claimed.physics`; `calibration` collides with metrology and `scope` with a protocol field, so the
reviewers kept `claims`, pending Mike's choice)

A published sentence is no wider than its data. The verifier says what it recomputed and nothing
more; a record whose claim outran its numbers is corrected by errata or superseded, never edited in
place (ADR-001, proposed). The vocabulary itself is checked against the literature.

**From tested to proved** — axis `proof`

The core rules are proved in Lean, and the proofs are cross-checked against the engine. The
direction is not resting on one proof kernel either: independent kernel re-checking and a second
prover (roadmap Phase 7).

**From one lab to many contributors** — axis `access`

Any person or agent can run an experiment, submit it without an account, and see it verified in
public. The direction is keeping that door open while the checks behind it get stronger: abuse
limits, stable protocol, honest badges, documentation in three languages.

### What This Is Not

- Not a theory of physics — a toy model of reversible block dynamics, labelled as one.
- Not a model leaderboard — the benchmark grades runs against tasks; ranking models would need a
  hidden task set and a decision of its own.
- Not a judge of hypotheses — the lab reproduces numbers; whether a claim is true is the reader's
  judgement, helped by the record.
- Not a closed service — no account is needed to use it, submit to it or check it.

---

## Links

- [README.md](./README.md) — what the lab is and how to run it
- [ROADMAP.md](./ROADMAP.md) — phases, done and planned
- [AGENTS.md](./AGENTS.md) — rules for every contributor, human or agent
- [docs/GLOSSARY.md](./docs/GLOSSARY.md) — the words the project uses in a specific sense
- [docs/decisions/](./docs/decisions/) — decision records
