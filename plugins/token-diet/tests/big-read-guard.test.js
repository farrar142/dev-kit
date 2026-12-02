// node --test plugins/token-diet/tests
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const HOOK = path.join(__dirname, '..', 'hooks', 'big-read-guard.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brg-'));
fs.writeFileSync(path.join(dir, 'small.txt'), 'a\nb\n');
fs.writeFileSync(path.join(dir, 'bytes.txt'), 'x'.repeat(90000) + '\n');
fs.writeFileSync(path.join(dir, 'lines.txt'), 'a\n'.repeat(1500));
fs.writeFileSync(path.join(dir, 'huge.log'), ('y'.repeat(99) + '\n').repeat(60000)); // 약 6MB
fs.mkdirSync(path.join(dir, 'sub'));

const run = (command) =>
  spawnSync('node', [HOOK], { input: JSON.stringify({ cwd: dir, tool_input: { command } }), encoding: 'utf8' });
const blocked = (c) => {
  const r = run(c);
  assert.strictEqual(r.status, 2, `막혀야 함: ${c}`);
  assert.match(r.stderr, /sed -n 'a,bp'/);
};
const passes = (c) => assert.strictEqual(run(c).status, 0, `통과해야 함: ${c}`);

test('거절: 큰 파일 통째 출력', () => {
  blocked('cat bytes.txt');
  blocked('cat lines.txt');
  blocked('cat -n lines.txt');
  blocked('less lines.txt');
  blocked('more bytes.txt');
  blocked('type bytes.txt');
  blocked('Get-Content lines.txt');
  blocked('Get-Content -Path bytes.txt');
  blocked('cd x && cat lines.txt');
  blocked('cat small.txt bytes.txt');
  blocked('cat lines.txt 2>&1');
});

test('거절: 큰 파일 검색에 출력 줄이기 없음', () => {
  blocked('grep foo huge.log');
  blocked('grep -n foo huge.log');
  blocked('rg foo huge.log');
  blocked("awk '{print $1}' huge.log");
});

test('통과: 줄이는 읽기', () => {
  passes('head -n 50 lines.txt');
  passes('tail -n 50 lines.txt');
  passes("sed -n '1,80p' lines.txt");
  passes('cat lines.txt | head -20');
  passes('cat lines.txt > out-brg-test.txt');
  passes('cat lines.txt | gzip > out-brg-test.gz');
  passes('Get-Content lines.txt -TotalCount 50');
  passes('Get-Content lines.txt | Select-Object -First 5');
});

test('통과: 작은 파일·파일 아님·못 잼', () => {
  passes('cat small.txt');
  passes('cat sub');
  passes('cat missing.txt');
  passes('cat');
  passes('echo hi');
  passes('cat ~/nope $HOME/x');
});

test('통과: 검색 출력 줄임', () => {
  passes('grep -m 5 foo huge.log');
  passes('grep -c foo huge.log');
  passes('grep -l foo huge.log');
  passes('grep -q foo huge.log');
  passes('grep -rlc foo huge.log');
  passes('rg --count foo huge.log');
  passes('grep foo huge.log | head -5');
  passes('grep foo huge.log | wc -l');
  passes('grep foo huge.log | tail -3');
  passes('grep foo small.txt');
  passes("awk '{print}' huge.log | head");
});
