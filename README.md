# dev-kit

Claude Code 플러그인 마켓플레이스. 이슈 처리 조율, 시험 속도, 토큰 절약, 공개 저장소 유출 방지, 세션 교환대 같은 작업 흐름을 플러그인으로 묶었다. 정의는 `.claude-plugin/marketplace.json`.

## 설치와 갱신

```
/plugin marketplace add farrar142/dev-kit
/plugin install <플러그인>@dev-kit
```

| 할 일 | 명령 |
|---|---|
| 새 판 받기 | `/plugin marketplace update dev-kit` 뒤 `claude plugin update <플러그인>@dev-kit` |
| 끄기 | `/plugin disable <플러그인>@dev-kit` |
| 여러 기계·모든 범위(user·project·local) 일괄 갱신 | `issue-track` 스킬의 `scripts/update-plugins.py` |

`update-plugins.py`는 기계(ssh 별칭, posix·PowerShell)마다 마켓과 플러그인을 갱신하고 범위별 판 표를 찍는다. 옛 판이 남으면 종료 코드 1. 설정은 `~/.config/dev-kit/issue-track.json`(`DEV_KIT_CONFIG`로 바꿈), 예시는 `plugins/issue-track/skills/issue-track/issue-track.example.json`.

## 플러그인

| 플러그인 | 판 | 종류 | 하는 일 |
|---|---|---|---|
| [issue-track](#issue-track) | 0.25.5 | 스킬·에이전트·스크립트·훅 | GitHub 이슈를 작업자에게 맡기는 조율자 |
| [test-speed](#test-speed) | 0.3.3 | 스킬 3 | 시험 시간 한도, 빠르고 안 흔들리는 E2E, 목 스택 화면 확인 |
| [token-diet](#token-diet) | 0.2.2 | 훅 4·스킬 | 큰 파일 읽기·큰 heredoc·넓은 grep 막기, 작업자 토큰 규율 |
| [context-cap](#context-cap) | 0.2.4 | 훅 | 세션 컨텍스트 상한 |
| [leak-guard](#leak-guard) | 0.2.1 | 훅 | 공개 저장소로 나가는 비밀·금지어 차단 |
| [root-cause](#root-cause) | 0.3.1 | 훅 | 근본 원인 줄 없는 수정·장애 보고 차단 |
| [ko-style](#ko-style) | 0.1.0 | 훅 | 영어 직역 한국어(번역투) 잡기 |
| [harden](#harden) | 0.1.2 | 스킬 | 재발 방지 장치 고르기 |
| [django-asgi](#django-asgi) | 0.1.1 | 스킬 | Django ASGI 성능·정합성 |
| [security-recon](#security-recon) | 0.1.0 | 스킬 | 인가 받은 서버의 외부 보안 점검 |

### issue-track

- 스킬 `issue-track`: 이슈 한 건이든 여러 건이든 건다(한 건은 큐 없이 바로 지시서, 여러 건은 사슬 모드 — 브랜치·PR 하나, 티켓마다 새 작업자). 열린 이슈를 한 트랙으로 `issue-worker`에게 차례로 맡기거나, 한 건을 원격 기계의 작업자 세션에 Orca·메일로 맡긴다. 결과 확인, 작업자 내리기, 토큰 측정, 지시서 개선까지.
- 에이전트 `issue-track:issue-worker`(sonnet, 이슈 하나를 워크트리 → 시험 → PR → 병합 → 정리), `issue-track:errand`(haiku, 읽기 전용 찾기 심부름꾼).
- 스크립트(`skills/issue-track/scripts/`):

| 스크립트 | 쓰임 |
|---|---|
| `wait-ci.py <PR> [--repo] [--timeout] [--interval] [--no-checks-wait] [--head-wait] [--sha]` | PR head 커밋의 check-runs·commit status를 기다렸다 한 번 알림. 종료 코드 0 성공 · 1 실패 · 2 병합/닫힘 · 3 시간 초과 · 4 없음 · 5 검사 없음 · 6 병합 대기열 이탈(DEQUEUED) |
| `wait-deploy.py --job <이름> (--pr <번호> \| --since <시각>)` | 병합 뒤 배포(GitHub 커밋 상태 또는 Jenkins 빌드)를 기다렸다 한 번 알림 |
| `merge-gate.py <PR> [--repo] [--dry-run] [--no-ci]` | 마이그레이션·운영 설정 변경이 없고 CI 가 초록이면 병합. 0 병합 · 1 준비 안 됨 · 4 조회 실패 · 10 물어야 함 |
| `update-plugins.py` | 위 「설치와 갱신」 |
| `ci-jobs.py (--run <ID> \| --pr <N> \| --commit <SHA>) [--repo]` | 잡 이름·결론·걸린 시간·첫 실패 단계 표와 「첫 실패에서 나머지가 취소됐나」 한 줄. 0 출력 · 4 조회 실패 |
| `worker-stats.py [agentId…]` | 작업자·심부름꾼의 턴·입력 토큰·최대 컨텍스트 |

- 참고(`reference/`): `parallel-runs.md`(체인 병렬 함정), `remote-session.md`(원격 세션에 맡기기), `orca-worker.md`(Orca 워커 띄우기·보고).
- `wait-ci.py`(0.11.0): 병합 대기열에 있는 PR은 검사가 초록이어도 병합될 때까지 기다리고, 병합 없이 대기열에서 빠져 OPEN으로 남으면 `DEQUEUED`(종료 코드 6)로 끝내 대기열 실행(`merge_group`)의 실패 줄을 덧붙인다. 대기열이 없는 저장소는 그대로.
- issue-track·leak-guard·root-cause 의 PreToolUse(Bash) 훅은 PowerShell 도구에도 걸린다(0.24.3·0.2.1·0.3.1). PowerShell 에서 통과 표시는 `$env:RERUN_OK=<번호>;` 꼴로 적는다.
- 훅 `chain-pr-guard`(PreToolUse·Bash, 0.22.0): 사슬 표시(Parent 나 「명세: <문서>.md」 줄이 있는 티켓을 닫거나 `Refs` 로 가리킴, Closes 둘 이상의 초안, 이슈 둘 이상의 `Refs:` 꼬리말, 이어달리기 인계 파일)가 있는 PR 의 초안·중간 열기를 막는다. 낱개 PR 은 통과. gh 는 `GH_PATH` → PATH → Windows 설치 경로에서 찾고, 못 찾으면 막지 않고 경고만 한다(0.24.2).
- 훅 `done-ci-guard`(PreToolUse·Bash, 0.23.0): `orca orchestration send --type worker_done` 때 작업 폴더 브랜치의 PR 과 본문의 PR URL·「PR #N」을 본다. 열려 있고 검사가 돌거나 빨가면(방금 push 해 검사가 아직 없는 것 포함) 막는다. PR 없음·병합·닫힘·`--outcome failed` 는 통과. Orca 작업자의 보고 길만 보며 서브에이전트의 마지막 메시지는 보지 않는다.
- 훅 `stop-ci-guard`(Stop·SubagentStop, 0.24.0): 작업자(Orca 작업자 세션, `issue-worker` 서브에이전트)가 차례를 끝낼 때 작업 폴더 브랜치의 PR 과 자기가 `gh pr create` 로 연 PR 의 검사가 돌고 있으면 막는다. 그 PR 의 `wait-ci.py` 가 배경에서 돌면 통과(끝나면 깨운다). PR 없음·검사 끝남(빨강 포함)·`stop_hook_active`·조회 실패는 통과.
- 훅 `detach-guard`(PreToolUse·Bash, 0.10.0): 셸 `&`로 떼어 띄운 명령은 끝나도 세션에 알림이 오지 않아 작업자가 멈춘다. 이를 거절하고 「`&` 없이 `run_in_background: true`로 띄워라」고 안내한다.
  - 거절: 같은 명령 안에서 `wait`로 거두지 않은 `&`(`( … ) & sleep 1`). `wait-ci.py`·`wait-deploy.py`를 `&`·`nohup`·`setsid`·`disown`으로 띄우는 꼴은 `run_in_background: true` 호출 안에서도 거절.
  - 통과: `&&`, `2>&1`·`>&2`·`&>`·`|&`, 따옴표·주석·heredoc 안의 `&`, `… & … ; wait`, `run_in_background: true` 호출 안의 그 밖의 `&`.
  - 빠져나갈 길: 명령 앞에 `ISSUE_TRACK_ALLOW_DETACH=1`(또는 훅 프로세스 환경변수). 훅이 오류로 죽으면 통과.
- `wait-ci.py`(0.12.1): push 직후 GitHub가 새 head를 반영하기 전에 옛 head의 검사 결과로 끝나지 않는다. `--sha <기대 head>`(없으면 작업 폴더가 그 PR의 브랜치일 때 로컬 HEAD)와 PR head가 다르면 결과를 읽지 않고 기다린다. 기대를 알 수 없으면 맞춰 보지 않아 옵션 없이 부르던 쓰임은 그대로다.
- `wait-ci.py`(0.25.3): PR head가 기대와 한 번 같아진 뒤에는 늘 지금 head를 본다(기다리는 도중 다시 push해도 새 커밋의 실패를 읽는다). 같아지기 전에는 `--sha`가 없으면 로컬 HEAD를 조회마다 다시 읽고, `--head-wait` 분(기본 5) 동안 한 번도 안 같아지면 `HEAD 불일치` 줄로 종료 코드 3.
- 스킬 복사본 맞추기(0.13.0): `~/.claude/skills/issue-track` 같은 손 복사본은 플러그인 갱신이 닿지 않아 낡아졌다. `update-plugins.py`가 로컬에 그 폴더가 있으면 설치된 판의 스킬 폴더를 통째로 맞추고(복사본에만 있는 파일은 지우지 않고 이름을 알림) `VERSION`을 적는다. `wait-ci.py`·`wait-deploy.py`는 불릴 때 자기 판이 설치된 플러그인 판보다 옛것이면 표준 오류에 한 줄 경고한다.
- 덮기 전 사본 자리(0.25.4): 에이전트 손 복사본을 덮기 전 사본을 그 폴더 옆이 아니라 `update.agent_backup`(기본 `~/.local/state/dev-kit/agent-backup`)에 둔다.
- 손 복사본 보호(0.21.3): 스킬·에이전트 손 복사본에만 있는 줄(원본에도 플러그인 캐시의 옛 판에도 없는 줄)이 있으면 아무 복사본도 덮지 않고 그 줄을 찍은 뒤 종료 코드 1로 끝난다.
- 에이전트 손 복사본 맞추기(0.15.0): 작업자를 띄울 때 플러그인이 아니라 `~/.claude/agents/<이름>.md` 손 복사본이 읽히는 기계가 있다. `update-plugins.py`가 그 폴더의 플러그인 에이전트와 같은 이름 파일을 설치된 판으로 맞추고, 다르면 덮기 전에 `agent_backup` 폴더의 `<이름>.md.<날짜>` 사본을 남긴다. issue-track 이 깔리지 않은 기계에서는 스킬·에이전트 손 복사본 모두 로컬 마켓 클론을 원본으로 맞춘다(설정 키 `agent_copy`).
- 지시 맞추기(0.25.0): 저장소·조율자 규칙이 이 플러그인 문서보다 이긴다. 구현·브라우저 리뷰는 sonnet, opus 는 병합 전 리뷰·명세·코드 대조만(돈·인증·동시성 구현은 sonnet effort high). 로컬 시험은 바꾼 코드에 닿는 파일만 이름으로, 묶음 전체는 PR 검사. 작업자는 띄운 서버·컨테이너만 내리고 워크트리는 조율자가 지우고, 원격 브랜치는 자동 삭제가 꺼진 저장소면 병합한 작업자가 지운다. 무관한 일은 병렬. 컨텍스트 크기·도구 횟수로 세션을 바꾸지 않는다. 스크린샷은 지시서가 시킬 때만 올린다.
- 이어달리기(0.19.0): 사슬 작업자(Orca 워커)는 티켓 하나를 끝내면 `~/.cache/issue-track/<저장소>/<브랜치>/relay.md`(끝낸·남은 티켓, tip, 빨강 목록, 먼저 볼 것)를 쓰고 `worker_done` 끝줄에 `RELAY=<경로>`를 단다. `scripts/relay-next.py <경로>`가 남은 티켓이 비면 띄우지 않고, 워크트리 HEAD·브랜치가 인계와 다르면 멈추고, 맞으면 인계 파일+원래 지시서 경로만 담은 지시서로 같은 워크트리에 다음 작업자를 띄운다. `reference/relay.md`.
- 작업자 보고 길 Orca 워커로(0.18.0): 기본 길이 `orca orchestration worker-start --spec-file`(지시서)·`send --type status`(PR 열림)·`worker_done --outcome succeeded|failed`(끝)이고 조율자 확인은 `worker-list`·`worker-read`. Orca 워커는 `--agent issue-worker`로 뜨지 않으므로 지시서에 「issue-track 순서대로」를 적고 워커는 그대로 따른다.
- 마켓에서 빠진 플러그인(0.17.0): `update-plugins.py`는 마켓 클론의 `marketplace.json`에 없는 플러그인의 설치(꺼진 옛 항목 등)에 갱신 명령을 보내지 않고 표에서 빼며, 기계마다 「마켓에 없어 건너뜀」 한 줄로 알린다. 설치 항목은 건드리지 않는다. 「옛 판으로 떠 있는 세션」 표는 뺐다(`--no-sessions`는 받기만 한다).
- issue-worker 사슬 모드(0.14.0): 공용 브랜치 하나·PR 하나, 작업자는 티켓마다 새로 뜬다. 티켓마다 커밋을 따로 두고(꼬리말 기본 `Refs: #<번호>`) 마지막 티켓의 작업자가 PR 을 연다. 합치는 방법과 PR 을 여는 때는 저장소 문서·지시서가 이긴다.
- 훅 `kill-guard`(PreToolUse·Bash, 0.12.0): 패턴으로 프로세스를 죽이는 명령은 같은 기계의 다른 세션·작업의 프로세스에도 걸려 거절한다. 띄울 때 `$!`로 PID를 받아 두고 그 PID로 죽이거나, `pgrep -af <패턴>`으로 먼저 보고 PID를 골라 `kill <PID>` 하라고 안내한다.
  - 거절: `pkill -f`·`pkill --full`(`-9f`·`-fl` 묶음 포함), `killall -r`·`--regexp`, 패턴 조회 결과를 곧장 kill에 넘기는 `pgrep -f … | xargs kill`·`kill $(pgrep -f …)`·`pgrep -f … | while read p; do kill $p; done`. `sudo`·`env`·경로가 붙어도 같다.
  - 통과: `kill <PID>`·`kill %1`·`kill $!`, `pkill -P <PID>`, `pkill -x <이름>`, `pgrep -af <패턴>`(조회만), 따옴표·주석·heredoc 안의 낱말.
  - 빠져나갈 길: 명령 앞에 `ISSUE_TRACK_ALLOW_PKILL=1`(또는 훅 프로세스 환경변수). 훅이 오류로 죽으면 통과.
- 훅 `docker-guard`(PreToolUse·Bash, 0.20.0): 필터 없는 `docker ps -q/-aq` 를 kill·stop·rm·restart·pause·rmi 에 넘기는 꼴(`$(…)`·백틱·`| xargs`)과 `docker * prune` 을 막는다(2026-12-02 home 컨테이너 65개 종료 사고). `--filter`·이름·`compose -p` 로 좁힌 명령은 통과. kill-guard 와 같은 「기계 전체를 건드리는 명령 막기」 성격이라 issue-track 에 둔다.
- 훅 `rerun-guard`(PreToolUse·Bash, 0.21.0): `gh run rerun`(`--failed`·`--job` 포함)과 Actions 재실행 API(`gh api …/rerun`·`rerun-failed-jobs`)를 거절한다. 실패 줄을 `gh run view <id> --log-failed`로 읽고, 흔들림이면 원인을 고치거나 이슈를 열어 올린다. 대표가 허락한 때만 명령에 `RERUN_OK=<대장 항목 번호>`를 적어 통과한다.
- 시험: `python3 -m unittest discover -s plugins/issue-track/skills/issue-track/tests`, `node --test plugins/issue-track/tests`

### test-speed

| 스킬 | 다루는 것 |
|---|---|
| `test-budgets` | 시험 하나 한도(로직 0.5초·백엔드 1초·E2E 3초, 백엔드는 CPU 초)와 러너에서 강제, 느린 시험 원인 고치기, 고정 대기를 사건 기다리기로, 처음 켜는 순서. `examples/`에 conftest·junit 분석·Playwright 설정 |
| `fast-stable-e2e` | Playwright E2E를 DOM·스트림 리스너로만 기다려 흔들림 없이, 공용 도우미·eslint 규칙, 시간 쥐기 |
| `mock-stack-shots` | 실제 직렬화에서 뽑은 목 시나리오, 목 서버 + 개발 서버 + Playwright를 세우고 내리는 `startStack`, 데스크톱·모바일 스크린샷 |

### token-diet

- 훅 `read-guard`(PreToolUse·Read): 1,000줄·80KB를 넘는 파일을 `limit` 없이 읽으면 막는다. `limit` 이 있어도 읽을 범위가 80KB를 넘으면(한 줄 수 MB 짜리 압축 JS·JSONL) 막고, 바이너리(앞 8KB 에 NUL)는 이미지·PDF 말고는 막는다(0.2.0). `READ_GUARD_MAX_LINES`·`READ_GUARD_MAX_BYTES`로 바꾼다.
- 훅 `block-heredoc`(PreToolUse·Bash): 6,000자를 넘는 명령을 스크립트 파일로 옮겨 `source`로 실행한다.
- 훅 `big-read-guard`(PreToolUse·Bash·PowerShell, 0.2.0): `cat`·`less`·`more`·`type`·`Get-Content` 가 1,000줄·80KB를 넘는 파일을 통째로 출력하거나, `grep`·`rg`·`awk` 가 5MB 넘는 파일에서 출력을 줄이지 않고(`-m`·`-c`·`-l`·`-q`·파이프) 돌면 막는다. 파일 크기는 훅이 직접 잰다. `BIG_READ_GUARD_MAX_LINES`·`BIG_READ_GUARD_MAX_BYTES`·`BIG_READ_GUARD_GREP_BYTES`로 바꾼다.
  - 판정은 줄 수가 아니라 출력 바이트다: 파일마다 크기·가장 긴 줄(앞 1MB)·바이너리 여부(앞 8KB 에 NUL)를 잰다. 바이너리는 `cat`·`head`·`tail`·`sed`·`less`·`Get-Content`·`grep -a`·`rg -a` 로 화면에 내면 크기와 무관하게 막고(`file`·`wc`·`xxd | head`·`strings | head`·리다이렉트는 통과), 긴 줄 파일(80KB 넘고 가장 긴 줄 2,000자 초과)은 `head -n`·`tail -n`·`sed`·`awk` 와 `-l`·`-c`·`-q`·`-o` 없는 `grep`·`rg` 를 막는다(`head -c`·`tail -c`·`cut -c`·`jq`·파이프는 통과).
- 훅 `grep-guard`(PreToolUse·Bash·PowerShell, 0.2.0): 앞뒤 문맥 반복 상한이 200자 이상인 grep·rg 정규식을 막는다. 긴 줄(JSONL)에서 며칠 도는 사고(2026-11-08)의 재발 방지.
- 스킬 `token-diet`: 부분 읽기, 출력 끝만 보기, 심부름꾼, 모델 고르기, 큰 티켓 쪼개기, 배경 대기.

### context-cap

PreToolUse·PostToolUse·UserPromptSubmit 훅. transcript의 마지막 본 세션 응답 usage로 컨텍스트를 재서 SOFT를 넘으면 새 지시를 거절하고, HARD를 넘으면 넘김 문서 쓰기와 보고 말고는 도구를 막는다.

- `claude --agent issue-worker` 본 세션은 SOFT 250000·HARD 300000으로 기본 켜진다. 대상 에이전트는 `CONTEXT_CAP_AGENTS`(쉼표 구분, 기본 `issue-worker`).
- 그 밖의 세션은 `CONTEXT_CAP_SOFT`·`CONTEXT_CAP_HARD`를 주면 켜진다. `CONTEXT_CAP_SOFT=0`이면 끈다.
- 보안 경계가 아니라 작업자를 멈추는 가드레일이다.
- 시험: `node --test plugins/context-cap/tests`

### leak-guard

PreToolUse(Bash) 훅. 공개 저장소에서 `git commit`·`git push`·`gh pr create`/`edit` 직전에 나갈 추가분(diff의 `+` 줄, 커밋 메시지, PR 제목·본문)만 검사해 걸리면 `파일:줄 — 패턴 이름`만 알리고 막는다(exit 2).

- 저장소 공개 여부는 `gh repo view --json visibility`로 판별해 하루 캐시(`LEAK_GUARD_TTL` 초). 판별이 안 되면 검사한다.
- 패턴: 내장 일반 패턴(CGNAT 대역(100.64.0.0/10) IP, 개인 키 머리말, 주요 서비스 토큰 꼴)과 저장소 밖 금지어 파일 `LEAK_GUARD_PATTERNS`(없으면 `~/.config/leak-guard/patterns.txt`). 한 줄에 정규식 하나(JavaScript, 대소문자 무시), `#` 주석. <!-- leak-guard:allow -->
- 예외는 줄의 `leak-guard:allow` 표시. 그 줄은 그대로 공개된다.
- 시험: `node --test plugins/leak-guard/tests`(가짜 `gh`가 셸 스크립트라 리눅스·macOS)

### ko-style

assistant 글의 번역투(「다시 지은」「새 판」「착륙」…)를 `words.tsv` 목록으로 잡는 훅(node). block 은 바꿀 말과 함께 거절, warn 은 알림, `.md` 쓰기는 줄 번호만 알린다. 목록에 줄 더하기·등급은 `plugins/ko-style/README.md`. 시험: `node --test plugins/ko-style/tests/*.test.js`

### root-cause

| 훅 | 하는 일 |
|---|---|
| UserPromptSubmit `prompt.js` | 문제 신고 입력(오류·장애·실패·4xx/5xx·Traceback 등)에 「증상 → 직접 원인 → 근본 원인을 증거로, 답에 `근본 원인:` 줄」 문맥을 넣는다. 막지 않는다 |
| PreToolUse(Bash) `gate.js` | `gh pr create`·`gh issue create`가 수정·장애 보고로 보이는데 `근본 원인:` 줄이 없으면 막는다. 수정이 아니면 `근본 원인: 해당 없음 — <까닭>` |

사용자 신호 목록은 `ROOT_CAUSE_SIGNALS`(없으면 `~/.config/root-cause/signals.txt`), 끄기는 `ROOT_CAUSE_OFF=1`. 시험: `node --test plugins/root-cause/tests`

### harden

스킬 `harden`. 같은 실수가 두 번째로 나오면 규칙 문서에 한 줄 더하기 전에 구조 → 정적 검사 → 시험 → 훅 → 스크립트 순으로 막을 장치를 고르고, 산문은 무엇·왜·지울 조건 한 줄로 쓴다.

### django-asgi

스킬 `django-asgi-perf`. 연결 풀, 오래 열린 요청(SSE·롱폴링)의 연결 돌려주기, async 미들웨어, SSE 스냅샷·스트림 순번 거르기. `reference/`와 `examples/`.

### security-recon

스킬 `security-recon`. 서면 인가를 받은 서버·인스턴스를 바깥에서 점검한다: 인가·범위 확인, 두 지점 블랙박스 점검(포트·TLS·헤더·인증 강제·IDOR·CORS·운영 API 문서), 이중 차단과 외부 재검증, 방화벽 레퍼런스(`reference/clouds.md`). 인가 없는 대상에는 쓰지 않는다.

## 저장소 구조

```
.claude-plugin/marketplace.json   마켓플레이스 정의
.github/workflows/ops-shared.yml  ops-shared 검사(아래)
plugins/<이름>/                   플러그인(.claude-plugin/plugin.json, skills·agents·hooks·mcp)
```

## 검사

`.github/workflows/ops-shared.yml`(워크플로 이름 `ops-shared`, ubuntu-24.04): `ops-shared/**`나 `.github/workflows/**`가 바뀐 PR과 main push에서만 뜬다. `ops-shared` 시험과 이 저장소 워크플로의 시험 쪼개기 검사(`split-lint.py`)를 돈다. 그 밖의 경로만 바꾼 PR에는 검사가 없다. 플러그인 시험은 위 플러그인 절의 명령으로 로컬에서 돈다.
