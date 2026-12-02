// PreToolUse(Bash|PowerShell): 앞뒤 문맥을 넓게 잡는 grep 정규식을 막는다.
// 사고(2026-11-08~10): 서브에이전트가 대화 기록 JSONL(한 줄 수십~수백 KB)에
//   grep -o ".\{0,1500\}단어.\{0,1500\}"  을 돌렸다 → 2분 시간 초과로 백그라운드로 넘어간 뒤
//   서브에이전트가 끝나도 grep.exe가 남아 이틀 넘게 CPU·메모리 9GB를 먹었다.
// 막는 것: grep/rg/egrep/Select-String 명령 안에서 `.` 또는 [^…] 반복의 상한이 LIMIT 이상인 꼴
//   .\{0,1500\}  .{0,1500}  .\{100,2000\}  [^"]{0,1000}  등.
const LIMIT = 200;

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => (raw += c));
process.stdin.on('end', () => {
  let input;
  try { input = JSON.parse(raw); } catch { process.exit(0); }
  const cmd = (input.tool_input || {}).command || '';
  if (!/\b(grep|egrep|rg|Select-String|sls)\b/i.test(cmd)) process.exit(0);

  // (. 또는 [^…]) 뒤에 {n,m} 또는 \{n,m\}
  const re = /(?:\.|\[\^[^\]]*\])\\?\{\s*(\d*)\s*,\s*(\d+)\s*\\?\}/g;
  let m, worst = 0;
  while ((m = re.exec(cmd))) worst = Math.max(worst, Number(m[2]));
  if (worst < LIMIT) process.exit(0);

  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason:
        `grep-guard: 문맥 반복 상한 ${worst}자(한도 ${LIMIT})는 긴 줄(JSONL·압축 JS 등)에서 몇 시간~며칠 도는 정규식이다 ` +
        `(2026-11-08 grep 하나가 이틀간 CPU·9GB). 대신: (1) grep -n 으로 줄 번호만 찾고 sed -n 'N p' | cut -c 로 자르기, ` +
        `(2) -o 문맥을 {0,${LIMIT - 1}} 아래로, (3) 큰 파일은 timeout 30 grep … 으로 감싸기. ` +
        `시간 초과로 백그라운드로 넘어간 명령은 끝내기 전에 정리한다.`,
    },
  }));
  process.exit(0);
});
