"""Fixed-input tests for the commit hooks, so a regression in them fails CI.

Run: python -m unittest discover -s tools/git-hooks -p "test_*.py"

Values the pre-commit hook refuses (home paths, e-mails, public IPs, keys) are
assembled at run time: written literally, they would make this file uncommittable.
"""
import os
import subprocess
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
os.environ["DPC_COMMIT_DENYLIST"] = str(HERE / "no-such-denylist.txt")

import commit_msg_check as msg  # noqa: E402
import private_data_check as private  # noqa: E402

HOME = "C:/Users/" + "alice" + "/project"
MAIL = "bob" + "@" + "corp.io"
PUBLIC_IP = ".".join(["93", "184", "216", "34"])
API_KEY = "sk-" + "ant-" + "a" * 24


def kinds(line):
    return [kind for kind, _ in private.findings_in(line, private.denylist())]


class CommitMessage(unittest.TestCase):
    def test_cyrillic_is_refused(self):
        refusals, _ = msg.check("fix: thing\n\n\u043f\u0440\u0438\u0447\u0438\u043d\u0430\n")
        self.assertEqual(len(refusals), 1)

    def test_quoted_teammate_warns_without_refusing(self):
        refusals, warnings = msg.check('fix: thing\n\nAnti: "ship it"\n')
        self.assertEqual(refusals, [])
        self.assertEqual(len(warnings), 1)

    def test_typography_is_not_script(self):
        refusals, warnings = msg.check("fix: em dash \u2014 and \u00abguillemets\u00bb, \u00a7 7\n")
        self.assertEqual((refusals, warnings), ([], []))

    def test_git_template_is_ignored_in_any_language(self):
        template = ("\n# \u0412\u0432\u0435\u0434\u0438\u0442\u0435 \u0441\u043e\u043e\u0431\u0449\u0435\u043d\u0438\u0435\n"
                    "# #12 is not a reference here\n#\n# On branch main\n#\tmodified: a.txt\n")
        refusals, _ = msg.check("fix: thing\n" + template)
        self.assertEqual(refusals, [])
        self.assertEqual(msg.chat_numbers("fix: thing\n" + template), [])

    def test_a_hash_line_git_would_store_is_checked(self):
        # `git commit -m` keeps lines starting with `#`; only git's own template is dropped.
        refusals, _ = msg.check("fix: thing\n# \u043a\u043e\u043c\u043c\u0435\u043d\u0442\u0430\u0440\u0438\u0439\n")
        self.assertEqual(len(refusals), 1)
        self.assertEqual(len(msg.chat_numbers("#112: do the thing\n")), 1)
        self.assertEqual(len(msg.chat_numbers("fix: thing\n\n#112 discussion in the body\n")), 1)

    def test_bare_chat_number_is_refused(self):
        self.assertEqual(len(msg.chat_numbers("fix: Zcode review #109\n\nMike, team chat #47.\n")), 2)

    def test_named_issue_and_plain_number_pass(self):
        text = ("fix: thing (team chat 109)\n\nFixes #12. See issue #7 and PR #8, pull request #9.\n"
                "Closes #3; resolved #4.\n")
        self.assertEqual(msg.chat_numbers(text), [])

    def test_named_reference_with_a_colon_or_a_plural_passes(self):
        text = "fix: x\n\nFixes: #12\nCloses: #13\nSee issues #7 and PRs #8.\n"
        self.assertEqual(msg.chat_numbers(text), [])

    def test_a_keyword_earlier_in_the_line_does_not_cover_a_later_number(self):
        self.assertEqual(len(msg.chat_numbers("fix: issue tracker, see #12\n")), 1)

    def test_hash_inside_a_word_entity_or_url_passes(self):
        self.assertEqual(msg.chat_numbers("fix: C# 7, &#38; and https://x.org/a#12 and a##3\n"), [])

    def test_trailers_do_not_count_as_body(self):
        self.assertEqual(msg.body_lines("fix: x\n\nwhy\n\nCo-Authored-By: A <a@example.com>\n"), 1)


class PrivateData(unittest.TestCase):
    def test_refused_values(self):
        self.assertEqual(kinds("path " + HOME), ["home path with a user name"])
        self.assertEqual(kinds("mail " + MAIL), ["e-mail address"])
        self.assertEqual(kinds("host " + PUBLIC_IP), ["public IP address"])
        self.assertEqual(kinds("key " + API_KEY), ["API key"])

    def test_placeholders_pass(self):
        for line in ("C:/Users/<user>/project", "/home/runner/work", "someone@example.com",
                     "192.0.2.10", "8.8.8.8", "10.0.0.1", "version 2.3.0", "noreply@anthropic.com"):
            self.assertEqual(kinds(line), [], line)

    def test_added_lines_reads_only_additions(self):
        diff = ("diff --git a/x.ts b/x.ts\n+++ b/x.ts\n@@ -3,2 +3,3 @@\n"
                " kept\n-removed " + MAIL + "\n+added " + MAIL + "\n+second\n")
        self.assertEqual(private.added_lines(diff), [("x.ts:4", "added " + MAIL), ("x.ts:5", "second")])

    def test_missing_denylist_is_empty_not_an_error(self):
        self.assertEqual(private.denylist(), [])


class Wrappers(unittest.TestCase):
    """git skips a hook without the executable bit; /bin/sh fails on CRLF."""

    def test_index_mode_and_line_endings(self):
        try:
            out = subprocess.run(["git", "ls-files", "-s", "--eol", "--", str(HERE)], cwd=HERE,
                                 capture_output=True, text=True, check=True).stdout
        except (OSError, subprocess.CalledProcessError):
            self.skipTest("not a git checkout")
        rows = {line.split("\t")[-1].rsplit("/", 1)[-1]: line for line in out.splitlines()}
        for name in ("commit-msg", "pre-commit"):
            self.assertIn(name, rows)
            self.assertTrue(rows[name].startswith("100755"), rows[name])
            self.assertIn("i/lf", rows[name])


if __name__ == "__main__":
    unittest.main()
