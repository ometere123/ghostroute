import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const publicDir = resolve(__dirname, '../../public');

function pngSize(file: string): { w: number; h: number } {
  const buf = readFileSync(file);
  // PNG signature, then IHDR width/height as big-endian uint32 at bytes 16 and 20.
  expect(buf.subarray(1, 4).toString('ascii')).toBe('PNG');
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

describe('web app manifest', () => {
  const manifest = JSON.parse(readFileSync(resolve(publicDir, 'manifest.webmanifest'), 'utf8')) as {
    name: string;
    short_name: string;
    description: string;
    start_url: string;
    scope: string;
    display: string;
    theme_color: string;
    background_color: string;
    orientation: string;
    categories: string[];
    icons: { src: string; sizes: string; type: string; purpose: string }[];
  };

  it('has the required install fields and palette colours', () => {
    expect(manifest.name).toBeTruthy();
    expect(manifest.short_name).toBeTruthy();
    expect(manifest.description).toBeTruthy();
    expect(manifest.start_url).toBe('/');
    expect(manifest.scope).toBe('/');
    expect(manifest.display).toBe('standalone');
    expect(manifest.orientation).toBe('any');
    expect(manifest.theme_color).toBe('#FFF8E7');
    expect(manifest.background_color).toBe('#FFF8E7');
    expect(manifest.categories.length).toBeGreaterThan(0);
  });

  it('lists 192 and 512 icons plus a maskable icon whose files exist at the declared size', () => {
    const purposes = manifest.icons.map((i) => `${i.sizes}:${i.purpose}`);
    expect(purposes).toContain('192x192:any');
    expect(purposes).toContain('512x512:any');
    expect(purposes).toContain('512x512:maskable');
    for (const icon of manifest.icons) {
      const { w, h } = pngSize(resolve(publicDir, icon.src.replace(/^\//, '')));
      expect(`${w}x${h}`).toBe(icon.sizes);
    }
  });
});
