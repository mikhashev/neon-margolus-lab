# hardware/

RTL for running the Margolus engine on FPGA boards (ROADMAP Phase 10, [ADR-004](../docs/decisions/004-the-engine-on-independent-hardware.md)). Nothing under `src/` imports from here.

- `rtl/margolus_torus.v`: a W×H torus that does one whole Margolus step per clock, forward with `rule` or backward with `inv_rule`, the same block layout and partition phases as `src/core/referenceEngine.ts`.
- `sim/tb_margolus.v`: a self-checking testbench (plain Verilog-2001) that steps N times forward and N times back, comparing every state with vectors from `referenceEngine`.

## Check

`tests/rtl-engine.test.ts` writes the vectors from `referenceEngine` at test time and runs the testbench under Icarus Verilog and Verilator, whichever is installed; CI (`.github/workflows/verify-rtl.yml`) requires both. Locally, point the test at an OSS CAD Suite install:

```sh
NEON_OSS_CAD_SUITE=/path/to/oss-cad-suite npx vitest run tests/rtl-engine.test.ts
```

Verilator needs a C++ compiler and `make` to build its model, so on Windows the Verilator half skips unless both are on `PATH`.

## Boards

Two Sipeed Tang Nano 20K (Gowin GW2AR-18). A bitstream is loaded into SRAM only; writing flash or changing a USB driver happens only on Mike's word (ADR-004 D2, `AGENTS.md` §2).
