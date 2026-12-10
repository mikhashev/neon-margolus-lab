# Board run request: the UART contract (draft for review)

**Status: draft, 2026-12-10, CC, for review by Anti and Zcode before any RTL (Mike, team chat 140).** ROADMAP Phase 10 item 3; board entry `BOARD-RECEIVES-NOTHING-OVER-UART`; words from `docs/GLOSSARY.md` (**board run request**, **run parameters**, **board run**).

Today a board run's rule, seed, start phase and step count are build parameters: changing any of them means a new bitstream. With this contract the PC sends them over the UART as a **board run request**, the board runs it on the scan engine of its bitstream and answers with one line, so one bitstream per torus size checks any run. Lattice size stays a build parameter (`W`, `H`): it sets the memories.

## 0. Before the engine: prove the receive path

The lab's hardware notes of 2026-10-20 record that receive over the board's USB bridge was never shown to work. The first bitstream therefore only echoes: every byte received on `uart_rx` is sent back on `uart_tx`. Pass: 4096 random bytes sent from the PC come back unchanged on both boards. The receive pin is 70, `PIN70_SYS_RX` in schematic 3923 and `uart_rx 70` in Sipeed's example constraint file `uart_top.cst`, per the lab's hardware notes of 2026-10-20 (the same source as pin 69 for transmit). If the echo fails, the rest of this contract waits.

## 1. Link

115200 baud, 8 data bits, no parity, 1 stop bit, as the transmit side today (`BAUD_DIV = 234` at 27 MHz, 115385 baud, 0.16% off). The receiver samples each bit at its middle, after a start bit that stays low for half a bit. Multi-byte fields are little-endian, as `computeStateHash` feeds its integers.

## 2. The request (PC to board), 32 bytes

| offset | bytes | field | value |
|---|---|---|---|
| 0 | 4 | magic | ASCII `NMLR` |
| 4 | 1 | version | `1` |
| 5 | 8 | rule | the rule table, nibble *i* = table[*i*], as `RULES` today |
| 13 | 8 | inverse rule | its inverse, as `INV_RULES` today |
| 21 | 4 | seed | xorshift32 seed of the start state, not 0 |
| 25 | 1 | start phase | `0` or `1` |
| 26 | 4 | steps | step count *N*, at least 1 |
| 30 | 2 | check | CRC-16/CCITT-FALSE (polynomial `0x1021`, initial `0xFFFF`, no reflection, no final XOR) over bytes 0–29 |

The run parameters are bytes 5–29. The board finds a request by the magic: it drops bytes until it has seen `NMLR`, so a PC that starts mid-stream or a line glitch costs one request, not the link.

## 3. The answer (board to PC), one line

As the lines of today's bitstreams, ASCII, ending `\r\n`.

- **Ready**, once after configuration: `NMLH 1 <W> <H>` (protocol version, torus size in decimal). The PC reads the size from it; a request does not carry one.
- **Result** of a run: `NML2 <rule> <seed> <phase> <steps> <start> <forward> <back>`: rule as 16 hex digits, seed and steps as 8, phase as one digit, then the three `computeStateHash` values as 16 hex digits each, as in `NML1` lines: the start state, after *N* steps forward, after *N* steps back. The run parameters are echoed so that a captured line can be checked on its own by `scripts/board-run.ts`, without the request that caused it.
- **Refusal**: `NMLE <code>`, and the board runs nothing:

| code | when |
|---|---|
| `CHECK` | the CRC does not match |
| `VERSION` | the version byte is not `1` |
| `PHASE` | the start phase is not 0 or 1 |
| `STEPS` | the step count is 0 |
| `SEED` | the seed is 0 (xorshift32 would give an empty lattice forever) |
| `INVERSE` | the inverse rule is not the inverse of the rule: `inv[rule[i]] != i` for some *i* of 16 |
| `SHORT` | fewer than 32 bytes arrived and the line stayed quiet for 10 ms after the last one |
| `BUSY` | a whole request arrived while a run was in progress; it is dropped, the run goes on |

`INVERSE` is checked on the board because a wrong inverse makes the back hash differ from the start for a reason unrelated to the engine, and costs 16 table lookups.

## 4. How it is checked

- `scripts/board-run.ts` gains `encodeBoardRunRequest(run)` (the 32 bytes) and the expected `NML2` line for a run, both from the same `SuiteRun` the suite uses, and refuses runs its checks already refuse (`expectedSuiteLines`: a lattice that stays still, or moves a step too few or too many).
- A testbench drives the receive pin with the bytes `encodeBoardRunRequest` produces, for every run of `BOARD_SUITE` at 16×8 with short step counts, and for each refusal code, and compares the lines with `scripts/board-run.ts`. Icarus Verilog and Verilator, both required in CI (ADR-004 D4), as for the suite today.
- On the boards: `hardware/tang-nano-20k/capture.py` gains a `--request` mode that sends the requests and logs each one, then every `BOARD_SUITE` run is sent to both boards at 64×64, 128×128 and 256×256 from one bitstream per size, and the answers are kept as captures under `hardware/runs/<date>/`.

## 5. Open for review

1. **Check: CRC-16/CCITT-FALSE, or the FNV-1a the board already has for `computeStateHash`?** CRC-16 is the usual error check on a serial link and costs a 16-bit shift register; FNV-1a reuses logic that exists but needs a multiplier per byte and is a hash, not an error-detecting code.
2. **Inverse rule sent, or computed on the board?** Sending it keeps the board simple and the check above catches a wrong one; computing it would remove a field the PC can get wrong.
3. **Echo the run parameters in `NML2`, or a request number only?** The echo makes a line self-contained at the cost of 37 characters a line.
4. **`BUSY`: answer, or drop silently?** Answering tells the PC a request was lost.
5. **One run per request, or several?** One keeps the receiver and the answer simple; a suite becomes ten requests, about 3 ms each at 115200 baud.
