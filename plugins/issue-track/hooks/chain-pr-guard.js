// PreToolUse(Bash): 작업자가 사슬 도중에 PR 을 열지 못하게 한다. 사슬 표시가 없는 낱개 PR 은 초안이든 아니든 통과한다.
// 까닭(대표 2026-12-02): 사슬 PR 이 처음부터 열려 티켓 push 마다 전체 행렬 CI 가 돌았다.
// 사슬 표시(사슬 모드가 남기는 것):
//   a. PR 본문이 「Closes #k」로 닫는 이슈가 Spec 에 딸린 티켓이다(본문의 「Parent #N」, 또는 「명세: docs/….md」·「Spec: …」 줄),
//      또는 Closes 가 둘 이상이다. Closes 가 없으면 「Refs #k」의 열린 티켓을 본다.
//   b. 기준..HEAD 커밋의 「Refs: #N」 꼬리말이 이슈 둘 이상을 가리킨다(이슈마다 커밋).
//   c. 이어달리기 인계 파일 ~/.cache/issue-track/<저장소>/<브랜치>/relay.md 가 있다.
// 막는 것:
//   - 사슬 표시가 있는 PR 의 --draft(초안도 CI 를 돌린다).
//   - Parent 티켓을 닫는 PR 인데 그 Spec 의 열린 티켓이 Closes 에 다 없는 것.
//     예외: 본문의 「다른 사슬: #258 #270 — 까닭」 줄에 적은 그 Spec 의 열린 티켓.
// gh 를 못 찾으면(GH_PATH·PATH·Windows 설치 경로) gh 가 필요한 Parent 확인만 건너뛰고 경고한다 — 도구가 없다고 일을 막지 않는다.
//   시험: tests/chain-pr-guard.test.js (CHAIN_PR_GUARD_GH_STUB 의 node 스크립트를 gh 대신 부른다).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { findGh, nativePath, resolveDir } = require('./gh');

