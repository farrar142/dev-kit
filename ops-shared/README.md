# ops-shared

여러 저장소가 같이 쓰는 저장소 비종속 도구.

- `automation-run.sh` — 사전 확인(precheck) 감싸개. 기본 브랜치 체크아웃을 fast-forward 로 따라잡고, 정상 끝 코드 밖의 끝·따라잡기 실패를 오류 창구 봇 웹훅(환경변수 `ORCA_ERROR_BOT_WEBHOOK`, 비어 있으면 경고만)으로 알린다. 사용법은 스크립트 머리말.
- `git-fetch-locked.sh` — `automation-run.sh` 와 같은 저장소 단위 잠금(`fetch-lock.sh`) 안에서 `git fetch` 를 돈다.
- `test_automation_run.py` — 위 스크립트 시험: `python3 ops-shared/test_automation_run.py`
- `split-lint.py` — 워크플로와 시험 설정(`pyproject.toml`·`pytest.ini`·`setup.cfg`·`tox.ini`·`requirements*.txt`의 xdist·addopts, `package.json` scripts의 `--shard`)의 시험 쪼개기 검사. 시험 잡의 `fromJSON` 동적 matrix도 막는다. PR 검사 잡 3분 한도와 짝: 한도는 시험을 줄여 맞추고, matrix 샤드·`pytest -n`/`--numprocesses`/xdist·`--shard`·병렬 일꾼(Playwright `workers`·`--workers`/`-j`, vitest/jest `maxWorkers`·`maxThreads`·`maxForks`, 1만 통과)으로 나누지 않는다. JS 설정의 예외는 `// allow-split: <까닭>`. 예외는 걸린 줄이나 바로 윗줄의 `# allow-split: <까닭>`(`package.json`은 윗줄의 `"//": "# allow-split: <까닭>"`). 시험: `python3 ops-shared/test_split_lint.py`

```yaml
      - uses: actions/checkout@v4
      - uses: actions/checkout@v4
        with:
          repository: farrar142/dev-kit
          path: .dev-kit
          sparse-checkout: ops-shared
      - run: python3 .dev-kit/ops-shared/split-lint.py .
```
