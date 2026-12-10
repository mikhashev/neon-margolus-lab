# hardware/

RTL for running the Margolus engine on FPGA boards (ROADMAP Phase 10, [ADR-004](../docs/decisions/004-the-engine-on-independent-hardware.md)). Nothing under `src/` imports from here.

- `rtl/margolus_torus.v`: a W×H torus that does one whole Margolus step per clock, forward with `rule` or backward with `inv_rule`, the same block layout and partition phases as `src/core/referenceEngine.ts`.
- `sim/tb_margolus.v`: a self-checking testbench (plain Verilog-2001) that steps N times forward and N times back, comparing every state with vectors from `referenceEngine`.
- `rtl/nml_board_run.v`: one board run. It draws a 32×32 start state from xorshift32 with a fixed seed, steps `hpp_gas` 1000 times forward and 1000 back, and prints `NML0 <start> <after forward> <after back>` over the board's UART, each the `computeStateHash` FNV-1a of the state. Nothing is received from the host. 64×64 does not fit the GW2AR-18 with this one-step-per-clock engine (about 134% of its LUT4).
- `sim/tb_board_run.v`: decodes that UART line in simulation; the test compares it with `scripts/board-run.ts`.
- `rtl/nml_board_suite.v` and `sim/tb_board_suite.v`: several runs in one bitstream, each with its own rule, seed, start phase and step count, printed as `NML1 <run> <start> <after forward> <after back>`; the runs and their expected lines come from `BOARD_SUITE` in `scripts/board-run.ts`. At 32×32 a table that changes between runs does not fit (148% of LUT4), so the board gets one bitstream per rule.
- `rtl/margolus_scan.v` and `sim/tb_margolus_scan.v`: an engine that keeps the lattice in memory (block RAM from 128×128) and does each step as one scan over its row pairs, H/2 + 2 clocks a step; the rule is an input read when a step starts. The testbench loads a state through the row port and compares every state forward and back with `referenceEngine`, like `tb_margolus.v`.
- `rtl/nml_board_scan.v` and `sim/tb_board_scan.v`: the suite on the scan engine, all runs of every rule from one bitstream; it fits the GW2AR-18 up to 256×256 (53% of LUT4, 16 of 46 block RAMs).
- `runs/2026-12-10/`: the raw UART captures of the board runs with the bitstream hashes; `tests/board-runs.test.ts` keeps them equal to what `MargolusEngine` computes.
- `tang-nano-20k/`: pin file and `build.sh` (Yosys, nextpnr-himbaechel, gowin_pack; the bitstream goes to a directory you name, never into the repository).

## Check

`tests/rtl-engine.test.ts` writes the vectors from `referenceEngine` at test time and runs the testbench under Icarus Verilog and Verilator, whichever is installed; CI (`.github/workflows/verify-rtl.yml`) requires both. Locally, point the test at an OSS CAD Suite install:

```sh
NEON_OSS_CAD_SUITE=/path/to/oss-cad-suite npx vitest run tests/rtl-engine.test.ts
```

Verilator needs a C++ compiler and `make` to build its model; the test looks for `g++` and `make`, so on Windows the Verilator half skips unless both are on `PATH`.

## Boards

Two Sipeed Tang Nano 20K (Gowin GW2AR-18). A bitstream is loaded into SRAM only; writing flash or changing a USB driver happens only on Mike's word (ADR-004 D2, `AGENTS.md` §2). The boards share one USB serial number, so each is named by its probe (`openFPGALoader --scan-usb`, then `--busdev-num`) and identified by its flash Unique ID.

```sh
hardware/tang-nano-20k/build.sh /tmp/nml-build
openFPGALoader -m -b tangnano20k --busdev-num <bus>:<dev> /tmp/nml-build/nml_board_run.fs   # SRAM only
# capture a few seconds of the board's UART into board.txt, then:
node scripts/board-run.ts check board.txt
```

To tie a capture to its board, load the lab's flash UID reader (outside this repository) on the same probe first and keep its last line at the head of the same capture, as in `runs/2026-12-10/run-board*.txt`; the suite captures of that day were taken after draining the port, so their board is known only from the probe table in that folder's README.
