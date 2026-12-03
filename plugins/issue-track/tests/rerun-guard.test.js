// node --test plugins/issue-track/tests
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { spawnSync } = require('child_process');

const HOOK = path.join(__dirname, '..', 'hooks', 'rerun-guard.js');
const run = (command) =>
  spawnSync('node', [HOOK], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command } }), encoding: 'utf8' });

test('거절', () => {
  for (const c of [
    'gh run rerun 123',
    'gh run rerun 123 --failed',
    'gh run rerun --job 456',
    'cd x && gh run rerun 1 --failed -R o/r',
    'gh -R o/r run rerun 1',
    'GH_TOKEN=x /usr/bin/gh run rerun 1',
    'echo "$(gh run rerun 1)"',
    'gh api -X POST repos/o/r/actions/runs/1/rerun',
    'gh api --method POST "repos/o/r/actions/runs/$ID/rerun-failed-jobs"',
    "gh api -X POST '/repos/o/r/actions/jobs/9/rerun'",
    'gh api -XPOST repos/{owner}/{repo}/actions/runs/1/rerun',
    'RERUN_OK= gh run rerun 1',
    'gh run rerun 1 --body "RERUN_OK=212 "',
  ]) {
    const r = run(c);
    assert.strictEqual(r.status, 2, `막혀야 함: ${c}`);
    assert.match(r.stderr, /rerun-guard/);
    assert.match(r.stderr, /--log-failed/);
  }
});

test('통과', () => {
  for (const c of [
    'RERUN_OK=212 gh run rerun 123 --failed',
    'RERUN_OK=212 gh api -X POST repos/o/r/actions/runs/1/rerun',
    'gh run view 123 --log-failed',
    'gh run watch 123 --exit-status',
    'gh run list',
    'gh api repos/o/r/actions/runs/1',
    'gh api repos/o/r/actions/runs/1/jobs',
    'gh pr create --title "gh run rerun 금지" --body "gh api repos/o/r/actions/runs/1/rerun"',
    "git commit -m 'gh run rerun --failed 를 막는다'",
    'grep -rn "gh run rerun" .',
    'echo ok # gh run rerun 1',
    'cat > f <<EOF\ngh run rerun 1\nEOF',
  ]) {
    const r = run(c);
    assert.strictEqual(r.status, 0, `통과해야 함: ${c} ${r.stderr}`);
  }
});
