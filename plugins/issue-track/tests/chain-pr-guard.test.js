// node plugins/issue-track/tests/chain-pr-guard.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const { findGh, nativePath } = require('../hooks/gh');

const HOOK = path.join(__dirname, '..', 'hooks', 'chain-pr-guard.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'chain-guard-'));
const stub = path.join(tmp, 'gh.js');
// 이슈 5·6 은 Spec #1 의 티켓, 9 는 낱개. 20·21 은 문서 명세의 티켓, 22 는 다른 문서, 23 은 닫힌 티켓.
fs.writeFileSync(stub, `const a = process.argv.slice(2);
const bodies = { 5: '## Parent\\n\\n#1', 6: '## Parent\\n\\n#1', 9: '낱개',
  20: '명세: \`docs/spec/20-a.md\` §2, 티켓 2.', 21: '명세: docs/spec/20-a.md', 22: '명세: \`docs/spec/21-b.md\`', 23: '명세: \`docs/spec/20-a.md\`' };
console.log(JSON.stringify(a[1] === 'view' ? { body: bodies[a[2]], state: a[2] === '23' ? 'CLOSED' : 'OPEN' } : [5, 6, 20, 21, 22].map((number) => ({ number, body: bodies[number] }))));`);

const repo = path.join(tmp, 'repo');
fs.mkdirSync(repo);
const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: repo });
git('init', '-q', '-b', 'main');
git('commit', '-q', '--allow-empty', '-m', 'base');
git('update-ref', 'refs/remotes/origin/main', 'HEAD');
git('remote', 'add', 'origin', 'https://github.com/o/r.git');
git('checkout', '-q', '-b', 'work');
git('commit', '-q', '--allow-empty', '-m', 'a\n\nRefs: #9');

const run = (command) => spawnSync(process.execPath, [HOOK], {
  input: JSON.stringify({ tool_input: { command }, cwd: repo }),
  env: { ...process.env, HOME: tmp, USERPROFILE: tmp, CHAIN_PR_GUARD_GH_STUB: stub },
}).status;

// 낱개 PR 통과
assert.strictEqual(run('gh pr create --draft --title t --body "Closes #9"'), 0);
assert.strictEqual(run('gh pr create --draft --title t --body "측정용"'), 0);
assert.strictEqual(run('gh pr create --title t --body "Closes #9"'), 0);
// heredoc 속 글자는 명령이 아니다
assert.strictEqual(run("cat > f <<'EOF'\ngh pr create --draft --body 'Closes #5'\nEOF\nls"), 0);
// 사슬 PR 막힘: Parent 티켓
assert.strictEqual(run('gh pr create --draft --title t --body "Closes #5"'), 2);
assert.strictEqual(run('gh pr create --title t --body "Closes #5"'), 2);
assert.strictEqual(run('gh pr create --title t --body "Closes #5\nCloses #6"'), 0);
assert.strictEqual(run('gh pr create --draft --title t --body "Closes #5\nCloses #6"'), 2);
assert.strictEqual(run('gh pr create --title t --body "$(cat <<\'EOF\'\nCloses #5\nEOF\n)"'), 2);
// 명세를 문서로 두는 티켓(「명세: <경로>.md」)
assert.strictEqual(run('gh pr create --title t --body "Closes #20"'), 2);
assert.strictEqual(run('gh pr create --title t --body "Closes #20\nCloses #21"'), 0);
assert.strictEqual(run('gh pr create --title t --body "Closes #20\n다른 사슬: #21 — 따로 배포"'), 0);
assert.strictEqual(run('gh pr create --title t --body "Closes #22"'), 0);
// 닫지 않고 Refs 로만 가리켜도 같다. 닫힌 티켓·낱개를 가리키는 뒤처리 PR 은 통과
assert.strictEqual(run('gh pr create --title t --body "Refs #20"'), 2);
assert.strictEqual(run('gh pr create --title t --body "Refs #23"'), 0);
assert.strictEqual(run('gh pr create --title t --body "Refs #9"'), 0);
// 인계 파일
const relay = path.join(tmp, '.cache', 'issue-track', 'r', 'work');
fs.mkdirSync(relay, { recursive: true });
fs.writeFileSync(path.join(relay, 'relay.md'), '');
assert.strictEqual(run('gh pr create --draft --title t --body x'), 2);
fs.rmSync(relay, { recursive: true });
// 이슈마다 커밋 꼬리말
git('commit', '-q', '--allow-empty', '-m', 'b\n\nRefs: #10');
assert.strictEqual(run('gh pr create --draft --title t --body x'), 2);
assert.strictEqual(run('gh pr create --title "docker -d" --body x'), 0);

// 없는 폴더로 cd 해도(Git Bash 의 /tmp 등) 세션 cwd 에서 확인한다
assert.strictEqual(run('cd /no/such/dir && gh pr create --title t --body "Closes #5"'), 2);

// gh 찾기: PATH 에 없으면 막지 않고 경고, GH_PATH 가 있으면 그것으로 확인한다
const empty = path.join(tmp, 'empty');
fs.mkdirSync(empty);
const noGh = (extra) => spawnSync(process.execPath, [HOOK], {
  input: JSON.stringify({ tool_input: { command: 'gh pr create --title t --body "Closes #5"' }, cwd: repo }),
  env: {
    PATH: empty, HOME: tmp, USERPROFILE: tmp,
    ...extra,
  },
  encoding: 'utf8',
});
const missing = noGh({});
assert.strictEqual(missing.status, 0);
assert.match(missing.stderr, /gh 를 못 찾아 사슬 PR 검사를 건너뜀 — GH_PATH 로 지정/);
if (process.platform !== 'win32') {
  const fake = path.join(tmp, 'fake-gh');
  fs.writeFileSync(fake, `#!${process.execPath}\nrequire(${JSON.stringify(stub)});\n`, { mode: 0o755 });
  const found = noGh({ GH_PATH: fake });
  assert.strictEqual(found.status, 2);
  assert.match(found.stderr, /Spec #1 의 티켓 #6/);
}

// Windows: PATH 에 없어도 설치 경로에서 gh.exe 를 찾고, Git Bash 경로를 바꾼다
const pf = path.join(tmp, 'pf');
fs.mkdirSync(path.join(pf, 'GitHub CLI'), { recursive: true });
fs.writeFileSync(path.join(pf, 'GitHub CLI', 'gh.exe'), '');
assert.strictEqual(findGh({ PATH: empty, ProgramFiles: pf }, 'win32'), path.join(pf, 'GitHub CLI', 'gh.exe'));
assert.strictEqual(findGh({ PATH: empty }, 'win32'), null);
assert.strictEqual(nativePath('/c/Users/a', 'win32'), 'C:/Users/a');
assert.strictEqual(nativePath('/tmp/a', 'win32'), '/tmp/a');
assert.strictEqual(nativePath('/c/Users/a', 'linux'), '/c/Users/a');

fs.rmSync(tmp, { recursive: true, force: true });
console.log('ok');
