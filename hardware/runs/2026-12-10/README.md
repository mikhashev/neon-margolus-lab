# Board runs, 2026-12-10

Raw captures from the boards' UART (115200 baud, 8N1), kept as evidence for ADR-004 D4. Every bitstream was loaded into SRAM only (`openFPGALoader -m`); no flash was written. Re-check any file with `scripts/board-run.ts`.

## Boards

| board | probe (`--busdev-num`) | UART | flash Unique ID |
|---|---|---|---|
| 1 | `1:1` | COM6 | `41503543393932000000000E0034002B` |
| 2 | `3:1` | COM4 | `41503543393932000000000E007B002C` |

The probe-to-board mapping was set by loading the lab's flash UID reader on each probe and reading the ID on each port; the IDs match the table of 2026-10-20.

## Single run (`hardware/rtl/nml_board_run.v`, commit `73df194`)

`hpp_gas`, 32×32, seed `0x2545f491`, phase 0, 1000 steps forward and back. Bitstream sha256 `7f5a2c31f259df0000dbd417cf561f98180a62548ecc33f987ca768a8d66c67e`.

- `run-board1.txt`, `run-board1-again.txt`, `run-board2.txt`: each begins with the tail of the UID reader's output from the same port, then `NML0` lines.
- `node scripts/board-run.ts check <file>` → `BOARD RUN PASS` for all three.

## Suite (`hardware/rtl/nml_board_suite.v`)

One bitstream per rule (a table that changes between runs does not fit at 32×32), each with two runs from `BOARD_SUITE` in `scripts/board-run.ts`: seed `0x2545f491`, phase 0, 1001 steps; and seed `0x9e3779b9`, phase 1, 100,001 steps; forward and then back. Built with `TOP=nml_board_suite CHPARAM="$(node scripts/board-run.ts suite-params --rule <rule>)" hardware/tang-nano-20k/build.sh <dir>`. Before capturing, the port was drained of what the bridge had buffered from the previous bitstream.

| rule | bitstream sha256 | board 1 | board 2 |
|---|---|---|---|
| `bbm` | `41c08687210eeffe5853a6ba04a42718e57ac4f1e5c90055afc668b6be7efdfe` | PASS | PASS |
| `rotation_cw` | `9da73f8ca3f2551bf80b964fbee0bbe00a47c50b8b6f82594c386a92aa98a753` | PASS | PASS |
| `critters` | `ef9950cb23dd53672789b367149073ab0d362b10dbf0f4b2ce65de8d9426f102` | PASS | PASS |
| `hpp_gas` | `63ec435e7478ceb232dc0ddd8e74ca450a79a6f9b0ad2bafbf6903c0a0579284` | PASS | PASS |
| `single_rotation` | `c25214bae76861de4b5c8edf744c83d329e84aec3f85f6d89ac19f8f19562354` | PASS | PASS |

PASS means `node scripts/board-run.ts suite-check suite-<rule>-board<n>.txt --rule <rule>` saw both expected `NML1` lines and no other `NML1` line (12 lines in 3 s, the suite repeating every half second).

What this certifies: the RTL engine on two boards reproduces `MargolusEngine` for these runs, start, forward and back to the start. It certifies no hypothesis (ADR-004 D5).
