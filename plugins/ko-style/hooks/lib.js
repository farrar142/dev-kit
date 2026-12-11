'use strict';
// words.tsv 읽기와 글 훑기. 훅과 시험이 같이 쓴다.
const fs = require('fs');
const path = require('path');

const WORDS = path.join(__dirname, '..', 'words.tsv');

// 줄 형식: 정규식 \t 바꿀 말 \t 등급 \t 걸려야 할 예문(|) \t 걸리면 안 되는 예문(|) \t 출처 날짜
function parseWords(text) {
  const rows = [];
  text.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim() || line.startsWith('#')) return;
    const c = line.split('\t');
    rows.push({
      lineNo: i + 1, raw: line, cols: c.length,
      pattern: c[0], replace: c[1], grade: c[2],
      yes: (c[3] || '').split('|').filter(Boolean),
      no: (c[4] || '').split('|').filter(Boolean),
      date: c[5],
    });
  });
  return rows;
}

function loadWords(file = WORDS) {
  const out = [];
  for (const r of parseWords(fs.readFileSync(file, 'utf8'))) {
    try { out.push({ ...r, re: new RegExp(r.pattern, 'gu') }); } catch { /* 시험이 잡는다 */ }
  }
  return out;
}

// 코드 블록·인라인 코드·URL·경로·「」 인용을 공백으로 바꾼다(줄 수는 그대로).
function strip(text) {
  const blank = (m) => m.replace(/[^\n]/g, ' ');
  return text
    .replace(/```[\s\S]*?```/g, blank)
    .replace(/`[^`\n]*`/g, blank)
    .replace(/「[^」\n]*」/g, blank)
    .replace(/https?:\/\/\S+/g, blank)
    .replace(/[A-Za-z]:[\\/]\S+|(?:~|\.{1,2})?\/\S+|\S+\\\S+/g, blank);
}

// 걸린 것: [{ line, hit, replace, grade }]
function scan(text, words) {
  const lines = strip(text).split('\n');
  const found = [];
  const seen = new Set();
  lines.forEach((ln, i) => {
    for (const w of words) {
      w.re.lastIndex = 0;
      let m;
      while ((m = w.re.exec(ln))) {
        if (!m[0]) { w.re.lastIndex++; continue; }
        const key = w.lineNo + ':' + m[0];
        if (seen.has(key)) continue;
        seen.add(key);
        found.push({ line: i + 1, hit: m[0], replace: w.replace, grade: w.grade });
      }
    }
  });
  return found;
}

module.exports = { WORDS, parseWords, loadWords, strip, scan };
