"""update-plugins.py 단위 시험. ssh·claude 실행을 가짜 Runner로 바꿔 끼운다.

    python3 -m unittest discover -s plugins/issue-track/skills/issue-track/tests
"""
import io
import importlib.util
import json
import os
import sys
import tempfile
import unittest
from unittest import mock
from contextlib import redirect_stdout

SCRIPTS = os.path.join(os.path.dirname(__file__), "..", "scripts")
spec = importlib.util.spec_from_file_location("update_plugins", os.path.join(SCRIPTS, "update-plugins.py"))
up = importlib.util.module_from_spec(spec)
sys.modules["update_plugins"] = up  # dataclass가 모듈을 찾는다
spec.loader.exec_module(up)


def inst(pid, version, updated="2026-01-01T00:00:00Z", scope="user", project=None):
    e = {"id": pid, "version": version, "scope": scope, "lastUpdated": updated}
    if project:
        e["projectPath"] = project
    return e


class FakeMachines:
    """기계마다 설치 목록을 들고, `claude plugin update`가 오면 새 판으로 바꾼다."""

    def __init__(self, machines, latest, fail=(), status=None, ps_hosts=(), markets=None, files=None):
        self.machines = machines  # host -> list[install]
        self.latest = latest  # (id) -> (version, lastUpdated)
        self.fail = set(fail)  # (host, 단계) — 단계: "market", "list", 플러그인 id
        self.status = status
        self.ps_hosts = set(ps_hosts)  # 셸 판별에 PowerShell로 답하는 기계
        self.markets = markets or {}  # host -> 마켓 클론 installLocation
        self.files = files or {}  # (host, 경로) -> 내용
        self.calls = []
        self.shells = []  # (host, argv[0], shell)

    def __call__(self, host, argv, cwd=None, shell=up.POSIX):
        self.calls.append((host, tuple(argv), cwd))
        self.shells.append((host, argv[0], shell))
        if shell == up.RAW:
            return up.Result(0, "5\r\n" if host in self.ps_hosts else ".PSVersion.Major\n", "")
        if argv[:4] == ["claude", "plugin", "marketplace", "list"]:
            loc = self.markets.get(host)
            return up.Result(0, json.dumps([{"name": "kit", "installLocation": loc}] if loc else []), "")
        if argv[:3] == ["claude", "plugin", "marketplace"]:
            if (host, "market") in self.fail:
                return up.Result(255, "", "ssh: connect to host remote-2 port 22: Connection refused")
            return up.Result(0, "updated", "")
        if argv[:4] == ["claude", "plugin", "list", "--json"]:
            if (host, "list") in self.fail:
                return up.Result(1, "", "boom")
            return up.Result(0, json.dumps(self.machines[host]), "")
        if argv[:3] == ["claude", "plugin", "update"]:
            pid = argv[3]
            if (host, pid) in self.fail:
                return up.Result(1, "", "Error: network down")
            for e in self.machines[host]:
                if e["id"] == pid and e["scope"] == argv[5] and up.is_older(e["version"], self.latest[pid][0]):
                    e["version"], e["lastUpdated"] = self.latest[pid]
            return up.Result(0, "ok", "")
        if argv[0] in ("cat", "Get-Content") or (len(argv) > 1 and argv[1] == "-c"):
            text = self.files.get((host, argv[-1]))
            return up.Result(0, text, "") if text is not None else up.Result(1, "", "no such file")
        if argv[-2:] == ["status", "--json"]:
            if self.status is None:
                return up.Result(127, "", f"{argv[-3]}: not found")
            return up.Result(0, json.dumps(self.status), "")
        raise AssertionError(f"모르는 명령 {argv}")


def row(out, *cells):
    """표에서 앞 칸들이 cells인 줄을 칸 목록으로."""
    for l in out.splitlines():
        if l.split()[:len(cells)] == list(cells):
            return l.split()
    raise AssertionError(f"{cells} 줄 없음:\n{out}")


def run_main(fake, args, config=None):
    with tempfile.TemporaryDirectory() as d:
        path = os.path.join(d, "c.json")
        with open(path, "w") as f:
            json.dump(config or {}, f)
        buf = io.StringIO()
        with redirect_stdout(buf), mock.patch.dict(os.environ, {"CLAUDE_CONFIG_DIR": d}):
            code = up.main(["--config", path, *args], run=fake)
        return code, buf.getvalue()


