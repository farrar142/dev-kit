"""relay-next.py 시험: 인계 파일 파싱, 남은 티켓이 없으면 띄우지 않음, tip 불일치면 멈춤.

    python3 -m unittest discover -s plugins/issue-track/skills/issue-track/tests
"""
import importlib.util
import os
import subprocess
import tempfile
import unittest
from types import SimpleNamespace

SCRIPT = os.path.join(os.path.dirname(__file__), "..", "scripts", "relay-next.py")
spec = importlib.util.spec_from_file_location("relay_next", SCRIPT)
relay_next = importlib.util.module_from_spec(spec)
spec.loader.exec_module(relay_next)

RELAY = """# relay
저장소: farrar142/demo
브랜치: chain-a
기준: main
tip: {tip}
지시서: /tmp/spec.md
끝낸 티켓: #1, #2
남은 티켓: {remaining}

## 빨강 목록
- test_x
## 먼저 볼 것
- foo.py
"""


def git(cwd, *a):
    return subprocess.run(["git", "-C", cwd, *a], check=True, capture_output=True, text=True).stdout.strip()


class RelayNextTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.wt = os.path.join(self.tmp.name, "wt")
        os.mkdir(self.wt)
        git(self.wt, "init", "-q", "-b", "chain-a")
        git(self.wt, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "x")
        self.head = git(self.wt, "rev-parse", "HEAD")
        self.relay = os.path.join(self.tmp.name, "relay.md")
        self.calls = []

    def tearDown(self):
        self.tmp.cleanup()

    def write(self, tip=None, remaining="#3, #4"):
        with open(self.relay, "w", encoding="utf-8") as f:
            f.write(RELAY.format(tip=tip or self.head[:10], remaining=remaining))

    def run_main(self, *extra):
        def fake(cmd, **kw):
            self.calls.append(cmd)
            return SimpleNamespace(returncode=0, stdout="{}", stderr="")
        return relay_next.main([self.relay, "--worktree", self.wt, *extra], run=fake)

    def test_parse(self):
        r = relay_next.parse_relay(RELAY.format(tip="abc1234", remaining="#3, #4"))
        self.assertEqual(r["remaining"], ["#3", "#4"])
        self.assertEqual(r["done"], ["#1", "#2"])
        self.assertEqual((r["repo"], r["branch"], r["spec"]), ("farrar142/demo", "chain-a", "/tmp/spec.md"))

    def test_parse_missing_required(self):
        with self.assertRaises(relay_next.RelayError):
            relay_next.parse_relay("저장소: a/b\n")

    def test_launches_same_branch_worktree(self):
        self.write()
        self.assertEqual(self.run_main(), 0)
        cmd = self.calls[0]
        self.assertIn(f"path:{self.wt}", cmd)
        spec_text = open(os.path.join(self.tmp.name, "relay-spec.md"), encoding="utf-8").read()
        self.assertIn(self.relay, spec_text)
        self.assertIn("/tmp/spec.md", spec_text)

    def test_empty_remaining_does_not_launch(self):
        self.write(remaining="없음")
        self.assertEqual(self.run_main(), 0)
        self.assertEqual(self.calls, [])

    def test_tip_mismatch_stops(self):
        self.write(tip="deadbeef00")
        self.assertEqual(self.run_main(), 3)
        self.assertEqual(self.calls, [])

    def test_branch_mismatch_stops(self):
        self.write()
        git(self.wt, "checkout", "-q", "-b", "other")
        self.assertEqual(self.run_main(), 3)
        self.assertEqual(self.calls, [])

    def test_bad_relay_file(self):
        with open(self.relay, "w", encoding="utf-8") as f:
            f.write("아무 말\n")
        self.assertEqual(self.run_main(), 2)


if __name__ == "__main__":
    unittest.main()
