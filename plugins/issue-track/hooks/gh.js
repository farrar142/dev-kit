// 훅들이 같이 쓰는 gh 실행 파일·작업 폴더 찾기.
// 까닭(2026-12-10): Windows 의 Git Bash 에서 chain-pr-guard 가 「spawnSync gh ENOENT」로 PR 열기를 막았다.
// ENOENT 는 gh 가 PATH 에 없을 때도, cwd 가 없는 폴더(`cd /c/...` 를 그대로 푼 경로)일 때도 난다.
const fs = require('fs');
const os = require('os');
const path = require('path');

const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };

// GH_PATH → PATH → (Windows) 흔한 설치 경로. 못 찾으면 null.
function findGh(env = process.env, platform = process.platform) {
  if (env.GH_PATH && isFile(env.GH_PATH)) return env.GH_PATH;
  const win = platform === 'win32';
  const name = win ? 'gh.exe' : 'gh';
  const dirs = String(env.PATH || env.Path || '').split(win ? ';' : ':').filter(Boolean);
  if (win) {
    const add = (root, ...rest) => { if (root) dirs.push(path.join(root, ...rest)); };
    add(env.ProgramFiles, 'GitHub CLI');
    add(env['ProgramFiles(x86)'], 'GitHub CLI');
    add(env.LOCALAPPDATA, 'Programs', 'GitHub CLI');
    add(env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links');
    add(env.ProgramFiles, 'WinGet', 'Links');
    add(env.SCOOP, 'shims');
    add(env.USERPROFILE, 'scoop', 'shims');
  }
  return dirs.map((d) => path.join(d, name)).find(isFile) || null;
}

// Git Bash 의 `/c/Users/..` 는 Windows node 에서 `C:/Users/..` 다.
const nativePath = (p, platform = process.platform) =>
  (platform === 'win32' ? p.replace(/^\/([a-zA-Z])(?:\/|$)/, (_, d) => `${d.toUpperCase()}:/`) : p);

// 명령 속 `cd <폴더>` 인자를 실제 폴더로. 없는 폴더(/tmp 같은 msys 경로)면 세션 cwd.
function resolveDir(cwd, target) {
  const base = cwd || process.cwd();
  if (!target) return base;
  const dir = path.resolve(base, nativePath(target.replace(/^~(?=\/|$)/, os.homedir())));
  return fs.existsSync(dir) ? dir : base;
}

module.exports = { findGh, nativePath, resolveDir };
