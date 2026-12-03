// The author's choice to use AI assistance when the server offers it (task 58, Requirement 25.3).
// Kept in localStorage: it is a harmless on/off preference, not a credential. Default is on.
//   getUseAi(): boolean      setUseAi(value)
// When off, compile requests carry `preferLocal: true` and the server skips its AI compiler.
const KEY = 'ghostroute.useAi';

export function getUseAi(): boolean {
  try {
    return globalThis.localStorage?.getItem(KEY) !== 'off';
  } catch {
    return true;
  }
}

export function setUseAi(value: boolean): void {
  try {
    globalThis.localStorage?.setItem(KEY, value ? 'on' : 'off');
  } catch {
    /* storage blocked: the choice lasts for this page only */
  }
}
