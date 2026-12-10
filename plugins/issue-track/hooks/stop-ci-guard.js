// Stop·SubagentStop: 작업자가 자기 열린 PR 의 CI 가 도는 중에 차례를 끝내지 못하게 한다.
// 까닭: done-ci-guard 는 worker_done 명령만 본다. 그 명령 없이 마지막 메시지로 끝내면 아무도 PR 을 지켜보지 않는다.
// 작업자: SubagentStop 의 agent_type 이 issue-worker, 또는 Orca 가 띄운 작업자 세션(첫 사용자 글).
// 자기 PR: 작업 폴더 브랜치의 PR 과 이 작업자가 `gh pr create` 로 연 PR(서브에이전트의 cwd 는 워크트리가 아니다).
// 통과: stop_hook_active, PR 없음, 병합·닫힘, 검사가 끝남(빨강 포함), 그 PR 의 wait-ci 가 배경에서 돎(끝나면 깨운다), 조회 실패.
//   시험: tests/stop-ci-guard.test.js
const fs = require('fs');
const { RUNNING, viewPr, checksOf, justPushed } = require('./pr-checks');

const textOf = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => b.text || textOf(b.content)).join('\n') : '');

function readTranscript(file) {
  let firstUser = null;
  const creating = new Set();
  const opened = new Set();
  let lines = [];
  try { lines = fs.readFileSync(file, 'utf8').split('\n'); } catch { /* 기록이 없으면 브랜치 PR 만 본다 */ }
  for (const line of lines) {
    let d;
    try { d = JSON.parse(line); } catch { continue; }
    const content = d.message && d.message.content;
    if (d.type === 'user' && !d.isMeta && firstUser === null) firstUser = textOf(content);
    if (!Array.isArray(content)) continue;
    for (const b of content) {
      if (b.type === 'tool_use' && (b.name === 'Bash' || b.name === 'PowerShell') && /(?:^|&&|;|\n)\s*(?:rtk\s+)?gh\s+pr\s+create\b/.test(b.input.command || '')) creating.add(b.id);
      if (b.type === 'tool_result' && creating.has(b.tool_use_id)) {
        for (const m of textOf(b.content).matchAll(/https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/g)) opened.add(m[0]);
      }
    }
  }
  return { firstUser: firstUser || '', opened };
}

let input = '';
process.stdin.on('data', (d) => (input += d)).on('end', () => {
  let j;
  try { j = JSON.parse(input); } catch { process.exit(0); }
  if (j.stop_hook_active) process.exit(0);
  const sub = j.hook_event_name === 'SubagentStop';
  if (sub && !/(^|:)issue-worker$/.test(j.agent_type || '')) process.exit(0);
  const { firstUser, opened } = readTranscript(sub ? j.agent_transcript_path : j.transcript_path);
  if (!sub && !/You are a dispatched worker|Your task ID is: task_/.test(firstUser)) process.exit(0);

  const waiting = (n) => (j.background_tasks || []).some((t) => new RegExp(`wait-ci\\.py["']?\\s+(?:\\S+\\s+)*?${n}(?!\\d)`).test(t.command || ''));
  const running = new Map();
  for (const target of [[], ...[...opened].map((u) => [u])]) {
    let pr;
    try { pr = viewPr(target, j.cwd || process.cwd()); } catch { continue; }
    if (!pr || pr.state !== 'OPEN' || waiting(pr.number)) continue;
    const open = checksOf(pr).filter((c) => RUNNING.has(c.state)).map((c) => c.name);
    if (open.length || justPushed(pr)) running.set(pr.url, `PR #${pr.number}${open.length ? `: ${open.slice(0, 8).join(', ')}` : ' (방금 push)'}`);
  }
  if (!running.size) process.exit(0);
  process.stderr.write(`자기 PR 의 CI 가 아직 돈다 — wait-ci.py 로 끝을 기다린 뒤 보고하라 (${[...running.values()].join(' / ')})\n`);
  process.exit(2);
});
