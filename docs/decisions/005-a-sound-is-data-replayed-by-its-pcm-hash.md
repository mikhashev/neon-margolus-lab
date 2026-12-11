---
adr: 005
title: "A sound is data, replayed by its PCM hash: the first sound in the web lab"
status: proposed
date: 2026-12-11
axis: access, measurement
deciders: [Mike]
consulted: [CC, Zcode, Anti, Johnny, Golova via Mike]
informed: [Ark]
depends_on: [001, 002, 004]
related: []
supersedes: []
session: "Neon Margolus Lab group chat, 2026-12-11"
---

# ADR-005: A sound is data, replayed by its PCM hash

> **Drafted by CC, 2026-12-11, on Mike's word (team chat 45 of 2026-12-11: the sound button first, then the two videos), from the board entry `LAB-VISITORS-CANNOT-MAKE-SOUND` and team chat 349–357 of 2026-12-10. Revised the same day after reviews by Anti (team chat 52), Johnny (55) and Zcode (56–57) and Mike's choice of the free relay path (54). Proposed: nothing here is built until Mike accepts it. Items marked _(to decide)_ are questions for Mike (AGENTS.md §7).**

## Context and Problem Statement

The lab's sound models live in `scripts/` and run in Node on the lab's PC: the gas excitation, the Karplus–Strong string, the bore with a reed, the clavichord after Välimäki, Laurson and Erkut (2003), the hall (`scripts/waveguide-probe.ts`, `clavichord.ts`, `waveguide-render.ts`, `reverb.ts`, `midi.ts`). Nothing under `src/` makes sound, and none of the operations in `public/agent-protocol.json` mentions it. A visitor or an agent cannot play a note through the lab, and a sound cannot become a catalogue record.

Cell rules already go the whole way without a developer, because a rule is data, a 16-entry table, that the lab can replay. A sound can do the same if everything that makes it is data, and if the render gives the same bytes in every browser and in the verifier. Today it would not: the sound code calls `Math.sin`, `cos`, `exp`, `log`, `atan2`, `log10` and `**`, and ECMA-262 leaves such functions to the implementation.

