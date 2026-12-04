#!/usr/bin/env python3
"""run(또는 PR·커밋)의 잡 결론 표와 「첫 실패에서 나머지가 취소됐나」 판정.

    ci-jobs.py (--run ID | --pr 번호 | --commit SHA) [--repo owner/name]

표: 잡 · 결론 · 걸린 시간 · 첫 실패 단계(markdown). 판정은 run 마다 한 줄이다.
첫 실패 = 실패 잡 가운데 가장 먼저 끝난 것. 그 시각에 아직 안 끝난 잡이 취소됐는지 본다.
종료 코드: 0 표를 냈다(실패 잡이 있어도) / 4 조회하지 못했거나 run 이 없다.
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
from datetime import datetime
from typing import TypedDict

FAILED = {"failure", "timed_out", "startup_failure"}


class Step(TypedDict):
    name: str
    conclusion: str


class Job(TypedDict):
    name: str
    status: str
    conclusion: str
    startedAt: str
    completedAt: str
    steps: list[Step]


class Run(TypedDict):
    databaseId: int
    workflowName: str
    jobs: list[Job]


def gh(*args: str) -> str:
    r = subprocess.run(["gh", *args], capture_output=True, text=True, encoding="utf-8")
    if r.returncode != 0:
        raise RuntimeError(r.stderr.strip() or r.stdout.strip())
    return r.stdout


def when(stamp: str) -> datetime | None:
    # 안 끝난 잡의 시각은 비었거나 0001-01-01 이다.
    if not stamp or stamp.startswith("0001"):
        return None
    return datetime.fromisoformat(stamp.replace("Z", "+00:00"))


def duration(job: Job) -> str:
    start, end = when(job["startedAt"]), when(job["completedAt"])
    if job["conclusion"] == "skipped" or not start or not end:
        return "-"
    s = max(0, int((end - start).total_seconds()))
    return f"{s // 60}m{s % 60:02d}s" if s >= 60 else f"{s}s"


def first_failed_step(job: Job) -> str:
    return next((s["name"] for s in job.get("steps") or [] if s.get("conclusion") in FAILED), "-")


def verdict(run: Run) -> str:
    head = f"run {run['databaseId']} ({run['workflowName']})"
    failed = [(t, j) for j in run["jobs"] if j["conclusion"] in FAILED and (t := when(j["completedAt"]))]
    if not failed:
        running = sum(j["status"] != "completed" for j in run["jobs"])
        return f"{head}: 실패 없음" + (f"(아직 {running}개 안 끝남)" if running else "")
    t0, first = min(failed, key=lambda f: f[0])
    cancelled: list[str] = []
    finished: list[str] = []
    running_names: list[str] = []
    for j in run["jobs"]:
        if j is first or j["conclusion"] == "skipped":
            continue
        end = when(j["completedAt"])
        if j["status"] != "completed":
            running_names.append(j["name"])
        elif j["conclusion"] == "cancelled":
            cancelled.append(j["name"])
        elif end and end > t0:
            finished.append(j["name"])
    head += f": 첫 실패 {first['name']} → "
    if running_names:
        return head + f"판정 전(아직 도는 잡: {', '.join(running_names)})"
    if cancelled and not finished:
        return head + f"나머지 취소됨 {len(cancelled)}개({', '.join(cancelled)})"
    if cancelled:
        return head + f"일부만 취소됨(취소: {', '.join(cancelled)} / 끝까지 돎: {', '.join(finished)})"
    if finished:
        return head + f"취소 안 됨(끝까지 돎: {', '.join(finished)})"
    return head + "취소할 잡 없음(실패 때 남은 잡이 없었다)"


def render(runs: list[Run]) -> str:
    many = len(runs) > 1
    lines = ["| 잡 | 결론 | 걸린 시간 | 첫 실패 단계 |", "|---|---|---|---|"]
    for run in runs:
        for j in run["jobs"]:
            name = f"{run['workflowName']} / {j['name']}" if many else j["name"]
            cells = [name, j["conclusion"] or j["status"], duration(j), first_failed_step(j)]
            lines.append("| " + " | ".join(c.replace("|", "\\|") for c in cells) + " |")
    return "\n".join(lines + [""] + [verdict(r) for r in runs])


def run_ids(a: argparse.Namespace, repo: list[str]) -> list[str]:
    if a.run:
        return [a.run]
    sha = a.commit
    if a.pr:
        sha = json.loads(gh("pr", "view", a.pr, "--json", "headRefOid", *repo))["headRefOid"]
    elif len(sha) < 40:
        # run list --commit 은 전체 sha 만 받는다.
        name = a.repo or "{owner}/{repo}"
        sha = gh("api", f"repos/{name}/commits/{sha}", "-q", ".sha").strip()
    found = json.loads(gh("run", "list", "--commit", sha, "--limit", "50", "--json", "databaseId", *repo))
    return [str(r["databaseId"]) for r in reversed(found)]


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    src = ap.add_mutually_exclusive_group(required=True)
    src.add_argument("--run")
    src.add_argument("--pr")
    src.add_argument("--commit")
    ap.add_argument("--repo")
    a = ap.parse_args(argv)
    repo = ["--repo", a.repo] if a.repo else []
    try:
        runs: list[Run] = [json.loads(gh("run", "view", i, "--json", "databaseId,workflowName,jobs", *repo)) for i in run_ids(a, repo)]
    except RuntimeError as e:
        print(f"GONE {e}")
        return 4
    if not runs:
        print("GONE 그 커밋의 Actions run 이 없다")
        return 4
    print(render(runs))
    return 0


if __name__ == "__main__":
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8")
    sys.exit(main())
