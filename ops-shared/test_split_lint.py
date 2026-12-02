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

    def check(self, name, text):
        """`# 걸림`이 붙은 줄(package.json 은 `"hit` 로 시작하는 스크립트)만 걸려야 한다."""
        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / name
            path.write_text(text, encoding="utf-8")
            expected = [n for n, line in enumerate(text.splitlines(), 1)
                        if line.endswith("# 걸림") or line.lstrip().startswith('"hit')]
            result = run(path)
            self.assertEqual(flagged(result), expected, result.stdout)
            self.assertEqual(result.returncode, 1 if expected else 0)

    def test_config_files(self):
        self.check("pyproject.toml", '''[dependency-groups]
dev = [
    "pytest-xdist>=3.6",  # 걸림
]
[tool.pytest.ini_options]
addopts = "-q -n auto -m \\"not live\\""  # 걸림
[a]
addopts = [
    "-q",
    "-n", "4",  # 걸림
    "--numprocesses=2",  # 걸림
]
[b]
addopts = "-p xdist"  # 걸림
[c]
addopts = "-q -p no:xdist"
# allow-split: 야간 벤치
extra = ["pytest-xdist"]
''')
        self.check("pytest.ini", "[pytest]\naddopts =\n    -q\n    -n auto  # 걸림\n; pytest-xdist\n")
        self.check("setup.cfg", "[tool:pytest]\n# allow-split: 승인\naddopts = -n 2\n")
        self.check("tox.ini", "[testenv]\ndeps = pytest_xdist  # 걸림\ncommands = pytest -n 2  # 걸림\n")
        self.check("requirements-dev.txt", "pytest\npytest-xdist==3.6  # 걸림\n")

    def test_package_scripts(self):
        self.check("package.json", '''{
  "scripts": {
    "hit": "playwright test --shard=1/2",
    "//": "# allow-split: 승인",
    "allowed": "vitest --shard 1/2",
    "test": "vitest run"
  },
  "devDependencies": {"x": "--shard"}
}
''')
        self.check("package.json", '''{"scripts": {
    "//": "# allow-split:",
    "hit": "jest --shard=1/2"
}}
''')

    def test_dynamic_matrix_only_in_test_jobs(self):
        self.check("ci.yml", '''jobs:
  checks:
    strategy:
      matrix:
        include: ${{ fromJSON(needs.plan.outputs.matrix).include }}  # 걸림
  e2e:
    strategy:
      matrix: ${{ fromJSON(needs.plan.outputs.e2e) }}  # 걸림
  unit:
    strategy:
      matrix:
        file: ${{ fromJSON(needs.plan.outputs.files) }}  # 걸림
    steps:
      - run: uv run pytest
  image:
    needs: test
    strategy:
      matrix:
        include: ${{ fromJSON(needs.plan.outputs.images) }}
    steps:
      - run: docker build .
  allowed-e2e:
    strategy:
      # allow-split: 브라우저 종류 목록
      matrix: ${{ fromJSON(needs.plan.outputs.browsers) }}
''')

    def test_repository_root_reads_configs_but_not_dependencies(self):
        with tempfile.TemporaryDirectory() as root:
            for name in (".github/workflows/a.yml", "backend/pyproject.toml",
                         "node_modules/x/package.json", ".venv/y/setup.cfg"):
                (Path(root) / name).parent.mkdir(parents=True, exist_ok=True)
            (Path(root) / ".github/workflows/a.yml").write_text("run: true\n")
            (Path(root) / "backend/pyproject.toml").write_text('addopts = "-n 2"\n')
            (Path(root) / "node_modules/x/package.json").write_text('{"scripts":{"t":"x --shard=1/2"}}')
            (Path(root) / ".venv/y/setup.cfg").write_text("addopts = -n 2\n")
            result = run(root)
            self.assertEqual(flagged(result), [1], result.stdout)
            self.assertIn("backend/pyproject.toml:1:", result.stdout)

    def workers_repo(self, config, workflow, extra=None):
        """픽스처를 저장소 모양으로 놓고 {파일: 걸린 줄}과 걸려야 할 {파일: 줄}을 돌려준다."""
        files = {
            "web/playwright.config.ts": (FIXTURES / config).read_text(encoding="utf-8"),
            ".github/workflows/ci.yml": (FIXTURES / workflow).read_text(encoding="utf-8"),
            **(extra or {}),
        }
        with tempfile.TemporaryDirectory() as root:
            for name, text in files.items():
                (Path(root) / name).parent.mkdir(parents=True, exist_ok=True)
                (Path(root) / name).write_text(text, encoding="utf-8")
            result = run(root)
        actual, expected = {}, {}
        for name, number in re.findall(r"^(.+?):(\d+): ", result.stdout, re.M):
            actual.setdefault(name.removeprefix(root + "/"), []).append(int(number))
        for name, text in files.items():
            marked = [n for n, line in enumerate(text.splitlines(), 1)
                      if re.search(r"(?:#|//) 걸림$", line) or '"hit' in line]
            if marked:
                expected[name] = marked
        self.assertEqual(result.returncode, 1 if expected else 0, result.stdout)
        for name in sorted({*actual, *expected}):
            self.assertEqual(actual.get(name), expected.get(name), f"{name}\n{result.stdout}")

    def test_workers_flagged(self):
        self.workers_repo("workers-bad.ts", "workers-bad.yml", {
            "web/package.json": '''{
  "scripts": {
    "hit-pw": "playwright test --workers=3",
    "hit-env": "PW_WORKERS=2 playwright test",
    "hit-unit": "vitest run --maxWorkers 2",
    "e2e": "playwright test"
  },
  "jest": {
    "maxWorkers": "50%"  , "//": "hit"
  }
}
''',
            "web/scripts/ci/e2e.sh": "export PW_WORKERS=4  # 걸림\nset -e\nnpx playwright test --workers=\"$N\"  # 걸림\n",
            "web/vitest.config.ts": "export default {\n  test: {\n    maxWorkers: 4, // 걸림\n    poolOptions: { threads: { maxThreads: 2 } }, // 걸림\n  },\n};\n",
            "web/jest.config.js": "module.exports = {\n  testEnvironment: 'node',\n  maxWorkers: '50%', // 걸림\n};\n",
        })

    def test_workers_ordinary_passes(self):
        self.workers_repo("workers-ok.ts", "workers-ok.yml", {
            "web/package.json": '{"scripts":{"e2e":"playwright test --workers=1"},"jest":{"maxWorkers":1}}',
            "web/tools/e2e.sh": "npx playwright test --workers=4\n",
            "web/scripts/e2e.sh": "# npx playwright test --workers=4\nPW_WORKERS=${PW_WORKERS:-1}\n",
            "web/vite.config.ts": "export default { test: { maxWorkers: 1 } };\n",
        })

    def test_workers_allow_comment(self):
        self.workers_repo("workers-allow.ts", "workers-allow.yml", {
            "web/scripts/e2e.sh": "# allow-split: 승인\nnpx playwright test --workers=4\n",
        })

    def test_missing_workflows_is_not_a_pass(self):
        with tempfile.TemporaryDirectory() as root:
            self.assertEqual(run(root).returncode, 2)


if __name__ == "__main__":
    unittest.main()
