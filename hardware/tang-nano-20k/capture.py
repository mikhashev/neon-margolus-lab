"""Capture one board run with the board's UID at its head, and log every board action.

Opens the board's UART, loads the lab's flash UID reader into SRAM and waits for its
`UID=` line, then loads the run bitstream into SRAM, reads for --secs and writes every
byte read, UID line included, to --out. Loads go through `openFPGALoader -m`: SRAM only,
no flash access (ADR-004 D2).

The board's USB bridge keeps no log of its own, so this script keeps one on the PC: one
line per action with the board, the bitstream, the bytes read and the result. If the
UID reader's line does not arrive within --uid-secs, the script records the port as the
OS lists it, writes no capture and does not load the run: UART-SILENT if no byte arrived,
NO-UID-LINE if bytes did (the port answers for another design, e.g. another board's). The log
rotates (LOG_BYTES per file, LOG_FILES files kept) and lives outside the clone by default.

Usage:
  python hardware/tang-nano-20k/capture.py --board board1 --busdev 001:001 --port COM6 \\
      --uid-fs <flash_uid.fs> --fs <run.fs> --secs 10 --out <capture.txt> [--uid <32 hex>]
  python hardware/tang-nano-20k/capture.py ... --fs <nml_board_request.fs> --requests <requests.hex> --out <capture.txt>
Then: node scripts/board-run.ts check|suite-check|request-check <capture.txt> ...

With --requests instead of --secs, the run bitstream takes board run requests
(hardware/board-run-request.md): after its `NMLH` line the script sends each request of the file in
one write of 32 bytes, waits for its `NML2` or `NMLE` line, sends it once more after RETRY_SECS if
no line came, and logs every answer. The file holds one request a line in hex, as
`node scripts/board-run.ts request-bytes` writes them.

Exit codes: 0 captured; 1 a load failed, no UID line came or the UID is another board's;
2 the UART is silent; 3 the run printed no result line, or a request got no NML2 line.

pyserial is the one dependency: `uv run --no-project --with pyserial python -B capture.py ...`.
"""
import argparse
import hashlib
import logging
import logging.handlers
import re
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import List, Optional

LOG_BYTES = 1_000_000
LOG_FILES = 5
DEFAULT_LOG = Path.home() / ".neon-margolus-lab" / "board-runs.log"
RETRY_SECS = 0.2            # longer than the board's RX_TIMEOUT of 100 ms (board-run-request.md, section 4)

UID_LINE = re.compile(rb"UID=([0-9A-Fa-f]{32})")


def last_uid(data: bytes) -> Optional[str]:
    """The UID of the last complete `UID=` line in data, or None."""
    complete = data[: data.rfind(b"\n") + 1]
    found = UID_LINE.findall(complete)
    return found[-1].decode().upper() if found else None


def result_line_count(data: bytes, prefix: bytes = b"NML") -> int:
    """Complete lines that hold a result line (the first may share a line with the UID output)."""
    complete = data[: data.rfind(b"\n") + 1]
    return sum(1 for line in complete.splitlines() if prefix in line)


def answer_after(data: bytes, start: int) -> Optional[str]:
    """The first complete `NML2` or `NMLE` line that begins at or after byte `start`, or None."""
    complete = data[: data.rfind(b"\n") + 1]
    for line in complete[start:].splitlines():
        for prefix in (b"NML2 ", b"NMLE "):
            at = line.find(prefix)
            if at >= 0:
                return line[at:].decode("ascii", "replace").strip()
    return None


def sha256(path: str) -> str:
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def log_line(event: str, **fields: object) -> str:
    """`event key=value ...`; a value with a space is quoted."""
    parts = [event]
    for key, value in fields.items():
        text = str(value)
        parts.append(f'{key}="{text}"' if (" " in text or not text) else f"{key}={text}")
    return " ".join(parts)


def open_log(path: Path) -> logging.Logger:
    path.parent.mkdir(parents=True, exist_ok=True)
    handler = logging.handlers.RotatingFileHandler(
        path, maxBytes=LOG_BYTES, backupCount=LOG_FILES - 1, encoding="utf-8")
    handler.setFormatter(logging.Formatter("%(asctime)s %(message)s", "%Y-%m-%dT%H:%M:%S%z"))
    logger = logging.getLogger("board-runs")
    logger.setLevel(logging.INFO)
    logger.addHandler(handler)
    return logger


def port_state(port: str) -> str:
    """The port as the OS lists it right now: present or absent, and its USB identity."""
    from serial.tools import list_ports
    for info in list_ports.comports():
        if info.device == port:
            return f"present {info.hwid}"
    return "absent"


def load(busdev: str, fs: str) -> subprocess.CompletedProcess:
    return subprocess.run(["openFPGALoader", "-m", "-b", "tangnano20k", "--busdev-num", busdev, fs],
                          capture_output=True, text=True)