LATEST = {"issue-track@kit": ("0.8.0", "2026-02-01T00:00:00Z"),
          "sample-plugin@kit": ("0.9.0", "2026-02-01T00:00:00Z")}


def write(root, rel, text):
    p = os.path.join(root, rel)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w", encoding="utf-8") as f:
        f.write(text)


class SkillCopy(unittest.TestCase):
    def test_sync_overwrites_changed_keeps_extra_and_writes_version(self):
        with tempfile.TemporaryDirectory() as t:
            src, dst = os.path.join(t, "src"), os.path.join(t, "dst")
            write(src, "SKILL.md", "new")
            write(src, "scripts/wait-ci.py", "new")
            write(src, "reference/orca-worker.md", "doc")
            write(dst, "SKILL.md", "old")
            write(dst, "scripts/wait-ci.py", "new")
            write(dst, "scripts/worker-stats.py", "mine")
            write(dst, ".bak-1/x.py", "keep")
            write(dst, "scripts/__pycache__/x.pyc", "c")
            written, extra = up.sync_skill_copy(src, dst, "0.12.1")
            self.assertEqual(sorted(written), ["SKILL.md", "VERSION", os.path.join("reference", "orca-worker.md")])
            self.assertEqual(extra, [os.path.join("scripts", "worker-stats.py")])
            self.assertEqual(open(os.path.join(dst, "SKILL.md")).read(), "new")
            self.assertEqual(open(os.path.join(dst, "scripts/worker-stats.py")).read(), "mine")
            self.assertEqual(open(os.path.join(dst, "VERSION")).read().strip(), "0.12.1")
            self.assertEqual(up.sync_skill_copy(src, dst, "0.12.1")[0], [])  # 두 번째는 할 일 없음

    def test_main_syncs_local_copy_from_install_path_and_names_extras(self):
        with tempfile.TemporaryDirectory() as t:
            src, dst = os.path.join(t, "cache", "issue-track", "0.8.0", "skills", "issue-track"), os.path.join(t, "copy")
            write(src, "scripts/wait-ci.py", "v8")
            write(dst, "scripts/wait-ci.py", "v1")
            write(t, "cache/issue-track/0.7.0/skills/issue-track/scripts/wait-ci.py", "v1")
            write(dst, "scripts/worker-stats.py", "mine")
            e = inst("issue-track@kit", "0.7.0")
            e["installPath"] = os.path.join(t, "cache", "issue-track", "0.8.0")
            fake = FakeMachines({"local": [e]}, LATEST)
            code, out = run_main(fake, ["--local-only", "--no-sessions"], {"update": {"marketplace": "kit", "skill_copy": dst}})
            self.assertEqual(code, 0)
            self.assertEqual(open(os.path.join(dst, "scripts/wait-ci.py")).read(), "v8")
            self.assertIn("0.8.0 판에 맞춤", out)
            self.assertIn("worker-stats.py", out)
            self.assertTrue(os.path.exists(os.path.join(dst, "scripts/worker-stats.py")))

    def test_main_without_copy_folder_says_nothing(self):
        fake = FakeMachines({"local": [inst("issue-track@kit", "0.7.0")]}, LATEST)
        code, out = run_main(fake, ["--local-only", "--no-sessions"], {"update": {"marketplace": "kit", "skill_copy": "/nonexistent/x"}})
        self.assertNotIn("스킬 복사본", out)


