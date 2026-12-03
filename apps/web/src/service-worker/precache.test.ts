// @vitest-environment node
// Guards the offline contract: the lazy MapLibre chunks (about 1 MB JS plus CSS, online-only) stay out of the
// service worker precache, while the app shell, hashed app bundle and fonts stay in it.
// The build check reads dist/sw.js, so it runs only after `npm run build -w apps/web`.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAPLIBRE_PRECACHE_IGNORES } from '../../vite.config';

const swFile = resolve(__dirname, '../../dist/sw.js');

const globToRegExp = (glob: string) =>
  new RegExp('^' + glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\//g, '(?:.*/)?').replace(/\*/g, '[^/]*') + '$');

describe('service worker precache config', () => {
  it('ignores the lazy MapLibre JS and CSS chunks but not app assets', () => {
    const ignored = (file: string) => MAPLIBRE_PRECACHE_IGNORES.some((g) => globToRegExp(g).test(file));
    expect(ignored('assets/maplibre-gl-Cc6V3Zyx.js')).toBe(true);
    expect(ignored('assets/maplibre-gl-Y3Rwdjno.css')).toBe(true);
    expect(ignored('assets/index-D1tv4SNo.js')).toBe(false);
    expect(ignored('assets/fredoka-latin-wght-normal-DM6njrJ3.woff2')).toBe(false);
  });
});

describe.skipIf(!existsSync(swFile))('built dist/sw.js precache manifest', () => {
  const entries = [...readFileSync(swFile, 'utf8').matchAll(/[\w./-]+\.(?:js|css|html|woff2?|svg|png|webmanifest)/g)].map((m) => m[0]);

  it('has no maplibre entries', () => {
    expect(entries.filter((e) => e.includes('maplibre'))).toEqual([]);
  });

  it('still precaches the app shell, app bundle and fonts', () => {
    expect(entries).toContain('index.html');
    expect(entries.some((e) => /^assets\/index-.*\.js$/.test(e))).toBe(true);
    expect(entries.some((e) => /^assets\/index-.*\.css$/.test(e))).toBe(true);
    expect(entries.some((e) => /fredoka.*\.woff2$/.test(e))).toBe(true);
    expect(entries.some((e) => /nunito.*\.woff2$/.test(e))).toBe(true);
    expect(entries).toContain('manifest.webmanifest');
    expect(entries).toContain('icons/icon-192.png');
    expect(entries).toContain('icons/icon-512.png');
  });
});