def main(argv: List[str]) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--board", required=True, help="a label for the log, e.g. board1")
    ap.add_argument("--busdev", required=True, help="the probe, from openFPGALoader --scan-usb")
    ap.add_argument("--port", required=True, help="the board's UART, e.g. COM6")
    ap.add_argument("--uid-fs", required=True, help="the lab's flash UID reader bitstream")
    ap.add_argument("--fs", required=True, help="the run bitstream")
    ap.add_argument("--secs", type=float, help="how long to read after the run loads")
    ap.add_argument("--requests", type=Path, help="board run requests to send, one hex frame a line")
    ap.add_argument("--answer-secs", type=float, default=10.0, help="how long to wait for each answer")
    ap.add_argument("--out", required=True, help="the capture file")
    ap.add_argument("--uid", help="the UID this board must report (32 hex)")
    ap.add_argument("--uid-secs", type=float, default=3.0, help="how long to wait for the UID line")
    ap.add_argument("--log", type=Path, default=DEFAULT_LOG, help=f"the log (default {DEFAULT_LOG})")
    args = ap.parse_args(argv)
    if (args.secs is None) == (args.requests is None):
        ap.error("give exactly one of --secs and --requests")
    frames = ([bytes.fromhex(l.strip()) for l in args.requests.read_text().splitlines() if l.strip()]
              if args.requests else [])
    if any(len(f) != 32 for f in frames):
        ap.error("every request is 32 bytes")
    failed_requests = 0

    import serial

    log = open_log(args.log)
    run_sha = sha256(args.fs)
    common = dict(board=args.board, busdev=args.busdev, port=args.port)

    def record(event: str, **fields: object) -> None:
        line = log_line(event, **common, **fields)
        log.info(line)
        print(line)

    buf = bytearray()
    stop = threading.Event()

    def reader(s: "serial.Serial") -> None:
        while not stop.is_set():
            buf.extend(s.read(4096))

    def loaded(fs: str, what: str) -> bool:
        t0 = time.time()
        r = load(args.busdev, fs)
        record("load", what=what, fs=Path(fs).name, sha256=sha256(fs)[:16],
               exit=r.returncode, secs=f"{time.time() - t0:.1f}")
        if r.returncode != 0:
            sys.stderr.write(r.stdout + r.stderr)
        return r.returncode == 0

    with serial.Serial(args.port, 115200, timeout=0.1) as s:
        # Drain what the bridge buffered from the previous design.
        drained, t0, quiet = 0, time.time(), time.time()
        while time.time() - t0 < 5:
            chunk = s.read(4096)
            drained += len(chunk)
            if chunk:
                quiet = time.time()
            elif time.time() - quiet > 0.25:
                break
        record("drain", bytes=drained)

        t = threading.Thread(target=reader, args=(s,))
        t.start()
        try:
            if not loaded(args.uid_fs, "uid-reader"):
                record("capture", fs=Path(args.fs).name, result="LOAD-FAILED")
                return 1
            deadline = time.time() + args.uid_secs
            while time.time() < deadline and last_uid(bytes(buf)) is None:
                time.sleep(0.05)
            uid = last_uid(bytes(buf))
            if uid is None:
                # Bytes but no UID line: the port is alive and another design answers on it.
                silent = not buf
                record("uid", uid="none", bytes=len(buf), wait=args.uid_secs,
                       port_state=port_state(args.port),
                       result="UART-SILENT" if silent else "NO-UID-LINE")
                return 2 if silent else 1
            if args.uid and uid != args.uid.upper():
                record("uid", uid=uid, expected=args.uid.upper(), result="WRONG-BOARD")
                return 1
            record("uid", uid=uid, result="OK")

            uid_bytes = len(buf)
            if not loaded(args.fs, "run"):
                record("capture", fs=Path(args.fs).name, result="LOAD-FAILED")
                return 1
            if not frames:
                time.sleep(args.secs)
            else:
                failed_requests = send_requests(s, frames, buf, uid_bytes, args.answer_secs, record)
        finally:
            stop.set()
            t.join()

    data = bytes(buf)
    run_bytes = len(data) - uid_bytes
    lines = result_line_count(data)
    result = "OK" if lines else ("NO-RESULT-LINES" if run_bytes else "NO-OUTPUT")
    if failed_requests:
        result = "REQUESTS-FAILED"
    Path(args.out).write_bytes(data)
    record("capture", fs=Path(args.fs).name, sha256=run_sha[:16], uid=uid, bytes=run_bytes,
           result_lines=lines, out=Path(args.out).name, result=result)
    return 0 if lines and not failed_requests else 3


def send_requests(s, frames: List[bytes], buf: bytearray, since: int, answer_secs: float, record) -> int:
    """Send each request after the board's NMLH line; return how many got no NML2 line."""
    deadline = time.time() + 3.0
    while time.time() < deadline and b"NMLH" not in bytes(buf[since:]):
        time.sleep(0.02)
    if b"NMLH" not in bytes(buf[since:]):
        record("hello", bytes=len(buf) - since, result="NO-HELLO")
        return len(frames)
    failed = 0
    for n, frame in enumerate(frames):
        answer, attempt = None, 0
        for attempt in (1, 2):
            start = len(buf)
            s.write(frame)
            s.flush()
            deadline = time.time() + answer_secs
            while time.time() < deadline and answer is None:
                time.sleep(0.01)
                answer = answer_after(bytes(buf), start)
            if answer is not None:
                break
            time.sleep(RETRY_SECS)
        ok = answer is not None and answer.startswith("NML2 ")
        failed += 0 if ok else 1
        record("request", n=n, attempts=attempt, answer=answer or "none",
               result="OK" if ok else ("NO-ANSWER" if answer is None else answer.split()[1]))
    time.sleep(0.2)
    return failed


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
