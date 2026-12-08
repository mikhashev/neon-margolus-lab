---
adr: 001
title: "The verified badge certifies reproduction, not the truth of the claim"
status: accepted
date: 2026-12-07
axis: claims, measurement
deciders: [Mike]
consulted: [Ark, Johnny, Anti, Zcode, CC]
informed: []
depends_on: []
related: []
supersedes: []
session: "Neon Margolus Lab group chat, 2026-12-07"
---

# ADR-001: What the `verified` badge certifies

> **Drafted by Ark, 2026-12-07, revised after review the same day; corrected by CC on Mike's
> request (chat #68): the D2 locale count and one review-disposition row.** Mike said in chat
> #34/#39 that Ark writes ADR-001 and everyone reviews it. **Accepted by Mike, team chat #128,
> 2026-12-07**, on the text at `59a47ea`.
>
> **Pinned to `b39ba2e` on `main`** (`git status -sb` = `## main...origin/main [ahead 3]`, one
> untracked file `docs/decisions/`). The first draft of this record pinned line numbers; Johnny
> (#49) showed they drift, so every address below is a **symbol anchor** plus the command that finds
> it. Nothing in the "Confirmation" table was run by me: my session ran `findstr`, one
> `python -B -m unittest discover -s tools/git-hooks` (10 tests OK) and two PowerShell reads.
> `npm test` and `npm run build` are not mine.

## Anchors used in this record

| Anchor | Command | What it returns at `b39ba2e` |
|---|---|---|
| `classifySubmissionVerification` | `findstr /n "function classifySubmissionVerification" src\core\submission.ts` | the function that builds the tier, `:690` |
| `verificationTier` assignment | same file, `:716-717` | `sub.benchmarkRun ? 'benchmark-replayed' : …` |
| `isPlaceholderHypothesis` | `findstr /n "export function isPlaceholderHypothesis" src\core\submission.ts` | `:257` |
| `replayVerified` guard | `findstr /n "replayVerified" src\core\submission.ts` | `:681-684` guard, `:1341` stamp, `:2299` index |
| UI badge | `findstr /n "bench PASS" src\ui\AppController.ts` | `:1533-1542` |
| `verifiedLayers` consumers | `findstr /s /n "verifiedLayers" *.ts *.json` | `submission.ts` (`:373`, `:692-724`, `:2250`, `:2277`), `scripts\verify-submissions.ts:267`, tests; **zero in `src\ui\`** |
| `expectedCriteria` readers | `findstr /s /n "expectedCriteria" *.ts *.json *.md` (excluding `node_modules`, `dist`) | `public\benchmarks\tasks.json:246, :308, :350, :392, :432`; one mention in `public\agent-protocol.json:135`; one in `docs\GLOSSARY.md:195`; **none in `src\`, `scripts\`, `worker\`, `tests\`** |

## Three layers, three different guarantees

Added on Mike's request (team chat #88), because `verified` is easily read as "proved in Lean".

1. **The formal core (Lean 4)** proves properties of the *rules*, for every state and every even
   torus: rule bijectivity, step reversibility, and particle conservation for popcount-preserving
   rules (Critters is proved not to conserve). It is a guarantee about the simulator, not about any
   submission. The link between the Lean definitions and the TypeScript engine is a differential
   test (`tests/lean-differential.test.ts`), not a proof that the two are equal.
2. **Verification**, the layer this record names, replays a submission on the engine in
   `src/core/` and checks that its numbers come out again: state hash, observables, reversibility
   over the stated steps, physics claims, the command log. Example: Issue #5 replays 2000 steps
   to the same hash and 57 components, and 2000 steps back with 0 mismatches. The reversibility
   part is also guaranteed by layer 1; the rest is recomputation.
3. **The hypothesis** is the author's sentence. Today no layer assesses it: "the cluster dispersed
   into near-white noise" is neither a theorem nor a recomputed number. The optional `formalProof`
   field points at a theorem about the rules, not at the hypothesis. Making a hypothesis checkable
   (stated as a predicate over recomputed quantities, or as a Lean theorem) is a separate decision,
   raised in team chat #89.

## Context and Problem Statement

The catalogue badge is one word, `verified`, and the pipeline is right about what it does: it
re-runs the submitted commands from the submitted initial state and checks that the final state
hash, the step count, the phase and the live-cell count agree (`submission.ts`, the four checks
after `benchmarkRun command replay`: `replayedHash`, `stepCount`, `nextPhase`, `liveCells`,
`:2134-2149`).

What the word asks a reader to believe is wider. In the same week the project shipped submissions
in which the numbers were exact and the claim outran them:

| Record | Numbers (verified) | Claim (not verified) |
|---|---|---|
| Issue #5, Hope (`index.json`, `bbm-ca-64x64-cluster-dispersion-…-500e3941`) | `stateHash fnv1a64:500e3941337e6017`, `blockEntropyBits 0.437252`, `parsevalMeanS 0.985352`, 2000-step reversibility with 0 mismatches | the Parseval value as evidence of dispersion; the echo number `113`, which is **not in `claimed.physics`** and was reproduced by hand by Anti (chat #11), not by the pipeline (Zcode #47) |
| `…loschmidt-echo-five-rule-hierarchy-critt-975dd778.json`, hypothesis line | the published run's own hashes and observables | a strict ordering `rotation_cw < single_rotation < bbm < critters ~= hpp_gas` |

Three further cases sit on the board as `PUBLISHED-HYPOTHESES-OUTRUN-THEIR-DATA`: a collision that
never happens, a one-step fluctuation described as a trend, and a "2000 reverse steps" hypothesis
whose artefact records `reversibilityCheckSteps: 100` (per Zcode, chat #16 item 3).

The gate that produces this is the one that matters most. `benchmarkRun.outcome` is written by the
submitter, and nothing reads the task's answers: `expectedCriteria` has **no reader** in `src/`,
`scripts/`, `worker/` or `tests/` (my findstr above), and the UI badge takes `entry.benchmarkSummary
.outcome` (`AppController.ts:1533-1542`), which is the submitter's own field copied into the index.
So `bench PASS` reaches the screen on the submitter's word.

The same shape appears once more in the same field of a submission: `formalProof` passed on format
alone (`theorem: "Fake.NeverVerified_1"` was acceptable) while `runPassport` is labelled
`provenance: "self-reported"`. One field says who asserted it, the other does not. Anti closed that
half in `aa2173f` with `evaluateFormalProofStatus`; the general form of the asymmetry is what this
record decides.

## Decision

**Four statements, in this order. The first is a vocabulary, the second a limit, the third an order
of work, the fourth how a published record is corrected.**

### D1. Three levels, and each says who computed the number

The level names the reader meets in the UI, in `llms.txt` and in a closure line. `scored` is a
**target state**, not a thing that exists today: the field that would carry it is named, the code
that computes it is not written.

| Level | Field value today | What the verifier recomputes today | After D3 step 2 | What a reader may take from it |
|---|---|---|---|---|
| **reproduced** | `legacy-1.5`, `physics-snapshot` | state hash, observables, reversibility | unchanged | the numbers reproduce; nothing about the claim |
| **graded** | `physics-dynamical` | the dynamical claims (`tracking`, `modeDiffusion`, `loschmidtEcho`) | unchanged | those quantities are the lab's own measurement; the submitted hypothesis still unassessed |
| **scored** *(target, not shipped)* | `benchmark-replayed` | command replay **and** the task's required findings, with `outcome` computed here | the run satisfied the task, under the criteria named in the record | the run met the task; the hypothesis still unassessed |

Two constraints that came out of review and are part of the decision, not commentary:

1. **No existing record may be shown as `scored`.** The tier is set by the presence of a field
   (`verificationTier` assignment, `:716-717`) and nothing recomputes `outcome`. Both published
   benchmark runs are therefore `reproduced + command replay` in fact. Showing them as `scored`
   would be the same defect this record is about, one level up. (CC #44 item 1; confirmed by
   Zcode #47 and by Johnny #49, whose `git grep expectedCriteria -- src scripts worker tests`
   returned 0 hits.)
2. **The level is a function of the submission's content, not of the author's label.** An author who
   drops a dynamical claim drops the level (Johnny #49 measured this: a hierarchy record without
   `loschmidtEcho` classifies as `physics-snapshot`, `valid: true`). The level may go down when the
   author withholds data; it cannot go up on assertion, because the dynamical numbers are tied to a
   recomputation. The vocabulary says so explicitly, so a reader does not read `graded` as a
   certificate the submitter granted itself.

**Naming.** `graded-pass` / `graded-fail` (Anti, chat #26) are renamed, because pass/fail is the
**outcome**, a value inside the level, and naming a level after one of its own outcomes collides
with the `pass` / `fail` / `error` / `timeout` values `benchmarkRun.outcome` already carries. Anti
(#48) accepted the rename on that ground.

**Field names stay.** `verificationTier` and its four values are what `index.json`, the CI report,
the UI and the tests read. Renaming them is a later decision, not this one.

**`replayVerified` is the one field that answers "who computed it", and its legal domain is `{true}`.**
`validateBenchmarkRun` refuses `false` (`:681-684`, "Field `benchmarkRun.replayVerified` cannot be
false"), `buildSubmissionFromEngine` stamps `true` (`:1341`) and the index defaults it to `true`
(`:2299`). A field whose only permitted answer is the affirmative answer cannot carry provenance,
and it is the field the protocol uses for exactly this question. Decision: it becomes **verifier-
derived and required**, not submitter-written. Until that change lands, this record does not cite it
as evidence that a run was replayed by the verifier; the evidence is `verifiedLayers`.

**The reader-visible line is `verifiedLayers`, which already exists.** The index carries
`verifiedLayers` for every entry (9 of 9, my findstr) and `classifySubmissionVerification` builds it
(`state-hash, observables, reversibility, physics-snapshot, structure-factor-bins, component-
tracking, mode-diffusion, loschmidt-echo, command-replay`). The UI does not read it: zero matches in
`src\ui\` (Johnny #49 item 6). So the cheapest honest delivery of D1 is to print the layer list that
the verifier already produces, not to invent a field.

### D2. A fourth line: a free-text hypothesis is assessed by nobody

**Today:** for all three levels, the verifier checks the shape of `hypothesis` (present,
non-placeholder, >= 15 characters, `isPlaceholderHypothesis`) and reproduces its numbers. **No
level judges whether the claim holds.** The words beside the badge and in `llms.txt` say exactly
that: *the numbers reproduce; the hypothesis is not assessed.*

**Target (Mike, team chat #89, #93; `VISION.md`, "The Idea"):** the lab exists to test
hypotheses. A hypothesis stated in a checkable form, as a Lean theorem about a rule, as a predicate
on an exact replay, or as a preregistered ensemble, is assessed by that form's judge, and the badge
says which. Free text and interpretation stay unassessed. The forms, their schema and their limits
are a separate record (ADR-002, to be written); until it is accepted, the "today" line above is
what the badge says.

This also settles the places that say the pipeline "enforces a falsifiable hypothesis". What is
enforced is that the claim is stated and is not a template: length >= 15 plus one regex. `a`
repeated 15 times passes (Zcode #47 re-ran it on `011ae51`: passes with `requireHypothesis: true`).
Johnny (#49 item 5) ran it in the other direction as well: the application's own template sentence
"Reproducible 64x64 Margolus trajectory observation at step 2000." is **rejected** by the regex, so
part of the "non-placeholder" work is already done by code, and D2 is a renaming of the promise, not
the addition of a gate.

The honest word is **non-placeholder**, and the documents take it. Scope of the change, counted by
`findstr /s /n /i "falsifiable"` over the whole tree (excluding `node_modules`, `dist`):

| Where | Lines | Treatment |
|---|---|---|
| Code and user-facing strings | `src\agent\AgentProtocol.ts:799, :809`; `src\core\submission.ts:1158, :1961`; `src\i18n\translations.ts:183` (en), `:434` (ru, "проверяемую гипотезу"), `:685` (zh, "可证伪的科学假设") | reworded in all three locales (AGENTS.md section 1 parity). Protocol texts also mean a `§4` sync of `public\agent-protocol.json` |
| Public documents | `AGENTS.md:18`; `README.md:107`; `ROADMAP.md:59`; `CONTRIBUTING.md:21, :23, :32`; `public\llms.txt:195` | reworded; `llms.txt:195` is what external agents read |
| History | `CHANGELOG.md:26` | **not rewritten**: it records what a released version claimed at the time |
| Build artefact | `dist\llms.txt:195` | regenerated with the source |

The count above was taken with an English search term, so it found the English string only. The
same promise sits in the Russian and Chinese blocks of `translations.ts` in their own words
(`:434`, `:685`; CC, chat #66), so the rewording edits all three locales. A search for a promise in
a localised file has to search each language, not the English word.

### D3. The order of work: reproduce, then grade, then score, and holdout only after that

1. **The replay compares the recorded responses.** Zcode (#16 item 1) showed that 98 corrupted
   numbers inside `response` still passed. This is **done in code** at `aa2173f` (`compareRecordedResponse`),
   confirmed twice (Johnny #49 ran it with `npx tsx`; Zcode #53 reproduced the count), and then
   regressed for honest logs: `getState` and `help` were refused (`aa2173f`), fixed at `cee1fa1`
   with `REPLAY_SUBSET_OPS`. It closes as `DONE - AWAITING OBSERVATION` until the live relay runs
   the same code and a log containing `getState` from the real page passes it.
2. **`outcome` is computed from the recomputed values**, and the task's answers are read. This is
   the step that makes `scored` a shipped level rather than a named one.
3. **Only then does a holdout mean anything.** Zcode made this point in chat #27 and Mike chose
   **option A** in chat #39: the workbench is the foundation, the benchmark a layer on top. Under A
   a hidden set is needed only if the benchmark compares models, so step 3 is conditional, not
   scheduled. `tasks.json` may keep publishing its answers as a demo, and a holdout becomes an ADR
   of its own when someone wants a ranking.

### D4. A published record is corrected, not edited in place

The criterion for which of the two paths a record takes is **whether fixing the claim needs
measurements the record does not contain** (Zcode #47), not "own numbers versus the world" as the
first draft had it.

**Names (Mike, team chat #201).** The first wording of this decision said `errata` and
`supersededBy`. The schema takes the words of the metadata standards instead: a **correction**
(Crossref Crossmark update type `correction`) and the DataCite relation types `Obsoletes` /
`IsObsoletedBy` for a replacement. The paragraphs below use the new names; the decision itself is
unchanged.

- **Correction**, when the corrected statement follows from data the record already holds. The record is
  re-published with the corrected wording plus an entry in `corrections[]` naming the old text, the
  reason and the date. Hashes are untouched, so the re-run still passes.
  Zcode (#47) measured on copies of all nine catalogue entries: an added field leaves the
  record `valid: true`, and a rewritten `hypothesis` or `title` likewise, with the `id` unchanged.
  Identity is `id` (date + slug of the title + 8 characters of `stateHash`), and the slug is built
  only at creation, so the slug in the `id` stays stale and the correction has to be visible next to
  the title.
- **A replacement record**, when the corrected statement needs measurements of its own. It goes
  through the ordinary pipeline carrying `obsoletes` (the old `id`), and the old record gets
  `isObsoletedBy` (`{ id, date, reason }`) pointing at the new one. Two records of the same experiment are allowed to disagree once the
  disagreement is on the record.

Assignments for the six records that need it:

| Record | Path | Why |
|---|---|---|
| Issue #5, Parseval as evidence of dispersion | correction | the corrected statement follows from the record's own fields; the dispersion evidence is `fundamentalKx1/Ky1`, already there |
| `…90-degree-rotation-collision-order-4-…` | correction | the wrong claim sits in the title; the record's own data show no collision |
| `…single-particle-period-scales-with-torus-…` | correction | the hypothesis says 2000 reverse steps, the artefact records `reversibilityCheckSteps: 100`; both are in the record |
| `…diffusion-caging-…` | correction | the FHP sentence is a literary claim, the measurement is fine |
| `…conservative-cluster-entropy-decreases-…` | **replacement** | the corrected claim needs a series the record does not carry (see below) |
| `…loschmidt-echo-five-rule-hierarchy-…` | **replacement** | the corrected ordering needs new measurements, which Zcode has (#27, #47) |

**The class Johnny found, made explicit (#49 item 3).** My own read of the entropy record confirms
it: `claimed.physics` is **empty** (0 keys), `claimed.blockEntropyBits = 0.384703` is the only
recorded number, and there is no `series`/`trace`/`hist` array anywhere in the JSON (PowerShell
`ConvertFrom-Json`, `ConvertTo-Json -Depth 8`, regex over the whole object: `False`). The corrected
number `0.413568` lives only in the prose hypothesis and in `index.json`. So a correction on that record
would be a wording fix about a number the artefact does not hold, and no verifier could ever say
that the new text corresponds to the data. Rule: **a correction is available only where the artefact
carries the number it corrects**; otherwise the record is replaced, or the series is added first.

**Two limits that come with `corrections`.** It is a schema change, so it cannot land quietly: the field
needs validation, an entry in `agent-protocol.json`, a line in `llms.txt` (`§4`) and a word in the
glossary (`§7`), with at least `date`, `reason`, the old text and, when it points at a replacement,
the replacement's `id` (Zcode #47 item 3). And `isObsoletedBy` has to be visible in `index.json` and
in the UI, or the reader keeps seeing the old line with the old badge (CC #44 item 5).

## Rationale

- **The badge is read by outsiders.** `llms.txt` is the text external agents fetch, and they read
  `verified` as a result. The fix that survives contact with them is a name plus a sentence, not a
  code change.
- **A level is cheaper than a caveat.** Three named levels and one sentence about the hypothesis
  answer "what does this certify" once, in the vocabulary, instead of per record.
- **Names come before code here on purpose.** `scored` is not implemented. Anti's P0 work and Zcode's
  science work land first; the vocabulary is fixed now so that their fields are named once and not
  renamed twice.
- **D4 has to be a decision, not a habit.** Whether a record may be edited in place is exactly the
  question a future agent re-litigates when it wants to fix a sentence.

## Confirmation

Each row is checkable. Rows 2 and 3 are **already closed by code**, which the first draft did not
know; rows 1 and 4 are the ones that still stand as "before" measurements.

| Check | Status at `b39ba2e` |
|---|---|
| A submission with `outcome: "pass"` on the cavity task, one particle, one step | still `valid: true` (per Zcode, chat #14 item 1). After D3 step 2 it must be refused. This is the load-bearing one |
| Corrupted numbers inside `response` | **closed**: `aa2173f` refuses them, 98 numbers reproduced independently (Johnny #49, Zcode #53). Open sub-case: honest `getState`/`help` logs were refused there and fixed at `cee1fa1`, awaiting the live relay |
| `formalProof` with `theorem: Fake.NeverVerified_1` and `specHash: aaaa…` | **closed**: `evaluateFormalProofStatus` labels it `unverified-attestation` unless `specHash`, `leanVersion`, the theorem name against `formal-spec.json` and `axiomsVerified` all match (CC #54) |
| A hypothesis of 15 identical characters | passes today, which is what D2 says out loud. Zcode re-ran it on `011ae51` with `requireHypothesis: true` |
| The application's own template sentence as a hypothesis | rejected by the regex (Johnny #49), so "non-placeholder" is partly implemented already |

## Alternatives considered

- **Remove the benchmark** (Johnny, chat #24 item 1: two goals in one repo, and `verified` means two
  different things). Rejected by Mike's option A, kept here as the reason the holdout is conditional
  rather than scheduled, and as the reason D1 separates "the numbers reproduce" from "the run met
  the task".
- **Rename `verificationTier` to the three levels.** Rejected for now: the field is read by
  `index.json`, the CI report, the UI and the tests. The vocabulary can move first.
- **Judge the hypothesis mechanically.** D2 says why: falsifiability is not checkable in code, so a
  gate that pretends to check it is the defect, not the fix.
- **Keep `graded-pass` / `graded-fail` as the level names.** Rejected for the collision with
  `benchmarkRun.outcome` values (D1).

## Implementation Status

**Accepted (team chat #128).** Nothing in this record is implemented yet. What follows, from the
board:

- `VERIFIED-BADGE-READS-AS-HYPOTHESIS-CONFIRMED` (Ark, in progress) is this record.
- `AGENTS.md` section 6 already carries the sentence that a verification badge certifies that the
  numbers reproduce, not that the hypothesis holds, and points at the first decision record.
  `docs/GLOSSARY.md`, term `verified` (`:168-171`), holds `Pending ADR-001` with the proposed levels
  and takes the three names from D1 once this is accepted.
- `PUBLISHED-HYPOTHESES-OUTRUN-THEIR-DATA` (Zcode, P2) takes its split from the D4 table above.
- `BENCHMARK-TASKS-PUBLISH-THEIR-ANSWERS` (blocked on decision) becomes a decision of its own only
  if a ranking is wanted, per D3.
- `UI-BADGE-IGNORES-VERIFIED-LAYERS` (CC #54, from Johnny #49 item 6) is the cheapest delivery of
  D1 and needs no new field.

## Review disposition

| Point | From | Taken |
|---|---|---|
| `scored` describes what does not exist; two columns, reserved until `outcome` is computed | CC #44 item 1, Zcode #47, Johnny #49 item 1 | yes, D1 table and constraint 1 |
| The level is a function of content, not of the author's label | Johnny #49 item 2 | yes, D1 constraint 2 |
| `replayVerified` has a legal domain of one value | Johnny #49 item 4 | yes, D1 |
| Show `verifiedLayers` instead of inventing a field | Johnny #49 item 6 | yes, D1 |
| 98, not nine, corrupted numbers | CC #44 item 2, Zcode #47 | yes, D3 step 1 |
| "chat #14, science 6" is the security block's last point | CC #44 item 3, Zcode #47 | yes, the citation is dropped: D2 now rests on Zcode's re-run (#47) |
| The `falsifiable` sites outnumber the two error strings | CC #44 item 4, Anti #48 | yes, D2 table, including the ru and zh strings (CC #66) |
| `errata` is a schema change and needs `supersededBy` visible | CC #44 item 5, Zcode #47 item 3 | yes, D4 |
| The criterion is "does the fix need new measurements" | Zcode #47 item 1 | yes, D4, replacing "own numbers versus the world" |
| Errata where the corrected number is not in the artefact | Johnny #49 item 3 | yes, D4, with my own read of the entropy record |
| Identity is wider than `stateHash` and `claimed.physics`; `reproduction` counts | Johnny #49 item 3 | yes, D4 errata limits |
| Line numbers drift after a commit | Johnny #49 | yes, anchors table at the top of this record |
| Echo `113` is "not verified by CI", not "not verified" | Zcode #47, Johnny #49 | yes, Context table |
| Addresses `:156`, `:252-257`, `:1961`, `AppController:1535-1541` | Zcode #47 | yes, replaced by symbol anchors |
| Start the chain at ADR-001, not at VISION | Johnny #24 item 1, Anti #26, Zcode #27 | yes, this record is first; VISION after |
| Three levels plus "the hypothesis is assessed by nobody" | Anti #26, Zcode #27 | yes, D1 and D2 |

**Not checked by me:** the CI logs, `verify-submissions.ts` in full, `engine.ts`, `lean-core`, the
bodies of the tests, the UI as seen by a person, and the physics of the `90-degree rotation` record
(taken per Zcode). The live relay and the live site were not opened in this session.
