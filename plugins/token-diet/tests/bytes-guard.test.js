// node --test plugins/token-diet/tests
// 줄 수가 아니라 바이트로 막는다: 한 줄 큰 파일·바이너리.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const BASH = path.join(__dirname, '..', 'hooks', 'big-read-guard.js');
const READ = path.join(__dirname, '..', 'hooks', 'read-guard.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bytes-'));
fs.writeFileSync(path.join(dir, 'one.json'), '{"key":"' + 'v'.repeat(5.5 * 1024 * 1024) + '"}\n'); // 한 줄 5.5MB
fs.writeFileSync(path.join(dir, 'mid.jsonl'), ('{"key":"' + 'v'.repeat(3000) + '"}\n').repeat(40)); // 40줄, 줄당 3KB
const bin = Buffer.alloc(1024 * 1024);
for (let i = 0; i < bin.length; i++) bin[i] = i % 251;
fs.writeFileSync(path.join(dir, 'blob.bin'), bin);
fs.writeFileSync(path.join(dir, 'short.txt'), ('abc\n').repeat(100));

const bash = (command) =>
  spawnSync('node', [BASH], { input: JSON.stringify({ cwd: dir, tool_input: { command } }), encoding: 'utf8' });
const blocked = (c) => assert.strictEqual(bash(c).status, 2, `막혀야 함: ${c}`);
const passes = (c) => assert.strictEqual(bash(c).status, 0, `통과해야 함: ${c}`);

test('긴 줄 파일: 줄 수를 줄여도 막는다', () => {
  blocked('head -1 one.json');
  blocked('head -n 1 one.json');
  blocked('tail -n 1 one.json');
  blocked('sed -n 1p one.json');
  blocked("awk 'NR==1' one.json");
  blocked('grep key one.json');
  blocked('rg key one.json');
  blocked('grep -m 1 key mid.jsonl');
  blocked('cat one.json');
  blocked('head -n 3 mid.jsonl');
});

test('긴 줄 파일: 일부만 뽑는 것은 통과', () => {
  passes('head -c 300 one.json');
  passes('tail -c 300 one.json');
  passes("grep -o '.{0,80}key' one.json");
  passes('grep -l key one.json');
  passes('grep -c key mid.jsonl');
  passes('cut -c 1-200 one.json');
  passes('head -1 one.json | cut -c 1-200');
  passes('sed -n 1p one.json | head -c 300');
});

test('바이너리: 내용을 화면에 내면 크기와 무관하게 막는다', () => {
  blocked('cat blob.bin');
  blocked('head blob.bin');
  blocked('head -c 100 blob.bin');
  blocked('tail -n 5 blob.bin');
  blocked('sed -n 1p blob.bin');
  blocked('less blob.bin');
  blocked('Get-Content blob.bin');
  blocked('grep -a x blob.bin');
  blocked('rg --binary x blob.bin');
});

test('바이너리: 보는 도구·리다이렉트는 통과', () => {
  passes('file blob.bin');
  passes('wc -c blob.bin');
  passes('stat blob.bin');
  passes('ls -l blob.bin');
  passes('sha256sum blob.bin');
  passes('xxd blob.bin | head');
  passes('od blob.bin | head');
  passes('strings blob.bin | head');
  passes('cat blob.bin > copy.bin');
  passes('cat blob.bin | gzip > blob.gz');
  passes('grep x blob.bin');
  passes('grep -ac x blob.bin');
});

test('짧은 줄 텍스트는 원래대로', () => {
  passes('cat short.txt');
  passes('head -n 5 short.txt');
  passes("sed -n '1,10p' short.txt");
});

const read = (tool_input) =>
  spawnSync('node', [READ], { input: JSON.stringify({ tool_input }), encoding: 'utf8' });
const readDenied = (i) => /"permissionDecision":"deny"/.test(read(i).stdout);

test('Read: limit 이 있어도 읽을 범위 바이트가 80KB 를 넘으면 막는다', () => {
  assert.ok(readDenied({ file_path: path.join(dir, 'one.json'), limit: 1 }));
  assert.ok(readDenied({ file_path: path.join(dir, 'mid.jsonl'), limit: 40 }));
  assert.ok(!readDenied({ file_path: path.join(dir, 'mid.jsonl'), limit: 5 }));
  assert.ok(!readDenied({ file_path: path.join(dir, 'short.txt'), limit: 10 }));
  assert.ok(!readDenied({ file_path: path.join(dir, 'short.txt') }));
});

test('Read: 바이너리는 limit 이 있어도 막고 이미지·PDF 는 통과', () => {
  assert.ok(readDenied({ file_path: path.join(dir, 'blob.bin'), limit: 10 }));
  fs.writeFileSync(path.join(dir, 'a.png'), bin);
  assert.ok(!readDenied({ file_path: path.join(dir, 'a.png') }));
});
