---
adr: 002
title: "A hypothesis is assessed only in a checkable form, by that form's judge"
status: accepted
date: 2026-12-07
axis: claims, measurement
deciders: [Mike]
consulted: [Ark, Johnny, Anti, Zcode]
informed: []
depends_on: [001]
related: []
supersedes: []
session: "Neon Margolus Lab group chat, 2026-12-07"
---

# ADR-002: A hypothesis is assessed only in a checkable form

> **Drafted by CC, 2026-12-07, on Mike's word (team chat #103: "you write it"); revised the same
> day after review by Ark (#105, #108), Johnny (#106), Anti (#107, #124) and Zcode (#110, #121).** Ark (#95)
> and Anti (#97) proposed the author. The division of the work is theirs: Anti owns the exact
> schema, the budget, the runner and the CI protection; Ark and Johnny own the criterion "this form
> is checkable" and the falsifier for each form. Accepted **after ADR-001** (Johnny #106, Anti #107,
> Ark #108): this record gives the verdict words, ADR-001 the badge words. **Accepted by Mike, team
> chat #142, 2026-12-07**, after ADR-001 (#128).
>
> **Pinned to `c40f1c5` on `main`** (`git status -sb` = `## main...origin/main [ahead 12]`). Every
> address is a symbol anchor plus what my search returned at that commit. I ran searches and file
> reads only; `npm test` and `npm run build` were not run for this record. Axes: `claims` and
> `measurement` (two is the board's ceiling); D5 serves `proof`, in the sense Mike set in team chat
> #103 and #129, through its own board entry.

## Context and Problem Statement

The lab exists to test hypotheses (Mike, team chat #89; `VISION.md`, "The Idea"). Today it tests
numbers. ADR-001 (accepted, team chat #128) says so in its D2: the verifier checks the *shape* of `hypothesis`
(present, at least 15 characters, `isPlaceholderHypothesis` in `src/core/submission.ts`) and
reproduces the submission's numbers; no level judges whether the claim holds. Its "target" line
points here.

What already exists, and where it stops:

| Piece | Observed at `c40f1c5` | Where it stops |
|---|---|---|
| Lean theorems about the rules | 37 theorems in `public/formal-spec.json` (`theorems`); `evaluateFormalProofStatus` (`submission.ts`) labels a `formalProof` `verified-against-spec` only when theorem, `specHash`, `leanVersion` and `axiomsVerified` match; `scripts/verify-lean.ts` audits axioms by name after the build (`allowedAxioms`, `disallowedAxioms`, a `sorryAx` check) | a submission can cite only a theorem that is already in the spec; there is no path for a new one |
| Exact replay | `compareRecordedResponse` (`src/core/commandReplay.ts`) compares every recorded command response on replay (`aa2173f`, `cee1fa1`), with tolerance `max(1e-5, 1e-6·|replayed|)` | it checks that numbers come out again, not that a stated condition on them holds |
| Conditions written down | `expectedCriteria` in `public/benchmarks/tasks.json`, five tasks, flat `key: value` maps | **no reader**: my search for `expectedCriteria` in `src/`, `scripts/`, `worker/`, `tests/` returns nothing (also Zcode #102). The comparator lives in the key name (`minRSquared` means `>=`, `…RatioMax` means `<=`, every other key `=`). Two kinds of value are not measured quantities at all: `reversibilityPassed: true` (five of five maps) is the verdict of another check, and `cagingMonotonic: true` compares two runs (Johnny #106 item 2). `firstRecurrenceStep` and `minRSquared` are not fields of `claimed.physics`: they come from a measurement operation with its own arguments |
| A self-reported verdict | `benchmarkRun.outcome` is **required** (`outcome: BenchmarkOutcome`, no `?`, in `BenchmarkRun` and its summary in `submission.ts`) and copied into the index | the author must send a verdict, and the index counts it (ADR-001, D1 constraint 1) |
| A fixed set of runs | the Loschmidt task (written on branch `zcode/loschmidt-echo-task`, `72d5dbf`; on `main` since the merge `c403195`, task version 2.0.0) fixes the seed `bench-echo-v1` and six perturbation points before anyone runs it. Zcode re-ran it at `c40f1c5` (#110): 39 commands, 14,991,360 cell-steps, ratio 0.5703 < 0.75, `verifySubmission` valid | nothing computes the verdict from it |
| Compute limits | `MAX_EDGE_CELL_STEPS = 25_000_000`, `MAX_CI_CELL_STEPS = 50_000_000` (`submission.ts`); `verifySubmission` defaults to `options?.maxCellSteps ?? MAX_CI_CELL_STEPS`; `timeout-minutes` is set only in `verify-issue-submission.yml` (10) and `hooks.yml` (5) | the limits are policy (Worker quota, abuse), not speed: Johnny measured about 3.9e8 cell-steps/s in Node (#96, per Johnny). The verifier's own default would refuse an ensemble it ran itself above 50M, and a CI job has a wall-clock limit too |

A hypothesis written as prose can be checked by none of these. The same week showed what that costs:
claims that outran their numbers (ADR-001, Context), and examples in this team's own drafts that
were already proved or were not what they seemed (team chat #94-#97: a block-level Lean theorem,
`rotationCwRule_order4`, read as a theorem about the torus).

## Decision

**Six statements. D1 is the vocabulary, D2 the one condition language, D3 who writes the verdict,
D4 the compute classes, D5 the path for a new theorem, D6 what the reader sees.**

### D1. Three forms, a closed list

A hypothesis is **checkable** when it is stated in one of three forms. Anything else is
**interpretation**: allowed, published, labelled as the author's reading, never assessed.

| Form | States | Judge | Verdicts |
|---|---|---|---|
| **theorem** | a universal statement about a rule: for every state, every even torus | the Lean 4 kernel, through the `lean-core` build and the axiom audit; or, for refutation, one replayed counterexample | `proved`, `refuted`, `open`, `model-engine mismatch` |
| **replay** | a condition on one run: from this initial state, after these commands | the verifier, evaluating a condition (D2) on values it recomputed on exact replay | `holds`, `fails` |
| **ensemble** | a condition that holds for a stated share of a set of runs | the verifier, running every member and evaluating the condition per member and in aggregate | `holds`, `fails`, with the observed share and every member's result |

**What a theorem statement is about.** A theorem record names its object: the Lean model or the
engine. The two are tied by the differential test (`tests/lean-differential.test.ts`, ADR-001 "Three
layers"), not by a proof that they are equal (Johnny #106 item 5, Anti #107 item 4). The verdicts
follow from that:

- `proved`: the statement is a theorem in `formal-spec.json`, entered through D5. It is about the
  Lean model.
- `refuted`: either the negation is proved in Lean, or, for a statement no theorem covers, one
  configuration on which the condition fails is replayed on the engine (`refuted (counterexample
  replayed)`). A counterexample is a `replay`-form record whose condition is the negation; it can
  later be fixed in Lean as `¬P` on that finite torus.
- `model-engine mismatch`: a replayed counterexample to a statement that **is** a theorem. This is a
  defect in the link between the Lean definitions and the engine, not a refutation of the theorem,
  and it goes to the board as such.
- `open`: no theorem for the statement or its negation in `formal-spec.json`, and no replayed
  counterexample. It says where our theorem base stands, not that the statement is unprovable
  (Ark #105, #108).

**Preregistered means the plan was fixed in the repository before the submission, not by the
submitter after the run.** A plan is the condition, its threshold and the members (seeds,
perturbation points, sizes). An ensemble is preregistered only when its plan sits in a commit that
was on `main` before the submission arrived: either (a) a task in `tasks.json`, or (b) a rule for
deriving the members (for example `hashSeed` and the seeded generator in `src/core/prng.ts`)
committed as its own file. **On `main`, not on a branch or a fork** (Zcode #121 asked; Anti #124
answered): a branch can be recreated with other members, and a commit date is not evidence, since
the author sets it freely. What counts is that the commit is an ancestor of `main` as the verifier
sees it when the submission arrives, and `main` moves only when the maintainer pushes (C10).
A rule written inside the submission is not enough: if the members are derived from a hash of the
condition and the author chooses the condition, the author can try conditions until the members
suit them, which is a postdiction dressed as a prediction (Johnny #106 item 6, Anti #107 item 3).
An ensemble whose plan is not in such a commit is still an ensemble, published and assessed, and its
line says "not preregistered". The word follows Nosek et al. (2018), "The preregistration
revolution", PNAS 115, 2600-2606, [doi:10.1073/pnas.1708274114](https://doi.org/10.1073/pnas.1708274114):
the plan is fixed before the outcome is seen, which separates a prediction from a postdiction.
  - *Amendment (2026-12-08; raised by Zcode in team chat #234, proposed by CC in #236, agreed by
    Mike in #237):* a plan also states what was and was not known in advance: whether exploratory
    runs on the same rules preceded it. A plan on `main` written after such runs is still
    preregistered, and its line says so; the word claims no more blindness than there was. The
    trigger: the five-rule Loschmidt echo task 2.0.0 fixed its 0.75 threshold (`94c999b`) after
    exploratory probes on the same rules, per Zcode's reading of the file times. Nosek et al. (2018),
    "Challenge 3: Data Are Preexisting": once the data have been observed, inference stays
    diagnostic by "transparently reporting what was and was not known in advance about the
    dataset". The statement is the plan author's own; the verifier can check that it is present,
    not that it is true. The field is `knownInAdvance` in a task's `ensemblePlan` (Mike, team chat
    #290, option 1A of #286; glossary *knownInAdvance*).

**The falsifier of each form** (for review by Ark and Johnny; amended after #105, #106, #108). A form
is checkable only if a concrete observation would make its verdict negative:

| Form | Falsifier |
|---|---|
| theorem | a kernel-checked proof of the negation, or one replayed counterexample on the engine (with `model-engine mismatch` when the statement is already a theorem) |
| replay | one recomputed value outside the clause's comparator by more than the recomputation tolerance (D2) |
| ensemble | the observed share below a threshold **fixed before the runs**, computed from published per-member results; a threshold chosen after the runs makes the statement interpretation, not a form |

A statement with no falsifier ("the dynamics looks thermal") is interpretation by this table, not
by anyone's judgement.

**The word `ensemble` is used in one sense with two objects** (Ark #105 item 1, #108; Anti #107).
In the agent protocol, `scope: "rule-ensemble-probe"` on `measureDiffusion` means the operation
averages over synthetic fields generated from the rule, not over the loaded lattice. In this
record, the `ensemble` form averages over the members of a plan. Both are the statistical-mechanics
sense, a collection of systems prepared under the same conditions and averaged over (Gibbs 1902,
*Elementary Principles in Statistical Mechanics*, reissued Cambridge University Press 2010,
[doi:10.1017/CBO9780511686948](https://doi.org/10.1017/CBO9780511686948)). The protocol scope stays
as it is (contract 2.1-2.3; changing it is costly and not needed). The form keeps the name
`ensemble`; who fixes the members is said by "preregistered" or "not preregistered", not by a second
word. The glossary records both uses under one term on acceptance.

### D2. One condition language for replay, ensemble and benchmark `outcome`

A **condition** is a conjunction of **clauses**, closed declarative JSON with no expressions and no
evaluation of submitted code. Each clause says where the verifier recomputes the value, which value,
how it is compared and against what. The shape below is Anti's proposal (#107 item 1); the field
names are proposals until the glossary takes them.

`{ source, path, op, value | rhsRef + scale, tolerance }`

| `source.kind` | The verifier recomputes the value from | Covers today |
|---|---|---|
| `claimed` | `claimed` and `claimed.physics`, including the verifier's own results of its checks (`reversibilityPassed`) | `liveCells`, `canonicalPy`, `reversibilityPassed` |
| `commandLog` | the replayed response of a named operation with matching arguments (`op`, `matchArgs`) | `firstRecurrenceStep` (`measureTrajectory`), `vx`, `windingX` (`trackComponents`), a final Hamming distance |
| `runOp` | a fixed measurement operation the verifier runs itself on the initial or final state | quantities the log does not carry |
| `aggregate` | `mean`, `min`, `max` or `share` over a group of runs (ensemble members, or rules) | Zcode's echo ratio |

- **Comparators:** `eq`, `lt`, `le`, `gt`, `ge`. `eq` accepts a number, a boolean or `null`, so the
  verdict of another check the verifier itself recomputes (`reversibilityPassed`) is a clause.
- **Comparing two values:** `rhsRef` names another clause's value and `scale` multiplies it. This
  expresses `cagingMonotonic` (one density's value against the other's) and "below 0.75 of the
  smallest of three" without a formula language. A derived quantity is therefore always written as
  clauses over recomputed values, never as a submitted boolean.
- **Tolerance:** a clause's tolerance may not be smaller than the recomputation tolerance of its
  value (today `1e-4` for `blockEntropyBits` in `submission.ts`, `max(1e-5, 1e-6·|replayed|)` in
  `commandReplay.ts`), so a `fails` verdict cannot be an artefact of tolerance noise, and it has an
  upper cap so `tolerance: 1e9` cannot make a clause trivially true (Johnny #106 item 5, Anti #107
  item 1). The cap's value is Anti's.
- **Refusals,** each with a structured English `code` and without mutating state (AGENTS.md section 2;
  names proposed by Anti, #107): `E_HYPOTHESIS_VERDICT_FORBIDDEN`, `E_UNKNOWN_CONDITION_METRIC`,
  `E_INVALID_CONDITION_SCHEMA`, `E_COMPUTE_LIMIT` (with the compute class),
  `E_ENSEMBLE_NOT_ALLOWED_ON_RELAY`.
- **Tasks:** `expectedCriteria` moves to clauses; the parameters of a run (`taskParameters`) are kept
  apart from the condition. Disjunction, negation of a whole condition and quantifiers are not in the
  first version; each extension is a parser the verifier must trust.

The same machinery computes the benchmark `outcome` from a task's clauses. That is ADR-001 D3
step 2, which this record does not re-decide: it gives that step its language.

### D3. The verdict is computed, never submitted

A submission carries the statement; the verifier writes the verdict.

- **New field.** The checkable hypothesis block (proposed name `checkableHypothesis`, Anti #107) never
  carries its own verdict: a submission that does is refused with `E_HYPOTHESIS_VERDICT_FORBIDDEN`.
  This is the lesson of `replayVerified` (ADR-001 D1): a field the author fills and nothing
  recomputes certifies nothing.
- **Existing field.** `benchmarkRun.outcome` is required today, so refusing it would break the
  2.3.0 contract and both published benchmark records (Johnny #106 item 1). It is **not** refused.
  With ADR-001 D3 step 2 the verifier computes `outcome` itself from the task's clauses; the
  submitted value becomes optional and deprecated, and the index keeps it apart under its own name
  (proposed `submittedOutcome`, Anti #107 item 2). The two existing records are shown with their
  submitted value marked as such until they are re-verified. This is a schema change with a
  protocol version, not a quiet refusal, and it is synced under AGENTS.md section 4.
- **The word `outcome`.** After that change `outcome` in the index means "computed by the
  verifier". Wherever the protocol, the UI badge or `llms.txt` still shows the submitted value, it is
  labelled as submitted; one word does not carry both meanings.
- **Failures are results.** A `fails` verdict does not make a submission invalid: it is published like
  `holds` (`VISION.md` C7), and a refutation is a result.

### D4. Three compute classes, chosen explicitly

| Class | Cell-step limit | Wall-clock | Runs where |
|---|---|---|---|
| relay | `MAX_EDGE_CELL_STEPS` (25M), unchanged | the Worker's own | the anonymous relay (Cloudflare Worker) |
| submission | `MAX_CI_CELL_STEPS` (50M), unchanged | the job's `timeout-minutes` | CI, per submission |
| ensemble | its own constant; Anti proposes `250_000_000` to start (about 0.64 s at Johnny's measured rate), re-set from the first measured run on the CI runner | a required `timeout-minutes` on the ensemble job (Anti proposes 10) | CI only, never the relay |

- The verifier takes the class as an argument and does not fall back to `MAX_CI_CELL_STEPS` for an
  ensemble, so the lab never refuses its own run (Johnny #96 item 2).
- The cost of an ensemble is estimated from its declared plan before any member runs, including the
  evaluation of its clauses per member, and an ensemble over its class is refused before running.
- **Headroom today:** Zcode's six-point echo task uses 60.0% of the relay limit and 30.0% of the CI
  limit (#110, re-run at `c40f1c5`); nine points would use 88.5% of the relay limit by Zcode's cost
  model (#110). A modest ensemble fits today's limits with about 40% headroom on the relay; the
  ensemble class exists for the ones that do not (Ark #108 item 2).
- `verify-lean.yml` gets a `timeout-minutes` as well (Anti #107 item 3).

### D5. A new theorem enters through a reviewed pull request only

Compiling Lean can execute code: macros and `elab` run at elaboration time, `@[implemented_by]`
and `extern` replace definitions with arbitrary code, and `native_decide` and `partial` let a
statement be "proved" by evaluation or non-termination around the kernel (Anti #97, #107; Johnny
#106 item 3). So:

- a new theorem never goes through the anonymous relay, and never through an automatic
  `pull_request` run of untrusted Lean;
- it goes through a pull request that the maintainer approves by hand before any build;
  `pull_request_target` is excluded; the build runs in an isolated workflow after the code is read;
- **before `lake build`:** a path check against a fixed allowlist of theorem modules under
  `lean-core/`, and a token check on those files. A theorem pull request may not touch
  `lean-core/NeonCore/Main.lean`, `lean-core/lakefile.toml`, `lean-core/lean-toolchain`,
  `lean-core/lake-manifest.json`, `scripts/verify-lean.ts` or any workflow: the build
  configuration runs during `lake build`, and the audit script is what checks the result (Anti
  #124). The token check first removes comments
  (`--` lines and nested `/- … -/`) and string literals, then refuses `sorry`, `axiom`, `opaque`,
  `unsafe`, `extern`, `implemented_by`, `native_decide`, `partial`, `elab`, `macro`. Without
  stripping comments, the check would refuse the clean core: `Block.lean` and `Torus.lean` name
  `sorry` and `native_decide` in their docstrings. It applies to theorem modules, not to the
  oracle executable: `lean-core/NeonCore/Main.lean` holds `partial def loop` for the oracle's input
  loop, which no theorem depends on;
- **after `lake build`:** the existing axiom audit in `scripts/verify-lean.ts` (axioms only from
  `propext`, `Classical.choice`, `Quot.sound`; no `sorryAx`). The token check comes before it and
  does not replace it;
- the token check has its own negative tests in CI: fixtures containing `axiom`, `native_decide` and
  `macro` outside comments must be refused, and the current core must pass. Without them the check is
  a guard that has never run, since the core contains none of those tokens outside comments.

On merge the theorem enters `formal-spec.json`, and a submission cites it through the existing
`formalProof` path. A theorem proved this way gets the verdict `proved`; a proved negation of a
candidate, `refuted`.

### D6. What the reader sees, and what a record is

- **One line per record** next to the existing `verifiedLayers` (ADR-001 D1): the form and its judge's
  verdict (`replay: holds`, `ensemble: fails, 4 of 6, preregistered`, `theorem: open`), or **"not
  assessed"** when the hypothesis is free text only. Free text stays required and keeps its current
  checks (ADR-001 D2); it is the author's reading.
- **An ensemble is one record**, not N (Anti #107 item 3), and the verifier publishes its per-member
  results (proposed `memberResults: [{ memberId, values, holds }]`) in the index and the verification
  report. Without them "4 of 6" is a number someone announced, which D3 forbids for the aggregate as
  much as for the verdict (Johnny #106 item 7).
- **Identity.** The checkable hypothesis block (clauses and plan) is part of a record's identity,
  alongside `reproduction` and `claimed` (ADR-001 D4). Changing a condition or a plan makes a new
  record, never an errata (Johnny #106 item 8, Anti #107 item 3).
  - *Implementation note (2026-12-08, `recordIdSuffix` in `src/core/submission.ts`; proposed in team
    chat #206; Mike's yes given to Zcode directly and recorded in team chat #238):* for a record that carries the block, the 8 characters
    at the end of its `id` (ADR-001 D4) are the first 8 of an FNV-1a 64 digest over `stateHash`, a
    newline and the canonical JSON of the block (the keys of every object in code-unit order); a
    record without the block keeps the first 8 of `stateHash`. The builder computes them, and the
    verifier refuses an `id` that does not end with them. The one record published before the block
    entered the suffix (`2026-12-08-cluster-block-entropy-a-one-step-fall-th-3e230dfe`) keeps the `id`
    it was created with, named in `LEGACY_RECORD_IDS` (`src/core/submission.ts`) together with the digest
    of its own `stateHash` and block, so the exemption holds for that exact record and not for a
    submission that borrows its `id` (Anti, team chat #281).

## Order of work and a dependency

Rule "a counterexample is a replay" (D1) produces a record that refutes another record. The link
between them is ADR-001 D4's `supersededBy` question, and no such field exists in code (Johnny #106
item 8: `errata|supersededBy|refutes|respondsTo` returns nothing in `src/`). Until that schema lands,
a refutation is published as a record of its own whose hypothesis names the refuted record's `id` in
prose. The rule depends on ADR-001 D4 for its machine-readable link, and says so.

Work order on acceptance: ADR-001 D3 step 2 with the condition language (D2, D3), then the ensemble
class and per-member results (D4, D6), then the Lean pull-request path (D5). Each is its own board
entry.

## Worked examples

Each is labelled with its state today, so none of them is presented as open when it is not (the
error of team chat #90 and #94).

| Form | Statement | State at `c40f1c5` |
|---|---|---|
| theorem, refuted | "the `critters` rule preserves the number of particles" | refuted in Lean: `crittersRule_not_conserving` (`lean-core/NeonCore/Rules.lean`) |
| theorem, open | "under `rotation_cw`, every configuration on every even torus returns to itself after 4 steps" | measured: 288 of 288 configurations return in 4 steps (Johnny #96, per Johnny); proved only for one block (`rotationCwRule_order4`); `lean-core/NeonCore/Torus.lean` holds reversibility and conservation theorems, no periodicity theorem (my search of its `theorem` lines). A candidate theorem (Zcode #102) |
| replay | "from the Issue #5 initial state, after 2000 `bbm` steps, `componentCount4 = 57` and `maxComponentSize4 <= 4`" | the numbers are in the record (`claimed.physics` of `2026-12-07-bbm-ca-64x64-cluster-dispersion-1-bit-lo-500e3941.json`: `57`, `4`, `steps: 2000`) and reproduce; the condition is still prose |
| ensemble, preregistered by path (a) | "the mean echo of `single_rotation` is below 0.75 of the smallest mean echo of `bbm`, `critters`, `hpp_gas`, over the six perturbation points of task `five-rule-loschmidt-hierarchy-v1`, 64x64, seed `bench-echo-v1`". In D2 clauses (Zcode #121): `aggregate mean` of `single_rotation` over the six points `le` the `rhsRef` to `aggregate min` of the three rules' means, `scale 0.75`; and `aggregate mean` of `rotation_cw` `eq 1` | plan fixed in the task, on `main` since the merge `c403195` (task version 2.0.0), so preregistered by this record's rule for any submission that arrives after that commit reaches the public `main`. The first integration test of the judge (Anti #124). Zcode at `c40f1c5` (#110): ratio 0.5703; the plan holds on 48 of 48 seeds in a probe (min 0.488, max 0.689); on 128x128 the ratio was 0.30-0.35 in an earlier probe. No judge computes it yet |

The open theorem also turns one benchmark criterion into a consequence of the dynamics rather than
a measurement: `rotationCwMeanFinalHammingDistance = 1` follows from a return within 4 steps and 60
being a multiple of 4 (Zcode #102). For a benchmark this is not a defect, since it grades the agent,
not the rule.

## Words this record asks for

`AGENTS.md` section 7: a word the glossary lacks is a question to the maintainer before the code.
None of these is a glossary term yet (Ark #108: a search for these headings in `docs/` returns
nothing). They entered `docs/GLOSSARY.md` with the sources below on acceptance (#142).

| Word | Sense here | Source |
|---|---|---|
| checkable hypothesis | a hypothesis stated in one of the three forms of D1 | this record; the falsifier table |
| interpretation | the free-text part, labelled as the author's reading | `VISION.md`, "The Idea" |
| condition, clause | the conjunction of D2 and its parts | this record; a predicate in the logical sense |
| preregistered | the plan sits in a commit that was on `main` before the submission arrived | Nosek et al. (2018), [doi:10.1073/pnas.1708274114](https://doi.org/10.1073/pnas.1708274114) |
| ensemble | a collection of runs prepared under the same plan and averaged over; one term with the protocol's `rule-ensemble-probe` | Gibbs (1902), [doi:10.1017/CBO9780511686948](https://doi.org/10.1017/CBO9780511686948) |
| counterexample | one configuration on which a universal statement's condition fails | standard logic |
| verdict | `proved` / `refuted` / `open` / `model-engine mismatch`, `holds` / `fails`, `not assessed` | this record |
| `outcome`, `submittedOutcome` | computed by the verifier, and the author's submitted value, kept apart | D3; field names proposed by Anti |

## Rationale

- **The forms are what makes "the lab tests hypotheses" true.** Without them, the honest badge is
  ADR-001 D2's "not assessed" forever.
- **One condition language, not three.** The benchmark `outcome`, a replay hypothesis and an
  ensemble member are the same computation: recompute, compare. Building it once is ADR-001 D3
  step 2 and this record's D2 together.
- **Preregistration is defined by a commit, not by a field,** because anything inside the submission
  is fixed after the submitter has seen every result.
- **A closed list of forms keeps the judge mechanical.** ADR-001 rejected judging free text in code;
  this record keeps that rejection and narrows what is judged instead of widening the judge.

## Confirmation

What would show this record implemented. None of it exists at `c40f1c5`.

| Check | Expected |
|---|---|
| A `replay`-form submission whose condition fails on the recomputed value | `valid: true`, verdict `fails`, published |
| A checkable hypothesis block that carries its own verdict | refused, `E_HYPOTHESIS_VERDICT_FORBIDDEN` |
| A published benchmark record with a submitted `outcome` | still valid; its submitted value shown as `submittedOutcome`, the computed `outcome` beside it |
| A clause naming a quantity the verifier does not recompute | refused, `E_UNKNOWN_CONDITION_METRIC`, state unchanged |
| A clause whose tolerance is below the recomputation tolerance, or above the cap | refused, `E_INVALID_CONDITION_SCHEMA` |
| The cavity task, `outcome: "pass"`, one particle, one step (ADR-001 Confirmation row 1) | computed `outcome` is `fail` |
| An ensemble whose estimated cost exceeds its class | refused before any member runs |
| An ensemble whose plan is not on `main` before the submission | assessed, shown "not preregistered" |
| An ensemble record | carries `memberResults`; the share recomputes from them |
| A Lean pull request with `axiom`, `native_decide` or `macro` outside comments | refused by the token check before the build |
| The current `lean-core` theorem modules | pass the token check (comments stripped) |

## Alternatives considered

- **Judge free text with a model.** Rejected for the reason ADR-001 gives: a gate that pretends to
  check falsifiability is the defect, not the fix.
- **Accept any Lean file through the relay.** Rejected: compiling Lean executes code (D5).
- **Derive ensemble members from a rule written in the submission.** Rejected as "preregistered":
  the author can vary the condition until the derived members suit them (D1).
- **Refuse `benchmarkRun.outcome` outright.** Rejected: it is required by the current contract and
  carried by both published benchmark records (D3).
- **A second name for the form (`run-set`, `probe-set`).** Rejected: both uses of `ensemble` are the
  literature's one sense, and a second word would be invented (D1).
- **A richer condition language (disjunction, quantifiers) from the start.** Deferred: clauses with
  `rhsRef` cover the five `expectedCriteria` maps and Zcode's echo ratio, and each extension is a
  parser the verifier must trust.

## Implementation Status

**Accepted (team chat #142).** Nothing in this record is implemented yet. What follows:

- The board entry `HYPOTHESES-ARE-FREE-TEXT-THAT-NO-JUDGE-CAN-CHECK` leaves BLOCKED ON DECISION and
  splits into work: the condition language with ADR-001 D3 step 2 (Anti), the ensemble class and
  per-member results (Anti), the Lean pull-request workflow and token check (Anti), the falsifier
  wording (Ark, Johnny), the glossary words (CC).
- `VISION.md` C6 and "The Idea" take the verdict names from D1.
- `formal-spec.json` gains a theorem only through D5.

## Review disposition

| Point | From | Taken |
|---|---|---|
| CC writes ADR-002; Anti owns schema, budget, runner, CI protection; Ark and Johnny own criteria and falsifiers | Ark #95, Anti #97, Mike #103 | yes, header |
| The barrier for ensembles is two constants plus the verifier's own default | Johnny #96 item 2, Anti #97 | yes, Context and D4 |
| Lean pull requests: manual approval, no `pull_request_target`, checks before and after `lake build` | Anti #97 | yes, D5 |
| Block-level `order4` is not a torus theorem | Anti #97 | yes, worked examples |
| `expectedCriteria` has no consumer; the format exists | Zcode #102 | yes, Context and D2 |
| The Loschmidt task is half an instance of the ensemble form | Zcode #102 | yes, worked examples |
| D3 as first written would refuse the required `benchmarkRun.outcome` and both published benchmark records | Johnny #106 item 1, Anti #107 item 2 | yes, D3 split into new field and existing field, `submittedOutcome` |
| "Conjunction covers every map" was false: `reversibilityPassed`, `cagingMonotonic`, and quantities outside `claimed.physics` | Johnny #106 item 2, Anti #107 item 1 | yes, D2 rewritten with `source` and `rhsRef`; the claim removed |
| The token check refuses the clean core on its docstrings, and `native_decide` was missing | Johnny #106 item 3, Anti #107 item 4 | yes, D5: comments stripped, `native_decide` and `partial` added, scope limited to theorem modules (my finding: `Main.lean` has `partial def loop`), negative tests |
| Ensemble jobs also hit wall-clock limits | Johnny #106 item 4, Anti #107 item 3 | yes, D4 |
| A replayed counterexample is about the engine; a third outcome is needed | Johnny #106 item 5, Anti #107 item 4 | yes, D1 `model-engine mismatch` and the object of a statement |
| A clause tolerance may not be narrower than the recomputation tolerance | Johnny #106 item 5, Anti #107 item 1 | yes, D2, with an upper cap |
| Members derived from a hash of the condition are a postdiction | Johnny #106 item 6, Anti #107 item 3 | yes, D1: the plan sits in an earlier commit |
| An ensemble verdict without per-member results is self-reported | Johnny #106 item 7, Anti #107 item 3 | yes, D6 `memberResults` |
| Does the hypothesis block enter identity; a refutation has no link field yet | Johnny #106 item 8, Anti #107 item 3 | yes, D6 identity; "Order of work and a dependency" |
| `ensemble` already means something in the protocol | Ark #105 item 1, #108; Anti #107 | yes, D1: one sense, two objects, Gibbs as the source; protocol scope unchanged |
| The ensemble falsifier catches a threshold, not a failure, unless the threshold is fixed first | Ark #105 item 2, #108 item 1 | yes, falsifier table and the plan definition |
| "A modest ensemble fits" is wider than the measurement | Ark #105 item 3, #108 item 2; Zcode #110 | yes, D4 headroom from Zcode's re-run; the nine-point figure taken from Zcode's cost model in #110, and the 23.2M figure not used, since #110 found no source for either in #102 |
| `open` must not read as "unprovable" | Ark #105, #108 item 3b | yes, D1 |
| The scope of `proof` must leave a trace in this record | Ark #105, #108 item 3a; Anti #124 | yes, header, updated to Mike's #129 |
| Accept 001 before 002 | Johnny #106, Anti #107, Ark #108 | yes, header; Mike's call |
| The "per Zcode" numbers are passed on correctly | Zcode #110 | confirmed by Zcode's re-run at `c40f1c5` |
| A plan on an unmerged branch: does it count? | Zcode #121, Anti #124 | no: only a commit on `main` before the submission, D1 |
| A fixed allowlist of paths for theorem pull requests | Anti #124 | yes, D5 |
| The echo task's criteria as D2 clauses | Zcode #121 | yes, worked examples |
