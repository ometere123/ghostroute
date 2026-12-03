// In-memory holder for the recipient token of the share link the traveler opened.
//
// The token is removed from the address bar right away (security.md), and it is never written to
// IndexedDB, localStorage or logs. It lives only in this module's memory, so it is gone on reload. It is
// used to send a report immediately while online. Without it, reports stay queued on the device.
const tokens = new Map<string, string>();

export function rememberRecipientToken(routeId: string, token: string): void {
  tokens.set(routeId, token);
}

export function getRecipientToken(routeId: string): string | undefined {
  return tokens.get(routeId);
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
