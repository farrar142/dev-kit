#!/usr/bin/env node
// PreToolUse(Bash): 기계의 모든 컨테이너를 한꺼번에 죽이거나 지우는 docker 명령을 막는다.
// 2026-12-02 home 사고: 작업자가 자기 컨테이너만 내리려다 `docker ps -q | xargs docker kill` 로
// 메일·프록시·Jenkins 를 포함한 65개를 모두 내렸다.
// 허용: 이름·compose 프로젝트로 좁힌 명령(docker rm -f my-db, docker compose -p x down,
//       docker ps -q --filter label=com.docker.compose.project=x | xargs docker rm -f).
let raw = '';
process.stdin.on('data', (c) => (raw += c));
process.stdin.on('end', () => {
  let input;
  try { input = JSON.parse(raw); } catch { process.exit(0); }
  const cmd = String(input?.tool_input?.command || '');
  if (!/docker/.test(cmd)) process.exit(0);

  const destructive = '(kill|stop|rm|restart|pause|rmi)';
  // docker ps -q/-aq 가 필터 없이 파괴 명령에 넘어가는 꼴
  const psAll = /docker\s+(container\s+)?(ps|ls)\b(?![^|;&)]*--filter)(?![^|;&)]*\s-f\s)[^|;&)]*\s-(a?q|qa?)\b/;
  const fed =
    new RegExp(`docker\\s+(container\\s+)?${destructive}\\b[^;&|]*\\$\\(\\s*docker\\s+(container\\s+)?(ps|ls)\\b(?![^)]*--filter)[^)]*\\)`).test(cmd) ||
    new RegExp(`docker\\s+(container\\s+)?${destructive}\\b[^;&|]*\`\\s*docker\\s+(container\\s+)?(ps|ls)\\b(?![^\`]*--filter)[^\`]*\``).test(cmd) ||
    (psAll.test(cmd) && new RegExp(`\\|\\s*xargs\\b[^;&|]*docker\\s+(container\\s+)?${destructive}\\b`).test(cmd));
  const prune = /docker\s+(system|container|volume|network|image)\s+prune\b/.test(cmd) || /docker\s+volume\s+rm\b[^;&|]*\$\(/.test(cmd);

  if (fed || prune) {
    process.stderr.write(
      'docker-guard: 기계의 모든 컨테이너·볼륨을 대상으로 하는 docker 명령은 막는다(2026-12-02 home 65개 종료 사고). ' +
      '이 기계엔 메일·프록시·Jenkins·운영 보조 컨테이너가 같이 돈다. 내가 띄운 것만 이름이나 compose 프로젝트로 내린다: ' +
      '`docker compose -p <프로젝트> down`, `docker rm -f <이름>`, 또는 `docker ps -q --filter label=com.docker.compose.project=<프로젝트> | xargs docker rm -f`. ' +
      'prune 이 꼭 필요하면 대장에게 올린다.'
    );
    process.exit(2);
  }
  process.exit(0);
});
