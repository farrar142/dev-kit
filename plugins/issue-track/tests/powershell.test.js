// node --test plugins/issue-track/tests
// PowerShell 도구 입력도 Bash 와 똑같이 판정한다(#252).
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { spawnSync } = require('child_process');

const run = (hook, command) =>
  spawnSync('node', [path.join(__dirname, '..', 'hooks', `${hook}.js`)], {
    input: JSON.stringify({ tool_name: 'PowerShell', tool_input: { command } }),
    encoding: 'utf8',
    env: { ...process.env, ISSUE_TRACK_ALLOW_DETACH: '', ISSUE_TRACK_ALLOW_PKILL: '' },
  });

test('hooks.json: PreToolUse 가드는 PowerShell 에도 걸린다', () => {
  const { hooks } = require('../hooks/hooks.json');
  for (const m of hooks.PreToolUse) assert.match('PowerShell', new RegExp(`^(?:${m.matcher})$`));
});

test('거절', () => {
  for (const [hook, c] of [
    ['detach-guard', 'Start-Sleep 60 &'],
    ['detach-guard', 'python wait-ci.py 1 &; Write-Output ok'],
    ['detach-guard', '& "C:\\tools\\x.exe" --dir "C:\\tmp\\" &'],
    ['kill-guard', 'pkill -f vite'],
    ['docker-guard', 'docker kill $(docker ps -q)'],
    ['docker-guard', 'docker system prune -af'],
    ['rerun-guard', 'gh run rerun 1 --failed'],
    ['rerun-guard', '& gh run rerun 1'],
  ]) assert.strictEqual(run(hook, c).status, 2, `${hook} 가 막아야 함: ${c}`);
});

test('통과', () => {
  for (const [hook, c] of [
    ['detach-guard', '& "C:\\Program Files\\Git\\bin\\git.exe" status'],
    ['detach-guard', '$out = & git status; & $exe --version'],
    ['detach-guard', "$body = @'\nit's a & b &\n'@\nWrite-Output $body"],
    ['detach-guard', 'Start-Sleep 1 &\nGet-Job | Wait-Job'],
    ['detach-guard', '$env:ISSUE_TRACK_ALLOW_DETACH=1; Start-Sleep 60 &'],
    ['kill-guard', '$env:ISSUE_TRACK_ALLOW_PKILL=1; pkill -f vite'],
    ['rerun-guard', '$env:RERUN_OK=212; gh run rerun 1 --failed'],
    ['docker-guard', 'docker ps -q'],
  ]) {
    const r = run(hook, c);
    assert.strictEqual(r.status, 0, `${hook} 가 통과시켜야 함: ${c}\n${r.stderr}`);
  }
});
