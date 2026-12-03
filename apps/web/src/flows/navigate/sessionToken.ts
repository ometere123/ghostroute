// Recipient token of the share link the traveler opened.
//
// The token is removed from the address bar right away (security.md). Two places hold it:
//   * this module's memory, for the current session (sync access for rendering), and
//   * IndexedDB `recipientCredentials` (idb/recipientCredentials.ts), so queued reports can sync and the
//     route can be checked for updates or revocation after a reload.
// It is never written to localStorage, URLs, logs or analytics.
import { getRecipientCredential } from '../../idb/recipientCredentials';

const tokens = new Map<string, string>();

export function rememberRecipientToken(routeId: string, token: string): void {
  tokens.set(routeId, token);
}

export function getRecipientToken(routeId: string): string | undefined {
  return tokens.get(routeId);
}

/** In-memory token if present, otherwise the one stored on this device. Never throws. */
export async function resolveRecipientToken(routeId: string): Promise<string | undefined> {
  const inMemory = tokens.get(routeId);
  if (inMemory) return inMemory;
  try {
    const stored = await getRecipientCredential(routeId);
    if (stored) tokens.set(routeId, stored.token);
    return stored?.token;
  } catch {
    return undefined;
  }
}

export function forgetRecipientTokens(): void {
  tokens.clear();
}

/** Removes the `token` query parameter from the address bar without adding a history entry. */
export function stripTokenFromAddressBar(): void {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  if (!url.searchParams.has('token')) return;
  url.searchParams.delete('token');
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
}
