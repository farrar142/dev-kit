// node --test plugins/issue-track/tests
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { spawnSync } = require('child_process');

const HOOK = path.join(__dirname, '..', 'hooks', 'docker-guard.js');
const run = (command) =>
  spawnSync('node', [HOOK], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command } }), encoding: 'utf8' });

test('거절', () => {
  for (const c of [
    'docker ps -q | xargs docker kill',
    'docker kill $(docker ps -q)',
    'docker stop $(docker ps -aq)',
    'docker rm -f `docker ps -aq`',
    'docker system prune -af',
    'docker ps -qa | xargs -r docker rm -f',
  ]) {
    const r = run(c);
    assert.strictEqual(r.status, 2, `막혀야 함: ${c}`);
    assert.match(r.stderr, /docker-guard/);
  }
});

test('통과', () => {
  for (const c of [
    'docker ps -q --filter label=com.docker.compose.project=x | xargs docker rm -f',
    'docker rm -f x-db-1',
    'docker compose -p x down -v',
    'docker ps -q',
    'docker stop $(docker ps -q --filter name=x)',
    'ls -la',
  ]) assert.strictEqual(run(c).status, 0, `통과해야 함: ${c}`);
});
