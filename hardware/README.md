# hardware/

RTL for running the Margolus engine on FPGA boards (ROADMAP Phase 10, [ADR-004](../docs/decisions/004-the-engine-on-independent-hardware.md)). Nothing under `src/` imports from here.

- `rtl/margolus_torus.v`: a W×H torus that does one whole Margolus step per clock, forward with `rule` or backward with `inv_rule`, the same block layout and partition phases as `src/core/referenceEngine.ts`.
- `sim/tb_margolus.v`: a self-checking testbench (plain Verilog-2001) that steps N times forward and N times back, comparing every state with vectors from `referenceEngine`.
- `rtl/nml_board_run.v`: one board run. It draws a 32×32 start state from xorshift32 with a fixed seed, steps `hpp_gas` 1000 times forward and 1000 back, and prints `NML0 <start> <after forward> <after back>` over the board's UART, each the `computeStateHash` FNV-1a of the state. Nothing is received from the host. 64×64 does not fit the GW2AR-18 with this one-step-per-clock engine (about 134% of its LUT4).
- `sim/tb_board_run.v`: decodes that UART line in simulation; the test compares it with `scripts/board-run.ts`.
- `rtl/nml_board_suite.v` and `sim/tb_board_suite.v`: several runs in one bitstream, each with its own rule, seed, start phase and step count, printed as `NML1 <run> <start> <after forward> <after back>`; the runs and their expected lines come from `BOARD_SUITE` in `scripts/board-run.ts`. At 32×32 a table that changes between runs does not fit (148% of LUT4), so the board gets one bitstream per rule.
- `rtl/margolus_scan.v` and `sim/tb_margolus_scan.v`: an engine that keeps the lattice in memory (block RAM from 128×128) and does each step as one scan over its row pairs, H/2 + 2 clocks a step; the rule is an input read when a step starts. The testbench loads a state through the row port and compares every state forward and back with `referenceEngine`, like `tb_margolus.v`.
- `rtl/nml_board_scan.v` and `sim/tb_board_scan.v`: the suite on the scan engine, all runs of every rule from one bitstream; it fits the GW2AR-18 up to 256×256 (53% of LUT4, 16 of 46 block RAMs).
- `rtl/uart_rx.v`, `rtl/uart_tx.v`, `rtl/nml_board_loopback.v` and `sim/tb_board_loopback.v`: the first step of receiving over the UART ([board-run-request.md](board-run-request.md), the contract of the **board run request**): an 8N1 receiver that ignores glitches shorter than half a bit and drops a byte with a low stop bit, and a top that sends back every byte it receives. The testbench sends back to back and with gaps, at the board's bit time and 3% either side of it.
- `rtl/nml_board_request.v` and `sim/tb_board_request.v`: a board that takes board run requests over its UART and answers each with one line (`NMLH`, `NML2`, `NMLE`), as the contract says; one bitstream per torus size runs any rule, seed, phase and step count the PC sends. The testbench plays a script of requests, pings and faults and the test compares every line with `scripts/board-run.ts`.
- `rtl/nml_board_audification.v` and `sim/tb_board_audification.v`: **audification** on the board, the local particle count of a region played through the board's MAX98357A amplifier over I2S at 46,875 Hz, with the hash of the counts sent over the UART (`scripts/audification.ts board-line` gives the expected line). The testbench decodes the I2S stream as the amplifier reads it; the samples must be those of `scripts/audification.ts`, in both channels.
- `runs/2026-12-10/`: the raw UART captures of the board runs with the bitstream hashes; `tests/board-runs.test.ts` keeps them equal to what `MargolusEngine` computes.
- `tang-nano-20k/`: pin files (`nml_board_receive.cst` adds the receive pin, 70, with a pull-up; `nml_board_audification.cst` the amplifier's I2S pins 54–56 and its enable, 51), `loopback.py` (the receive test of the contract's section 0) and `build.sh` (Yosys, nextpnr-himbaechel, gowin_pack; the bitstream goes to a directory you name, never into the repository).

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

`tang-nano-20k/capture.py` does this in one command and logs it, because the board's USB bridge keeps no log of its own (pyserial is its one dependency):

```sh
uv run --no-project --with pyserial python -B hardware/tang-nano-20k/capture.py \
  --board board1 --busdev 001:001 --port COM6 --uid 41503543393932000000000E0034002B \
  --uid-fs <flash_uid.fs> --fs <run.fs> --secs 10 --out board.txt
```

It drains the port, loads the UID reader, waits up to 3 s for its `UID=` line, loads the run and reads for `--secs`, and appends one line per action to `~/.neon-margolus-lab/board-runs.log` (rotated: 5 files of 1 MB):

```text
uid board=board2 busdev=003:001 port=COM4 uid=41503543393932000000000E007B002C result=OK
capture board=board2 busdev=003:001 port=COM4 fs=nml_board_scan.fs sha256=b7171ea30c486d7e uid=41503543393932000000000E007B002C bytes=2640 result_lines=44 out=board.txt result=OK
```

If no UID line arrives it records the port as the OS lists it and stops before the run loads: `UART-SILENT` when no byte came (exit 2), `NO-UID-LINE` when the port answered for some other design (exit 1). `--uid` refuses another board's capture (`WRONG-BOARD`). If the UART goes silent again, a USB trace of the bridge is the next step, and it needs a capture driver on the PC, so it waits for Mike's word (team chat 124).
