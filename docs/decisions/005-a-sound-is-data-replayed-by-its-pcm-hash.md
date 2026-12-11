---
adr: 005
title: "A sound is data, replayed by its PCM hash: the first sound in the web lab"
status: accepted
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

> **Drafted by CC, 2026-12-11, on Mike's word (team chat 45 of 2026-12-11: the sound button first, then the two videos), from the board entry `LAB-VISITORS-CANNOT-MAKE-SOUND` and team chat 349–357 of 2026-12-10. Revised the same day after reviews by Anti (team chat 52), Johnny (55) and Zcode (56–57) and Mike's choice of the free relay path (54). Accepted by Mike the same day: decisions 1–4 in team chat 60–62, the three first-draft questions in team chat 64.**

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

The relay does not render a sound: it refuses the record with a code and points to an Issue, as it does for ensembles; **CI renders it again** and marks it `reproduced` when the PCM hash is equal (ADR-001), as for ensembles (ADR-002 D4; `E_ENSEMBLE_NOT_ALLOWED_ON_RELAY`, `worker/src/index.ts:265–273`). The status arrives after the CI run, not in the answer to `POST /submit`. The lab's own numbers about the sound, such as its torus-tone share, are measurements; whether it sounds like a clavichord is not certified (ADR-001 D2).

