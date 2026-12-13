#!/usr/bin/env python3
"""사슬 모드 이어달리기: 인계 파일(relay.md)을 읽어 다음 작업자를 같은 브랜치·같은 워크트리에 띄운다.

    relay-next.py <인계 파일> [--worktree 폴더] [--model 모델] [--on 환경] [--agent claude] [--dry-run]

인계 파일 모양(작업자가 티켓을 끝낼 때 쓴다. 저장소 밖
~/.cache/issue-track/<저장소>/<브랜치>/relay.md):

    저장소: owner/name
    브랜치: chain-a
    기준: main
    tip: <전체 또는 짧은 sha>
    워크트리: /abs/path          (선택. --worktree 가 이긴다)
    지시서: /abs/path/spec.md    (원래 사슬 지시서)
    끝낸 티켓: #1, #2
    남은 티켓: #3, #4            (순서대로. 비면 사슬이 끝난 것)

    ## 빨강 목록
    - 자유 서술
    ## 먼저 볼 것
    - 자유 서술

머리(첫 빈 줄 앞)의 `키: 값` 줄만 읽고, 나머지 절은 다음 작업자가 읽는다.

차례: 파싱 → 남은 티켓이 비면 띄우지 않고 0 → 워크트리 HEAD·브랜치가 인계의 tip·브랜치와 다르면 멈춤(3)
→ 지시서(인계 파일 경로 + 원래 지시서 경로만)를 인계 파일 옆에 쓰고 `orca orchestration worker-start`로 같은 워크트리(path:)에 띄운다.

종료 코드: 0 띄움 또는 남은 티켓 없음 / 2 인계 파일 오류 / 3 tip·브랜치 불일치 / 4 띄우기 실패.
"""
from __future__ import annotations

import argparse
import os
import re
import subprocess
import sys

KEYS = {
    "저장소": "repo", "브랜치": "branch", "기준": "base", "tip": "tip",
    "워크트리": "worktree", "지시서": "spec", "끝낸 티켓": "done", "남은 티켓": "remaining",
}
REQUIRED = ("repo", "branch", "tip", "spec")


class RelayError(Exception):
    pass


def parse_relay(text: str) -> dict:
    head: dict[str, str] = {}
    for line in text.splitlines():
        if not line.strip():
            if head:
                break
            continue
        if line.startswith("#") and not head:
            continue
        if line.startswith("#"):
            break
        k, sep, v = line.partition(":")
        if sep and k.strip() in KEYS:
            head[KEYS[k.strip()]] = v.strip()
    missing = [k for k in REQUIRED if not head.get(k)]
    if missing:
        raise RelayError("인계 파일에 빠진 항목: " + ", ".join(missing))
    for k in ("done", "remaining"):
        head[k] = ["#" + n for n in re.findall(r"\d+", head.get(k, ""))]
    return head


def git_out(worktree: str, *args: str) -> str:
    r = subprocess.run(["git", "-C", worktree, *args], capture_output=True, text=True)
    if r.returncode != 0:
        raise RelayError(f"git {' '.join(args)} 실패: {r.stderr.strip()}")
    return r.stdout.strip()


def tip_matches(tip: str, head: str) -> bool:
    tip, head = tip.lower(), head.lower()
    return len(tip) >= 7 and (head.startswith(tip) or tip.startswith(head))


def build_spec(relay_path: str, relay: dict) -> str:
    return (
        "이 지시서는 issue-track 순서대로 진행한다(agents/issue-worker.md 의 사슬 모드).\n"
        "이어달리기: 앞 작업자가 자기 티켓을 끝냈다. 같은 브랜치·같은 워크트리에서 「남은 티켓」의 첫 번호 하나를 한다.\n\n"
        f"- 인계 파일: {relay_path}\n"
        f"- 원래 사슬 지시서: {relay['spec']}\n"
    )


def main(argv: list[str] | None = None, run=subprocess.run) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("relay")
    ap.add_argument("--worktree")
    ap.add_argument("--model", default="sonnet")
    ap.add_argument("--agent", default="claude")
    ap.add_argument("--on")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args(argv)

    relay_path = os.path.abspath(os.path.expanduser(a.relay))
    try:
        with open(relay_path, encoding="utf-8") as f:
            relay = parse_relay(f.read())
    except (OSError, RelayError) as e:
        print(f"인계 파일 오류: {e}", file=sys.stderr)
        return 2

    if not relay["remaining"]:
        print("남은 티켓 없음 — 작업자를 띄우지 않는다.")
        return 0

    worktree = a.worktree or relay.get("worktree")
    if not worktree:
        print("워크트리를 모른다: --worktree 또는 인계 파일의 「워크트리」", file=sys.stderr)
        return 2
    worktree = os.path.abspath(os.path.expanduser(worktree))
    try:
        head = git_out(worktree, "rev-parse", "HEAD")
        branch = git_out(worktree, "rev-parse", "--abbrev-ref", "HEAD")
    except RelayError as e:
        print(f"워크트리 확인 실패: {e}", file=sys.stderr)
        return 3
    if branch != relay["branch"] or not tip_matches(relay["tip"], head):
        print(f"멈춤: 인계는 {relay['branch']}@{relay['tip']} 인데 워크트리는 {branch}@{head[:12]}.", file=sys.stderr)
        return 3

    spec_path = os.path.join(os.path.dirname(relay_path), "relay-spec.md")
    cmd = ["orca", "orchestration", "worker-start", "--spec-file", spec_path,
           "--worktree", f"path:{worktree}", "--agent", a.agent, "--model", a.model,
           "--task-title", f"{relay['repo']} {relay['branch']} 이어달리기 {relay['remaining'][0]}~", "--json"]
    if a.on:
        cmd += ["--on", a.on]
    if a.dry_run:
        print(" ".join(cmd))
        return 0
    with open(spec_path, "w", encoding="utf-8") as f:
        f.write(build_spec(relay_path, relay))
    r = run(cmd, capture_output=True, text=True)
    if r.returncode != 0:
        print(f"worker-start 실패: {r.stderr.strip() or r.stdout.strip()}", file=sys.stderr)
        return 4
    print(r.stdout.strip())
    return 0


if __name__ == "__main__":
    sys.exit(main())
