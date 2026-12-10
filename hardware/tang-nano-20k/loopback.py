"""Step 0 of hardware/board-run-request.md: show that a board receives over its UART.

Loads the lab's flash UID reader into SRAM and checks the board's UID, as capture.py does, then
loads nml_board_loopback into SRAM and makes two passes: 4096 random bytes written back to back in
writes of WRITE_BYTES, the size of a board run request, then 4096 more written one at a time with a
pause after each. A pass holds when every byte comes back, in order, and nothing else. Each action
goes to the same log as capture.py.

Writes are kept to WRITE_BYTES because larger ones lose bytes before they reach the FPGA: on both
boards on 2026-12-10, one write of 4096 bytes, or of 96 or more, came back wrong from its 33rd byte
on, the same with a 16-byte and a 4096-byte queue in the FPGA, while writes of 32 bytes back to back
came back whole (hardware/runs/2026-12-10/README.md). --write-bytes repeats that experiment.

Usage:
  uv run --no-project --with pyserial python -B hardware/tang-nano-20k/loopback.py --board board1 \\
      --busdev 001:001 --port COM6 --uid 41503543393932000000000E0034002B \\
      --uid-fs <flash_uid.fs> --fs <nml_board_loopback.fs>
Exit codes: 0 both passes hold; 1 a load failed, the UID is missing or another board's, or a pass failed.
"""
import argparse
import os
import sys
import threading
import time
from pathlib import Path
from typing import List

sys.path.insert(0, str(Path(__file__).resolve().parent))

import capture  # noqa: E402

PASS_BYTES = 4096
WRITE_BYTES = 32


def main(argv: List[str]) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--board", required=True)
    ap.add_argument("--busdev", required=True)
    ap.add_argument("--port", required=True)
    ap.add_argument("--uid", required=True, help="the UID this board must report (32 hex)")
    ap.add_argument("--uid-fs", required=True)
    ap.add_argument("--fs", required=True, help="the nml_board_loopback bitstream")
    ap.add_argument("--pause", type=float, default=0.002, help="seconds after each byte of the second pass")
    ap.add_argument("--write-bytes", type=int, default=WRITE_BYTES, help="bytes per write in the first pass")
    ap.add_argument("--log", type=Path, default=capture.DEFAULT_LOG)
    args = ap.parse_args(argv)

    import serial

    log = capture.open_log(args.log)
    common = dict(board=args.board, busdev=args.busdev, port=args.port)

    def record(event: str, **fields: object) -> None:
        line = capture.log_line(event, **common, **fields)
        log.info(line)
        print(line)

    def loaded(fs: str, what: str) -> bool:
        t0 = time.time()
        r = capture.load(args.busdev, fs)
        record("load", what=what, fs=Path(fs).name, sha256=capture.sha256(fs)[:16],
               exit=r.returncode, secs=f"{time.time() - t0:.1f}")
        if r.returncode != 0:
            sys.stderr.write(r.stdout + r.stderr)
        return r.returncode == 0

    buf = bytearray()
    stop = threading.Event()

    def reader(s: "serial.Serial") -> None:
        while not stop.is_set():
            buf.extend(s.read(4096))

    def wait_for(n: int, secs: float) -> None:
        deadline = time.time() + secs
        while len(buf) < n and time.time() < deadline:
            time.sleep(0.01)
        time.sleep(0.2)                               # anything extra arrives too

    with serial.Serial(args.port, 115200, timeout=0.05) as s:
        s.reset_input_buffer()
        t = threading.Thread(target=reader, args=(s,))
        t.start()
        try:
            if not loaded(args.uid_fs, "uid-reader"):
                return 1
            time.sleep(2.0)
            uid = capture.last_uid(bytes(buf))
            if uid != args.uid.upper():
                record("uid", uid=uid or "none", expected=args.uid.upper(), bytes=len(buf),
                       result="WRONG-BOARD" if uid else "NO-UID-LINE")
                return 1
            record("uid", uid=uid, result="OK")
            if not loaded(args.fs, "loopback"):
                return 1
            time.sleep(0.5)
            buf.clear()

            ok = True
            for name, paced in (("writes-of-%d" % args.write_bytes, False), ("paced", True)):
                data = os.urandom(PASS_BYTES)
                buf.clear()
                t0 = time.time()
                if paced:
                    for b in data:
                        s.write(bytes([b]))
                        time.sleep(args.pause)
                else:
                    for i in range(0, PASS_BYTES, args.write_bytes):
                        s.write(data[i:i + args.write_bytes])
                s.flush()
                wait_for(PASS_BYTES, 5.0)
                got = bytes(buf)
                first_diff = next((i for i in range(min(len(got), PASS_BYTES)) if got[i] != data[i]), None)
                held = got == data
                ok = ok and held
                record("loopback", what=name, sent=PASS_BYTES, received=len(got),
                       first_difference="none" if first_diff is None else first_diff,
                       secs=f"{time.time() - t0:.1f}", result="OK" if held else "FAIL")
            return 0 if ok else 1
        finally:
            stop.set()
            t.join()


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
