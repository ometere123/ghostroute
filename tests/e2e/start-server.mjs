// Builds the production web app, then starts the real API on PORT 3000 serving it (same origin,
// so /api needs no proxy and CORS is not involved). SQLite lives in a throwaway temp directory.
// Rate limits are raised for the test run only; the API defaults are unchanged.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const port = process.env.E2E_PORT ?? '3000';
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

if (process.env.E2E_SKIP_BUILD !== '1') {
  const build = spawnSync(npm, ['run', 'build', '-w', 'apps/web'], { cwd: root, stdio: 'inherit', shell: true });
  if (build.status !== 0) process.exit(build.status ?? 1);
}

const dataDir = mkdtempSync(join(tmpdir(), 'ghostroute-e2e-'));
const env = {
  ...process.env,
  PORT: port,
  DATABASE_PATH: join(dataDir, 'e2e.db'),
  WEB_ORIGIN: `http://localhost:${port}`,
  WEB_DIST_DIR: join(root, 'apps', 'web', 'dist'),
  RATE_LIMIT_GENERAL: '100000',
  RATE_LIMIT_TOKEN_BEARING: '100000',
  RATE_LIMIT_REPORTS: '100000',
  RATE_LIMIT_COMPILE: '100000',
  RATE_LIMIT_CREATE_ROUTE: '100000',
};

// --import tsx keeps this a single process, so stopping it really frees the port (the tsx CLI spawns a grandchild).
const child = spawn(process.execPath, ['--import', 'tsx', join(root, 'apps', 'api', 'src', 'server.ts')], {
  cwd: join(root, 'apps', 'api'),
  env,
  stdio: 'inherit',
});

function stop() {
  child.kill();
  try {
    rmSync(dataDir, { recursive: true, force: true });
  } catch {
    /* best effort */
  }
}
process.on('SIGINT', () => { stop(); process.exit(0); });
process.on('SIGTERM', () => { stop(); process.exit(0); });
child.on('exit', (code) => { stop(); process.exit(code ?? 0); });