class AgentCopy(unittest.TestCase):
    def test_sync_overwrites_only_existing_names_and_keeps_backup(self):
        with tempfile.TemporaryDirectory() as t:
            src, dst, bak = os.path.join(t, "src"), os.path.join(t, "dst"), os.path.join(t, "state", "bak")
            write(src, "issue-worker.md", "a\nnew rule\n")
            write(src, "errand.md", "same\n")
            write(src, "other.md", "x\n")
            write(dst, "issue-worker.md", "a\nmy local rule\n")
            write(dst, "errand.md", "same\n")
            lines = up.sync_agent_copies(src, dst, bak, "20261121")
            self.assertEqual(open(os.path.join(dst, "issue-worker.md")).read(), "a\nnew rule\n")
            self.assertEqual(open(os.path.join(bak, "issue-worker.md.20261121")).read(), "a\nmy local rule\n")
            self.assertFalse(os.path.exists(os.path.join(dst, "other.md")))  # 없는 이름은 만들지 않는다
            text = "\n".join(lines)
            self.assertIn("errand.md: 이미 같다", text)
            write(dst, "issue-worker.md", "again\n")
            up.sync_agent_copies(src, dst, bak, "20261121")
            self.assertTrue(os.path.exists(os.path.join(bak, "issue-worker.md.20261121-2")))  # 사본을 덮지 않는다
            self.assertEqual(sorted(os.listdir(dst)), ["errand.md", "issue-worker.md"])  # 옆에 남기지 않는다

    def test_main_syncs_agent_copy_from_install(self):
        with tempfile.TemporaryDirectory() as t:
            root = os.path.join(t, "cache", "issue-track", "0.8.0")
            write(root, "agents/issue-worker.md", "chain mode\n")
            agents = os.path.join(t, "agents")
            write(agents, "issue-worker.md", "old\n")
            write(t, "cache/issue-track/0.7.0/agents/issue-worker.md", "old\n")
            e = inst("issue-track@kit", "0.8.0")
            e["installPath"] = root
            fake = FakeMachines({"local": [e]}, LATEST)
            code, out = run_main(fake, ["--local-only", "--no-sessions"],
                                 {"update": {"marketplace": "kit", "skill_copy": "/nonexistent/x", "agent_copy": agents,
                                             "agent_backup": os.path.join(t, "bak")}})
            self.assertEqual(open(os.path.join(agents, "issue-worker.md")).read(), "chain mode\n")
            self.assertIn("에이전트 복사본", out)
            self.assertIn("0.8.0", out)

    def test_not_installed_uses_local_market_clone(self):
        with tempfile.TemporaryDirectory() as t:
            clone = os.path.join(t, "clone")
            write(clone, ".claude-plugin/marketplace.json",
                  json.dumps({"plugins": [{"name": "issue-track", "source": "./plugins/issue-track"}]}))
            write(clone, "plugins/issue-track/.claude-plugin/plugin.json", json.dumps({"version": "0.9.0"}))
            write(clone, "plugins/issue-track/skills/issue-track/SKILL.md", "v9")
            write(clone, "plugins/issue-track/agents/issue-worker.md", "v9 agent")
            copy, agents = os.path.join(t, "copy"), os.path.join(t, "agents")
            write(copy, "SKILL.md", "v9")
            write(agents, "issue-worker.md", "")
            fake = FakeMachines({"local": [inst("sample-plugin@kit", "0.9.0")]}, LATEST, markets={"local": clone})
            code, out = run_main(fake, ["--local-only", "--no-sessions"],
                                 {"update": {"marketplace": "kit", "skill_copy": copy, "agent_copy": agents,
                                             "agent_backup": os.path.join(t, "bak")}})
            self.assertEqual(open(os.path.join(copy, "SKILL.md")).read(), "v9")
            self.assertEqual(open(os.path.join(copy, "VERSION")).read().strip(), "0.9.0")
            self.assertEqual(open(os.path.join(agents, "issue-worker.md")).read(), "v9 agent")
            self.assertIn("마켓 클론", out)
            self.assertNotIn("건너뛴다", out)