// heredoc 안 글자는 명령이 아니다(파일에 「gh pr create」를 쓰는 명령을 막지 않는다).
const stripHeredocs = (s) => s.replace(/<<-?[ \t]*(['"]?)([A-Za-z_]\w*)\1([^\n]*)\n[\s\S]*?\n[ \t]*\2(?=\n|$)/g, '$3');

let input = '';
process.stdin.on('data', (d) => (input += d)).on('end', () => {
  let raw = '';
  let cwd;
  try { const j = JSON.parse(input); raw = j.tool_input.command || ''; cwd = j.cwd; } catch { process.exit(0); }
  const cmd = stripHeredocs(raw);
  const at = cmd.search(/\bgh\s+pr\s+create\b/);
  if (at < 0) process.exit(0);
  const block = (why) => { process.stderr.write(`chain-pr-guard: ${why}\n`); process.exit(2); };
  // 같은 명령의 다른 토막(ls -d 등)을 초안 플래그로 보지 않게 gh pr create 토막만 본다.
  const seg = cmd.slice(at).split(/&&|\|\||;|\||\n/)[0];
  // 따옴표 안 글자(제목·인라인 본문의 「docker -d」 등)는 플래그가 아니다.
  const draft = /\s(?:--draft|-d)\b/.test(seg.replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, '""'));
  // 앞선 `cd <폴더> &&` 가 있으면 그 폴더의 브랜치를 본다.
  const cd = [...cmd.slice(0, at).matchAll(/(?:^|&&|;|\n)\s*cd\s+(?:"([^"]+)"|'([^']+)'|([^\s;&]+))/g)].pop();
  const dir = resolveDir(cwd, cd && (cd[1] || cd[2] || cd[3]));

  let body = '';
  const f = cmd.slice(at).match(/(?:--body-file|-F)[=\s]+(?:"([^"]+)"|'([^']+)'|(\S+))/);
  if (f) {
    try { body = fs.readFileSync(path.resolve(dir, nativePath(f[1] || f[2] || f[3])), 'utf8'); } catch { body = ''; }
  } else {
    // 인라인 본문은 heredoc($(cat <<EOF))일 수 있어 원문에서 읽는다.
    const rest = raw.slice(raw.search(/\bgh\s+pr\s+create\b/));
    const b = rest.match(/(?:--body|-b)[=\s]+(?:"((?:[^"\\]|\\.)*)"|'([^']*)')/s);
    body = b ? (b[1] || b[2] || '') : '';
  }
  const closes = [...new Set([...body.matchAll(/\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d+)/gi)].map((m) => Number(m[1])))];
  const flag = (re) => { const m = seg.match(re); return m ? m[1].replace(/^["']|["']$/g, '') : ''; };
  const repo = flag(/(?:-R|--repo)[=\s]+(\S+)/);

  const git = (...args) => {
    try { return execFileSync('git', args, { cwd: dir, encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; }
  };
  const branchMark = () => {
    const base = flag(/(?:--base|-B)[=\s]+(\S+)/);
    const ref = base ? `origin/${base}` : git('rev-parse', '--abbrev-ref', 'origin/HEAD') || 'origin/main';
    const refs = new Set([...git('log', `${ref}..HEAD`, '--format=%B').matchAll(/^Refs:\s*#(\d+)/gm)].map((m) => m[1]));
    if (refs.size > 1) return true;
    const branch = flag(/(?:--head|-H)[=\s]+(\S+)/) || git('branch', '--show-current');
    const name = (repo || git('remote', 'get-url', 'origin')).replace(/\.git$/, '').split(/[/:]/).pop();
    return Boolean(branch && name) && fs.existsSync(path.join(os.homedir(), '.cache', 'issue-track', name, branch, 'relay.md'));
  };
  const blockDraft = () => block('사슬 PR 은 초안으로 열지 않는다(초안도 CI 를 돌린다). 사슬 브랜치에 push 만 하고, 티켓을 다 끝낸 뒤 PR 을 한 번 연다.');
  if (draft && (closes.length > 1 || branchMark())) blockDraft();
  // 닫지 않고 「Refs #k」로만 티켓을 가리켜 사슬 검사를 비켜 가지 않게 한다.
  const refs = closes.length ? [] : [...new Set([...body.matchAll(/\brefs?:?\s+#(\d+)/gi)].map((m) => Number(m[1])))];
  if (!closes.length && !refs.length) process.exit(0);

  const stub = process.env.CHAIN_PR_GUARD_GH_STUB;
  const bin = stub ? null : findGh();
  const gh = (args) => execFileSync(bin || process.execPath, stub ? [stub, ...args] : args, { encoding: 'utf8', timeout: 30000, cwd: dir });
  // 「다른 사슬: #a #b — 까닭」(구분은 — – - : 아무거나). 줄이 여럿이면 모두 모은다.
  const others = [];
  for (const m of body.matchAll(/^[ \t>*-]*다른\s*사슬\s*:\s*((?:#\d+[\s,]*)+)(.*)$/gm)) {
    const reason = m[2].replace(/^\s*[—–:-]+\s*/, '').trim();
    if (!reason) block(`「다른 사슬:」 줄(${m[1].trim()})에 까닭이 없다 — 「다른 사슬: #k — 까닭」으로 적는다.`);
    for (const n of m[1].matchAll(/#(\d+)/g)) others.push(Number(n[1]));
  }
  if (!stub && !bin) {
    process.stderr.write('chain-pr-guard: gh 를 못 찾아 사슬 PR 검사를 건너뜀 — GH_PATH 로 지정\n');
    process.exit(0);
  }
  const repoArgs = repo ? ['-R', repo] : [];
  const parentOf = (text) => { const p = (text || '').match(/(?:^|\n)#{0,3}\s*Parent\s*:?\s*\n*\s*#(\d+)/i); return p ? Number(p[1]) : null; };
  // 명세를 이슈가 아니라 문서로 두는 저장소: 「명세: `docs/spec/20-x.md` §2」 줄의 문서 경로가 Spec 이다.
  const docOf = (text) => { const p = (text || '').match(/^[ \t>*#-]*(?:명세|spec)[ \t*]*:[ \t*]*[`\[(<]*([\w./-]+\.md)\b/im); return p ? p[1].replace(/^\.?\//, '') : null; };
  const specOf = (text) => parentOf(text) || docOf(text);
  try {
    const specs = new Set();
    for (const n of closes) {
      const p = specOf(JSON.parse(gh(['issue', 'view', String(n), ...repoArgs, '--json', 'body'])).body);
      if (p) specs.add(p);
    }
    for (const n of refs) {
      const i = JSON.parse(gh(['issue', 'view', String(n), ...repoArgs, '--json', 'body,state']));
      const p = i.state === 'OPEN' && specOf(i.body);
      if (p) specs.add(p);
    }
    if (draft && specs.size) blockDraft();
    const specTickets = new Set();
    const lefts = [];
    for (const s of specs) {
      const open = JSON.parse(gh(['issue', 'list', ...repoArgs, '--state', 'open', '--limit', '200', '--search', `"${typeof s === 'number' ? '#' + s : s}" in:body`, '--json', 'number,body']));
      const mine = open.filter((i) => specOf(i.body) === s).map((i) => i.number);
      mine.forEach((n) => specTickets.add(n));
      const left = mine.filter((n) => !closes.includes(n) && !others.includes(n)).map((n) => '#' + n);
      if (left.length) lefts.push(`Spec ${typeof s === 'number' ? '#' + s : s} 의 티켓 ${left.join(' ')}`);
    }
    const stray = others.filter((n) => !specTickets.has(n));
    if (stray.length) block(`「다른 사슬:」의 ${stray.map((n) => '#' + n).join(' ')} 는 이 PR 의 Spec 에 딸린 열린 티켓이 아니다 — 그 Spec 의 열린 티켓만 적는다.`);
    if (lefts.length) block(`${lefts.join(', ')} 가 남았다 — 사슬 도중엔 PR 을 열지 않는다(사슬 브랜치 push 만). 티켓을 다 끝낸 뒤 본문에 모든 티켓의 「Closes #k」를 넣고 연다. 다른 사슬 몫이면 「다른 사슬: #k — 까닭」 줄을 둔다.`);
  } catch (e) { block(`gh 확인 실패: ${String(e.message).slice(0, 200)} — 확인이 안 되면 열지 않는다.`); }
  process.exit(0);
});
