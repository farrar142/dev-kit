// PreToolUse(Bash|PowerShell): 큰 파일을 Bash 로 통째로 읽는 명령을 막는다. Read 도구용 read-guard.js 와 같은 한도.
// 막는 것: cat·less·more·type·Get-Content 가 한도(1,000줄 또는 80KB)를 넘는 파일을 통째로 출력하는 꼴,
//   grep·rg·awk 가 5MB 넘는 파일에서 출력 줄이기(-m·-c·-l·-q·| head 등) 없이 도는 꼴.
// 잴 것은 출력 바이트다(줄 수가 아니다): 파일마다 크기·가장 긴 줄(앞 1MB)·바이너리 여부(앞 8KB 에 NUL)를 잰다.
//   바이너리: cat·head·tail·sed·less·more·type·Get-Content·awk 와 grep -a·rg -a 로 내용을 화면에 내면 크기와 무관하게 막는다.
//   긴 줄 파일(80KB 넘고 가장 긴 줄 > 2,000자: 압축 JS·JSONL·한 줄 JSON): head -n·tail -n·sed·awk 와, -l -c -q -o 없는 grep·rg 를 막는다
//     (줄 수를 줄여도 한 줄이 수 MB 일 수 있다). head -c·tail -c·cut -c·파이프·jq 로 일부만 뽑는 것은 통과.
// 통과: head·tail·sed -n 범위(줄이 짧은 텍스트), 파이프·리다이렉트로 가는 것, 작은 파일, 파일이 아닌 대상, 크기를 못 잰 것.
// 한도는 BIG_READ_GUARD_MAX_LINES·BIG_READ_GUARD_MAX_BYTES·BIG_READ_GUARD_GREP_BYTES 로 바꾼다.
const fs = require('fs');
const path = require('path');

const MAX_LINES = Number(process.env.BIG_READ_GUARD_MAX_LINES) || 1000;
const MAX_BYTES = Number(process.env.BIG_READ_GUARD_MAX_BYTES) || 80000;
const GREP_BYTES = Number(process.env.BIG_READ_GUARD_GREP_BYTES) || 5 * 1024 * 1024;

const DUMPERS = new Set(['cat', 'less', 'more', 'type', 'get-content', 'gc']);
const RANGERS = new Set(['head', 'tail', 'sed']);
const LONG_LINE = 2000;
const SCAN_BYTES = 1024 * 1024;
const SEARCHERS = new Set(['grep', 'egrep', 'fgrep', 'rg', 'awk', 'gawk', 'mawk']);
const WRAPPERS = new Set(['sudo', 'command', 'time', 'nice', 'env']);

// 따옴표 밖의 구분자로 나누고, 따옴표를 벗긴 토큰으로 쪼갠다.
function splitSegments(cmd) {
  const segs = [];
  let cur = [], tok = '', has = false, q = null, hasPipe = false, hasRedirect = false;
  const endTok = () => { if (has) cur.push(tok); tok = ''; has = false; };
  const endSeg = () => { endTok(); if (cur.length) segs.push({ toks: cur, piped: hasPipe, redirected: hasRedirect }); cur = []; hasPipe = false; hasRedirect = false; };
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i];
    if (q) {
      if (c === q) q = null; else tok += c;
      continue;
    }
    if (c === '"' || c === "'") { q = c; has = true; continue; }
    if (c === '\\' && cmd[i + 1] !== undefined && !/[A-Za-z]/.test(cmd[i + 1]) && cmd[i + 1] !== '\\' && cmd[i + 1] !== '/') { tok += cmd[++i]; has = true; continue; }
    if (c === ';' || c === '\n') { endSeg(); continue; }
    if (c === '&' && cmd[i + 1] === '&') { endSeg(); i++; continue; }
    if (c === '|') {
      if (cmd[i + 1] === '|') { endSeg(); i++; continue; }
      hasPipe = true; endTok(); continue;
    }
    if (c === '>' ) {
      // 2>&1 같은 fd 복제는 리다이렉트가 아니다. /dev/null 도 줄이기가 아니다.
      const rest = cmd.slice(i + 1);
      if (/^&\d/.test(rest)) { i += 2; if (!has) tok = ''; continue; }
      if (/^>?\s*\/dev\/null/.test(rest)) { i += rest.match(/^>?\s*\/dev\/null/)[0].length; if (/^\d+$/.test(tok)) { tok = ''; has = false; } continue; }
      hasRedirect = true; if (/^\d+$/.test(tok)) { tok = ''; has = false; } endTok(); continue;
    }
    if (/\s/.test(c)) { endTok(); continue; }
    tok += c; has = true;
  }
  endSeg();
  return segs;
}

function stat(file, cwd) {
  try {
    const p = path.resolve(cwd, file);
    const st = fs.statSync(p);
    return st.isFile() ? { p, size: st.size } : null;
  } catch { return null; }
}

function lineCount(p) {
  const buf = fs.readFileSync(p);
  let n = 0;
  for (let i = 0; i < buf.length; i++) if (buf[i] === 10) n++;
  return n;
}

// 크기·가장 긴 줄(앞 1MB)·바이너리(앞 8KB 에 NUL)
function profile(st) {
  const fd = fs.openSync(st.p, 'r');
  try {
    const buf = Buffer.alloc(Math.min(st.size, SCAN_BYTES));
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    let binary = false, longest = 0, run = 0;
    for (let i = 0; i < n; i++) {
      if (buf[i] === 0 && i < 8192) binary = true;
      if (buf[i] === 10) { longest = Math.max(longest, run); run = 0; } else run++;
    }
    return { binary, longest: Math.max(longest, run) };
  } finally { fs.closeSync(fd); }
}

