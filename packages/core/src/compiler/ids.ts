// Deterministic ids. Core has no randomness, so every id in a draft is derived
// from the text position of what it names. The same text always compiles to the
// same ids.

function mix(input: string, seed: number): number {
  let h = (0x811c9dc5 ^ seed) >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

/** Formats 128 hashed bits as a version-4-shaped UUID. */
export function deterministicUuid(namespace: string, key: string): string {
  const input = `${namespace}\u0000${key}`;
  const hex = [0x9e3779b1, 0x85ebca6b, 0xc2b2ae35, 0x27d4eb2f]
    .map((seed) => mix(input, seed).toString(16).padStart(8, "0"))
    .join("");
  const variant = ((parseInt(hex.charAt(16), 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export const checkpointIdFor = (index: number, spanStart: number): string =>
  deterministicUuid("checkpoint", `${index}:${spanStart}`);

export const landmarkIdFor = (index: number, spanStart: number): string =>
  deterministicUuid("landmark", `${index}:${spanStart}`);

export const cueIdFor = (landmarkIndex: number, spanStart: number): string =>
  deterministicUuid("cue", `${landmarkIndex}:${spanStart}`);
