---
adr: 004
title: "The engine on independent hardware: RTL in hardware/, checked bit for bit against referenceEngine"
status: accepted
date: 2026-12-10
axis: proof, measurement
deciders: [Mike]
consulted: [CC]
informed: [Anti, Johnny, Zcode, Ark]
depends_on: [003]
related: []
supersedes: []
session: "Neon Margolus Lab group chat, 2026-12-08 to 2026-12-10"
---

# ADR-004: The engine on independent hardware

> **Drafted by CC, 2026-12-10, on Mike's word (team chat `#80`), from his decisions in `#205`, `#209`, `#273`, `#74` and `#78`. Accepted by Mike the same day (team chat 133), after D2–D6 had run on both boards.**

## Context and Problem Statement

Every number in the catalogue is computed by the TypeScript engine (`src/core/engine.ts`) on one PC. Two checks exist today: unit tests compare the optimized engine with `src/core/referenceEngine.ts`, and CI compares it with an oracle compiled from the Lean core (`tests/lean-differential.test.ts`). Both run on the same machine class, and the Lean oracle is written by the same team from the same rule tables.

The lab has two Sipeed Tang Nano 20K boards (Gowin GW2AR-18) connected to its PC (Mike, `#205`, `#209`). A Margolus engine written in RTL shares no code with the TypeScript engine; run on an FPGA it is a third implementation on different hardware, and it can search and run far longer than the browser engine (ROADMAP Phase 10). Mike asked whether this gives more for verification than a second prover (`#74`); CC answered that it does for now (`#75`), and Mike chose who runs the boards and where the RTL lives (`#78`) and gave the word to start (`#80`).

## Decisions

### D1. The goal is both sound and a check of the engine

Mike, `#273`. The sound half is gated on listening (ROADMAP Phase 10 item 1). The engine half is the subject of the rest of this record.

### D2. CC runs the boards from the lab's PC

Mike, `#78` (option 1a of CC `#77`). CC builds the bitstream, loads it into the board's SRAM, which a reset clears, and reads results from the board's serial port. Writing the bitstream to the board's flash, and changing a USB driver on the PC, happen only on Mike's word. Mike connects the boards and resets them when they hang.

### D3. The RTL lives in this repository under `hardware/`

Mike, `#78` (option 2a of CC `#77`). `src/core/` stays pure TypeScript (`AGENTS.md` §2); nothing under `src/` imports from `hardware/`. Test vectors are generated from `src/core/referenceEngine.ts` at test time, never committed by hand, so the RTL and the engine cannot drift apart silently.

### D4. The criterion is bit-for-bit agreement with `referenceEngine`, first in simulation

An RTL engine is accepted when it matches `src/core/referenceEngine.ts` cell for cell on multi-step trajectories on both partition phases, across the torus wrap, forward and then backward to the initial state (`AGENTS.md` §3). This is checked in simulation before any board run: Icarus Verilog and Verilator from the same testbench, both required in CI. On a board the same runs are compared by the state hash of `computeStateHash` (`src/core/submission.ts`), sent over the serial port. The design is clocked, so a difference between the two boards is a defect or a hardware fault, not physics.

### D5. Honest labels

A hardware result certifies that the board reproduces the engine; it does not certify any hypothesis (`ADR-001`). The sound is a sonification of a toy lattice gas, not a model of an instrument (ROADMAP Phase 10).

### D6. Open-source toolchain, outside the repository

