import contextlib
import importlib.util
import io
import json
import pathlib
import unittest
from unittest import mock

SCRIPT = pathlib.Path(__file__).resolve().parent.parent / "scripts" / "ci-jobs.py"
spec = importlib.util.spec_from_file_location("ci_jobs", SCRIPT)
ci_jobs = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ci_jobs)


def job(name, conclusion, end="00:01:00", status="completed", steps=()):
    return {
        "name": name, "status": status, "conclusion": conclusion,
        "startedAt": "2026-01-01T00:00:00Z",
        "completedAt": f"2026-01-01T{end}Z" if status == "completed" else "0001-01-01T00:00:00Z",
        "steps": [{"name": n, "conclusion": c} for n, c in steps],
    }


class CiJobs(unittest.TestCase):
    def call(self, argv, runs):
        calls = []

        def gh(*args):
            calls.append(args)
            if args[:2] == ("pr", "view"):
                return json.dumps({"headRefOid": "a" * 40})
            if args[0] == "api":
                return "b" * 40 + "\n"
            if args[:2] == ("run", "list"):
                return json.dumps([{"databaseId": i} for i in sorted(runs, reverse=True)])
            if int(args[2]) not in runs:
                raise RuntimeError("HTTP 404")
            return json.dumps({"databaseId": int(args[2]), "workflowName": f"wf{args[2]}", "jobs": runs[int(args[2])]})

        out = io.StringIO()
        with mock.patch.object(ci_jobs, "gh", gh), contextlib.redirect_stdout(out):
            code = ci_jobs.main(argv)
        return code, out.getvalue(), calls

    def verdict(self, *jobs):
        return self.call(["--run", "1"], {1: list(jobs)})[1].strip().splitlines()[-1]

    def test_table(self):
        failed = job("unit", "failure", "00:01:05", steps=[("checkout", "success"), ("pytest", "failure"), ("upload", "failure")])
        code, out, _ = self.call(["--run", "1"], {1: [failed, job("e2e", "cancelled", "00:00:30"), job("deploy", "skipped")]})
        self.assertEqual(code, 0)
        self.assertIn("| unit | failure | 1m05s | pytest |", out)
        self.assertIn("| e2e | cancelled | 30s | - |", out)
        self.assertIn("| deploy | skipped | - | - |", out)

    def test_all_cancelled(self):
        line = self.verdict(job("a", "failure"), job("b", "cancelled", "00:01:02"), job("early", "success", "00:00:10"))
        self.assertEqual(line, "run 1 (wf1): 첫 실패 a → 나머지 취소됨 1개(b)")

    def test_not_cancelled(self):
        line = self.verdict(job("late", "failure", "00:05:00"), job("a", "failure"), job("b", "success", "00:03:00"))
        self.assertIn("첫 실패 a → 취소 안 됨(끝까지 돎: late, b)", line)

    def test_partly_cancelled(self):
        line = self.verdict(job("a", "failure"), job("b", "cancelled", "00:01:02"), job("c", "success", "00:03:00"))
        self.assertIn("일부만 취소됨(취소: b / 끝까지 돎: c)", line)

    def test_still_running_nothing_left_and_green(self):
        self.assertIn("판정 전(아직 도는 잡: b)", self.verdict(job("a", "failure"), job("b", "", status="in_progress")))
        self.assertIn("취소할 잡 없음", self.verdict(job("a", "failure"), job("b", "success", "00:00:10")))
        self.assertEqual(self.verdict(job("a", "success")), "run 1 (wf1): 실패 없음")

    def test_pr_and_short_commit_collect_every_run(self):
        runs = {1: [job("a", "success")], 2: [job("b", "failure")]}
        for argv, sha in ((["--pr", "7"], "a" * 40), (["--commit", "bbbbbbb"], "b" * 40)):
            code, out, calls = self.call([*argv, "--repo", "o/r"], runs)
            self.assertEqual(code, 0)
            self.assertIn("| wf1 / a | success |", out)
            self.assertIn("run 2 (wf2): 첫 실패 b", out)
            listed = next(c for c in calls if c[:2] == ("run", "list"))
            self.assertIn(sha, listed)
            self.assertEqual(listed[-2:], ("--repo", "o/r"))

    def test_gone(self):
        self.assertEqual(self.call(["--run", "9"], {})[0], 4)
        self.assertEqual(self.call(["--pr", "7"], {})[0], 4)


if __name__ == "__main__":
    unittest.main()
