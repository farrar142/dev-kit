// node plugins/issue-track/tests/stop-ci-guard.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const HOOK = path.join(__dirname, '..', 'hooks', 'stop-ci-guard.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stop-guard-'));
const stub = path.join(tmp, 'gh.js');
// STUB_BRANCH: 브랜치 PR 번호(없으면 PR 없음). PR 1 초록, 2 도는 중, 3 빨강, 4 병합, 5 방금 push, 7 외부 CI 대기.
fs.writeFileSync(stub, `const a = process.argv.slice(2);
const n = a[2] === '--json' ? process.env.STUB_BRANCH : a[2].split('/').pop();
const run = (status, conclusion) => ({ name: 'test', status, conclusion });
const old = '2020-01-01T00:00:00Z';
const prs = {
  1: ['OPEN', [run('COMPLETED', 'SUCCESS')]],
  2: ['OPEN', [run('IN_PROGRESS', '')]],
  3: ['OPEN', [run('COMPLETED', 'FAILURE')]],
  4: ['MERGED', [run('IN_PROGRESS', '')]],
  5: ['OPEN', [], new Date().toISOString()],
  7: ['OPEN', [{ context: 'jenkins', state: 'PENDING' }]],
};
if (n === '99') { console.error('HTTP 502'); process.exit(1); }
if (!prs[n]) { console.error('no pull requests found for branch'); process.exit(1); }
const [state, statusCheckRollup, at = old] = prs[n];
console.log(JSON.stringify({ number: Number(n), url: 'u/' + n, state, statusCheckRollup, commits: [{ committedDate: at }] }));`);

let seq = 0;
const transcript = (first, ...extra) => {
  const f = path.join(tmp, `t${seq++}.jsonl`);
  const rows = [{ type: 'user', message: { content: first } }, ...extra];
  fs.writeFileSync(f, rows.map((r) => JSON.stringify(r)).join('\n'));
  return f;
};
const created = (n, tool = 'Bash') => [
  { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'x', name: tool, input: { command: 'cd w && gh pr create --fill' } }] } },
  { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'x', content: `https://github.com/o/r/pull/${n}` }] } },
];
const worker = 'You are working inside Orca. You are a dispatched worker.';
const run = (branch, input = {}) => spawnSync(process.execPath, [HOOK], {
  input: JSON.stringify({ hook_event_name: 'Stop', cwd: tmp, transcript_path: transcript(worker), ...input }),
  env: { ...process.env, DONE_CI_GUARD_GH_STUB: stub, STUB_BRANCH: String(branch) },
  encoding: 'utf8',
});
const sub = (type, ...rows) => ({ hook_event_name: 'SubagentStop', agent_type: type, agent_transcript_path: transcript('지시서', ...rows) });

// 도는 중·방금 push·외부 CI 대기는 막힘
for (const n of [2, 5, 7]) assert.strictEqual(run(n).status, 2, `PR ${n}`);
assert.match(run(2).stderr, /자기 PR 의 CI 가 아직 돈다 — wait-ci\.py/);
// PR 없음·초록·빨강·병합·조회 실패는 통과
for (const n of ['', 1, 3, 4, 99]) assert.strictEqual(run(n).status, 0, `PR ${n}`);
assert.strictEqual(run(2, { stop_hook_active: true }).status, 0);
// 작업자가 아닌 세션·서브에이전트는 통과
assert.strictEqual(run(2, { transcript_path: transcript('이 PR 상태 알려 줘') }).status, 0);
assert.strictEqual(run(2, sub('issue-track:errand')).status, 0);
assert.strictEqual(run(2, sub('issue-track:issue-worker')).status, 2);
// 서브에이전트가 연 PR 은 cwd 브랜치와 무관하게 본다
assert.strictEqual(run('', sub('issue-worker', ...created(2))).status, 2);
assert.strictEqual(run('', sub('issue-worker', ...created(1))).status, 0);
assert.strictEqual(run('', sub('issue-worker', ...created(2, 'PowerShell'))).status, 2);
// 그 PR 의 wait-ci 가 배경에서 돌면 통과, 다른 PR 의 것이면 막힘
const bg = (n) => ({ background_tasks: [{ type: 'shell', command: `python3 "/p/wait-ci.py" ${n} --sha abc` }] });
assert.strictEqual(run(2, bg(2)).status, 0);
assert.strictEqual(run(2, bg(21)).status, 2);
console.log('ok');
