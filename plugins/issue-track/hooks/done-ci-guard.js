// PreToolUse(Bash): 열린 PR 의 검사가 돌고 있거나 빨간데 작업자가 「끝」(worker_done, --outcome failed 아님) 보고를 보내지 못하게 한다.
// 까닭(2026-11-19 factory-kit 4시간 멈춤): 작업자가 CI 끝 전에 차례를 끝내 아무도 지켜보지 않았다. 글 규칙만 있었다.
// 보는 PR: 작업 폴더(앞선 `cd` 반영) 브랜치의 PR 과 보고 글의 PR URL·「PR #N」.
// 통과: PR 이 없다, 병합·닫힘, 검사가 모두 초록(검사 없는 저장소 포함), --outcome failed(막혀 멈춘다는 보고).
//   시험: tests/done-ci-guard.test.js (DONE_CI_GUARD_GH_STUB 의 node 스크립트를 gh 대신 부른다).
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const OK = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED']);
// push 직후에는 검사 목록이 비어 있다. wait-ci 의 NO_CHECKS 와 같은 3분.
const FRESH_MS = 3 * 60 * 1000;
const stripHeredocs = (s) => s.replace(/<<-?[ \t]*(['"]?)([A-Za-z_]\w*)\1([^\n]*)\n[\s\S]*?\n[ \t]*\2(?=\n|$)/g, '$3');

let input = '';
process.stdin.on('data', (d) => (input += d)).on('end', () => {
  let raw = '';
  let cwd;
  try { const j = JSON.parse(input); raw = j.tool_input.command || ''; cwd = j.cwd; } catch { process.exit(0); }
  const cmd = stripHeredocs(raw);
  const at = cmd.search(/\borca\s+orchestration\s+send\b/);
  if (at < 0) process.exit(0);
  // 따옴표 안 글자는 플래그가 아니다(본문에 「--type worker_done」을 인용한 status 메일).
  const flags = cmd.slice(at).replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, (q) => (/^.[\w-]+.$/.test(q) ? q.slice(1, -1) : '""'));
  const seg = flags.split(/&&|\|\||;|\||(?<!\\)\n/)[0];
  if (!/--type[=\s]+worker_done\b/.test(seg) || /--outcome[=\s]+failed\b/.test(seg)) process.exit(0);

  const cd = [...cmd.slice(0, at).matchAll(/(?:^|&&|;|\n)\s*cd\s+(?:"([^"]+)"|'([^']+)'|([^\s;&]+))/g)].pop();
  const dir = cd ? path.resolve(cwd || process.cwd(), (cd[1] || cd[2] || cd[3]).replace(/^~(?=\/|$)/, os.homedir())) : cwd || process.cwd();
  const block = (why) => {
    process.stderr.write(`done-ci-guard: ${why}\n배경 Bash 로 wait-ci.py <PR> 를 띄워 결과를 받은 뒤 보고한다. 빨강이면 고친다. 고칠 수 없어 멈추는 것이면 --outcome failed 로 보낸다.\n`);
    process.exit(2);
  };
  const stub = process.env.DONE_CI_GUARD_GH_STUB;
  const view = (target) => {
    const args = ['pr', 'view', ...target, '--json', 'number,url,state,statusCheckRollup,commits'];
    try {
      const opts = { encoding: 'utf8', timeout: 20000, cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] };
      return JSON.parse(stub ? execFileSync(process.execPath, [stub, ...args], opts) : execFileSync('gh', args, opts));
    } catch (e) {
      const err = String(e.stderr || e.message);
      if (/no pull requests found|could not resolve to a|not a git repository|no git remotes|could not determine current branch|not on any branch|none of the git remotes/i.test(err)) return null;
      return block(`PR 검사 상태를 확인하지 못했다: ${err.trim().slice(0, 200)}`);
    }
  };

  // 본문은 heredoc 일 수 있어 원문에서 찾는다.
  const text = raw.slice(raw.search(/\borca\s+orchestration\s+send\b/));
  const targets = [[]];
  for (const m of text.matchAll(/https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/g)) targets.push([m[0]]);
  for (const m of text.matchAll(/\bPR\s*#(\d+)/gi)) targets.push([m[1]]);

  const bad = new Map();
  for (const t of targets) {
    const pr = view(t);
    if (!pr || pr.state !== 'OPEN') continue;
    const checks = (pr.statusCheckRollup || []).map((c) => ({
      name: c.context || c.name || '?',
      state: String(c.context ? c.state || 'PENDING' : c.conclusion || c.status || 'PENDING').toUpperCase(),
    }));
    const open = checks.filter((c) => !OK.has(c.state)).map((c) => `${c.name}=${c.state}`);
    const last = (pr.commits || []).at(-1);
    if (open.length) bad.set(pr.url, `PR #${pr.number} 검사가 끝나지 않았거나 빨갛다: ${open.slice(0, 8).join(', ')}`);
    else if (!checks.length && last && Date.now() - Date.parse(last.committedDate) < FRESH_MS) bad.set(pr.url, `PR #${pr.number} 은 방금 push 해 검사가 아직 붙지 않았다`);
  }
  if (bad.size) block([...bad.values()].join('\n'));
  process.exit(0);
});
