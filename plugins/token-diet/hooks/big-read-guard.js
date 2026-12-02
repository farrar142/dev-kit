// PreToolUse(Bash|PowerShell): 큰 파일을 Bash 로 통째로 읽는 명령을 막는다. Read 도구용 read-guard.js 와 같은 한도.
// 막는 것: cat·less·more·type·Get-Content 가 한도(1,000줄 또는 80KB)를 넘는 파일을 통째로 출력하는 꼴,
//   grep·rg·awk 가 5MB 넘는 파일에서 출력 줄이기(-m·-c·-l·-q·| head 등) 없이 도는 꼴.
// 통과: head·tail·sed -n, 파이프·리다이렉트로 가는 것, 작은 파일, 파일이 아닌 대상, 크기를 못 잰 것.
// 한도는 BIG_READ_GUARD_MAX_LINES·BIG_READ_GUARD_MAX_BYTES·BIG_READ_GUARD_GREP_BYTES 로 바꾼다.
const fs = require('fs');
const path = require('path');

const MAX_LINES = Number(process.env.BIG_READ_GUARD_MAX_LINES) || 1000;
const MAX_BYTES = Number(process.env.BIG_READ_GUARD_MAX_BYTES) || 80000;
const GREP_BYTES = Number(process.env.BIG_READ_GUARD_GREP_BYTES) || 5 * 1024 * 1024;

const DUMPERS = new Set(['cat', 'less', 'more', 'type', 'get-content', 'gc']);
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

const LIMITERS_LONG = /^--(max-count|count|files-with-matches|files-without-match|quiet|silent)\b/;
function limitsOutput(args) {
  for (const a of args) {
    if (LIMITERS_LONG.test(a)) return true;
    if (/^-[A-Za-z]+$/.test(a) && /[mclLq]/.test(a)) return true;
  }
  return false;
}

function check(seg, cwd) {
  const toks = seg.toks.slice();
  while (toks.length && (/^\w+=/.test(toks[0]) || WRAPPERS.has(path.basename(toks[0]).toLowerCase()))) toks.shift();
  if (!toks.length) return null;
  const name = path.basename(toks[0]).toLowerCase().replace(/\.exe$/, '');
  const args = toks.slice(1);

  if (DUMPERS.has(name)) {
    if (seg.piped || seg.redirected) return null;
    if (/^(get-content|gc)$/.test(name) && args.some((a) => /^-(totalcount|head|first|tail|last|wait)$/i.test(a))) return null;
    for (const a of args) {
      if (a.startsWith('-')) continue;
      const st = stat(a, cwd);
      if (!st) continue;
      if (st.size > MAX_BYTES) return { file: a, size: st.size, lines: null };
      const lines = lineCount(st.p);
      if (lines > MAX_LINES) return { file: a, size: st.size, lines };
    }
    return null;
  }
  if (SEARCHERS.has(name)) {
    if (seg.piped || seg.redirected || limitsOutput(args)) return null;
    for (const a of args) {
      if (a.startsWith('-')) continue;
      const st = stat(a, cwd);
      if (st && st.size > GREP_BYTES) return { file: a, size: st.size, lines: null, search: true };
    }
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

  const what = hit.search
    ? `${hit.file} 는 ${hit.size.toLocaleString('en-US')}바이트라 출력을 줄이지 않은 검색은 몇 분씩 걸리고 출력이 컨텍스트를 채운다`
    : `${hit.file} 는 ${hit.lines === null ? '' : hit.lines + '줄 / '}${hit.size.toLocaleString('en-US')}바이트라 통째로 읽으면 컨텍스트를 채운다`;
  process.stderr.write(
    `big-read-guard: ${what}. ` +
    "`grep -n` 으로 줄 번호를 찾고 `sed -n 'a,bp'` 로 그 범위만 읽어라(검색은 `-m N`·`-c`·`-l` 이나 `| head` 로 줄인다)."
  );
  process.exit(2);
});
