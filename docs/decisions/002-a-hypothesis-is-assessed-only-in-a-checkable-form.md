---
adr: 002
title: "A hypothesis is assessed only in a checkable form, by that form's judge"
status: proposed
date: 2026-12-07
axis: claims, proof, measurement
deciders: [Mike]
consulted: [Ark, Johnny, Anti, Zcode]
informed: []
depends_on: [001]
related: []
supersedes: []
session: "Neon Margolus Lab group chat, 2026-12-07"
---

# ADR-002: A hypothesis is assessed only in a checkable form

> **Drafted by CC, 2026-12-07, on Mike's word (team chat #103: "you write it").** Ark (#95) and Anti
> (#97) proposed the author. The division of the work is theirs: Anti owns the exact schema, the
> budget, the runner and the CI protection; Ark and Johnny own the criterion "this form is
> checkable" and the falsifier for each form. The sections marked **for review by** are drafts of
> their parts, written so they have something concrete to cut. Status moves to `accepted` on Mike's
> word about the final text.
>
> **Pinned to `44851ce` on `main`** (`git status -sb` = `## main...origin/main [ahead 11]`). Every
> address is a symbol anchor plus what my search returned at that commit. I ran searches and file
> reads only; `npm test` and `npm run build` were not run for this record.

## Context and Problem Statement

The lab exists to test hypotheses (Mike, team chat #89; `VISION.md`, "The Idea"). Today it tests
numbers. ADR-001 (proposed) says so in its D2: the verifier checks the *shape* of `hypothesis`
(present, at least 15 characters, `isPlaceholderHypothesis` in `src/core/submission.ts`) and
reproduces the submission's numbers; no level judges whether the claim holds. Its "target" line
points here.

What already exists, and where it stops:

| Piece | Observed at `44851ce` | Where it stops |
|---|---|---|
| Lean theorems about the rules | 37 theorems in `public/formal-spec.json` (`theorems`); `evaluateFormalProofStatus` (`submission.ts`) labels a `formalProof` `verified-against-spec` only when theorem, `specHash`, `leanVersion` and `axiomsVerified` match | a submission can cite only a theorem that is already in the spec; there is no path for a new one |
| Exact replay | `compareRecordedResponse` (`src/core/commandReplay.ts`) compares every recorded command response on replay (`aa2173f`, `cee1fa1`) | it checks that numbers come out again, not that a stated condition on them holds |
| Conditions written down | `expectedCriteria` in `public/benchmarks/tasks.json`, five tasks, flat `key: value` maps | **no reader**: my search for `expectedCriteria` in `src/`, `scripts/`, `worker/`, `tests/` returns nothing (also Zcode #102, ADR-001 anchors table). The comparator lives in the key name: `minRSquared` means `>=`, `singleRotationOverBbmCrittersHppGasMeanRatioMax` means `<=`, every other key means `=` |
| A fixed set of runs | the Loschmidt task on branch `zcode/loschmidt-echo-task` (`72d5dbf`, not merged) fixes the seed `bench-echo-v1` and six perturbation points in `expectedCriteria` before anyone runs it; 14,991,360 cell-steps for the end-to-end run (per Zcode #102, unverified by me) | nothing computes the verdict from it |
| Compute limits | `MAX_EDGE_CELL_STEPS = 25_000_000`, `MAX_CI_CELL_STEPS = 50_000_000` (`submission.ts`); `verifySubmission` defaults to `options?.maxCellSteps ?? MAX_CI_CELL_STEPS` | the limits are policy (Worker quota, abuse), not speed: Johnny measured about 3.9e8 cell-steps/s in Node (#96, per Johnny); and the verifier's own default would refuse an ensemble it ran itself above 50M |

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
| **theorem** | a universal statement about the Lean model: for every state, every even torus | the Lean 4 kernel, through the `lean-core` build and the axiom audit (`allowedAxioms` in `formal-spec.json`) | `proved`, `refuted` (the negation is proved), `open` |
| **replay** | a condition on one run: from this initial state, after these commands | the verifier, evaluating a condition (D2) on values it recomputed on exact replay | `holds`, `fails` |
| **ensemble** | a condition that holds for a stated share of a set of runs fixed in advance | the verifier, running every member and evaluating the condition per member and in aggregate | `holds`, `fails`, with the observed share |

Two rules belong to the forms, not to the code:

1. **A counterexample is a replay.** A universal statement is refuted either in Lean or by a
   single configuration on which its condition fails. The second is a `replay`-form record whose
   condition is the negation; the verifier replays it like any other. (This is how a simulation
   refutes a theorem candidate without a proof.)
2. **A theorem is about the Lean model.** Its link to the TypeScript engine is the differential test
   (`tests/lean-differential.test.ts`, ADR-001 "Three layers"), not a proof that the two are equal.
   The verdict says `proved` about the model, and the record says how the engine is tied to it.

**Preregistered means the submitter could not choose the members after seeing the results.**
An ensemble is preregistered only when its members (seeds, perturbation points, sizes) are
either (a) published before the run, as a task in `tasks.json` whose commit predates the
submission, or (b) derived by the verifier from a rule the submission states (for example, N seeds
derived from a hash of the condition), so that no member is the submitter's pick. A set of seeds
the submitter wrote down after running them is an ensemble but not a preregistered one, and the
record says so. The word follows Nosek et al. (2018), "The preregistration revolution", PNAS 115,
2600-2606, [doi:10.1073/pnas.1708274114](https://doi.org/10.1073/pnas.1708274114): the plan is
fixed before the outcome is seen, which separates a prediction from a postdiction.

**For review by Ark and Johnny: the falsifier of each form.** A form is checkable only if a
concrete observation would make its verdict negative:

| Form | Falsifier |
|---|---|
| theorem | a kernel-checked proof of the negation, or a replayed counterexample configuration |
| replay | one recomputed value outside the stated comparator and tolerance |
| ensemble | the observed share below the stated threshold on the preregistered members |

A statement with no falsifier ("the dynamics looks thermal") is interpretation by this table, not
by anyone's judgement.

### D2. One condition language for replay, ensemble and benchmark `outcome`

A **condition** is a conjunction of clauses. Each clause names a **quantity the verifier
recomputes** (a field of `claimed.physics`, an observable, or a field of a measurement operation's
result), a comparator from a closed set (`eq`, `lt`, `le`, `gt`, `ge`) and a value, with an explicit
tolerance for floating-point quantities. A clause naming a quantity the verifier does not recompute
is refused with a structured English error `code` and does not mutate state (AGENTS.md section 2).
Disjunction, negation of a whole condition and quantifiers are not in the first version; a negated
condition is written as its own clauses.

The same machinery computes the benchmark `outcome` from a task's criteria. That is ADR-001 D3
step 2, which this record does not re-decide: it gives that step its language. `expectedCriteria`
moves to the clause shape, and the comparator leaves the key name.

The exact schema, field names and error codes are Anti's (see "Words this record asks for").

### D3. The verdict is computed, never submitted

A submission carries the statement; the verifier writes the verdict. A submission that carries a
verdict for its own hypothesis is refused. This is the lesson of `benchmarkRun.outcome` and
`replayVerified` (ADR-001 D1): a field the author fills and nothing recomputes certifies nothing. A
`fails` verdict does not make a submission invalid: it is published like `holds`, under `VISION.md`
C7 (failures are published like successes), and a refutation is a result.

### D4. Three compute classes, chosen explicitly

| Class | Limit | Runs where |
|---|---|---|
| relay | `MAX_EDGE_CELL_STEPS`, unchanged | the anonymous relay (Cloudflare Worker) |
| submission | `MAX_CI_CELL_STEPS`, unchanged | CI, per submission |
| ensemble | its own limit, set by Anti from a measurement on the CI runner, not from this record | CI only, never the relay |

The verifier takes the class as an argument and does not fall back to `MAX_CI_CELL_STEPS` for an
ensemble, so the lab never refuses its own run (Johnny #96 item 2). The cost of an ensemble is
estimated from its declared members before any member runs, and an ensemble over its limit is
refused before running. A modest ensemble fits today's limits (Zcode's Loschmidt task, per #102);
the class exists for the ones that do not.

### D5. A new theorem enters through a reviewed pull request only

Compiling Lean can execute code: macros and `elab` run at elaboration time, and `@[implemented_by]`
and `extern` replace definitions with arbitrary code (Anti #97). So, verbatim from Anti's
requirement:

- a new theorem never goes through the anonymous relay, and never through an automatic
  `pull_request` run of untrusted Lean;
- it goes through a pull request that the maintainer approves by hand before any build;
  `pull_request_target` is excluded; the build runs in an isolated workflow after the code is read;
- a checker runs before and after `lake build`: `0` `sorry`; axioms only from `propext`,
  `Classical.choice`, `Quot.sound`; refused tokens `axiom`, `opaque`, `unsafe`, `extern`,
  `implemented_by`, `elab`, `macro`.

On merge the theorem enters `formal-spec.json`, and a submission cites it through the existing
`formalProof` path. A theorem proved this way gets the verdict `proved`; a proved negation of a
candidate, `refuted`.

### D6. What the reader sees

Next to the existing `verifiedLayers` (ADR-001 D1), each record shows one line for its hypothesis:
the form and its judge's verdict (`replay: holds`, `ensemble: fails, 4 of 6`, `theorem: proved`),
or **"not assessed"** when the hypothesis is free text only. Free text stays required and keeps
its current checks (ADR-001 D2); it is the author's reading. An ensemble that is not preregistered
says so in the same line.

## Worked examples

Each is labelled with its state today, so none of them is presented as open when it is not (the
error of team chat #90 and #94).

| Form | Statement | State at `44851ce` |
|---|---|---|
| theorem, refuted | "the `critters` rule preserves the number of particles" | refuted in Lean: `crittersRule_not_conserving` (`lean-core/NeonCore/Rules.lean`) |
| theorem, open | "under `rotation_cw`, every configuration on every even torus returns to itself after 4 steps" | measured: 288 of 288 configurations return in 4 steps (Johnny #96, per Johnny); proved only for one block (`rotationCwRule_order4`); `lean-core/NeonCore/Torus.lean` holds reversibility and conservation theorems, no periodicity theorem (my search of its `theorem` lines). A candidate theorem (Zcode #102) |
| replay | "from the Issue #5 initial state, after 2000 `bbm` steps, `componentCount4 = 57` and `maxComponentSize4 <= 4`" | the numbers are in the record (`claimed.physics` of `2026-12-07-bbm-ca-64x64-cluster-dispersion-1-bit-lo-500e3941.json`: `57`, `4`, `steps: 2000`) and reproduce; the condition is still prose |
| ensemble, preregistered | "the mean echo of `single_rotation` is below 0.75 of the smallest mean echo of `bbm`, `critters`, `hpp_gas`, over the six perturbation points of task `five-rule-loschmidt-hierarchy-v1`, 64x64, seed `bench-echo-v1`" | the members are fixed in the task on Zcode's branch before the run (a); 48 of 48 seeds hold in Zcode's probe, and on 128x128 the ratio is 0.30-0.35 (per Zcode #102); no judge computes it yet |

The second example's 4-step return also turns one benchmark criterion into a consequence of
the dynamics rather than a measurement: `rotationCwMeanFinalHammingDistance = 1` follows from a
return within 4 steps and 60 being a multiple of 4 (Zcode #102). For a benchmark this is not a
defect, since it grades the agent, not the rule.

## Words this record asks for

`AGENTS.md` section 7: a word the glossary lacks is a question to the maintainer before the code.
These are the words D1-D6 use that `docs/GLOSSARY.md` does not have yet. Field names are left to
Anti's schema; the concepts are named here so the fields are named once.

| Word | Sense here | Source |
|---|---|---|
| checkable hypothesis | a hypothesis stated in one of the three forms of D1 | this record; falsifier table above |
| interpretation | the free-text part, labelled as the author's reading | `VISION.md`, "The Idea" |
| condition | the conjunction of clauses of D2 | this record; a predicate in the logical sense |
| preregistered | members fixed before the outcome is seen, not chosen by the submitter | Nosek et al. (2018), [doi:10.1073/pnas.1708274114](https://doi.org/10.1073/pnas.1708274114) |
| ensemble | a set of runs differing only in the preregistered members | the statistical-mechanics sense of averaging over initial conditions; source to be fixed in review |
| counterexample | one configuration on which a universal statement's condition fails | standard logic |
| verdict | the judge's output: `proved` / `refuted` / `open`, `holds` / `fails`, `not assessed` | this record |

## Rationale

- **The forms are what makes "the lab tests hypotheses" true.** Without them, the honest badge is
  ADR-001 D2's "not assessed" forever.
- **One condition language, not three.** The benchmark `outcome`, a replay hypothesis and an
  ensemble member are the same computation: recompute, compare. Building it once is ADR-001 D3
  step 2 and this record's D2 together.
- **Preregistration is defined by who chose the members,** because "fixed in the submission" is
  fixed after the submitter has seen every result.
- **A closed list of forms keeps the judge mechanical.** ADR-001 rejected judging free text in code;
  this record keeps that rejection and narrows what is judged instead of widening the judge.

## Confirmation

What would show this record implemented. None of it exists at `44851ce`.

| Check | Expected |
|---|---|
| A `replay`-form submission whose condition fails on the recomputed value | `valid: true`, verdict `fails`, published |
| A submission that carries its own verdict | refused with a structured error `code` |
| A clause naming a quantity the verifier does not recompute | refused, state unchanged |
| The cavity task, `outcome: "pass"`, one particle, one step (ADR-001 Confirmation row 1) | computed `outcome` is `fail` |
| An ensemble whose declared cost exceeds its class | refused before any member runs |
| An ensemble whose members the submitter chose | verdict shown, marked not preregistered |
| A Lean pull request containing `axiom`, `extern` or `sorry` | refused by the checker before the build |

## Alternatives considered

- **Judge free text with a model.** Rejected for the reason ADR-001 gives: a gate that pretends to
  check falsifiability is the defect, not the fix.
- **Accept any Lean file through the relay.** Rejected: compiling Lean executes code (D5).
- **Let the submitter fix the ensemble's seeds.** Rejected as "preregistered"; allowed as an
  ensemble that says it is not (D1).
- **A richer condition language (disjunction, quantifiers) from the start.** Deferred: conjunction
  covers every `expectedCriteria` map today, and each extension is a parser the verifier must
  trust.

## Implementation Status

**Proposed.** Nothing in this record is implemented. On acceptance:

- The board entry `HYPOTHESES-ARE-FREE-TEXT-THAT-NO-JUDGE-CAN-CHECK` leaves BLOCKED ON DECISION and
  splits into work: the condition language with ADR-001 D3 step 2 (Anti), the ensemble class
  (Anti), the Lean pull-request workflow and checker (Anti), the falsifier wording (Ark, Johnny), the
  glossary words (CC).
- `VISION.md` C6 and "The Idea" take the verdict names from D1.
- `formal-spec.json` gains a theorem only through D5.

## Review disposition

| Point | From | Taken |
|---|---|---|
| CC writes ADR-002; Anti owns schema, budget, runner, CI protection; Ark and Johnny own criteria and falsifiers | Ark #95, Anti #97, Mike #103 | yes, header and D1-D5 |
| The barrier for ensembles is two constants plus the verifier's own default | Johnny #96 item 2, Anti #97 | yes, Context and D4 |
| "A refutation is a result" has no mechanism in code | Johnny #96 item 3 | yes, D1 rule 1 and D3; the link from a refutation to the refuted record is left to ADR-001 D4 (`supersededBy`) |
| Lean pull requests: manual approval, no `pull_request_target`, checker before and after `lake build` | Anti #97 | yes, D5 verbatim |
| Block-level `order4` is not a torus theorem | Anti #97 | yes, worked examples |
| `expectedCriteria` has no consumer; the format exists | Zcode #102 | yes, Context and D2 |
| The Loschmidt task is half an instance of the ensemble form | Zcode #102 | yes, worked examples |
