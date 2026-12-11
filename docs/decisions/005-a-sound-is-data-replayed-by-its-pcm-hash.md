---
adr: 005
title: "A sound is data, replayed by its PCM hash: the first sound in the web lab"
status: proposed
date: 2026-12-11
axis: access, measurement
deciders: [Mike]
consulted: [CC, Zcode, Golova via Mike]
informed: [Anti, Johnny, Ark]
depends_on: [001, 004]
related: []
supersedes: []
session: "Neon Margolus Lab group chat, 2026-12-11"
---

# ADR-005: A sound is data, replayed by its PCM hash

> **Drafted by CC, 2026-12-11, on Mike's word (team chat 45 of 2026-12-11: the sound button first, then the two videos), from the board entry `LAB-VISITORS-CANNOT-MAKE-SOUND` and team chat 349–357 of 2026-12-10. Proposed: nothing here is built until Mike accepts it. The names marked _(name to decide)_ are questions for Mike, not choices (AGENTS.md §7).**

## Context and Problem Statement

The lab's sound models live in `scripts/` and run in Node on the lab's PC: the gas excitation, the Karplus–Strong string, the bore with a reed, the clavichord after Välimäki, Laurson and Erkut (2003), the hall (`scripts/waveguide-probe.ts`, `clavichord.ts`, `waveguide-render.ts`, `reverb.ts`, `midi.ts`). Nothing under `src/` makes sound, and none of the operations in `public/agent-protocol.json` mentions it. A visitor or an agent cannot play a note through the lab, and a sound cannot become a catalogue record.

Cell rules already go the whole way without a developer, because a rule is data, a 16-entry table, that the relay can replay. A sound can do the same if everything that makes it is data, and if the render gives the same bytes in every browser and on the relay. Today it would not: the sound code calls `Math.sin`, `cos`, `exp`, `log`, `atan2` and `**`, and ECMA-262 leaves such functions to the implementation.

