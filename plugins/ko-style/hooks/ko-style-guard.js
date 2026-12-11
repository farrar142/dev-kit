#!/usr/bin/env node
// 번역투 훅. 목록은 ../words.tsv.
// - Stop·PreToolUse: assistant text 블록만 본다(PreToolUse 는 마지막 user 기록 — 도구 결과 또는 사람 말 — 뒤, Stop 은 이번 턴).
//   block 줄에 걸리면 거절하고 걸린 말과 바꿀 말을 준다. warn 은 알리기만 한다. stop_hook_active 면 넘긴다.
// - PostToolUse(Write·Edit·MultiEdit 의 .md·.mdx·.txt): 거절하지 않고 「N줄 「…」 → 「…」」만 알린다.
// 걸리지 않으면 아무것도 출력하지 않는다.
const fs = require('fs');
const { loadWords, scan } = require('./lib');

const fmt = (f) => `「${f.hit}」 → 「${f.replace}」`;
const out = (o) => process.stdout.write(JSON.stringify(o));

let input = '';
process.stdin.on('data', (d) => (input += d)).on('end', () => {
  let ev = {};
  try { ev = JSON.parse(input || '{}'); } catch { return; }
  let words;
  try { words = loadWords(); } catch { return; }
  if (!words.length) return;
  const name = ev.hook_event_name || (ev.tool_name ? 'PreToolUse' : 'Stop');

  if (name === 'PostToolUse') return post(ev, words);
  if (ev.stop_hook_active) return;
  const pre = name === 'PreToolUse';

  let lines = Array.isArray(ev.transcript) ? ev.transcript : null;
  if (!lines && ev.transcript_path) {
    try {
      if (pre) { // 도구 호출마다 도니 끝 256KB 만 읽는다(첫 줄은 잘렸을 수 있다)
        const fd = fs.openSync(ev.transcript_path, 'r'); const size = fs.fstatSync(fd).size;
        const n = Math.min(size, 256 * 1024); const buf = Buffer.alloc(n);
        fs.readSync(fd, buf, 0, n, size - n); fs.closeSync(fd);
        lines = buf.toString('utf8').split(/\r?\n/); if (n < size) lines.shift();
      } else lines = fs.readFileSync(ev.transcript_path, 'utf8').split(/\r?\n/);
    } catch { return; }
  }
  if (!lines) return;
  const recs = [];
  for (const l of lines) { if (!l) continue; try { recs.push(typeof l === 'string' ? JSON.parse(l) : l); } catch { /* 건너뜀 */ } }

  const isHuman = (r) => {
    if (r.type !== 'user' || r.isMeta) return false;
    const c = r.message && r.message.content;
    if (typeof c === 'string') return c.trim().length > 0;
    if (!Array.isArray(c)) return false;
    if (c.some((x) => x && x.type === 'tool_result')) return false;
    return c.some((x) => x && x.type === 'text' && String(x.text).trim());
  };
  let start = -1;
  const boundary = pre ? (r) => r.type === 'user' : isHuman;
  for (let i = recs.length - 1; i >= 0; i--) if (boundary(recs[i])) { start = i; break; }
  let turn = recs.slice(start + 1);
  if (!pre) { // PreToolUse 가 이미 거절한 말은 Stop 이 또 막지 않는다
    let last = -1;
    turn.forEach((r, i) => { if (r.type === 'user' && JSON.stringify(r.message && r.message.content).includes('ko-style:')) last = i; });
    turn = turn.slice(last + 1);
  }

  const found = [];
  for (const r of turn) {
    if (r.type !== 'assistant') continue;
    const c = r.message && r.message.content;
    const texts = typeof c === 'string' ? [c] : Array.isArray(c) ? c.filter((x) => x && x.type === 'text' && x.text).map((x) => String(x.text)) : [];
    for (const t of texts) found.push(...scan(t, words));
  }
  const block = found.filter((f) => f.grade === 'block');
  const warn = found.filter((f) => f.grade !== 'block');

  if (block.length) {
    const list = block.slice(0, 4).map(fmt).join(', ');
    const why = `ko-style: 번역투 — ${list}. 그 말을 바꿔 다시 쓴다(영어를 옮긴 말이다).`;
    if (pre) out({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: why + ' 같은 도구를 다시 부르면 통과한다.' } });
    else out({ decision: 'block', reason: why });
    return;
  }
  if (warn.length) {
    const msg = `ko-style 알림: ${warn.slice(0, 4).map(fmt).join(', ')}`;
    if (pre) out({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: msg } });
    else out({ systemMessage: msg });
  }
});

function post(ev, words) {
  const ti = ev.tool_input || {};
  const file = String(ti.file_path || '');
  if (!/\.(md|mdx|txt)$/i.test(file)) return;
  const texts = [];
  if (typeof ti.content === 'string') texts.push(ti.content);
  if (typeof ti.new_string === 'string') texts.push(ti.new_string);
  if (Array.isArray(ti.edits)) for (const e of ti.edits) if (e && typeof e.new_string === 'string') texts.push(e.new_string);
  const found = [];
  for (const t of texts) found.push(...scan(t, words));
  if (!found.length) return;
  const list = found.slice(0, 8).map((f) => `${f.line}줄 ${fmt(f)}`).join(', ');
  out({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: `ko-style: ${file} 에 번역투 — ${list}. 글 전체를 다시 쓰지 말고 그 낱말만 Edit 로 바꾼다.` } });
}
