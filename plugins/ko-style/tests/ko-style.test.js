// node --test plugins/ko-style/tests
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { WORDS, parseWords, loadWords, scan } = require('../hooks/lib');
const HOOK = path.join(__dirname, '..', 'hooks', 'ko-style-guard.js');

const rows = parseWords(fs.readFileSync(WORDS, 'utf8'));

test('words.tsv: 줄 모양·정규식·예문', () => {
  assert.ok(rows.length >= 7, '첫 판 목록은 7줄 이상');
  for (const r of rows) {
    const at = `words.tsv:${r.lineNo}`;
    assert.strictEqual(r.cols, 6, `${at} 열이 6개가 아님`);
    assert.ok(['block', 'warn'].includes(r.grade), `${at} 등급은 block|warn`);
    assert.ok(r.replace && r.replace.trim(), `${at} 바꿀 말 없음`);
    assert.match(r.date || '', /^\d{4}-\d{2}-\d{2}$/, `${at} 출처 날짜`);
    assert.ok(r.yes.length >= 2, `${at} 걸려야 할 예문 2개 이상`);
    assert.ok(r.no.length >= 2, `${at} 걸리면 안 되는 예문 2개 이상`);
    let re;
    assert.doesNotThrow(() => { re = new RegExp(r.pattern, 'u'); }, `${at} 정규식 컴파일 실패: ${r.pattern}`);
    for (const s of r.yes) assert.ok(re.test(s), `${at} 걸려야 하는데 통과: 「${s}」`);
    for (const s of r.no) assert.ok(!re.test(s), `${at} 걸리면 안 되는데 걸림: 「${s}」`);
  }
});

const words = loadWords();
const ask = (ev) => {
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(ev), encoding: 'utf8' });
  return r.stdout ? JSON.parse(r.stdout) : null;
};
const human = { type: 'user', message: { content: [{ type: 'text', text: '해줘' }] } };
const say = (t) => ({ type: 'assistant', message: { content: [{ type: 'text', text: t }] } });
const toolResult = (t) => ({ type: 'user', message: { content: [{ type: 'tool_result', content: t }] } });

test('Stop: block 은 거절하고 바꿀 말을 준다', () => {
  const o = ask({ hook_event_name: 'Stop', transcript: [human, say('컨테이너를 다시 지은 뒤 확인했다')] });
  assert.strictEqual(o.decision, 'block');
  assert.match(o.reason, /「다시 지은」 → 「만든·빌드한/);
});

test('Stop: stop_hook_active 면 넘긴다', () => {
  assert.strictEqual(ask({ hook_event_name: 'Stop', stop_hook_active: true, transcript: [human, say('새 판을 깝니다')] }), null);
});

test('Stop: warn 은 거절 없이 알림만', () => {
  const o = ask({ hook_event_name: 'Stop', transcript: [human, say('이 팀이 시험을 소유한다')] });
  assert.strictEqual(o.decision, undefined);
  assert.match(o.systemMessage, /소유한/);
});

test('PreToolUse: 직전 도구 결과 뒤의 말만 보고 deny, 다시 부르면 통과', () => {
  const ev = (t) => ({ hook_event_name: 'PreToolUse', tool_name: 'Bash', transcript: t });
  const o = ask(ev([human, say('새 판을 깝니다'), ]));
  assert.strictEqual(o.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(o.hookSpecificOutput.permissionDecisionReason, /「새 판」 → 「버전/);
  assert.strictEqual(ask(ev([human, say('새 판을 깝니다'), toolResult('ko-style: ...'), say('버전을 깝니다')])), null);
});

test('Stop: PreToolUse 가 이미 거절한 말은 또 막지 않는다', () => {
  const t = [human, say('새 판을 깝니다'), toolResult('ko-style: 번역투'), say('버전을 깔았다')];
  assert.strictEqual(ask({ hook_event_name: 'Stop', transcript: t }), null);
});

test('코드 블록·인라인 코드·URL·경로·「」 인용은 보지 않는다', () => {
  for (const t of ['```\n새 판을 깝니다\n```', '`새 판` 이라고 쓴다', 'https://x.test/새 판', '「새 판」 이라는 말을 잡는다', '/tmp/새 판/a 를 본다']) {
    assert.strictEqual(scan(t, words).length, 0, t);
  }
  assert.strictEqual(ask({ hook_event_name: 'Stop', transcript: [human, say('```\n새 판\n```\n끝')] }), null);
});

test('PostToolUse: .md 쓰기는 거절하지 않고 줄 번호로 알린다', () => {
  const o = ask({ hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: { file_path: 'a.md', content: '제목\n\n새 판을 깝니다\n' } });
  assert.strictEqual(o.decision, undefined);
  assert.strictEqual(o.hookSpecificOutput.permissionDecision, undefined);
  assert.match(o.hookSpecificOutput.additionalContext, /3줄 「새 판」 → 「버전/);
  assert.strictEqual(ask({ hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: { file_path: 'a.js', content: '새 판을' } }), null);
});

test('걸리지 않으면 아무것도 출력하지 않는다', () => {
  assert.strictEqual(ask({ hook_event_name: 'Stop', transcript: [human, say('버전을 올렸고 판단은 끝났다')] }), null);
});