const FULL_LONG = /^--(count|files-with-matches|files-without-match|quiet|silent|only-matching)\b/;
const FULL_MAX = /^--(max-count|count|files-with-matches|files-without-match|quiet|silent|only-matching)\b/;
// 출력 줄이기 플래그가 있나. long=true 면 맞은 줄 전체를 내는 -m 은 줄이기로 치지 않는다.
function limitsOutput(args, long) {
  for (const a of args) {
    if ((long ? FULL_LONG : FULL_MAX).test(a)) return true;
    if (/^-[A-Za-z]+$/.test(a) && (long ? /[clLqo]/ : /[mclLqo]/).test(a)) return true;
  }
  return false;
}
const asksBinary = (args) => args.some((a) => /^(--text|--binary)$/.test(a) || (/^-[A-Za-z]+$/.test(a) && a.includes('a')));
const bytesFlag = (args) => args.some((a) => /^(-c\d*|-[A-Za-z]*c\d*|--bytes(=\d+)?)$/.test(a));

function check(seg, cwd) {
  const toks = seg.toks.slice();
  while (toks.length && (/^\w+=/.test(toks[0]) || WRAPPERS.has(path.basename(toks[0]).toLowerCase()))) toks.shift();
  if (!toks.length) return null;
  const name = path.basename(toks[0]).toLowerCase().replace(/\.exe$/, '');
  const args = toks.slice(1);
  if (seg.piped || seg.redirected) return null; // 출력이 화면으로 가지 않는다
  const isDump = DUMPERS.has(name), isRange = RANGERS.has(name);
  const isSearch = SEARCHERS.has(name), isAwk = /awk$/.test(name);
  if (!isDump && !isRange && !isSearch) return null;
  if (/^(get-content|gc)$/.test(name) && args.some((a) => /^-(totalcount|head|first|tail|last|wait)$/i.test(a))) return null;

  for (const a of args) {
    if (a.startsWith('-')) continue;
    const st = stat(a, cwd);
    if (!st) continue;
    const prof = st.size > 0 ? profile(st) : { binary: false, longest: 0 };
    const hit = { file: a, size: st.size, lines: null };
    const search = isSearch && !isAwk;
    // 바이너리: 내용을 화면에 내는 것은 크기와 무관하게 막는다. grep·rg 는 -a·--text·--binary 일 때만 내용을 낸다.
    if (prof.binary) {
      if (search ? asksBinary(args) && !limitsOutput(args, true) : true) return { ...hit, binary: true };
      continue;
    }
    const long = st.size > MAX_BYTES && prof.longest > LONG_LINE;
    if (search) {
      if (isSearch && st.size > GREP_BYTES && !limitsOutput(args, false)) return { ...hit, search: true };
      if (long && !limitsOutput(args, true)) return { ...hit, longLine: prof.longest };
      continue;
    }
    if (isAwk) {
      if (st.size > GREP_BYTES) return { ...hit, search: true };
      if (long) return { ...hit, longLine: prof.longest };
      continue;
    }
    if (isRange) {
      if (long && !bytesFlag(args)) return { ...hit, longLine: prof.longest };
      continue;
    }
    // cat·less·more·type·Get-Content
    if (long) return { ...hit, longLine: prof.longest };
    if (st.size > MAX_BYTES) return hit;
    const lines = lineCount(st.p);
    if (lines > MAX_LINES) return { ...hit, lines };
  }
  return null;
}

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => (raw += c));
process.stdin.on('end', () => {
  let input;
  try { input = JSON.parse(raw); } catch { process.exit(0); }
  const cmd = String((input.tool_input || {}).command || '');
  const cwd = input.cwd || process.cwd();
  let hit = null;
  try {
    for (const seg of splitSegments(cmd)) { hit = check(seg, cwd); if (hit) break; }
  } catch { process.exit(0); }
  if (!hit) process.exit(0);

  const sz = hit.size.toLocaleString('en-US');
  const what = hit.binary
    ? `${hit.file} 는 바이너리(${sz}바이트)라 내용을 화면에 내면 깨진 글자가 컨텍스트를 채운다. file·xxd | head·strings | head 로 본다`
    : hit.longLine
      ? `${hit.file} 는 가장 긴 줄이 ${hit.longLine.toLocaleString('en-US')}자(${sz}바이트)라 줄 단위 출력이 한 줄에 수 MB 일 수 있다. head -c N·cut -c·grep -o(문맥 200 미만)·jq 로 일부만 뽑는다`
      : hit.search
        ? `${hit.file} 는 ${sz}바이트라 출력을 줄이지 않은 검색은 몇 분씩 걸리고 출력이 컨텍스트를 채운다`
        : `${hit.file} 는 ${hit.lines === null ? '' : hit.lines + '줄 / '}${sz}바이트라 통째로 읽으면 컨텍스트를 채운다`;
  process.stderr.write(
    `big-read-guard: ${what}. ` +
    "`grep -n` 으로 줄 번호를 찾고 `sed -n 'a,bp'` 로 그 범위만 읽어라(검색은 `-m N`·`-c`·`-l` 이나 `| head` 로 줄인다)."
  );
  process.exit(2);
});
