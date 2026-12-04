#!/usr/bin/env python3
"""PR 병합을 물어야 하는지 diff 파일 목록으로 판정하고, 아니면 그 자리에서 병합한다.

    merge-gate.py <PR> [--repo owner/name] [--dry-run] [--method squash|merge|rebase] [--no-ci]

규칙: 마이그레이션·운영 설정(아래 ASK_PATTERNS) 변경이 없고 CI가 초록이면 묻지 않고 병합한다.
--no-ci: PR 검사가 없는 저장소에서 로컬 게이트가 초록일 때만.
--method를 안 주면 저장소가 허용하는 것(squash → merge → rebase 차례). 병합 큐 저장소는 gh가 대기열에 넣는다.

출력 첫 낱말과 종료 코드: MERGED 0(--dry-run은 OK 0) / ASK 10(걸린 파일을 덧붙인다) /
NOT_READY 1(검사 빨강·진행 중·없음, 초안, 충돌, 닫힌 PR) / GONE 4(조회·병합 실패).
"""
import argparse
import json
import re
import sys

from ci_common import gh, warn_if_stale

# 「물어야 함」 경로 목록은 여기 한곳이다(소문자 경로에 re.search).
ASK_PATTERNS = {
    "마이그레이션": [r"(^|/)migrations?/", r"(^|/)alembic/versions/", r"\.sql$"],
    "compose": [r"(^|/)(docker-)?compose[^/]*\.ya?ml$"],
    "Dockerfile": [r"(^|/)dockerfile[^/]*$", r"\.dockerfile$"],
    "배포 스크립트": [r"(^|/)(?!wait[-_]|test[-_])[^/]*deploy[^/]*\.(sh|py|ps1|js|mjs|ts|ya?ml)$", r"(^|/)(deploy|ops)/",
                r"(^|/)\.github/workflows/[^/]*release[^/]*$"],
    "Jenkinsfile": [r"(^|/)jenkinsfile[^/]*$"],
    ".env 예시": [r"(^|/)\.env[^/]*$", r"\.env\.(example|sample|template)$"],
    "프록시": [r"(^|/)(nginx|caddy|traefik|haproxy|proxy)(/|[^/]*\.(conf|ya?ml|toml)$)", r"(^|/)caddyfile[^/]*$"],
    "cron": [r"(^|/)cron(tab)?[^/]*(/|$)", r"\.cron$"],
    "infra": [r"(^|/)(infra|terraform|k8s|helm)/", r"\.tf$"],
}


def ask_files(paths):
    """[(경로, 갈래)] — 물어야 하는 파일만."""
    out = []
    for p in paths:
        kind = next((k for k, pats in ASK_PATTERNS.items() if any(re.search(x, p.lower()) for x in pats)), None)
        if kind:
            out.append((p, kind))
    return out


def not_ready(d, no_ci):
    if d.get("state") != "OPEN":
        return f"PR 상태 {d.get('state')}"
    if d.get("isDraft"):
        return "초안 PR"
    if d.get("mergeable") == "CONFLICTING":
        return "충돌"
    checks = d.get("statusCheckRollup") or []
    if not checks and not no_ci:
        return "PR 검사가 없다(검사 없는 저장소면 로컬 게이트 초록 뒤 --no-ci)"
    bad = []
    for c in checks:
        result = c.get("state") if "state" in c else (c.get("conclusion") if c.get("status") == "COMPLETED" else c.get("status"))
        if result not in ("SUCCESS", "SKIPPED", "NEUTRAL"):
            bad.append(f"{c.get('name') or c.get('context')}={result}")
    return "검사 " + ", ".join(bad) if bad else None


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("pr")
    ap.add_argument("--repo")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--method", choices=["squash", "merge", "rebase"])
    ap.add_argument("--no-ci", action="store_true")
    a = ap.parse_args(argv)
    repo_args = ["--repo", a.repo] if a.repo else []
    try:
        d = json.loads(gh("pr", "view", a.pr, *repo_args, "--json", "state,isDraft,mergeable,statusCheckRollup,headRefOid,url"))
        repo = re.match(r"https://github\.com/([^/]+/[^/]+)/pull/", d["url"]).group(1)
        number = d["url"].rsplit("/", 1)[1]
        # 이름을 바꾼 파일은 옛 경로도 본다.
        paths, page = [], 1
        while True:
            files = json.loads(gh("api", f"repos/{repo}/pulls/{number}/files?per_page=100&page={page}"))
            paths += [f[k] for f in files for k in ("filename", "previous_filename") if f.get(k)]
            if len(files) < 100:
                break
            page += 1
        if page >= 30:  # GitHub는 3000개까지만 준다
            print(f"ASK PR #{number}: 파일이 너무 많아 다 볼 수 없다")
            return 10
        hits = ask_files(paths)
        if hits:
            print(f"ASK PR #{number}: 마이그레이션·운영 설정 변경이 있다 — 병합 허락을 받는다")
            print("\n".join(f"  {p} ({k})" for p, k in hits))
            return 10
        why = not_ready(d, a.no_ci)
        if why:
            print(f"NOT_READY PR #{number}: {why}")
            return 1
        if a.dry_run:
            print(f"OK PR #{number}: 바로 병합")
            return 0
        method = a.method
        if not method:
            r = json.loads(gh("api", f"repos/{repo}"))
            allowed = (("squash", "allow_squash_merge"), ("merge", "allow_merge_commit"), ("rebase", "allow_rebase_merge"))
            method = next((m for m, k in allowed if r.get(k)), "squash")
        # --match-head-commit: 판정한 뒤 push된 커밋은 병합하지 않는다.
        gh("pr", "merge", number, "--repo", repo, f"--{method}", "--match-head-commit", d["headRefOid"])
        state = json.loads(gh("pr", "view", number, "--repo", repo, "--json", "state"))["state"]
    except Exception as e:
        print(f"GONE PR #{a.pr}: {e}")
        return 4
    print(f"MERGED PR #{number}" if state == "MERGED" else f"MERGED PR #{number}: 대기열에 넣음 — wait-ci.py로 병합을 기다린다")
    return 0


if __name__ == "__main__":
    warn_if_stale(__file__)
    sys.exit(main())
