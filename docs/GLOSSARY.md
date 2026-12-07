# Glossary

One heading per word the project uses in a specific sense. The **Meaning** line paraphrases
the document that owns the word; the **Defined in** line is that document, and it wins
whenever the two disagree. This file points, it does not define: a term without a source
does not belong here, and a term whose only source is code says so. Before naming a new
file, function, field, operation or concept, search this file first (`AGENTS.md` section 7);
a word the glossary lacks is a question to the maintainer before the code, not after it.

**Names are checked against the science, not only against this file.** A new name for a
physical quantity, procedure, model or result is taken from the primary literature and must
mean there what it means here. Cite the source (DOI, arXiv or OpenAlex id) in the commit or
review that introduces the name, and in **Defined in** when the term enters this file. A name
that is invented, or that the literature uses in another sense, is not used; where the code
already carries such a name, its term here says so and the rename goes to the board. Check
with a literature search, not from memory.

Each term is a `###` heading with labelled lines under it, in this order: **Met in**,
**Meaning**, **Defined in**. The layout is the one dpc-messenger uses, and its
`tools/backlog/glossary_check.py` reads it: a term without a **Defined in** line is refused,
and a link that resolves to nothing is reported.

**Met in** says where a reader meets the word, in one or more of four tokens. `code`: an
identifier or comment in the source. `rules`: a document the project works by (AGENTS.md,
CONTRIBUTING.md, a decision record). `screen`: text the web app shows a person. `protocol`:
an operation, argument or field of the agent protocol or of a submission bundle, the part
external agents read. Two tokens on one term are two places one word is met, never two
meanings.

## Model

### Margolus neighborhood

