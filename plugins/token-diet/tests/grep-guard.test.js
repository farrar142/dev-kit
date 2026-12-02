// node --test plugins/token-diet/tests
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { spawnSync } = require('child_process');

const HOOK = path.join(__dirname, '..', 'hooks', 'grep-guard.js');
const denied = (command) => {
  const r = spawnSync('node', [HOOK], { input: JSON.stringify({ tool_input: { command } }), encoding: 'utf8' });
  return /"permissionDecision":"deny"/.test(r.stdout);
};

test('거절: 넓은 문맥 반복', () => {
  assert.ok(denied('grep -o ".\\{0,1500\\}단어.\\{0,1500\\}" a.jsonl'));
  assert.ok(denied("rg -o '.{0,200}foo' a.jsonl"));
  assert.ok(denied('grep -oE \'[^"]{0,1000}x\' a'));
  assert.ok(denied('Select-String -Pattern ".{100,2000}x" a'));
});

test('통과', () => {
  assert.ok(!denied("rg -o '.{0,199}foo' a"));
  assert.ok(!denied('grep -n foo a.jsonl'));
  assert.ok(!denied("grep -E 'a{1,5}' a"));
  assert.ok(!denied('ls .{0,5000}'));
});
