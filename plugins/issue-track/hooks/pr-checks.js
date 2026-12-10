// done-ci-guard·stop-ci-guard 가 같이 쓰는 PR 검사 조회.
// DONE_CI_GUARD_GH_STUB: gh 대신 부를 node 스크립트(시험).
const { execFileSync } = require('child_process');
const { findGh } = require('./gh');

const OK = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED']);
const RUNNING = new Set(['PENDING', 'EXPECTED', 'QUEUED', 'IN_PROGRESS', 'WAITING', 'REQUESTED']);
// push 직후에는 검사 목록이 비어 있다. wait-ci 의 NO_CHECKS 와 같은 3분.
const FRESH_MS = 3 * 60 * 1000;
const NO_PR = /no pull requests found|could not resolve to a|not a git repository|no git remotes|could not determine current branch|not on any branch|none of the git remotes/i;

// PR 이 없으면(gh 를 못 찾아 볼 수 없을 때도) null, 조회 실패는 던진다.
function viewPr(target, cwd) {
  const args = ['pr', 'view', ...target, '--json', 'number,url,state,statusCheckRollup,commits'];
  const stub = process.env.DONE_CI_GUARD_GH_STUB;
  const bin = stub ? process.execPath : findGh();
  if (!bin) {
    process.stderr.write('pr-checks: gh 를 못 찾아 PR 검사 확인을 건너뜀 — GH_PATH 로 지정\n');
    return null;
  }
  const opts = { encoding: 'utf8', timeout: 20000, cwd, stdio: ['ignore', 'pipe', 'pipe'] };
  try {
    return JSON.parse(execFileSync(bin, stub ? [stub, ...args] : args, opts));
  } catch (e) {
    const err = String(e.stderr || e.message);
    if (NO_PR.test(err)) return null;
    throw new Error(err.trim().slice(0, 200));
  }
}

const checksOf = (pr) => (pr.statusCheckRollup || []).map((c) => ({
  name: c.context || c.name || '?',
  state: String(c.context ? c.state || 'PENDING' : c.conclusion || c.status || 'PENDING').toUpperCase(),
}));

const justPushed = (pr) => {
  const last = (pr.commits || []).at(-1);
  return !checksOf(pr).length && !!last && Date.now() - Date.parse(last.committedDate) < FRESH_MS;
};

module.exports = { OK, RUNNING, viewPr, checksOf, justPushed };
