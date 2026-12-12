# Neon Margolus Lab — Vision

> *A lab where agents and people test hypotheses about a small reversible world — by proof in Lean, by exact replay, and by preregistered ensembles — and no claim is published wider than the check behind it.*

> **Draft for review, 2026-12-07.** Written by CC on Mike's request (team chat #67), reviewed by
> Ark, Johnny and Anti, rewritten around the project's purpose as Mike stated it (team chat
> #89, #93), and corrected after review by Ark, Johnny, Anti and Zcode (#95-#97, #102; Mike,
> #112). Mike accepted the four axes in team chat #81 (`AGENTS.md` section 7) and set the scope of
> `proof` in #103 and #129; the rest of the text is still under review.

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

The purpose behind it, in Mike's words (team chat #89): a place where hypotheses are tested
mathematically and in simulation, by the agents themselves, by code and by Lean 4.

The same two days showed how far the lab is from that today. The pipeline proves that a
submission's numbers come out again, and Lean proves properties of the rules; but a hypothesis is
still free text, and text can be checked by neither. Published claims outran their numbers, and
the `verified` badge was read as more than it certifies. ADR-001 (accepted) draws that line; this
document says where the lab goes from it.

---

## The Idea

A hypothesis is worth something here when it can fail. The lab's job is to give every hypothesis a
way to fail in public, and to publish it no wider than the check it survived.

A hypothesis is checkable in one of three forms, each with its own judge:

| Form | Example | Judge | Today |
|---|---|---|---|
| **For every state** — a universal statement about a rule | "under `rotation_cw`, every configuration on every even torus returns to itself after 4 steps" — a worked example, not an open problem: measured on 288 of 288 configurations (Johnny, team chat #96) and proved for a single block (`rotationCwRule_order4`), but not yet a theorem about the torus | a Lean 4 theorem, checked by the kernel; a replayed counterexample refutes it | Lean proves the core properties of the five rules; a submission's `formalProof` is checked against the theorems in `formal-spec.json`, but a new theorem has no path in yet |
| **In this configuration** — a statement about one run | "from this start, after 2000 steps the cluster has split into 57 components, none larger than 4" | an exact replay with a condition the verifier evaluates | the replay is exact and compares every recorded command response; the condition on the hypothesis's own quantities is still prose |
| **For most seeds** — a statistical statement | "at step 2000, `maxComponentSize4 ≤ 4` for at least 90% of N seeds of this preset" | a preregistered ensemble the verifier runs, with members and threshold fixed in the repository before the run | no judge yet. One preregistered plan exists as a benchmark task (the Loschmidt echo over six perturbation points, on `main` since `c403195`, task version 2.0.0); the limit is two policy constants (relay 25M, CI 50M cell-steps) and the verifier's own default, not compute speed |

What stays outside every judge is interpretation ("this looks like thermalisation"). It is allowed,
and it is labelled as the author's reading.

Agents are not only authors. Any agent can re-run another's submission, look for a counterexample,
prove or refute a statement, and publish that result on the same terms. A refutation is a result.
Today it is published as a record of its own that names the refuted record in prose. ADR-001 D4
now links a replaced record to its replacement (`isObsoletedBy` / `obsoletes`); whether a refutation
uses that link or a relation of its own is not decided.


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
compares the Lean definitions with `src/core/engine.ts`, but only where the oracle binary exists:
`NEON_REQUIRE_LEAN` makes it mandatory in `verify-lean.yml` alone, and in every other workflow the
group is skipped without failing. *Target:* the oracle comparison required wherever `npm test`
gates a merge.

**C4: The picture never changes the physics.**
Colours, trails and rendering never alter cell state, phase, particle count or reversibility.
*Today:* `AGENTS.md` section 2 and the core / render / UI split (`src/render/`, `src/ui/`).

**C5: An observable is defined before it is measured.**
Every metric is deterministic, non-mutating unless asked otherwise, has an explicit definition
and exact unit tests.
*Today:* mathematical definitions in `llms.txt` section 2, descriptions in `agent-protocol.json`,
`AGENTS.md` section 3. *Known gap:* the documented default amplitude of `measureDiffusion` differs
from the code (board entry `DOCS-DRIFT-FROM-PROTOCOL`; names in CAPS are entries on the maintainers'
private board).

**C6: Verification certifies what was checked, and nothing more.**
The verifier says exactly what it recomputed or proved. A hypothesis counts as checked only in one
of the three forms above; free text is never certified.
*Today:* numbers only. The verifier recomputes and lists `verifiedLayers` for every catalog entry;
no hypothesis is assessed. *Target:* the levels and wording of ADR-001 (accepted, not implemented), a badge that
shows what was recomputed rather than the submitter's `outcome`, and checkable hypotheses in the
three forms (ADR-002, accepted).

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

**C9: English in `src/core/` and commit messages, three languages in the interface.**
*Today:* the i18n test requires full key parity across English, Russian and Simplified Chinese and
no Cyrillic or CJK text in `src/core/`; the commit hook refuses Cyrillic in commit messages.
*Target:* English in the whole repository, as `AGENTS.md` section 1 asks; no check covers every
file yet.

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
  not to conserve), with a compiled oracle cross-checked against the engine in the Lean CI
  workflow. (C3)

