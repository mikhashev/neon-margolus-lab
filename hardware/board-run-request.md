# Board run request: the UART contract

**Status: implemented, 2026-12-10** (`hardware/rtl/nml_board_request.v`; on both boards at 64×64, 128×128 and 256×256, `hardware/runs/2026-12-10/README.md`). Drafted by CC on Mike's word (team chat 140); reviewed by Anti (team chat 143) and Zcode (team chat 145), whose points are folded in below; RTL starts from this text. ROADMAP Phase 10 item 3; board entry `BOARD-RECEIVES-NOTHING-OVER-UART`; words from `docs/GLOSSARY.md` (**board run request**, **run parameters**, **board run**).

Today a board run's rule, seed, start phase and step count are build parameters: changing any of them means a new bitstream. With this contract the PC sends them over the UART as a **board run request**, the board runs it on the scan engine of its bitstream and answers with one line, so one bitstream per torus size checks any run. Lattice size stays a build parameter (`W`, `H`): it sets the memories.

## 0. Before the engine: prove the receive path

The lab's hardware notes of 2026-10-20 record that receive over the board's USB bridge was never shown to work. The first bitstream therefore only echoes (`hardware/rtl/nml_board_loopback.v`, run by `hardware/tang-nano-20k/loopback.py`): every byte received on `uart_rx` is sent back on `uart_tx`. Pass, on both boards: 4096 random bytes written back to back in writes of 32 bytes, the size of a request, come back unchanged, and 4096 more written one at a time with pauses come back unchanged. The first pass is the hard one, since the board receives the next byte while it sends the previous one (Zcode).

**Done 2026-12-10: both passes hold on both boards** (`hardware/runs/2026-12-10/README.md`). The first pass was first specified as one write of 4096 bytes. That write comes back wrong from its 33rd byte on, on both boards alike, and the same with a 4096-byte queue in the FPGA as with a 16-byte one, so the bytes are lost before they reach the FPGA, in the PC's driver or the board's USB bridge (inferred). Writes of up to 64 bytes with a pause after each, and writes of 32 bytes back to back, come back whole; single writes of 96 bytes or more do not. **The PC therefore writes at most 32 bytes at a time**: a request in one write, a ping in one write.

The receive pin is 70: `PIN70_SYS_RX` in the board's schematic (the lab's copy is numbered 3923; Zcode's download is stamped 3921, Rev 1.2/2, and has the same net) and `IO_LOC "uart_rx" 70;` in `uart/src/top.cst` of Sipeed's `TangNano-20K-example` (the lab keeps a copy as `example_cst/uart_top.cst`), the same sources as pin 69 for transmit. The constraint gives `uart_rx` a pull-up, so the input is high, the idle level, when the PC has the port closed. If the echo fails, the rest of this contract waits.

## 1. Link

115200 baud, 8 data bits, no parity, 1 stop bit, as the transmit side today (`BAUD_DIV = 234` at 27 MHz, 115385 baud, 0.16% off). The receiver takes a start bit only if the line is still low half a bit after it fell, and samples each data bit at its middle.

Byte order, exactly:

- 32-bit fields (seed, steps) are little-endian, as `computeStateHash` feeds its integers.
- A rule table is 8 bytes: byte *j* holds `table[2j]` in its low nibble and `table[2j+1]` in its high nibble, so byte 0 is `(table[1] << 4) | table[0]` and byte 7 is `(table[15] << 4) | table[14]`. Read as one little-endian 64-bit number, nibble *i* is `table[i]`, as the `RULES` build parameter today.
- The check is sent low byte first.
- In the board's lines, hex is lower case, most significant digit first: a rule as the 16 digits of its 64-bit number (`table[15]` first), seed and steps as 8 digits with leading zeros. `W`, `H` and the phase are decimal.

## 2. The request (PC to board), 32 bytes

