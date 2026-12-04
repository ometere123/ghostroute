// Scans apps/web/dist for secrets. Run after `npm run build -w apps/web`.
// Never prints matched values; reports file + pattern name only.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, relative, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = process.env.CHECK_SECRETS_DIST ? resolve(process.env.CHECK_SECRETS_DIST) : join(root, 'apps', 'web', 'dist');
if (!existsSync(dist)) {
  console.error('apps/web/dist not found. Run `npm run build -w apps/web` first.');
  process.exit(2);
}

const patterns = [
  ['OPENAI_API_KEY name', /OPENAI_API_KEY/],
  ['sk- key', /sk-[A-Za-z0-9_-]{20,}/],
  ['sk-proj- key', /sk-proj-[A-Za-z0-9_-]*/],
  ['GEOAPIFY_API_KEY name', /GEOAPIFY_API_KEY/],
  ['Geoapify key pattern', /apiKey=[0-9a-f]{32}(?![0-9a-f])/i],
  ['Bearer token', /Bearer\s+[A-Za-z0-9._~+/=-]{20,}/],
];

// Env-held secrets: only a hash is kept for comparison; the value is never printed.
const envChecks = ['OPENAI_API_KEY', 'GEOAPIFY_API_KEY']
  .map((name) => {
    const v = process.env[name];
    if (!v || v.length < 8) return null;
    return { name, first: v.charCodeAt(0), len: v.length, hash: createHash('sha256').update(v, 'latin1').digest('hex') };
  })
  .filter(Boolean);
const envHash = envChecks.length > 0;

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const s = statSync(p);
    if (s.isDirectory()) yield* walk(p);
    else yield p;
  }
}

const hits = [];
let files = 0;
for (const file of walk(dist)) {
  files++;
  const text = readFileSync(file, 'latin1');
  const rel = relative(root, file);
  for (const [name, re] of patterns) if (re.test(text)) hits.push(`${rel}: ${name}`);
  for (const c of envChecks) {
    // Compare hashes of every window of the key's length.
    for (let i = 0; i + c.len <= text.length; i++) {
      if (text.charCodeAt(i) !== c.first) continue;
      const h = createHash('sha256').update(text.slice(i, i + c.len), 'latin1').digest('hex');
      if (h === c.hash) {
        hits.push(`${rel}: ${c.name} value (hash match)`);
        break;
      }
    }
  }
}

console.log(`Scanned ${files} files in apps/web/dist${envHash ? ' (env value hash check active)' : ' (no key env vars set; value check skipped)'}.`);
if (hits.length) {
  console.error('SECRET CHECK FAILED:');
  for (const h of hits) console.error('  ' + h);
  process.exit(1);
}
console.log('No secrets found.');