**Observed, ECMA-262 draft of 2026-11-24 ([tc39.es/ecma262](https://tc39.es/ecma262/)):** §4.2: "Some mathematical operations, such as Math.exp, are implementation-approximated", where "An implementation-approximated facility is one that defers its definition to an external source"; §6.1.6.1.3, `Number::exponentiate` (the `**` operator): "Return an implementation-approximated Number value"; §6.1.6.1.4, .5 and .7: multiplication, division and addition are performed "according to the rules of IEEE 754-2019 binary double-precision arithmetic". The wording for `Math.sin`, `cos`, `log`, `atan2`, `hypot` and `sqrt` has not been read yet.

**Measured (Node 24, one core, 2026-12-11):** 10 s of the 64×64 gas count, 468,750 steps, take 1.84 s; the clavichord renders 8 notes (8.9 s of audio) from it in 0.05 s.

## Decisions

### D1. The first release: one fixed instrument, a few notes, and a replay

Mike, team chat 9 of 2026-12-11 (criterion (a) of team chat 357 of 2026-12-10), and team chat 45. In the browser and through the agent protocol, a person or an agent:

1. takes the clavichord voice of `scripts/clavichord.ts`, with its chain fixed (no scheme editor);
2. gives up to 8 notes, each a MIDI pitch, a start, a length and a velocity (the fields of `MidiNote` in `scripts/midi.ts`);
3. picks the excitation: the 64×64 HPP-GAS count from a seed, or pseudo-random noise of the same variance (`noiseExcitation`);
4. listens, and may submit the notes, the choices and a hypothesis.

The relay renders the same input again; when the PCM hash is equal, the record is `reproduced` (ADR-001). The lab's own numbers about the sound, such as its torus-tone share, are measurements; whether it sounds like a clavichord is not certified (ADR-001 D2).

**Done when** a test shows one PCM hash in Chrome, in Firefox and on the relay, for both excitations.

Not in the first release: a scheme of blocks in JSON, new blocks (a conical bore, a membrane, a strike), MIDI files, the hall, the bore with a reed, the 3D torus view (its own entry if Mike wants it tracked).

### D2. The sound blocks move into `src/core/`

The blocks the first release needs move from `scripts/` into a module under `src/core/` _(name to decide, see below)_: pure TypeScript, no DOM, no `node:` imports (AGENTS.md §2), so the browser's Web Worker and the relay (`worker/src/index.ts`, which already imports `src/core/submission.ts`) run the same code. The scripts keep their command lines and import from there. File reading and WAV writing stay in the scripts.

### D3. The reproducibility contract

1. **Arithmetic.** The render path uses only `+`, `−`, `×`, `÷` and comparisons on Numbers, and the exact operations `Math.floor`, `Math.round`, `Math.abs`, `Math.min`, `Math.max` and integer arithmetic. No `Math.sin`, `cos`, `tan`, `exp`, `log`, `pow`, `atan2`, `hypot`, `tanh`, `sqrt`, and no `**`, until the spec's wording for each has been read; a test refuses them in the module's source.
2. **Where the module needs a transcendental function**, the options are:
   - **(a)** the lab's own functions, built from those operations with a fixed order of evaluation (range reduction, then a fixed polynomial). Pro: every place is covered, the same bytes everywhere. Con: work, and tests against a reference to a stated error;
   - **(b)** recurrences and constants: a sine oscillator as a rotation by a fixed angle (only `+` and `×` per sample), filter coefficients computed once and written into the code as literals. Pro: less code. Con: covers the oscillators and fixed filters, not a coefficient that depends on the note;
   - **CC recommends (a) with (b) where it fits**: (b) for the vibrato and the fixed filters, (a) for what depends on the note (the loop filter's coefficients, the Lagrange delay at the note's pitch).
3. **Canonical PCM.** 16-bit signed little-endian mono at 46,875 samples per second (the boards' rate), with one fixed scale for every render, not normalised to each file's peak; samples beyond full scale are clipped and their number reported. The hash is SHA-256 over the PCM bytes only; the WAV header is written around them and is not hashed.
4. **A version of the sound code** _(name to decide)_ travels with every result and record. Any change that changes the output bytes changes the version and is written in `CHANGELOG.md`; a test holds the hash of a fixed render, on Node 22 in CI and Node 24 locally, and the browser test of D1 holds it in Chrome and Firefox.
5. **Existing renders change.** Replacing the library functions changes the bytes of every render, so the hashes recorded for earlier WAVs (for example the Prelude of `docs/sound/scores/README.md`, `d399cbc0…`) no longer reproduce from the new code; they still reproduce from the commits that made them. The sound should not change audibly; a test measures the difference against the old render.

### D4. Limits and stopping

At most 8 notes and 10 s of audio per render; the gas lattice fixed at 64×64. A render stops with an error code, and no PCM, on a NaN, an infinity, or a sample beyond a stated bound before clipping (Golova via Mike, team chat 356 of 2026-12-10: allowed blocks can still be wired into a loop that blows up; the fixed chain of the first release cannot, but the check is there for the scheme that comes later).

### D5. One protocol operation, and a sound record

- One operation _(name to decide)_: input the notes, the voice, the excitation and its seed; output the PCM hash, the sample count, the clipped count, the torus-tone share of the excitation, the version of D3.4, and on request the PCM itself (10 s is 937,500 bytes). It does not read or change the current field (`usesCurrentField: false`); which of the protocol's five `scope` values fits, or whether it needs a sixth, is part of the protocol sync (AGENTS.md §4).
- A submission may carry the sound _(field name to decide)_: the notes, voice, excitation, seed, version and PCM hash; `verifySubmission()` and the relay render it again and compare the hash. The hypothesis rule (≥ 15 characters, shape not truth) is unchanged.
- This changes the agent protocol: a version bump, and the five-document sync of AGENTS.md §4, and UI text in English, Russian and Chinese.

## Names to decide (AGENTS.md §7)

`docs/GLOSSARY.md` has **audification**, **excitation**, **digital waveguide**, **commuted synthesis** and **torus tone** under Sound. It has no word for the instrument a note is played on, for the rendered samples, or for the operation. CC's candidates, each with an example; Mike decides:

| what | candidates | example | for | against |
|---|---|---|---|---|
| the module | (1) `src/core/sound/` (2) `src/core/waveguide/` | `src/core/sound/clavichord.ts` | (1) the glossary's own section heading | (2) names one technique, and the excitation and the hall are not waveguides |
| the instrument field | (1) `voice` (2) `instrument` | `"voice": "clavichord"` | (1) the scripts already say "string voice", "reed voice" (`scripts/waveguide-render.ts`) | (2) is what a visitor would say, but claims more than a model built from a paper |
| the samples | (1) `pcm` (2) `audio` | `"pcmSha256": "…"` | (1) the format the WAV header names with format code 1, which `audificationWav` writes (`// PCM`) | (2) vaguer, and says nothing about the format that is hashed |
| the operation | (1) `renderNotes` (2) `playNotes` | `{"op": "renderNotes", "notes": [{"pitch": 60, "start": 0, "end": 0.5, "velocity": 100}], "voice": "clavichord", "excitation": "gas", "seed": 1}` | (1) says what the lab does (it computes; the browser plays) | (2) an agent does not hear anything |
| the code version | (1) `soundVersion` (2) `dspVersion` | `"soundVersion": "1"` | (1) matches the module name | (2) the literature's word for the processing, but a new word here |

CC recommends the first candidate in every row. The glossary entries are written with the code, after Mike's answer, with their sources.

## Consequences

- The first release lets a visitor make a sound the relay can replay, and gives the showreels of team chat 36 and 43 something to send people to.
- Work, in order: the contract and the names (this record); the own functions with tests; the blocks moved into `src/core/` with the hash test; the operation and the protocol sync; the UI button; the submission and the relay; the browser test of D1.
- Golova's third point (team chat 356 of 2026-12-10), whether the gas is audibly better than noise, is a separate study with its own frozen plan: a spectrum-matched noise, a recorded gas, loudness matched, heard blind. It does not gate the first release.

## Open questions

- Is the noise of D1 pseudo-random noise of equal variance (exists) or noise with the gas's spectrum (Golova; needs a Fourier transform with the own functions of D3)?
- Should the first release also take a short MIDI file (up to 10 s) besides the 8 notes?
- Does the gas run live in the browser (1.84 s on one core for 10 s at 64×64, measured in Node) or come precomputed as data (no simulation in the browser, but then the sound does not come from the lattice the visitor sees)?