**Observed, ECMA-262 draft of 2026-11-24 ([tc39.es/ecma262](https://tc39.es/ecma262/)):** §4.2: "Some mathematical operations, such as Math.exp, are implementation-approximated", where "An implementation-approximated facility is one that defers its definition to an external source"; §6.1.6.1.3, `Number::exponentiate` (the `**` operator): "Return an implementation-approximated Number value"; §6.1.6.1.4, .5 and .7: multiplication, division and addition are performed "according to the rules of IEEE 754-2019 binary double-precision arithmetic". Per Zcode (team chat 56, read in the multipage draft; not reread by CC): the `Math.sqrt` entry of §21.3.2 defines it exactly, "Return 𝔽(the square root of ℝ(n))", with 𝔽 corresponding "exactly to the behaviour of the IEEE 754-2019 roundTiesToEven mode"; the note to §21.3.2 lists 23 functions as "not precisely specified", from `acos` to `tanh`, with `random`, and `sqrt` is not among them; §6.1.6.1.6 defines `%` exactly; and "Finite-precision multiplication is commutative, but not always associative".

**Measured (Node 24, one core, 2026-12-11; Zcode repeated it, 1.83–1.95 s):** 10 s of the 64×64 gas count, 468,750 steps of the whole lattice (1.92·10⁹ cell-steps), take 1.84 s; the clavichord renders 8 notes (8.9 s of audio) from it in 0.05 s.

**The relay cannot render it (Anti, Johnny, Zcode).** 1.92·10⁹ cell-steps are 76.8 times the relay's `MAX_EDGE_CELL_STEPS` (25·10⁶), 38.4 times the CI's `MAX_CI_CELL_STEPS` (50·10⁶) and 7.68 times `MAX_ENSEMBLE_CELL_STEPS` (250·10⁶) (`src/core/submission.ts:55–61`); the Cloudflare Workers free plan allows 10 ms of CPU per request (Johnny, from the Cloudflare limits page). The CLI that CI runs, `scripts/verify-submissions.ts`, has the same two budgets.

## Decisions

### D1. The first release: one fixed instrument, a few notes, and a replay in CI

Mike, team chat 9 of 2026-12-11 (criterion (a) of team chat 357 of 2026-12-10), team chat 45, and team chat 54 (the free path). In the browser and through the agent protocol, a person or an agent:

1. takes the clavichord voice of `scripts/clavichord.ts`, with its chain fixed (no scheme editor);
2. gives up to 8 notes, each with the fields `pitch`, `velocity`, `start` and `end` of `MidiNote` (`scripts/midi.ts`; `track` and `channel` are not used);
3. picks the excitation: the gas, or pseudo-random noise of the same variance (`noiseExcitation`), with a seed;
4. listens, and may submit the notes, the choices and a hypothesis.

The relay checks the record's form and accepts it; **CI renders it again** and marks it `reproduced` when the PCM hash is equal (ADR-001), as for ensembles (ADR-002 D4; `E_ENSEMBLE_NOT_ALLOWED_ON_RELAY`, `worker/src/index.ts:265–273`). The status arrives after the CI run, not in the answer to `POST /submit`. The lab's own numbers about the sound, such as its torus-tone share, are measurements; whether it sounds like a clavichord is not certified (ADR-001 D2).

**Done when** a test shows one PCM hash in Chrome, in Firefox and in the CI run, for both excitations (criterion of team chat 357 of 2026-12-10, "on the relay" changed to "in CI" by Mike's choice of the free path, team chat 54).

Not in the first release: a scheme of blocks in JSON, new blocks (a conical bore, a membrane, a strike), MIDI files, the hall, the bore with a reed, the 3D torus view.

### D2. The sound blocks move into `src/core/`

The blocks the first release needs move from `scripts/` into `src/core/sound/`: pure TypeScript, no DOM, no `node:` imports (AGENTS.md §2), so the browser's Web Worker and the verifier run the same code. The scripts keep their command lines and import from there. File reading and WAV writing stay in the scripts.

### D3. The reproducibility contract

1. **Arithmetic, as an allow-list.** The render path uses only `+`, `−`, `×`, `÷`, `%`, comparisons, `Math.floor`, `Math.round`, `Math.trunc`, `Math.abs`, `Math.min`, `Math.max`, `Math.sign`, `Math.imul`, `Math.sqrt` and constants such as `Math.PI`. A test refuses every other `Math.*` and `**` in the module's source (Zcode: an allow-list, not a deny-list; the code also uses `Math.log10` and could use `Math.random`).
2. **Where a transcendental value is needed** (CC's recommendation; Anti and Zcode agree):
   - **tables of literals** where the input is an integer: the 128 note frequencies (`noteFrequency`, now `440 * 2 ** ((pitch − 69) / 12)`) and the 128 values of the excitation filter's `alpha = 1 − exp(−2π·cutoff/RATE)`, which depends only on the velocity (`scripts/clavichord.ts:167`);
   - **multiplication by a constant per sample** for the exponential decays, which now call `Math.exp` per sample (the soundbox and the knock, `:124`, `:136`), with the constant written as a literal;
   - **the lab's own functions** from the allowed operations, with a fixed order of evaluation, for what remains (the Lagrange delay at the note's pitch is already built from `+`, `−`, `×`; the torus-tone share in `periodicShare` uses `**` and becomes a product);
   - a sine by rotation only over short windows (Anti: over 468,750 samples rounding lets the amplitude drift).

   Reference values in the tests are literals of higher precision, not `Math.exp` of the same Node.
3. **The excitation is fixed.** The gas is the local particle count of the 16×16 region at (0, 0) of a 64×64 `hpp_gas` lattice from the boards' start state (`boardStartCells`, xorshift32 from the seed, phase 0), standardised, **468,750 samples (10 s)** whatever the notes, since the soundbox of a note reads up to 31,337 samples plus 5 s past its offset (`scripts/clavichord.ts:116`, `:224`) and a shorter series would wrap and sound different (Zcode). The noise is `noiseExcitation` of the same length. A standard deviation of 0 (seed 0 makes the noise all zeros) is an error, not a silent `|| 1` (Johnny, Zcode).
4. **Canonical PCM.** The notes are sorted by (`start`, `end`, `pitch`, `velocity`) before the render, since floating-point addition is not associative (Anti). Each sample `x` becomes `Math.round(x × 8192)` clamped to [−32768, 32767], 16-bit signed little-endian, mono, at 46,875 samples per second: full scale at |x| = 4, one scale for every render (Zcode measured a peak of 2.953 for 8 notes at velocity 100). The count of samples with |x × 8192| > 32767 is reported as clipped. The hash is SHA-256 over the PCM bytes only; the WAV header is written around them and not hashed.
5. **`soundVersion`** travels with every result and record. Any change that changes the output bytes changes it and is written in `CHANGELOG.md`; a test holds the hash of a fixed render on Node 22 in CI and Node 24 locally. What happens to records of an older version is _(to decide)_ below.
6. **Earlier renders change.** The scripts normalise each file to its own peak (`wav()`, `scripts/waveguide-probe.ts:194`); the new code uses the fixed scale of D3.4 and its own functions. The level of every render changes by construction, and the last bits with the functions, so the hashes recorded for earlier WAVs (for example the Prelude of `docs/sound/scores/README.md`, `d399cbc0…`) reproduce only from their commits. A test measures the difference against the old render after level matching: RMS of the difference over RMS of the signal.

### D4. Limits, inputs and stopping

- At most 8 notes; `pitch` an integer 0–127, `velocity` an integer 1–127, 0 ≤ `start` < `end` ≤ 10 s, every number finite; the seed a 32-bit integer, not 0 for the noise. Anything else is refused with a code and no PCM.
- The render stops with an error code, and no PCM, on a NaN, an infinity, or |x| > 10⁶ before scaling (Golova via Mike, team chat 356 of 2026-12-10: a scheme of blocks can be wired into a loop that blows up; the fixed chain cannot, but the check is there for the scheme that comes later).
- In CI the sound gets its own compute budget, a new constant set from the first render measured on a CI runner, as `MAX_ENSEMBLE_CELL_STEPS` was (`src/core/submission.ts:58–62`) _(constant name to decide)_. `estimateSubmissionCellSteps` gets a term for the sound, so a sound attached to an ordinary record is counted too (Zcode). The relay refuses a sound record's render with a code, as for ensembles.

### D5. One protocol operation, and a sound record

- One operation, `renderNotes`: input the notes, the instrument, the excitation and its seed; output `pcmSha256`, the sample count, the clipped count, the torus-tone share of the excitation and `soundVersion`, and on request the PCM itself (10 s are 937,500 bytes), returned locally to the browser or the agent and never sent to the relay. It does not read or change the current field (`usesCurrentField: false`); which `scope` it gets is part of the protocol sync.
- A submission may carry the sound _(field name to decide)_: the notes, instrument, excitation, seed, `soundVersion` and `pcmSha256`, never the PCM. `verifySubmission()` renders it again in CI and compares the hash. The hypothesis rule (≥ 15 characters, shape not truth) is unchanged.
- This changes the agent protocol: a version bump, the five-document sync of AGENTS.md §4, UI text in English, Russian and Chinese, and the glossary entries **verified** and **relay**, which today describe a replay of state, observables and reversibility and say nothing of sound (Johnny).

## Names

`docs/GLOSSARY.md` has **audification**, **excitation**, **digital waveguide**, **commuted synthesis** and **torus tone** under Sound, and no entry for the instrument, the rendered samples or the operation. All three reviewers agree with CC on four names: the module `src/core/sound/`, `pcmSha256` (the glossary already uses "audio" in prose for the sample rate, so `audio` would take a second role; Johnny), the operation `renderNotes`, and `soundVersion`. Each gets a glossary entry with its source when the code is written.

## To decide (Mike)

1. **`voice` or `instrument`** for the instrument field. `"instrument": "clavichord"`: the glossary's prose already says "instrument" (`docs/GLOSSARY.md:410`, `:422`, "not a model of the instrument's air or string"), and AGENTS.md §7 builds names from the glossary's words (Zcode). `"voice": "clavichord"`: shorter and already in the code (`stringVoice`, `reedVoice`), and it promises less than a real instrument (Johnny, Anti). CC now recommends **`instrument`**, by the §7 rule; if `voice`, it gets a glossary entry with a source.
2. **The browsers of D1.** (a) Playwright with Chromium and Firefox in CI, a new dev dependency and a CI job; the criterion is then checked on every change. (b) A manual check before the release, written down; nothing new to maintain, but it is checked once. Safari is not covered either way and not claimed. CC recommends **(a)**. There is no browser test in the repository today (Zcode).
3. **Records of an older `soundVersion`.** (a) The verifier keeps each released renderer and replays a record with its own version. Every record stays checkable; old code is kept. (b) A version bump marks older records "reproduced at commit X" through `corrections[]` (ADR-001 D4) and the verifier replays only the current version. Less code; old records are checked only from their commit. CC recommends **(a)** while the number of versions is small.
4. **The name of the CI budget constant** of D4, for example `MAX_SOUND_CELL_STEPS`, and the submission field of D5, for example `claimed.sound`.

5. **Three questions from the first draft**, where all three reviewers agreed with CC: the noise of the first release is pseudo-random noise of equal variance, not noise with the gas's spectrum; no MIDI files in the first release; the gas runs live in the browser, in a Web Worker, not precomputed. Mike settled the relay (team chat 54: the free path), not these yet.

## Consequences

- The first release lets a visitor make a sound the lab can replay, and gives the showreels of team chat 36 and 43 something to send people to.
- Work, in order: this record; the own functions and literal tables with tests; the blocks moved into `src/core/sound/` with the hash test; the operation and the protocol sync; the UI button; the submission, the CI replay and the budget constant; the browser test of D1.
- Golova's third point (team chat 356 of 2026-12-10), whether the gas is audibly better than noise, is a separate study with its own frozen plan: a spectrum-matched noise, a recorded gas, loudness matched, heard blind. It does not gate the first release.