| offset | bytes | field | value |
|---|---|---|---|
| 0 | 4 | magic | ASCII `NMLR` |
| 4 | 1 | version | `1` |
| 5 | 8 | rule | the rule table |
| 13 | 8 | inverse rule | its inverse |
| 21 | 4 | seed | xorshift32 seed of the start state, not 0 |
| 25 | 1 | start phase | `0` or `1` |
| 26 | 4 | steps | step count *N*, at least 1 |
| 30 | 2 | check | CRC-16/CCITT-FALSE (polynomial `0x1021`, initial `0xFFFF`, no reflection, no final XOR; check value `0x29B1` for ASCII `123456789`) over bytes 0–29 |

The run parameters are bytes 5–29. The rule is sent as a table, so a rule without a name in `src/core/rules.ts` can be sent too.

**Reference request.** `hpp_gas`, seed `0x2545f491`, phase 0, 1001 steps:

```text
4e4d4c52 01 80c4a2e961d5b3f7 80c4a2e961d5b3f7 91f44525 00 e9030000 21c6
```

and the board's answer on 64×64:

```text
NML2 64 64 f7b3d561e9a2c480 2545f491 0 000003e9 a48321899ebd7789 5d954bb1984d6eaa a48321899ebd7789
```

Zcode derived both from this text on his own (team chat 145) and `encodeBoardRunRequest` in `scripts/board-run.ts` gives the same bytes; `tests/board-runs.test.ts` holds them. The three hashes equal the `NML1 06` line of the same run.

**Finding a request.** The board looks for `NMLR` in the byte stream and drops what is not part of it. The detector treats overlapping prefixes as a prefix: after `N`, `NM` or `NML`, a mismatching `N` returns it to "seen `N`", not to the start, so `NNMLR` and `NMLNMLR` are found (Anti). A line glitch or a PC that starts mid-stream costs one request, not the link.

**Ping.** The four bytes `NML?` make the board answer `NMLH` (below) at any time, which also tells the PC its UART is alive without reloading the UID reader (Anti).

## 3. The answer (board to PC), one line per request

ASCII, each line ending `\r\n`. Every line is sent whole: a line that becomes due while another is being sent waits until that one has ended (Anti).

- **Ready**: `NMLH 1 <W> <H>` (protocol version, torus size), once after configuration and in answer to `NML?`. The PC opens its port before it loads the bitstream, as `capture.py` does, or sends `NML?`.
- **Result** of a run: `NML2 <W> <H> <rule> <seed> <phase> <steps> <start> <forward> <back>`: the torus, the run parameters echoed, then the three `computeStateHash` values, as in `NML1` lines: the start state, after *N* steps forward, after *N* steps back. With `W` and `H` in it, one captured line can be checked on its own by `scripts/board-run.ts` (Anti). It is 98 characters and CR LF on a 64×64 board, 9 ms at 115200 baud.
- **Refusal**: `NMLE <code>`, and the board runs nothing:

| code | when |
|---|---|
| `SHORT` | fewer than 32 bytes of a request arrived and the line then stayed quiet for `RX_TIMEOUT` |
| `CHECK` | the CRC does not match |
| `BUSY` | a whole request with a matching CRC arrived while a run was in progress |
| `VERSION` | the version byte is not `1` |
| `PHASE` | the start phase is not 0 or 1 |
| `SEED` | the seed is 0 (xorshift32 would give an empty lattice forever) |
| `STEPS` | the step count is 0 |
| `INVERSE` | the inverse rule is not the inverse of the rule: `inv[rule[i]] != i` for some *i* of 16 (on a set of 16 this also proves the rule a bijection) |

When a request has several faults, the first code of the table is the one sent (Anti); the testbench fixes this order. A request that fails its check is not trusted to say anything else, so `CHECK` comes before `BUSY` and the field codes.