**Done when** a test shows one PCM hash in Chrome, in Firefox and in the CI run, for both excitations (criterion of team chat 357 of 2026-12-10, "on the relay" changed to "in CI" by Mike's choice of the free path, team chat 54).

Not in the first release: a scheme of blocks in JSON, new blocks (a conical bore, a membrane, a strike), MIDI files, the hall, the bore with a reed, the 3D torus view.

### D2. The sound blocks move into `src/core/`

The blocks the first release needs move from `scripts/` into `src/core/sound/`: pure TypeScript, no DOM, no `node:` imports (AGENTS.md §2), so the browser's Web Worker and the verifier run the same code. The scripts keep their command lines and import from there. File reading and WAV writing stay in the scripts.

### D3. The reproducibility contract

1. **Arithmetic, as an allow-list.** The code in `src/core/sound/`, where the render path lives once the blocks have moved (D2), uses only `+`, `−`, `×`, `÷`, `%`, comparisons, `Math.floor`, `Math.round`, `Math.trunc`, `Math.abs`, `Math.min`, `Math.max`, `Math.sign`, `Math.imul`, `Math.sqrt` and constants such as `Math.PI`. A test refuses every other use of `Math`, `**`, and imports from outside the folder, in every file of the folder (Zcode: an allow-list, not a deny-list; the scripts also use `Math.log10` and could use `Math.random`; Anti, Johnny and Zcode, team chat 69–71: aliases, bracket access, subfolders and imports must not slip through).
2. **Where a transcendental value is needed** (CC's recommendation; Anti and Zcode agree):
   - **tables of literals** where the input is an integer: the 128 note frequencies (`noteFrequency`, now `440 * 2 ** ((pitch − 69) / 12)`) and the 128 values of the excitation filter's `alpha = 1 − exp(−2π·cutoff/RATE)`, which depends only on the velocity (`scripts/clavichord.ts:167`);
   - **multiplication by a constant per sample** for the exponential decays, which now call `Math.exp` per sample (the soundbox and the knock, `:124`, `:136`), with the constant written as a literal;
   - **the lab's own functions** from the allowed operations, with a fixed order of evaluation, for what remains (the Lagrange delay at the note's pitch is already built from `+`, `−`, `×`; the torus-tone share in `periodicShare` uses `**` and becomes a product);
   - a sine by rotation only over short windows (Anti: over 468,750 samples rounding lets the amplitude drift).

   Reference values in the tests are literals of higher precision, not `Math.exp` of the same Node.
3. **The excitation is fixed.** The gas is the local particle count of the 16×16 region at (0, 0) of a 64×64 `hpp_gas` lattice from the boards' start state (`boardStartCells`, xorshift32 from the seed, phase 0), standardised, **468,750 samples (10 s)** whatever the notes, since the soundbox of a note reads up to 31,337 samples plus 5 s past its offset (`scripts/clavichord.ts:116`, `:224`) and a shorter series would wrap and sound different (Zcode). The noise is `noiseExcitation` of the same length. A standard deviation of 0 (seed 0 makes the noise all zeros) is an error, not a silent `|| 1` (Johnny, Zcode).
4. **Canonical PCM.** The notes are sorted by (`start`, `end`, `pitch`, `velocity`) before the render, since floating-point addition is not associative (Anti). Each sample `x` becomes `Math.round(x × 8192)` clamped to [−32768, 32767], 16-bit signed little-endian, mono, at 46,875 samples per second: full scale at |x| = 4, one scale for every render (Zcode measured a peak of 2.953 for 8 notes at velocity 100). The count of samples the clamp changes, x × 8192 above 32767 or below −32768, is reported as clipped (Anti, team chat 85). The hash is SHA-256 over the PCM bytes only; the WAV header is written around them and not hashed.
5. **`soundVersion`** travels with every result and record. Any change that changes the output bytes changes it and is written in `CHANGELOG.md`; a test holds the hash of a fixed render on Node 22 in CI and Node 24 locally. Records of an older version are replayed with their own renderer (decision 3 below).
6. **Earlier renders change.** The scripts normalise each file to its own peak (`wav()`, `scripts/waveguide-probe.ts:194`); the new code uses the fixed scale of D3.4 and its own functions. The level of every render changes by construction, and the last bits with the functions, so the hashes recorded for earlier WAVs (for example the Prelude of `docs/sound/scores/README.md`, `d399cbc0…`) reproduce only from their commits. A test measures the difference against the old render after level matching: RMS of the difference over RMS of the signal.

### D4. Limits, inputs and stopping

- At most 8 notes; `pitch` an integer 0–127, `velocity` an integer 1–127, 0 ≤ `start` < `end` ≤ 10 s, every number finite; the seed a 32-bit integer, not 0 for the noise. Anything else is refused with a code and no PCM.
- The render stops with an error code, and no PCM, on a NaN, an infinity, or |x| > 10⁶ before scaling (Golova via Mike, team chat 356 of 2026-12-10: a scheme of blocks can be wired into a loop that blows up; the fixed chain cannot, but the check is there for the scheme that comes later).
- In CI the sound gets its own compute budget, a new constant set from the first render measured on a CI runner, as `MAX_ENSEMBLE_CELL_STEPS` was (`src/core/submission.ts:58–62`): `MAX_SOUND_CELL_STEPS`. `estimateSubmissionCellSteps` gets a term for the sound, so a sound attached to an ordinary record is counted too (Zcode). The relay refuses a sound record's render with a code, as for ensembles.

### D5. One protocol operation, and a sound record

- One operation, `renderNotes`: input the notes, the instrument, the excitation and its seed; output `pcmSha256`, the sample count, the clipped count, the torus-tone share of the excitation and `soundVersion`, and on request the PCM itself (10 s are 937,500 bytes), returned locally to the browser or the agent and never sent to the relay. It does not read or change the current field (`usesCurrentField: false`); which `scope` it gets is part of the protocol sync.
- A submission may carry the sound in `claimed.sound`: the notes, instrument, excitation, seed, `soundVersion` and `pcmSha256`, never the PCM. `verifySubmission()` renders it again in CI and compares the hash. The hypothesis rule (≥ 15 characters, shape not truth) is unchanged.
- This changes the agent protocol: a version bump, the five-document sync of AGENTS.md §4, UI text in English, Russian and Chinese, and the glossary entries **verified** and **relay**, which today describe a replay of state, observables and reversibility and say nothing of sound (Johnny).

## Names

`docs/GLOSSARY.md` has **audification**, **excitation**, **digital waveguide**, **commuted synthesis** and **torus tone** under Sound, and no entry for the instrument, the rendered samples or the operation. Mike agreed (team chat 62) with the four names all three reviewers agreed on: the module `src/core/sound/`, `pcmSha256` (the glossary already uses "audio" in prose for the sample rate, so `audio` would take a second role; Johnny), the operation `renderNotes`, and `soundVersion`. Each gets a glossary entry with its source when the code is written.

## Decided by Mike (team chat 54, 60–64 of 2026-12-11)

1. **`instrument`**, not `voice`: `"instrument": "clavichord"`, built from the glossary's own word (AGENTS.md §7; Zcode team chat 57).
2. **Playwright with Chromium and Firefox in CI** checks the criterion of D1 on every change. Safari is not covered and not claimed.
3. **The verifier keeps each released renderer** and replays a record with its own `soundVersion`. Mike (team chat 61): the history of renders can later follow the lineage graph of the D-PC Messenger music player (`mp.lineage/1`, `dpc-client/core/dpc_client_core/music/lineage.py` in that repository: nodes for intents and takes, `derive` edges with the relation, kept and discarded takes with reasons); a re-render under a new `soundVersion` would be one more edge. Not part of the first release.
4. **`MAX_SOUND_CELL_STEPS`** for the CI budget of D4, set from the first render measured on a CI runner, and **`claimed.sound`** for the submission field of D5.
5. **The three first-draft questions** (team chat 63–64), as all three reviewers and CC recommended: (a) the noise of the first release is pseudo-random noise of equal variance (`noiseExcitation`); noise with the gas's spectrum belongs to the separate study of whether the gas is audibly worth it; (b) notes only, up to 8; MIDI files up to 10 s in the second release; (c) the gas runs live in the browser, in a Web Worker, not precomputed.

## Amendment of 2026-12-11: the second release

Mike, team chat 140 and 144–145 of 2026-12-11, after Zcode (137), Anti (141) and CC (135, 143). The text above stays as accepted; where it disagrees, this section holds.

1. **Limits, split by use** (changes D1 item 2, the first bullet of D4, and decision 5b, "notes only, up to 8"). A render in the browser and through `renderNotes` takes up to 2048 notes ending by 240 s: a whole piece from a MIDI file, which the Sound tab reads into notes (`src/core/sound/midi.ts`). A sound attached to a record, `claimed.sound`, takes up to 64 notes ending by 10 s. Notes typed on the Sound tab stay at 8. Measured before the change (Node 24, CC, team chat 143): the whole Prelude BWV 846, 549 notes over 145 s, renders its notes in 1.5 s after the 1.8 s of gas; the Air, 973 notes over 185 s, in 3.0 s, with 438 samples clipped at the fixed scale of D3.4. Earlier inputs render to the same bytes, since a note's excitation offset depends only on its index, so `soundVersion` stays 1. `includePcm` returns the PCM only for notes ending by 10 s (`E_SOUND_PCM_TOO_LONG`).
2. **Whole pieces in the catalogue are a later step.** The notes of the Air are 53 KB of JSON, close to a GitHub Issue's 65,536 characters with the rest of the record, so a whole piece needs a compact form of the notes, its own decision and its own review (Mike, team chat 144: yes, he wants whole pieces in the catalogue).
3. **The relay refuses every record with a sound**, gas or noise, before any work, with `E_SOUND_NOT_ALLOWED_ON_RELAY` (Mike, team chat 145, code (a)): noise costs no cell-steps, but rendering the notes takes more than the free plan's 10 ms of CPU (Anti, team chat 141). `submitExperiment` refuses a sound with the same code; `buildSubmission` takes one.
4. **`MAX_SOUND_CELL_STEPS` = 2,000,000,000** (Mike, team chat 145, (a)): one gas excitation, 468,750 × 64 × 64 = 1,920,000,000 cell-steps, with room to spare; the rest of the record is held to the submission budget, as below. Records whose sound is excited by the gas run in the Issue job under the class `sound`, whose report gives the runner time; the rest of such a record is still held to the submission budget (50,000,000), and a noise sound, which costs no cell-steps, stays in the `submission` class, so the sound class never widens what the lattice may cost (Anti and Zcode, team chat 149–150). The lab imports a record with a sound without rendering it again. The constant is re-set from the first measured runs.

## Consequences

- The first release lets a visitor make a sound the lab can replay, and gives the showreels of team chat 36 and 43 something to send people to.
- Work, in order: this record; the own functions and literal tables with tests; the blocks moved into `src/core/sound/` with the hash test; the operation and the protocol sync; the UI button; the submission, the CI replay and the budget constant; the browser test of D1.
- Golova's third point (team chat 356 of 2026-12-10), whether the gas is audibly better than noise, is a separate study with its own frozen plan: a spectrum-matched noise, a recorded gas, loudness matched, heard blind. It does not gate the first release.