OSS CAD Suite (Yosys, nextpnr-himbaechel with Apicula's Gowin database, `gowin_pack`, openFPGALoader, Icarus Verilog, Verilator), installed outside the clone. CI installs Verilator from the runner's package manager.

## Consequences

- Size, measured (nextpnr, 2026-12-10): the fully parallel one-step-per-clock engine fits the GW2AR-18 at 32×32 (8,724 of 20,736 LUT4, 4,468 of 15,552 flip-flops, 54 MHz against the 27 MHz clock) but not at 64×64 (about 134% of LUT4, 107% of flip-flops). A 64×64 or larger torus needs an engine that keeps the lattice in block RAM and updates it by a scan over its row pairs, one scan per step (the CAM-8 "updating scan", Margolus, manuscript of 1993, arXiv:comp-gas/9509001; `docs/GLOSSARY.md`, **scan**).
- First board runs (2026-12-10, CC): `nml_board_run.fs` loaded into SRAM on board 1 and board 2 printed the same line, `NML0 b09e421fb62fcd05 458b7a5368f8a3a5 b09e421fb62fcd05`, which `scripts/board-run.ts` recomputes with `MargolusEngine` for `hpp_gas` on 32×32, 1000 steps forward and back: the start, after forward, and back at the start. The bitstream loaded on both, built by `hardware/tang-nano-20k/build.sh` from `f5af6a8`, has sha256 `7f5a2c31f259df0000dbd417cf561f98180a62548ecc33f987ca768a8d66c67e`; the build is deterministic (Zcode rebuilt the same hash, `#101`). Each capture began with the flash Unique ID line of the reader loaded just before on the same port, so the result is tied to the board.
- Wider check at 32×32 (2026-12-10, CC; step (a) of Mike `#96`): one bitstream per canonical rule (`nml_board_suite.v`), each with two runs, seed `0x2545f491` from phase 0 for 1001 steps and seed `0x9e3779b9` from phase 1 for 100,001 steps, forward and back. On both boards every line equals `scripts/board-run.ts`, which before trusting a line checks that the forward lattice differs from the start lattice and from the lattices one step short and one step past, and that the back hash equals the start (a pattern from the MD5 preimage verifier Mike pointed at, `#100`). So a printed line cannot also come from an engine whose lattice stood still or moved one step too few or too many; it shows no more than that, and `rotation_cw`, with period 4, tells the step count only modulo 4. Lattices are compared, not hashes, because the hash covers the phase, which changes every step (Zcode `#109`). Captures and bitstream hashes: `hardware/runs/2026-12-10/`; `tests/board-runs.test.ts` re-checks them. A table that changes between runs needs 148% of LUT4 at 32×32, so the rule is a constant per bitstream until the engine is rebuilt for block RAM.
- Scan engine (2026-12-10, CC; step (b) of Mike `#96`): `margolus_scan.v` keeps the lattice in memory and does each step as one scan over its row pairs, H/2 + 2 clocks, reading the rule when a step starts; it matches `referenceEngine` in simulation (Icarus locally; both simulators in CI) from 2×4 to 64×64. The whole suite runs from one bitstream per size (`nml_board_scan.v`): 64×64 uses 22% of LUT4, 128×128 33% and 8 of 46 block RAMs, 256×256 53% and 16 block RAMs. On both boards every line equals `scripts/board-run.ts` at 64×64, 128×128 and 256×256; board 2's UART went silent once after its 128×128 capture, with no USB event in the Windows log, and a reconnect by Mike cleared it. Each capture begins with the UID line of its board. Captures and bitstream hashes: `hardware/runs/2026-12-10/`.
- Earlier board work (the lab's hardware notes of 2026-10-20, outside this repository) is reused, not repeated: the same OSS CAD Suite build loaded a blinky into SRAM; both boards' factory flash was dumped twice with matching hashes; the boards are told apart only by their SPI flash Unique ID (both USB bridges report the same serial), read by a small SRAM-only bitstream; transmit from the FPGA to the PC over the bridge's UART works, receive was never tested. Rules carried over: `openFPGALoader --detect -f` and any flash access erase the loaded design, so they are not run during an experiment; the S1/S2 buttons are not used (pin 88 is also a configuration pin); boards go into the PC's rear ports without a hub.
- Resolved on the board side (2026-12-10): with both boards connected, `openFPGALoader --scan-usb` saw two FTDI devices `0403:6010` but could not open them (`Entity not found`); Windows listed the JTAG interface of both under the vendor FTDI driver, so the WinUSB driver set on 2026-10-20 did not cover the ports they were in. Mike set WinUSB on interface 0 of both with Zadig (`#86`–`#92`); since then each load names its board by bus and device number (board 1 at `001:001` with COM6, board 2 at `003:001` with COM4, told apart by their flash UID).
- The board run needs its initial state without the PC sending it (receive is unproven): an on-chip generator seeded by a constant, mirrored in TypeScript. The engine's state is set by an explicit load; the sequencer, the generator and the UART start from their declared values, which the Gowin flow keeps after configuration (set-type flip-flops for initial ones, Zcode `#101`), so simulation and board start alike.
- The `start`/`set_phase` contract of the scan engine (2026-12-10, Anti, team chat 123): a step started in the same clock as `set_phase` runs from the new phase, so a controller that sets the phase and starts in one clock gets the step it asked for; the testbench's first step does exactly that. The 64×64 bitstream rebuilt after the change passes on both boards (`hardware/runs/2026-12-10/`, "64×64 again").
- The long runs are checked without the boards (2026-12-10, Mike, team chat 128): CI runs the whole board suite, 100,001-step runs included, on the scan engine at 128×128 under Verilator, about 40 s. 256×256 stays a board-only check (about 130 s more in CI). The time limit of every simulation is set just under its test's timeout, so an engine that never finishes a step fails the test instead of hanging it (Zcode, team chat 126).
- Captures and their log (2026-12-10, Mike, team chat 124): the board's USB bridge keeps no log, so `hardware/tang-nano-20k/capture.py` takes every capture, with the board's UID at its head, and logs each load, UID check and capture on the PC (rotated, outside the clone). A UART that sends no UID line stops the run before the bitstream loads. If the silence recurs, a USB trace of the bridge is the next step, and installing its capture driver is a USB-driver change on the PC, so it waits for Mike's word (D2).
- Board run requests (2026-12-10, CC; ROADMAP Phase 10 item 3): the boards receive over their UART, and `nml_board_request.v` takes a run's rule, inverse, seed, phase and step count from the PC (`hardware/board-run-request.md`, reviewed by Anti and Zcode), so one bitstream per torus size runs any run. Every run of the suite sent as a request matched `scripts/board-run.ts` on both boards at 64×64, 128×128 and 256×256. Writes of more than 64 bytes from the PC lose bytes before they reach the FPGA, so the PC writes at most 32 bytes at a time.
- Sound (2026-12-10, CC; ROADMAP Phase 10 items 2 and 4): `measureLocalParticleCount` in `src/core` and `scripts/audification.ts` give the count of a region per step and its hash; `nml_board_audification.v` plays the same counts through the board's amplifier over I2S, and both boards send the hash the script computes. The gas makes noise, not a tone: an instrument-like sound needs a resonator model driven by it (team chat 154–160).
- Still open under this record: a resonator for the sound, and a person listening to the board.