class CopyOnlyLines(unittest.TestCase):
    def run_copy(self, t, skill_text, agent_text):
        root = os.path.join(t, "cache", "issue-track", "0.8.0")
        write(root, "skills/issue-track/SKILL.md", "a\nnew\n")
        write(root, "skills/issue-track/extra.py", "x\n")
        write(root, "agents/issue-worker.md", "a\nnew\n")
        write(t, "cache/issue-track/0.7.0/skills/issue-track/SKILL.md", "a\nold\n")
        write(t, "cache/issue-track/0.7.0/agents/issue-worker.md", "a\nold\n")
        self.copy, self.agents = os.path.join(t, "copy"), os.path.join(t, "agents")
        write(self.copy, "SKILL.md", skill_text)
        write(self.agents, "issue-worker.md", agent_text)
        e = inst("issue-track@kit", "0.8.0")
        e["installPath"] = root
        fake = FakeMachines({"local": [e]}, LATEST)
        return run_main(fake, ["--local-only"],
                        {"update": {"marketplace": "kit", "skill_copy": self.copy, "agent_copy": self.agents,
                                    "agent_backup": self.agents + "-bak"}})

    def read(self, d, name):
        with open(os.path.join(d, name), encoding="utf-8") as f:
            return f.read()

    def test_copy_only_lines_stop_every_copy_write_and_print_all_lines(self):
        mine = "".join(f"mine {n}\n" for n in range(8))
        for skill, agent in (("a\n" + mine, "a\nold\n"), ("a\nold\n", "a\n" + mine)):
            with tempfile.TemporaryDirectory() as t:
                code, out = self.run_copy(t, skill, agent)
                self.assertEqual(code, 1, out)
                self.assertIn("mine 0", out)
                self.assertIn("mine 7", out)
                self.assertEqual(self.read(self.copy, "SKILL.md"), skill)
                self.assertEqual(self.read(self.agents, "issue-worker.md"), agent)
                self.assertEqual(sorted(os.listdir(self.copy)), ["SKILL.md"])
                self.assertEqual(os.listdir(self.agents), ["issue-worker.md"])

    def test_lines_from_an_older_plugin_version_are_overwritten(self):
        with tempfile.TemporaryDirectory() as t:
            code, out = self.run_copy(t, "a\nold\n", "a\nold\n")
            self.assertEqual(code, 0, out)
            self.assertEqual(self.read(self.copy, "SKILL.md"), "a\nnew\n")
            self.assertEqual(self.read(self.agents, "issue-worker.md"), "a\nnew\n")


