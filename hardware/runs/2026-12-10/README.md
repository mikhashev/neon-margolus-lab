# Board runs, 2026-12-10

Raw captures from the boards' UART (115200 baud, 8N1), kept as evidence for ADR-004 D4. Every bitstream was loaded into SRAM only (`openFPGALoader -m`); no flash was written. Re-check any file with `scripts/board-run.ts`.

## Boards

| board | probe (`--busdev-num`) | UART | flash Unique ID |
|---|---|---|---|
| 1 | `1:1` | COM6 | `41503543393932000000000E0034002B` |
| 2 | `3:1` | COM4 | `41503543393932000000000E007B002C` |

The probe-to-board mapping was set by loading the lab's flash UID reader on each probe and reading the ID on each port; the IDs match the table of 2026-10-20.

## Single run (`hardware/rtl/nml_board_run.v`, commit `f5af6a8`)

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

## Scan engine (`hardware/rtl/nml_board_scan.v`, `hardware/rtl/margolus_scan.v`)

Step (b) of Mike `#96`. The lattice sits in memory and each step is one scan over its row pairs (`docs/GLOSSARY.md`, **scan**); the rule is read when a step starts, so all ten runs of `BOARD_SUITE`, every rule, come from **one** bitstream per torus size. Built with `TOP=nml_board_scan CHPARAM="-set W <n> -set H <n> $(node scripts/board-run.ts suite-params)" hardware/tang-nano-20k/build.sh <dir>`. Each capture was taken by `openFPGALoader -m` of the UID reader and then of the bitstream on the same probe, with the port read throughout, so every file begins with the board's own UID line (Zcode `#109`).

| torus | bitstream sha256 | LUT4 | block RAM | board 1 | board 2 |
|---|---|---|---|---|---|
| 64×64 | `e1fdd4a642cff1dc6c8202d663b515cfc3e0edc8e45fa9812ec1c1f4800cc5f5` | 4,706 (22%) | 0 (LUT RAM) | PASS | PASS |
| 128×128 | `d59fef4a4959110fe2a528531b6db65b4780deb859675941f7bcf4ffb642f431` | 6,949 (33%) | 8 of 46 | PASS | PASS |
| 256×256 | `5c84228c1b9bdca378b67bfbceaa1581c1efaf8a33a6dfeb04ff296995d050f3` | 11,095 (53%) | 16 of 46 | PASS | PASS |

PASS means `node scripts/board-run.ts suite-check scan<n>-board<b>.txt --width <n> --height <n>` saw all ten expected `NML1` lines and no other complete `NML1` line. Every capture holds two UID lines of the board named in the table above. nextpnr reports 66–79 MHz against the 27 MHz clock.

Board 2 at 256×256: after its 128×128 capture the board's UART went silent. The UID reader loaded (`openFPGALoader` reported done) but nothing arrived on COM4, while board 1 printed its UID on COM6 as before, and no process held COM4. Windows logged no USB event for the board in that time: the next one is its removal when Mike reconnected it (11:00 local, Kernel-PnP event 1010). After the reconnect the capture `scan256-board2.txt` was taken and passes. The cause is not in any log; since loading over JTAG kept working, the stall was in the UART path of the board's USB bridge (inferred). Captures from here on go through `hardware/tang-nano-20k/capture.py`, which logs each board action on the PC and stops when the UID reader does not answer.

### 64×64 again, after the `set_phase` fix

`margolus_scan.v` was changed so that a `start` in the same clock as `set_phase` steps from the new phase (Anti, team chat 123; `nml_board_scan.v` never does this). The 64×64 bitstream rebuilt from that tree has sha256 `b7171ea30c486d7e937a7b57e310bfa9a3a9501aae74b2e9e9e5b43c9a44873e` (4,737 LUT4, 22%; 81.84 MHz). `scan64-again-board1.txt` and `scan64-again-board2.txt` were taken with `capture.py --uid <the board's ID>`; both pass `suite-check` and carry the UID of their board. The 128×128 and 256×256 bitstreams were not rebuilt.

## Receive over the UART (`hardware/rtl/nml_board_loopback.v`)

Step 0 of `hardware/board-run-request.md`: the board sends back every byte it receives on pin 70. Built with `TOP=nml_board_loopback CST=nml_board_receive.cst hardware/tang-nano-20k/build.sh <dir>`, sha256 `d46f6d95754fb9ceaaee5bb5538157047fd5b34078254e42e5847c00992420de`, 16-byte queue. Run with `hardware/tang-nano-20k/loopback.py`, which first checks the board's UID with the UID reader; its log lines:

