// Task 11.2: scripts/check-bundle-secrets.mjs fails on the Geoapify key name/pattern and never prints the match.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const script = resolve(__dirname, '..', '..', '..', 'scripts', 'check-bundle-secrets.mjs');
const dirs: string[] = [];

function run(content: string, env: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'gr-dist-'));
  dirs.push(dir);
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'assets', 'app.js'), content);
  const base = { ...process.env, OPENAI_API_KEY: '', GEOAPIFY_API_KEY: '' };
  const r = spawnSync(process.execPath, [script], {
    env: { ...base, CHECK_SECRETS_DIST: dir, ...env },
    encoding: 'utf8',
  });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop() as string, { recursive: true, force: true });
});

describe('check-bundle-secrets (Geoapify)', () => {
  const key = 'a1b2c3d4e5f60718293a4b5c6d7e8f90'; // synthetic, 32 hex

  it('passes a clean bundle', () => {
    expect(run('console.log("hi")').code).toBe(0);
  });

  it('fails on the GEOAPIFY_API_KEY name', () => {
    const r = run('const n="GEOAPIFY_API_KEY";');
    expect(r.code).toBe(1);
    expect(r.out).toContain('GEOAPIFY_API_KEY name');
  });

  it('fails on a key-shaped apiKey= param without printing it', () => {
    const r = run(`fetch("https://x/y?apiKey=${key}")`);
    expect(r.code).toBe(1);
    expect(r.out).not.toContain(key);
  });

  it('fails on the env key value by hash and never prints it', () => {
    const secret = 'zz-synthetic-secret-value-123456';
    const r = run(`var a="${secret}";`, { GEOAPIFY_API_KEY: secret });
    expect(r.code).toBe(1);
    expect(r.out).toContain('GEOAPIFY_API_KEY value (hash match)');
    expect(r.out).not.toContain(secret);
  });
});
