// Kiro PostFileSave hook helper. Dependency-free.
// Reads the hook event JSON from STDIN, finds the saved file path, and runs the
// TypeScript check for that one package only (tsc --noEmit -p <package>).
// Appends one line per invocation to .kiro/hooks/hook-runs.log (git-ignored
// via *.log) so a run can be proven after the fact. Never logs file contents.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const logFile = join(root, '.kiro', 'hooks', 'hook-runs.log');
const note = (line) => {
  try {
    appendFileSync(logFile, `${new Date().toISOString()} typecheck-changed ${line}\n`);
  } catch {
    /* logging is best effort */
  }
};

const stdin = readFileSync(0, 'utf8');
let event = {};
try {
  event = JSON.parse(stdin);
} catch {
  /* fall through: no JSON on stdin */
}

// The exact event field name is not documented for file triggers, so collect
// every string value and keep the first that looks like a package source path.
const strings = [];
const walk = (v) => {
  if (typeof v === 'string') strings.push(v);
  else if (v && typeof v === 'object') Object.values(v).forEach(walk);
};
walk(event);
const pkgRe = /(packages[\\/]core|apps[\\/](?:api|web|worker))[\\/]src[\\/]/;
const hit = strings.map((s) => s.replace(/\\/g, '/')).find((s) => pkgRe.test(s));
const match = hit && hit.match(/(packages\/core|apps\/(?:api|web|worker))\/src\//);

if (!match) {
  note(`skipped (no package source path in event; keys=${Object.keys(event).join(',') || 'none'})`);
  console.log('typecheck-changed: no package source path in event, nothing to check.');
  process.exit(0);
}

const pkg = match[1];
const tsc = join(root, 'node_modules', 'typescript', 'bin', 'tsc');
if (!existsSync(tsc)) {
  note(`skipped (typescript not installed) pkg=${pkg}`);
  console.log('typecheck-changed: typescript is not installed, skipping.');
  process.exit(0);
}

const started = Date.now();
const res = spawnSync(process.execPath, [tsc, '--noEmit', '-p', pkg], { cwd: root, encoding: 'utf8' });
const out = `${res.stdout || ''}${res.stderr || ''}`.trim().split('\n').slice(0, 40).join('\n');
note(`pkg=${pkg} exit=${res.status} ms=${Date.now() - started}`);

if (res.status === 0) {
  console.log(`typecheck-changed: tsc --noEmit -p ${pkg} is clean.`);
  process.exit(0);
}
console.error(`typecheck-changed: tsc --noEmit -p ${pkg} failed (first 40 lines):\n${out}`);
process.exit(1);
