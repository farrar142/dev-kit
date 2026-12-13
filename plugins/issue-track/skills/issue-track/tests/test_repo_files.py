import subprocess
import unittest
from pathlib import Path

PLUGIN = Path(__file__).resolve().parents[3]


def git(*args: str) -> str:
    return subprocess.run(
        ["git", "-C", str(PLUGIN), *args], check=True, capture_output=True, text=True
    ).stdout


class RepoFilesTest(unittest.TestCase):
    def test_shebang_scripts_are_executable(self) -> None:
        not_executable = []
        for line in git("ls-files", "-s").splitlines():
            meta, path = line.split("\t", 1)
            with (PLUGIN / path).open("rb") as f:
                if f.read(2) == b"#!" and not meta.startswith("100755"):
                    not_executable.append(path)
        self.assertEqual(not_executable, [])

    def test_scripts_check_out_with_lf(self) -> None:
        for name in ("a.py", "a.sh", "a.js"):
            self.assertIn("eol: lf", git("check-attr", "eol", "--", name), name)


if __name__ == "__main__":
    unittest.main()