**Receiving during a run.** The receiver always assembles requests into a buffer of its own, which never touches the registers of the run in progress (Anti). A request that completes while the board is free starts a run; one that completes during a run, wherever it began, is answered `NMLE BUSY` once the current line has ended, and dropped. So every whole request gets exactly one answer (Zcode, option (a)).

**No abort.** A run cannot be stopped from the PC: a request with `steps = 0xffffffff` on 256×256 takes about 11.5 hours forward and back (Zcode), and only reloading the bitstream ends it. The PC bounds the step count it sends.

`RX_TIMEOUT` is a Verilog parameter, like `BAUD_DIV`: 100 ms on the boards (2,700,000 clocks), a few hundred clocks in simulation. 10 ms would be within one Windows timer tick (15.6 ms) of the USB serial bridge's latency, and a 32-byte write split across USB packets would draw a false `SHORT` (Anti).

## 4. The PC side

- **One layout.** `scripts/board-run.ts` owns the frame: `encodeBoardRunRequest(run)` (the 32 bytes, refusing what the board refuses and a rule with no inverse), `expectedRequestLine(run, W, H)` (the `NML2` line, after the checks `expectedSuiteLines` already makes: a lattice that stays still, or moves a step too few or too many, is refused), and on the command line `request-bytes` (one hex frame per run) and `request-expect`. `capture.py --request` takes its bytes from `request-bytes` rather than building them a second time (Zcode).
- **Writing.** A request goes in one write of its 32 bytes, never more in one write (section 0).
- **Waiting.** A run takes `2·N·(H/2 + 2)` clocks at 27 MHz plus the hashing and the line. The PC waits that long plus a second; with no answer, it waits `RX_TIMEOUT` more, so a half-received frame is discarded by the board, sends the request once more, and with no answer again logs `NO-ANSWER` and stops (Zcode). Sending again before `RX_TIMEOUT` would complete the broken frame and draw `NMLE CHECK`, leaving the repeat unanswered.
- **Reading.** The PC ignores every line before the answer to its first request except `NMLH`: a stray byte when the port opens or the bitstream loads draws `NMLE SHORT`. Any `NMLE` line answering a request is that request's failure with that code, not a missing line (Zcode).

## 5. How it is checked

- **Receiver testbench**, its own: bytes driven on the wire at a small `BAUD_DIV`, back to back and spaced, a glitch on a start bit, and a byte cut short; Icarus Verilog and Verilator, both required in CI (Zcode).
- **Top-level testbench**: the bytes `request-bytes` produces for every run of `BOARD_SUITE` at 16×8 with short step counts, a request with a rule that has no name, each refusal code and the order of codes on a request with several faults, a request completed during a run (`BUSY`), the `NNMLR` prefix, and `NML?`; every line compared with `scripts/board-run.ts`. Icarus Verilog and Verilator, both required in CI (ADR-004 D4).
- **Boards**: the echo test of section 0, then every `BOARD_SUITE` run sent to both boards at 64×64, 128×128 and 256×256 from one bitstream per size, the answers kept as captures under `hardware/runs/<date>/` with the board's UID at their head.

## 6. Settled in review

1. **CRC-16/CCITT-FALSE, not FNV-1a.** It detects every error of weight 1–3 in the 30 bytes, misses 4,346 of the 134,810,340 four-bit errors, and about 17 in a million random corruptions (Zcode, team chat 145); a miss cannot make a false pass, because a corrupted rule, seed, phase or step count shows in the echoed `NML2`, and a corrupted inverse draws `INVERSE`. FNV-1a gives no such guarantee.
2. **The inverse rule is sent and checked on the board** (16 lookups). `encodeBoardRunRequest` takes it from `computeInverseRule`, which refuses a rule with no inverse.
3. **`NML2` echoes the run parameters and the torus.**
4. **`BUSY` is answered.**
5. **One run per request.** A request is 2.8 ms on the line; a 100,001-step run takes 252, 489 and 963 ms at 64, 128 and 256 (Zcode), so batching would save 0.6–2%.
