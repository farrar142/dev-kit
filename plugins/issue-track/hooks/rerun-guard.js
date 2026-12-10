// PreToolUse(Bash): GitHub Actions 재실행(`gh run rerun`, `gh api …/rerun`·`…/rerun-failed-jobs`)을 막는다.
// 까닭(회고 2026-12-04): 흔들리는 시험을 실패 잡 재실행으로 초록으로 만들어 원인을 가렸다.
// 통과 표시: 대표가 허락한 때만 명령 앞에 `RERUN_OK=<대장 항목 번호>`(예: `RERUN_OK=212 gh run rerun 1 --failed`).
// 판단: 거절은 exit 2 + stderr. 훅 자체가 오류로 죽으면 통과(exit 0).
'use strict';
const { mask, segments } = require('./kill-guard.js');

const ESCAPE = /(?:^|[\s;&|(])RERUN_OK=\d+(?=[\s;])|\$env:RERUN_OK\s*=\s*['"]?\d+/i;
// 따옴표로 싼 API 경로(공백 없음)는 벗겨야 가려지지 않는다. 본문 글처럼 공백이 있으면 그대로 둔다.
// gh 자리표시자 `{owner}` 의 중괄호는 segments() 가 토막 경계로 읽는다.
const PLACEHOLDER = /\{(owner|repo|branch)\}/g;
const QUOTED_PATH = /(["'])((?:https:\/\/api\.github\.com)?\/?repos\/[^"'\s]*)\1/g;
const ENDPOINT = /\/actions\/(?:runs|jobs)\/[^/\s]+\/(?:rerun|rerun-failed-jobs)\/?(?:\?\S*)?$/;

const MESSAGE =
  'rerun-guard: Actions 재실행은 흔들림을 가린다. 실패 줄을 `gh run view <id> --log-failed` 로 읽고, ' +
  '흔들림이면 원인을 고치거나 이슈를 열고 대장에게 올린다. ' +
  '대표가 허락했으면 명령 앞에 `RERUN_OK=<대장 항목 번호>`(PowerShell 은 `$env:RERUN_OK=<번호>;`)를 붙인다.';

// `gh` 뒤 인자에서 플래그(와 -R 값)를 뺀 낱말
function positional(args) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '-R' || args[i] === '--repo') i++;
    else if (!args[i].startsWith('-')) out.push(args[i]);
  }
  return out;
}

function check(cmd) {
  const masked = mask(cmd.replace(PLACEHOLDER, '$1').replace(QUOTED_PATH, '$2'));
  if (ESCAPE.test(masked)) return null;
  for (const { words } of segments(masked)) {
    // 앞의 대입·sudo 등은 건너뛰고 `gh` 낱말부터 본다.
    const at = words.findIndex((w) => w.replace(/^.*\//, '') === 'gh');
    if (at < 0) continue;
    const args = words.slice(at + 1);
    const [a, b] = positional(args);
    if (a === 'run' && b === 'rerun') return MESSAGE;
    if (a === 'api' && args.some((w) => ENDPOINT.test(w))) return MESSAGE;
  }
  return null;
}

module.exports = { check };

if (require.main === module) {
  let raw = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (c) => (raw += c));
  process.stdin.on('end', () => {
    let reason = null;
    try {
      reason = check(String((JSON.parse(raw).tool_input || {}).command || ''));
    } catch (e) {
      process.exit(0); // 훅 오류는 통과
    }
    if (!reason) process.exit(0);
    process.stderr.write(reason + '\n');
    process.exit(2);
  });
}
