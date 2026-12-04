"""merge-gate.py: 「물어야 함 / 바로 병합」 두 갈래. gh는 가짜."""
import importlib.util
import json
import os
import sys
import unittest
from unittest import mock

SCRIPTS = os.path.join(os.path.dirname(__file__), "..", "scripts")
sys.path.insert(0, SCRIPTS)
spec = importlib.util.spec_from_file_location("merge_gate", os.path.join(SCRIPTS, "merge-gate.py"))
mg = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mg)


class MergeGate(unittest.TestCase):
    def run_gate(self, files, check="SUCCESS"):
        calls = []

        def fake_gh(*a):
            calls.append(a)
            if a[:2] == ("pr", "view"):
                merged = any(c[:2] == ("pr", "merge") for c in calls)
                return json.dumps({"state": "MERGED" if merged else "OPEN", "isDraft": False, "headRefOid": "abc",
                                   "url": "https://github.com/o/r/pull/3",
                                   "statusCheckRollup": [{"name": "ci", "status": "COMPLETED", "conclusion": check}]})
            if a[:2] == ("pr", "merge"):
                return ""
            if "/files" in a[1]:
                return json.dumps([{"filename": f} for f in files])
            return json.dumps({"allow_squash_merge": True})

        with mock.patch.object(mg, "gh", fake_gh), mock.patch("builtins.print"):
            code = mg.main(["3"])
        return code, [c for c in calls if c[:2] == ("pr", "merge")]

    def test_plain_change_merges(self):
        code, merges = self.run_gate(["src/app.py", "docs/deploy.md", "src/environment.ts", "scripts/wait-deploy.py", "tests/test_deploy.py"])
        self.assertEqual(code, 0)
        self.assertIn("--squash", merges[0])
        self.assertIn("abc", merges[0])

    def test_ops_change_asks(self):
        for f in ("app/migrations/0002_x.py", "docker/compose.prod.yaml", "web/Dockerfile", "scripts/deploy-prod.sh",
                  "Jenkinsfile", ".env.example", "nginx/default.conf", "Caddyfile", "ops/crontab", "infra/main.tf"):
            self.assertEqual(self.run_gate(["src/app.py", f]), (10, []), f)

    def test_red_ci_does_not_merge(self):
        self.assertEqual(self.run_gate(["a.py"], "FAILURE"), (1, []))


if __name__ == "__main__":
    unittest.main()