class UpdatePlugins(unittest.TestCase):
    def test_updates_every_machine_and_prints_version_table(self):
        fake = FakeMachines({
            "local": [inst("issue-track@kit", "0.7.0"), inst("other@else", "1.0.0")],
            "remote-1": [inst("issue-track@kit", "0.8.0"), inst("sample-plugin@kit", "0.8.0")],
        }, LATEST)
        code, out = run_main(fake, ["--hosts", "remote-1", "--no-sessions"], {"update": {"marketplace": "kit"}})
        self.assertEqual(code, 0)
        self.assertIn(("remote-1", ("claude", "plugin", "marketplace", "update", "kit"), None), fake.calls)
        self.assertEqual(row(out, "local", "issue-track"), ["local", "issue-track", "user", "-", "0.7.0→0.8.0", "0.8.0", "최신"])
        self.assertEqual(row(out, "remote-1", "issue-track"), ["remote-1", "issue-track", "user", "-", "0.8.0", "0.8.0", "최신"])
        self.assertEqual(row(out, "remote-1", "sample-plugin"), ["remote-1", "sample-plugin", "user", "-", "0.8.0→0.9.0", "0.9.0", "최신"])
        self.assertNotIn("other", out)  # 다른 마켓 플러그인은 건드리지 않는다

    def test_local_scope_update_runs_in_project_folder_with_scope_flag(self):
        fake = FakeMachines({"local": [inst("sample-plugin@kit", "0.8.0", scope="local", project="/w/app")]}, LATEST)
        code, out = run_main(fake, ["--marketplace", "kit", "--local-only", "--no-sessions"])
        self.assertEqual(code, 0)
        self.assertIn(("local", ("claude", "plugin", "update", "sample-plugin@kit", "--scope", "local"), "/w/app"),
                      fake.calls)
        self.assertEqual(row(out, "local", "sample-plugin"), ["local", "sample-plugin", "local", "app", "0.8.0→0.9.0", "0.9.0", "최신"])

    def test_one_machine_failing_does_not_stop_others(self):
        fake = FakeMachines({
            "local": [inst("issue-track@kit", "0.7.0")],
            "remote-1": [inst("issue-track@kit", "0.7.0")],
            "remote-2": [inst("issue-track@kit", "0.7.0")],
        }, LATEST, fail=[("remote-1", "market"), ("remote-2", "issue-track@kit")])
        code, out = run_main(fake, ["--no-sessions"],
                             {"update": {"marketplace": "kit", "hosts": ["remote-1", "remote-2"]}})
        self.assertEqual(code, 1)
        self.assertEqual(row(out, "local", "issue-track")[-1], "최신")
        self.assertEqual(row(out, "remote-1"), ["remote-1", "-", "-", "-", "-", "-", "실패"])
        self.assertEqual(row(out, "remote-2", "issue-track")[-1], "실패")
        self.assertIn("- remote-1: marketplace update 실패: ssh: connect to host remote-2 port 22: Connection refused", out)
        self.assertIn("- remote-2 issue-track (user): Error: network down", out)

    def test_missing_marketplace_is_config_error(self):
        code, _ = run_main(FakeMachines({}, LATEST), ["--local-only"])
        self.assertEqual(code, 2)

    def test_installs_missing_from_market_are_skipped_with_one_line(self):
        # 마켓에서 지운 플러그인(꺼진 옛 설치)은 갱신 명령을 보내지 않고 표에서 빼며, 기계마다 한 줄로 알린다.
        fake = FakeMachines({"local": [
            inst("issue-track@kit", "0.8.0"),
            inst("old-panel@kit", "0.5.0"),
            inst("old-panel@kit", "0.4.0", scope="local", project="/w/a"),
            inst("old-panel@kit", "0.4.0", scope="local", project="/w/b"),
        ]}, LATEST, markets={"local": "/m/kit"},
            files={("local", "/m/kit/.claude-plugin/marketplace.json"):
                   json.dumps({"plugins": [{"name": "issue-track", "version": "0.8.0"}]})})
        code, out = run_main(fake, ["--marketplace", "kit", "--local-only"])
        self.assertEqual(code, 0)
        updates = [c[1] for c in fake.calls if c[1][:3] == ("claude", "plugin", "update")]
        self.assertEqual(updates, [("claude", "plugin", "update", "issue-track@kit", "--scope", "user")])
        self.assertNotIn("old-panel  user", out.split("마켓에 없어")[0])
        self.assertIn("- local: old-panel 3곳(local×2, user)", out)
        self.assertNotIn("옛 판으로 떠 있는 세션", out)

    def test_unreadable_market_clone_skips_nothing(self):
        fake = FakeMachines({"local": [inst("sample-plugin@kit", "0.8.0")]}, LATEST)
        code, out = run_main(fake, ["--marketplace", "kit", "--local-only", "--no-sessions"])
        self.assertEqual(code, 0)
        self.assertIn(("local", ("claude", "plugin", "update", "sample-plugin@kit", "--scope", "user"), None), fake.calls)
        self.assertNotIn("마켓에 없어", out)

    def test_old_session_options_in_config_are_ignored(self):
        fake = FakeMachines({"local": [inst("issue-track@kit", "0.8.0")]}, LATEST)
        cfg = {"update": {"marketplace": "kit", "mail_profile": "x", "machines": {"local": "y"}, "session_plugin": "z"}}
        code, out = run_main(fake, ["--local-only"], cfg)
        self.assertEqual(code, 0)
        self.assertFalse(any("status" in c[1] for c in fake.calls))

    def test_remote_command_goes_through_ssh_with_cd(self):
        calls = []

        class P:
            returncode, stdout, stderr = 0, "", ""

        orig = up.subprocess.run
        up.subprocess.run = lambda argv, **kw: calls.append((argv, kw.get("cwd"))) or P()
        try:
            up.run_cmd("remote-1", ["claude", "plugin", "update", "a@kit", "--scope", "local"], "/w/my app")
            up.run_cmd("local", ["claude", "plugin", "list", "--json"], "/w/x")
        finally:
            up.subprocess.run = orig
        self.assertEqual(calls[0], (["ssh", "-o", "BatchMode=yes", "remote-1",
                                     "cd '/w/my app' && PATH=\"$HOME/.local/bin:$PATH\" claude plugin update a@kit --scope local"], None))
        self.assertEqual(calls[1], (["claude", "plugin", "list", "--json"], "/w/x"))

    def test_remote_command_prefixes_path_unexpanded_locally(self):
        calls = []

        class P:
            returncode, stdout, stderr = 0, "", ""

        orig = up.subprocess.run
        up.subprocess.run = lambda argv, **kw: calls.append(argv) or P()
        try:
            up.run_cmd("mac", ["claude", "plugin", "list", "--json"])
        finally:
            up.subprocess.run = orig
        self.assertEqual(calls[0][-1], 'PATH="$HOME/.local/bin:$PATH" claude plugin list --json')

    def test_remote_claude_setting_used_only_for_remote_hosts(self):
        calls = []

        def fake(host, argv, cwd=None, shell=up.POSIX):
            calls.append((host, argv[0]))
            return up.Result(0, "[]" if "list" in argv else "ok", "")

        up.update_machine(fake, "mac", "kit", "/opt/bin/claude")
        up.update_machine(fake, up.LOCAL, "kit", "/opt/bin/claude")
        self.assertEqual({c for h, c in calls if h == "mac"}, {"/opt/bin/claude"})
        self.assertEqual({c for h, c in calls if h == up.LOCAL}, {"claude"})

    def test_powershell_remote_line_has_no_path_prefix_and_sets_location(self):
        calls = []

        class P:
            returncode, stdout, stderr = 0, "", ""

        orig = up.subprocess.run
        up.subprocess.run = lambda argv, **kw: calls.append(argv) or P()
        try:
            up.run_cmd("win", ["claude", "plugin", "update", "sample-plugin@kit", "--scope", "local"],
                       "C:\\work\\it's proj", shell=up.POWERSHELL)
            up.run_cmd("win", ["claude", "plugin", "list", "--json"], shell=up.POWERSHELL)
            up.run_cmd("win", ["C:\\Program Files\\claude.exe", "plugin", "list"], shell=up.POWERSHELL)
        finally:
            up.subprocess.run = orig
        self.assertEqual(calls[0][:4], ["ssh", "-o", "BatchMode=yes", "win"])
        self.assertEqual(calls[0][-1], "Set-Location -LiteralPath 'C:\\work\\it''s proj' -ErrorAction Stop; "
                                       "claude plugin update sample-plugin@kit --scope local; exit $LASTEXITCODE")
        self.assertEqual(calls[1][-1], "claude plugin list --json; exit $LASTEXITCODE")
        self.assertEqual(calls[2][-1], "& 'C:\\Program Files\\claude.exe' plugin list; exit $LASTEXITCODE")
        self.assertNotIn("PATH=", "".join(c[-1] for c in calls))

    def test_shell_from_config_skips_probe_and_probe_detects_powershell(self):
        machines = {"local": [], "win": [inst("sample-plugin@kit", "0.8.0")],
                    "ps-auto": [inst("sample-plugin@kit", "0.8.0")], "linux": [inst("sample-plugin@kit", "0.8.0")]}
        fake = FakeMachines(machines, LATEST, ps_hosts={"ps-auto"})
        code, _ = run_main(fake, ["--hosts", "win,ps-auto,linux", "--no-sessions"],
                           {"update": {"marketplace": "kit", "shells": {"win": "powershell"}}})
        self.assertEqual(code, 0)
        probed = {h for h, _, sh in fake.shells if sh == up.RAW}
        self.assertEqual(probed, {"ps-auto", "linux"})  # 설정에 있는 win과 로컬은 묻지 않는다
        used = {h: {sh for hh, a, sh in fake.shells if hh == h and sh != up.RAW} for h in machines}
        self.assertEqual(used, {"local": {up.POSIX}, "win": {up.POWERSHELL},
                                "ps-auto": {up.POWERSHELL}, "linux": {up.POSIX}})

    def test_windows_local_scope_updates_in_its_folder_and_every_scope_is_listed(self):
        fake = FakeMachines({"local": [], "win": [
            inst("sample-plugin@kit", "0.8.0"),
            inst("sample-plugin@kit", "0.8.0", scope="local", project="C:\\work\\proj"),
        ]}, LATEST, ps_hosts={"win"})
        code, out = run_main(fake, ["--marketplace", "kit", "--hosts", "win", "--no-sessions"])
        self.assertEqual(code, 0)
        self.assertIn(("win", ("claude", "plugin", "update", "sample-plugin@kit", "--scope", "local"), "C:\\work\\proj"),
                      fake.calls)
        self.assertIn(("win", ("claude", "plugin", "update", "sample-plugin@kit", "--scope", "user"), None), fake.calls)
        self.assertEqual(row(out, "win", "sample-plugin", "user"), ["win", "sample-plugin", "user", "-", "0.8.0→0.9.0", "0.9.0", "최신"])
        self.assertEqual(row(out, "win", "sample-plugin", "local"), ["win", "sample-plugin", "local", "proj", "0.8.0→0.9.0", "0.9.0", "최신"])

    def test_older_than_market_clone_fails_with_code_1(self):
        # 갱신 명령은 성공했지만 local 범위가 마켓 클론의 판(plugin.json)보다 옛 판으로 남는다.
        clone = "C:\\Users\\me\\.claude\\plugins\\marketplaces\\kit"
        fake = FakeMachines({"local": [], "win": [
            inst("sample-plugin@kit", "0.9.0"),
            inst("sample-plugin@kit", "0.8.0", scope="local", project="C:\\work\\proj"),
        ]}, {"sample-plugin@kit": ("0.8.0", "2026-02-01T00:00:00Z")}, ps_hosts={"win"},
            markets={"win": clone},
            files={("win", clone + "/.claude-plugin/marketplace.json"):
                   json.dumps({"plugins": [{"name": "sample-plugin", "source": "./plugins/sample-plugin"}]}),
                   ("win", clone + "/plugins/sample-plugin/.claude-plugin/plugin.json"): json.dumps({"version": "0.9.0"})})
        code, out = run_main(fake, ["--marketplace", "kit", "--hosts", "win", "--no-sessions"])
        self.assertEqual(code, 1)
        self.assertEqual(row(out, "win", "sample-plugin", "user")[-2:], ["0.9.0", "최신"])
        self.assertEqual(row(out, "win", "sample-plugin", "local")[-3:], ["0.8.0", "0.9.0", "옛판"])
        self.assertIn("- win sample-plugin (local:proj) 0.8.0", out)
        self.assertIn(("win", "Get-Content", up.POWERSHELL), fake.shells)

    def test_market_clone_newer_than_every_install_fails(self):
        fake = FakeMachines({"local": [inst("sample-plugin@kit", "0.8.0")]},
                            {"sample-plugin@kit": ("0.8.0", "2026-02-01T00:00:00Z")}, markets={"local": "/m/kit"},
                            files={("local", "/m/kit/.claude-plugin/marketplace.json"):
                                   json.dumps({"plugins": [{"name": "sample-plugin", "version": "1.0.0"}]})})
        code, out = run_main(fake, ["--marketplace", "kit", "--local-only", "--no-sessions"])
        self.assertEqual(code, 1)
        self.assertEqual(row(out, "local", "sample-plugin")[-3:], ["0.8.0", "1.0.0", "옛판"])

    def test_remote_list_failure_after_update_fails_with_code_1(self):
        fake = FakeMachines({"local": [], "win": [inst("sample-plugin@kit", "0.8.0")]}, LATEST,
                            fail=[("win", "list")], ps_hosts={"win"})
        code, out = run_main(fake, ["--marketplace", "kit", "--hosts", "win", "--no-sessions"])
        self.assertEqual(code, 1)
        self.assertEqual(row(out, "win")[-1], "실패")
        self.assertIn("- win: plugin list 실패: boom", out)

    def test_folder_name_handles_windows_and_posix_paths(self):
        self.assertEqual(up.folder_name("C:\\work\\proj\\"), "proj")
        self.assertEqual(up.folder_name("/w/app/"), "app")
        self.assertEqual(up.folder_name(""), "")

    def test_shells_read_from_config_ignores_unknown_values(self):
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "c.json")
            with open(path, "w") as f:
                json.dump({"update": {"shells": {"win": "powershell", "box": "cmd"}}}, f)
            self.assertEqual(up.load_update_config(path)["shells"], {"win": "powershell"})

    def test_remote_claude_read_from_config(self):
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "c.json")
            with open(path, "w") as f:
                json.dump({"update": {"remote_claude": "~/bin/claude"}}, f)
            self.assertEqual(up.load_update_config(path)["remote_claude"], "~/bin/claude")

    def test_non_utf8_output_does_not_raise(self):
        code = "import sys; sys.stdout.buffer.write(b'\\xff\\xfe\\xb0\\xa1 ok')"
        orig = up.subprocess.run
        real = orig
        up.subprocess.run = lambda argv, **kw: real([sys.executable, "-c", code], **kw)
        try:
            r = up.run_cmd(up.LOCAL, ["claude"])
        finally:
            up.subprocess.run = orig
        self.assertEqual(r.code, 0)
        self.assertIn("ok", r.out)


if __name__ == "__main__":
    unittest.main()