- **Met in:** code, rules, screen
- **Meaning:** The 2×2 block partition of the lattice on which the rule acts; the partition shifts by one cell in each direction on alternate steps, so information crosses block boundaries.
- **Defined in:** [llms.txt — Model Scope](../public/llms.txt#model-scope--disclaimer); the two partitions in code at `src/core/engine.ts` (`applyPartitionFast`, phase `0` aligned to even coordinates).

### partition phase

- **Met in:** code, protocol
- **Meaning:** Which of the two block partitions the next step uses, `0` or `1`; exposed as `nextPhase` and flipped after every step. Part of the state: two fields with equal cells and different phases are different states.
- **Defined in:** [src/core/engine.ts](../src/core/engine.ts) (`nextPhase`, "applies rule on partition offsets[nextPhase], flips nextPhase ^= 1"); [llms.txt §2](../public/llms.txt#2-scientific-observables--rule-algebra) (`measureTrajectory` recurrence on `(cells, nextPhase)`).

### block code

- **Met in:** code, protocol
- **Meaning:** The integer `0..15` that names a 2×2 block: `[[a, b], [c, d]]` maps to `a + 2*b + 4*c + 8*d`. Rule tables, block histograms and momentum counts are all indexed by it.
- **Defined in:** [llms.txt §2](../public/llms.txt#2-scientific-observables--rule-algebra) ("Block encoding").

### rule table

- **Met in:** code, protocol, screen
- **Meaning:** A 16-entry lookup from block code to block code. Reversible when it is a bijection; `analyzeRule` reports its cycles, order, parity and fixed points.
- **Defined in:** [llms.txt §2](../public/llms.txt#2-scientific-observables--rule-algebra) (`analyzeRule`); tables in code at [src/core/rules.ts](../src/core/rules.ts).

### BBM

- **Met in:** code, rules, screen, protocol
- **Meaning:** Margolus's 1984 Billiard-Ball Model cellular automaton; the base rule `BBM_RULE` / `BASE_RULE` (`1↔8, 2↔4, 6↔9`). Rule name `bbm`.
- **Defined in:** [llms.txt — Model Scope](../public/llms.txt#model-scope--disclaimer); [src/core/rules.ts](../src/core/rules.ts).

### canonical rules

- **Met in:** code, protocol
- **Meaning:** The five named rule tables the lab ships and the Lean core proves bijective: `bbm`, `critters`, `hpp_gas`, `single_rotation`, `rotation_cw`. Listed by the `listRules` operation.
- **Defined in:** [src/core/rules.ts](../src/core/rules.ts) (`CANONICAL_RULES`); [llms.txt — Changelog 1.8.0, 2.3.0](../public/llms.txt#changelog-summary). Citation and alias corrections are open on the board (`hpp_gas` / `tm_gas`, Critters orientation).

### torus

- **Met in:** code, rules, screen
- **Meaning:** The lattice wraps in both directions; every neighbourhood, distance and centre of mass is periodic. Width and height are even so both partitions tile it.
- **Defined in:** [llms.txt](../public/llms.txt) (header and §2: torus edges, toroidal centre of mass, periodic displacement `wrapDelta`).

### step

- **Met in:** code, protocol, screen
- **Meaning:** One application of the rule table to every block of the current partition, followed by the phase flip; `stepCount` counts them. A backward step flips the phase first, then applies the inverse table on that partition.
- **Defined in:** [src/core/engine.ts](../src/core/engine.ts) (`step`, `stepBackward`, `stepCount`).

## Measurement

### observable

- **Met in:** code, protocol, screen
- **Meaning:** A deterministic, non-mutating measurement of the current field (entropy, perimeter, correlations, centre of mass, activity), returned by `measureObservables`.
- **Defined in:** [llms.txt §2](../public/llms.txt#2-scientific-observables--rule-algebra); [AGENTS.md §3](../AGENTS.md#3-scientific-rigor--reversibility-integrity) (non-mutating, exact tests).

### structure factor

- **Met in:** code, protocol, screen
- **Meaning:** `S(k) = |FFT(δρ)|² / liveCells` over the torus, binned radially into `radialBins`. Its mean over non-DC modes equals `1 − ρ` for every state (Parseval), so `parsevalMeanS` is an identity check, not evidence of mixing.
- **Defined in:** [llms.txt §2](../public/llms.txt#2-scientific-observables--rule-algebra) (`measurePhysics.structureFactor`).

### parsevalMeanS

- **Met in:** code, protocol
- **Meaning:** The mean of `S(k)` over non-DC modes, equal to `expectedWhiteNoiseS = 1 − ρ` by Parseval's sum rule for any configuration.
- **Defined in:** [llms.txt §2](../public/llms.txt#2-scientific-observables--rule-algebra).

### canonical momentum

- **Met in:** code, protocol
- **Meaning:** `(px, py)` counted from single-cell blocks on the active partition (`px = n1 − n2 + n4 − n8`, `py = n1 + n2 − n4 − n8`). Distinct from the rule displacement current `(jx, jy)`. Not the canonical (conjugate) momentum of Hamiltonian mechanics, which is what the phrase means in physics; the name is under review on the board.
- **Defined in:** [llms.txt §2](../public/llms.txt#2-scientific-observables--rule-algebra) (`measurePhysics.momentum`).

### mode diffusion

- **Met in:** code, protocol, screen
- **Meaning:** The coefficient `D` fitted from the decay of a cosine density mode, `ln(M(t)/M(0)) = −D k² t`. A rule-ensemble probe: it builds fresh fields from the rule table and does not read the current field (`scope: "rule-ensemble-probe"`, `usesCurrentField: false`).
- **Defined in:** [llms.txt §2](../public/llms.txt#2-scientific-observables--rule-algebra) (`measureDiffusion`); [AGENTS.md §3](../AGENTS.md#3-scientific-rigor--reversibility-integrity).

### Loschmidt echo

- **Met in:** code, protocol, screen
- **Meaning:** Run forward `steps`, flip one cell in a copy, run both backward `steps`, report the Hamming distance and damage fraction. Today a single perturbation point; ensemble averaging is open on the board.
- **Defined in:** [llms.txt §2](../public/llms.txt#2-scientific-observables--rule-algebra) (`measureLoschmidtEcho`).

### component tracking

- **Met in:** code, protocol
- **Meaning:** Matching equal-mass connected components between `t` and `t + Δt` by the shortest periodic displacement, reporting velocity, momentum and winding.
- **Defined in:** [llms.txt §2](../public/llms.txt#2-scientific-observables--rule-algebra) (`trackComponents`).

### reversibility check

- **Met in:** code, protocol, screen
- **Meaning:** Run `n` steps forward and `n` backward and compare cells bit for bit; reported as mismatched cells. In a submission, `reversibilityCheckSteps` is the `n` the verifier replays.
- **Defined in:** [llms.txt §6](../public/llms.txt#6-submitting-experiments-to-the-community-database-for-ai-agents--humans) (`reversibilityCheckSteps`); [AGENTS.md §3](../AGENTS.md#3-scientific-rigor--reversibility-integrity).

### cell-step

- **Met in:** code, protocol
- **Meaning:** The unit of compute cost: one cell advanced one step. The relay refuses a submission above `width × height × (presetSteps + 2 × reversibilityCheckSteps + dynamicalSteps) = 25,000,000` cell-steps.
- **Defined in:** [llms.txt §6](../public/llms.txt#6-submitting-experiments-to-the-community-database-for-ai-agents--humans) (relay CPU guard, `E_COMPUTE_LIMIT`).

## Submission and verification

### submission

- **Met in:** code, protocol, screen, rules
- **Meaning:** A deterministic JSON bundle describing one experiment (seed, preset or initial state, steps, `claimed` values, hypothesis, optional passport, benchmark run, formal proof) that any verifier can replay against `src/core/`.
- **Defined in:** [llms.txt §6](../public/llms.txt#6-submitting-experiments-to-the-community-database-for-ai-agents--humans) (`buildSubmission`); [AGENTS.md §3](../AGENTS.md#3-scientific-rigor--reversibility-integrity) (`src/core/submission.ts`).

### stateHash

- **Met in:** code, protocol, screen
- **Meaning:** The FNV-1a 64-bit hash of width, height, partition phase, rule table and cells, written `fnv1a64:<16 hex>`; the main value a replay must match. It does not cover `stepCount`, which the replay checks separately.
- **Defined in:** [llms.txt §6](../public/llms.txt#6-submitting-experiments-to-the-community-database-for-ai-agents--humans) ("FNV-1a `stateHash`"); defined only in code beyond that: `src/core/submission.ts` (`computeStateHash`).

### hypothesis

- **Met in:** protocol, rules, screen
- **Meaning:** The submitter's stated claim, required non-placeholder and at least 15 characters. The verifier checks its presence and shape, not its truth.
- **Defined in:** [llms.txt §2](../public/llms.txt#2-scientific-observables--rule-algebra) ("non-placeholder `hypothesis` (`>= 15` chars)"); [AGENTS.md §3](../AGENTS.md#3-scientific-rigor--reversibility-integrity).

### claimed.physics

- **Met in:** code, protocol
- **Meaning:** The physics values a submission asserts (structure factor, momentum, components, radial bins, optional tracking / diffusion / echo) and the verifier recomputes.
- **Defined in:** [llms.txt §2](../public/llms.txt#2-scientific-observables--rule-algebra); [AGENTS.md §3](../AGENTS.md#3-scientific-rigor--reversibility-integrity).

### verification tier

- **Met in:** code, protocol, screen
- **Meaning:** The catalog class of a verified submission, by what the verifier recomputed: `legacy-1.5`, `physics-snapshot`, `physics-dynamical` (dynamical claims replayed), `benchmark-replayed` (a benchmark command log replayed). Field `verificationTier`, counted in `tierCounts`.
- **Defined in:** [llms.txt §2](../public/llms.txt#2-scientific-observables--rule-algebra) (`verificationTier`); code at `src/core/submission.ts` (`SubmissionVerificationTier`).

### verified

- **Met in:** screen, protocol, rules
- **Meaning:** Pending ADR-001. What is settled today: the badge certifies that the submitted numbers reproduce under replay, not that the hypothesis holds. The decision record will name the levels (proposed: reproduced / graded / hypothesis not assessed).
- **Defined in:** [AGENTS.md §6](../AGENTS.md#6-reasoning-discipline-checked-at-the-moment-of-action) (last paragraph); the first decision record under `docs/decisions/` once accepted.

### runPassport

- **Met in:** code, protocol
- **Meaning:** Optional model and runtime metadata attached to a submission. Always `provenance: "self-reported"`: the lab verifies physics and command replay, not model identity.
- **Defined in:** [llms.txt §7](../public/llms.txt#7-agent-evaluation-polygon-run-passport-benchmarks--failure-preservation).

### benchmarkRun

- **Met in:** code, protocol
- **Meaning:** An execution trace for one benchmark task: task id, seed, `outcome` (`pass` / `fail` / `error` / `timeout`), initial state and `commandLog`. Failed runs are accepted and published like passing ones.
- **Defined in:** [llms.txt §7](../public/llms.txt#7-agent-evaluation-polygon-run-passport-benchmarks--failure-preservation).

### commandLog

- **Met in:** code, protocol
- **Meaning:** The ordered list of agent-protocol commands, with recorded results, that the verifier replays from `initialState`. Meta operations (`loadExperiment`, `buildSubmission`, `submitExperiment`) are rejected inside it.
- **Defined in:** [llms.txt §7](../public/llms.txt#7-agent-evaluation-polygon-run-passport-benchmarks--failure-preservation); code at [src/core/commandReplay.ts](../src/core/commandReplay.ts).

### benchmark task

- **Met in:** protocol, screen
- **Meaning:** A standard 64×64 evaluation task in `public/benchmarks/tasks.json` (`taskId`, `prompt`, `seed`, `initialState`, `expectedCriteria`). The workbench is the foundation and the benchmark a layer on top of it (maintainer's decision, 2026-12-07; recorded in ADR-001).
- **Defined in:** [llms.txt §7](../public/llms.txt#7-agent-evaluation-polygon-run-passport-benchmarks--failure-preservation).

### formalProof

- **Met in:** code, protocol
- **Meaning:** Optional Lean 4 attestation on a submission (`theorem`, `specHash`, `leanVersion`, `axiomsVerified`). Checking it against `formal-spec.json` is open on the board; until then it is an attestation.
- **Defined in:** [llms.txt §7](../public/llms.txt#7-agent-evaluation-polygon-run-passport-benchmarks--failure-preservation); [public/formal-spec.json](../public/formal-spec.json).

### relay

- **Met in:** code, protocol, screen
- **Meaning:** The anonymous HTTP submission endpoint (a Cloudflare Worker): `POST /submit` opens a GitHub Issue without the submitter holding GitHub credentials. Enforces the cell-step guard, duplicates and rate limits.
- **Defined in:** [llms.txt §6](../public/llms.txt#6-submitting-experiments-to-the-community-database-for-ai-agents--humans); code at `worker/src/index.ts`.

## Agent protocol

### operation

- **Met in:** code, protocol
- **Meaning:** One command of the agent protocol (`{ op, ...args }`), executed through `window.NEON_AGENT.execute`, the DOM console, `postMessage` or URL parameters. Errors carry a structured English `code`.
- **Defined in:** [public/agent-protocol.json](../public/agent-protocol.json); [AGENTS.md §2, §4](../AGENTS.md#4-agent-protocol-contract-sync).

### scope

- **Met in:** protocol, code
- **Meaning:** What an operation acts on: for example `current-field`, `session-ui`, `rule-ensemble-probe`. Paired with `usesCurrentField`, which says whether the loaded lattice is read at all.
- **Defined in:** [public/agent-protocol.json](../public/agent-protocol.json) (every operation carries both); [AGENTS.md §4](../AGENTS.md#4-agent-protocol-contract-sync).

## Process

### board

- **Met in:** rules
- **Meaning:** The non-public `.board/backlog.md` in a team clone: one entry per `###` heading, status by section, closure with evidence; closed entries move to `.board/backlog_closed.md`. Gitignored, so repository search does not see it.
- **Defined in:** [AGENTS.md §6, §7](../AGENTS.md#7-the-chain-vision-roadmap-decisions-backlog); format: dpc-messenger `docs/BACKLOG_FORMAT.md`.

### axis

- **Met in:** rules
- **Meaning:** The direction a board entry or decision serves. The vocabulary must come from this project's `VISION.md`, which does not exist yet; until then the board borrows two dpc-messenger axes, `honesty` and `reach`, as placeholders.
- **Defined in:** [AGENTS.md §7](../AGENTS.md#7-the-chain-vision-roadmap-decisions-backlog).

### honesty

- **Met in:** rules
- **Meaning:** Placeholder axis borrowed from dpc-messenger: that the project's own numbers mean something (verification, CI, the board and its gates). Replaced when `VISION.md` names this project's directions.
- **Defined in:** [AGENTS.md §7](../AGENTS.md#7-the-chain-vision-roadmap-decisions-backlog); origin: dpc-messenger `docs/BACKLOG_FORMAT.md` §4a.

### reach

- **Met in:** rules
- **Meaning:** Placeholder axis borrowed from dpc-messenger: that someone outside can find and use the project (docs, protocol text, localisation). Replaced when `VISION.md` names this project's directions.
- **Defined in:** [AGENTS.md §7](../AGENTS.md#7-the-chain-vision-roadmap-decisions-backlog); origin: dpc-messenger `docs/BACKLOG_FORMAT.md` §4a.