| board | 4096 bytes in writes of 32, back to back | 4096 bytes one at a time, 2 ms apart |
|---|---|---|
| 1 | 4096 of 4096 back, none different | 4096 of 4096 back, none different |
| 2 | 4096 of 4096 back, none different | 4096 of 4096 back, none different |

Receive works on both boards. Larger writes do not: one write of 4096 bytes brought back 290 bytes, wrong from the 33rd on, on both boards alike; a bitstream with a 4096-byte queue (`CHPARAM="-set DEPTH 4096"`, sha256 `eac882141854f313…`) gave the same 290 bytes, so the FPGA did not drop them. Probed on board 1 with the 16-byte queue: single writes of 128, 96 and 127 bytes fail from the 33rd byte, writes of 64 or 65 bytes with 50 ms between them come back whole, 64-byte writes back to back fail from the 63rd byte, and 32-byte writes back to back come back whole. The bytes are lost on the way to the FPGA, in the PC's driver or the board's USB bridge (inferred; nothing logs that path, as with the silence above). The contract now has the PC write at most 32 bytes at a time, one request per write.

## Board run requests (`hardware/rtl/nml_board_request.v`)

The suite sent from the PC instead of built in: `hardware/board-run-request.md`. One bitstream per torus size, built with `TOP=nml_board_request CST=nml_board_receive.cst CHPARAM="-set W <n> -set H <n>" hardware/tang-nano-20k/build.sh <dir>`; the ten requests are `node scripts/board-run.ts request-bytes`, sent by `hardware/tang-nano-20k/capture.py --requests`, one write of 32 bytes each, every answer logged. Each capture begins with the board's UID line, then `NMLH 1 <n> <n>`, then the ten `NML2` lines.

| torus | bitstream sha256 | LUT4 | block RAM | board 1 | board 2 |
|---|---|---|---|---|---|
| 64×64 | `75f03300c40703355a1510688880e6604f3dac9238279c44bb9060f672bf564c` | 6,663 (32%) | 0 (LUT RAM) | PASS | PASS |
| 128×128 | `2e00275bd13904d8545696ebab3134ad87c3ac2b876ed308601f40d690974bc2` | 8,549 (41%) | 8 of 46 | PASS | PASS |
| 256×256 | `b0fa4ffad36776873d503766de26d78e3dd36bf9c0f7788323978678d01d3427` | 12,974 (62%) | 16 of 46 | PASS | PASS |

PASS means `node scripts/board-run.ts request-check request<n>-board<b>.txt --width <n> --height <n>` saw all ten expected `NML2` lines and no other, every request answered on the first send. nextpnr reports 74–76 MHz against the 27 MHz clock. The three hashes of each `NML2` line equal those of the `NML1` line of the same run in the scan captures above.

Refusals and a long run, probed by hand on board 2 at 64×64 (not kept as a capture): `NML?` gave `NMLH 1 64 64`; a request with one byte changed, `NMLE CHECK`; a seed of 0 with its check redone, `NMLE SEED`; seven bytes and then silence, `NMLE SHORT`; a request of 2,000,001 steps followed at once by a good request gave `NMLE BUSY` and, about ten seconds later, `NML2 64 64 f7b3d561e9a2c480 2545f491 0 001e8481 a48321899ebd7789 4467381a9b7bd8e6 a48321899ebd7789`, which `expectedRequestLine` recomputes.

## Audification (`hardware/rtl/nml_board_audification.v`)

ROADMAP Phase 10 item 4, step (a) of team chat 158 (Mike, team chat 162). The board plays the local particle count of the 16×16 region at (0, 0) of a 64×64 `hpp_gas` lattice, drawn from seed `0x2545f491` on phase 0, one step per sample, through its MAX98357A amplifier over I2S at 46,875 Hz (bit clock 1.5 MHz, as Sipeed's audio example for this board), and every 46,875 samples sends the hash of the counts and starts again. Built with `TOP=nml_board_audification CST=nml_board_audification.cst hardware/tang-nano-20k/build.sh <dir>`, sha256 `57f1157036e74bf2cc0b73fdd07a19a2f08353a121b4e6fa958b31b2883c3814`, 2,755 LUT4 (13%), 56.6 MHz against 27 MHz. Captured with `capture.py --secs 4`:

| board | `NMLA` lines | each equal to `node scripts/audification.ts board-line` |
|---|---|---|
| 1 | 4 | yes |
| 2 | 4 | yes |

So the 46,875 counts the board plays each second are the ones `measureLocalParticleCount` computes. The I2S framing is checked in simulation (`tests/rtl-engine.test.ts` decodes it as the amplifier reads it); whether sound comes out of a speaker on the board was not checked here: nobody listened yet.
