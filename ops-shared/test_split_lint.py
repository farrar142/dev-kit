#!/usr/bin/env python3
"""split-lint.py 시험: `python3 ops-shared/test_split_lint.py`."""
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
FIXTURES = HERE / "split-lint-fixtures"


def run(*args):
    return subprocess.run([sys.executable, str(HERE / "split-lint.py"), *map(str, args)],
                          capture_output=True, text=True, timeout=30)


def flagged(result):
    return [int(m.group(1)) for m in re.finditer(r"^.+?:(\d+): ", result.stdout, re.M)]


class SplitLintTest(unittest.TestCase):
    def test_flags_exactly_marked_lines(self):
        path = FIXTURES / "bad.yml"
        expected = [n for n, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1)
                    if n > 1 and line.endswith("# 걸림")]
        result = run(path)
        self.assertEqual(result.returncode, 1)
        self.assertEqual(flagged(result), expected)
        self.assertIn(f"{path}:{expected[0]}: 시험 쪼개기 금지", result.stdout)

    def test_ordinary_workflow_passes(self):
        result = run(FIXTURES / "ok.yml")
        self.assertEqual((result.returncode, result.stdout), (0, ""))

    def test_allow_comment_with_reason_passes(self):
        result = run(FIXTURES / "allow.yml")
        self.assertEqual((result.returncode, result.stdout), (0, ""))

    def test_empty_reason_or_distant_comment_fails(self):
        result = run(FIXTURES / "empty-reason.yml")
        self.assertEqual(result.returncode, 1)
        self.assertEqual(flagged(result), [4, 6, 9])
        self.assertEqual(result.stdout.count("까닭이 비었다"), 2)

    def test_repository_root_reads_both_extensions(self):
        with tempfile.TemporaryDirectory() as root:
            folder = Path(root) / ".github" / "workflows"
            folder.mkdir(parents=True)
            (folder / "a.yml").write_text("run: pytest -q\n")
            (folder / "b.yaml").write_text("run: pytest -n 2\n")
            result = run(root)
            self.assertEqual(result.returncode, 1)
            self.assertIn("b.yaml:1:", result.stdout)

    def test_missing_workflows_is_not_a_pass(self):
        with tempfile.TemporaryDirectory() as root:
            self.assertEqual(run(root).returncode, 2)


if __name__ == "__main__":
    unittest.main()