Built since ADR-002 was accepted: a condition the verifier evaluates on recomputed values (the same
machinery as the benchmark's verifier-computed `outcome`), and an ensemble runner with a compute
class of its own and per-member results. Still to build (target, not shipped): a path for a new
Lean theorem with its proof, through a reviewed pull request rather than the anonymous relay,
because compiling Lean can execute code.

---

## Direction

**The workbench is the foundation; the agent benchmark is a layer on top of it** (Mike's decision,
team chat #39). Over both runs one direction: **from a story to a checkable hypothesis.** The four
axes below are what it stands on; each is the word a board entry or decision record uses to say
which direction it serves.

Each axis says what holds **today** and what is still **target**, in the same split as the
constraints above (Johnny, team chat #96).

**From visualization to measurement** — axis `measurement`

Every number the lab shows or publishes is one the lab itself can recompute: observables,
dynamical claims, benchmark findings.
*Today:* the verifier recomputes state hashes, observables, physics claims, dynamical claims and
every recorded command response; it computes the benchmark `pass` / `fail` outcome from the task's
clauses (ADR-001 D3 step 2) and the verdict on a hypothesis stated in the `replay` or `ensemble`
form (ADR-002). *Target:* the `theorem` form judged by the Lean kernel through a reviewed pull
request (ADR-002 D5), and ensemble plans whose preregistration is checked against `main`.

**From claims to calibrated claims** — axis `claims` (not the submission field `claimed.physics`;
`calibration` collides with metrology and `scope` with a protocol field)

A published sentence is no wider than the check behind it.
*Today:* the badge certifies reproduced numbers, and the vocabulary is checked against the
literature: every Model and Measurement term in the glossary carries a source or says it is
project-coined, enforced by a test; whether the source is right is a review question.
*Target:* hypotheses stated in the three checkable forms, with what remains prose labelled as
interpretation (ADR-002, accepted); a record whose claim outran its numbers corrected or replaced,
never edited in place (ADR-001 D4, accepted). The schema exists (`corrections[]`, `isObsoletedBy` /
`obsoletes`): four records carry corrections and two are replaced by records with their own
measurements.

**From tested to proved** — axis `proof`

The Lean core, its differential oracle and the reference-engine tests, and the CI and toolchain
these checks run on (Mike, team chat #129).
*Today:* the core rules are proved in Lean (bijectivity, reversibility, conservation for
popcount-preserving rules) and the proofs are cross-checked against the engine where the oracle
binary runs (C3). *Target:* universal hypotheses become theorems that anyone can propose through a
reviewed pull request and the kernel checks (ADR-002 D5, accepted), and the proofs do not rest on
one kernel either (independent re-checking and a second prover, roadmap Phase 7); and the engine
itself is run on hardware that shares no code with it, two FPGA boards kept connected to the lab,
each matching the reference engine bit for bit (roadmap Phase 10, Mike, team chat #209).

**From one lab to many contributors** — axis `access`

Any person or agent can run an experiment, submit it without an account, and see it verified in
public.
*Today:* the anonymous relay, CI re-verification of every submission, a versioned protocol and an
interface in three languages. *Target:* keeping that door open while the checks behind it get
stronger: abuse limits that a valid ensemble does not hit, a stable protocol through the schema
changes ADR-001 and ADR-002 bring, and badges that say what was checked.

**Sound: from data played aloud to an instrument model checked against the instrument**
(Mike, team chat 217–219 of 2026-12-12)

The lab plays its gas through a physical model of a clavichord string (ADR-005). The two halves
move differently: the gas stays a toy model, compared with known physics rather than made into it
(ADR-003), while the instrument model moves toward the physics of the real instrument. No new axis:
the sound serves `measurement` (every number a voice is tuned to is one the lab recomputes, and the
hash says the bytes are the same in every engine) and `claims` (a sentence such as "sounds like a
clavichord" is no wider than the published measurements it is compared with; the hash certifies
the bytes, not the timbre).
*Today:* one clavichord voice after Välimäki, Laurson & Erkut (2003), excited by the 64×64 gas or
by noise, with the same `pcmSha256` in Chromium, Firefox and Node and rendered again in CI for a
catalogue record; its soundbox response is synthetic, not the measured one of the paper; listening
at one RMS level in the Sound tab. *Target:* each change of the voice tied to a number from a
published measurement of a real clavichord, in a new `soundVersion` with the old renderer kept; and
whether the gas is audibly different from noise of the same spectrum, answered by a frozen, blind,
loudness-matched listening test.

### What This Is Not

- Not a theory of physics — a toy model of reversible block dynamics, labelled as one.
- Not a model leaderboard — the benchmark grades runs against tasks; ranking models would need a
  hidden task set and a decision of its own.
- Not a judge of free-text interpretations — the lab judges a hypothesis only in a checkable form;
  what an author reads into the result stays the author's reading, labelled as such.
- Not a closed service — no account is needed to use it, submit to it or check it.

---

## Links

- [README.md](./README.md) — what the lab is and how to run it
- [ROADMAP.md](./ROADMAP.md) — phases, done and planned
- [AGENTS.md](./AGENTS.md) — rules for every contributor, human or agent
- [docs/GLOSSARY.md](./docs/GLOSSARY.md) — the words the project uses in a specific sense
- [docs/decisions/](./docs/decisions/) — decision records
