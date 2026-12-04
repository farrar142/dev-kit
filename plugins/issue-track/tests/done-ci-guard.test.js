// node plugins/issue-track/tests/done-ci-guard.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const HOOK = path.join(__dirname, '..', 'hooks', 'done-ci-guard.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'done-guard-'));
const stub = path.join(tmp, 'gh.js');
// STUB_BRANCH: 브랜치 PR 의 번호(없으면 PR 없음). PR 1 초록, 2 도는 중, 3 빨강, 4 병합, 5 방금 push, 6 검사 없는 저장소, 7 외부 CI 대기.
fs.writeFileSync(stub, `const a = process.argv.slice(2);
const n = a[2] === '--json' ? process.env.STUB_BRANCH : a[2].split('/').pop();
const run = (status, conclusion) => ({ name: 'test', status, conclusion });
const old = '2020-01-01T00:00:00Z';
const prs = {
  1: ['OPEN', [run('COMPLETED', 'SUCCESS'), run('COMPLETED', 'SKIPPED')]],
  2: ['OPEN', [run('IN_PROGRESS', '')]],
  3: ['OPEN', [run('COMPLETED', 'FAILURE')]],
  4: ['MERGED', [run('COMPLETED', 'FAILURE')]],
  5: ['OPEN', [], new Date().toISOString()],
  6: ['OPEN', []],
  7: ['OPEN', [{ context: 'jenkins', state: 'PENDING' }]],
};
if (n === '99') { console.error('HTTP 502'); process.exit(1); }
if (!prs[n]) { console.error('no pull requests found for branch'); process.exit(1); }
const [state, statusCheckRollup, at = old] = prs[n];
console.log(JSON.stringify({ number: Number(n), url: 'u/' + n, state, statusCheckRollup, commits: [{ committedDate: at }] }));`);

const run = (command, branch = '') => spawnSync(process.execPath, [HOOK], {
  input: JSON.stringify({ tool_input: { command }, cwd: tmp }),
  env: { ...process.env, DONE_CI_GUARD_GH_STUB: stub, STUB_BRANCH: String(branch) },
}).status;
const done = (body = '끝', outcome = 'succeeded') =>
  `orca orchestration send --from s --type worker_done --subject x --body '${body}' --task-id t --dispatch-id d --outcome ${outcome}`;

// PR 없음·초록·병합·검사 없는 저장소는 통과
assert.strictEqual(run(done()), 0);
for (const n of [1, 4, 6]) assert.strictEqual(run(done(), n), 0, `PR ${n}`);
// 도는 중·빨강·방금 push·외부 CI 대기는 막힘
for (const n of [2, 3, 5, 7]) assert.strictEqual(run(done(), n), 2, `PR ${n}`);
// 작업 폴더가 PR 브랜치가 아니어도 보고 글의 PR 을 본다
assert.strictEqual(run(done('PR #2 열림, 끝')), 2);
assert.strictEqual(run(done('https://github.com/o/r/pull/3 끝')), 2);
assert.strictEqual(run(done('PR #4 병합 abc')), 0);
assert.strictEqual(run(`orca orchestration send --type worker_done --outcome succeeded --body "$(cat <<'EOF'\nPR #3\nEOF\n)"`), 2);
// 여러 줄 명령, 따옴표 친 값
assert.strictEqual(run('orca orchestration send --from s \\\n  --type "worker_done" --body x', 2), 2);
// 못 끝냈다는 보고, 다른 종류의 메일, 다른 명령은 통과
assert.strictEqual(run(done('CI 멈춤', 'failed'), 2), 0);
assert.strictEqual(run('orca orchestration send --type status --body "--type worker_done 예정"', 2), 0);
assert.strictEqual(run("cat > f <<'EOF'\norca orchestration send --type worker_done\nEOF\nls", 2), 0);
assert.strictEqual(run('gh pr view 2', 2), 0);
// 조회 실패는 막는다
assert.strictEqual(run(done(), 99), 2);
console.log('ok');
