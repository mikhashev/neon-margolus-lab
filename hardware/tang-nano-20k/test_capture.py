"""What capture.py reads from a capture and writes to its log; no board and no pyserial needed."""
import logging
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import capture  # noqa: E402

UID1 = "41503543393932000000000E0034002B"
UID2 = "41503543393932000000000E007B002C"


class LastUid(unittest.TestCase):
    def test_reads_the_uid_reader_line(self):
        data = f"UID={UID1} TN20K-UIDREADER v1\r\n".encode()
        self.assertEqual(capture.last_uid(data), UID1)

    def test_takes_the_last_complete_line(self):
        data = f"UID={UID1} TN20K-UIDREADER v1\r\nUID={UID2} TN20K-UIDREADER v1\r\n".encode()
        self.assertEqual(capture.last_uid(data), UID2)

    def test_a_line_still_arriving_is_not_read(self):
        self.assertIsNone(capture.last_uid(f"UID={UID1} TN20K-UID".encode()))

    def test_silence_and_noise_have_no_uid(self):
        self.assertIsNone(capture.last_uid(b""))
        self.assertIsNone(capture.last_uid(b"\x00\xff garbage\r\n"))

    def test_lowercase_hex_is_reported_uppercase(self):
        self.assertEqual(capture.last_uid(f"UID={UID1.lower()}\n".encode()), UID1)


class ResultLines(unittest.TestCase):
    def test_counts_complete_result_lines_only(self):
        data = (f"UID={UID1} TN20K-UIDREADER v1\r\nNML1 00 aa bb cc\r\nNML1 01 dd ee ff\r\nNML1 0"
                .encode())
        self.assertEqual(capture.result_line_count(data), 2)

    def test_a_result_line_joined_to_the_uid_line_counts(self):
        data = f"UID={UID1} TN20K-UIDREADNML0 00 aa bb cc\r\n".encode()
        self.assertEqual(capture.result_line_count(data), 1)

    def test_no_output_counts_zero(self):
        self.assertEqual(capture.result_line_count(b""), 0)


class AnswerAfter(unittest.TestCase):
    def test_finds_the_first_answer_after_the_offset(self):
        data = b"NMLH 1 64 64\r\nNML2 64 64 aa\r\nNMLE BUSY\r\n"
        self.assertEqual(capture.answer_after(data, 0), "NML2 64 64 aa")
        self.assertEqual(capture.answer_after(data, data.index(b"NMLE")), "NMLE BUSY")

    def test_a_line_still_arriving_is_not_an_answer(self):
        self.assertIsNone(capture.answer_after(b"NMLH 1 64 64\r\nNML2 64 6", 0))

    def test_hello_is_not_an_answer(self):
        self.assertIsNone(capture.answer_after(b"NMLH 1 64 64\r\n", 0))


class LogLine(unittest.TestCase):
    def test_key_value_pairs_in_order(self):
        self.assertEqual(capture.log_line("uid", board="board2", uid="none", result="UART-SILENT"),
                         "uid board=board2 uid=none result=UART-SILENT")

    def test_a_value_with_a_space_is_quoted(self):
        self.assertEqual(capture.log_line("uid", port_state="present USB VID:PID=0403:6010"),
                         'uid port_state="present USB VID:PID=0403:6010"')

    def test_an_empty_value_is_quoted(self):
        self.assertEqual(capture.log_line("load", fs=""), 'load fs=""')


class Rotation(unittest.TestCase):
    def test_the_log_keeps_at_most_log_files_files(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "sub" / "board-runs.log"
            log = capture.open_log(path)
            try:
                line = "x" * 1000
                for _ in range(capture.LOG_BYTES * (capture.LOG_FILES + 2) // 1000):
                    log.info(line)
                files = sorted(p.name for p in path.parent.iterdir())
                self.assertEqual(len(files), capture.LOG_FILES)
                for p in path.parent.iterdir():
                    self.assertLessEqual(p.stat().st_size, capture.LOG_BYTES + 2000)
            finally:
                for h in list(log.handlers):
                    h.close()
                    log.removeHandler(h)


if __name__ == "__main__":
    logging.raiseExceptions = True
    unittest.main()
