// <SharedRoutePanel /> : "Open a shared route" (geo-discovery 6.4, Workflow C entry).
//
// Props:
//   recent            routes saved on this device: { routeId, name, version?, revoked?, updated? }
//   onOpenLink(p)     called with the parsed { routeId, token } for a well-formed link. It may return
//                     'unavailable' (expired, revoked or unknown, deliberately not distinguished) or 'offline'.
//   onOpenRecent(id)  open a saved route (works offline).
// A malformed link gets a fixed message that never repeats what was pasted. The token is never shown or stored here.
import { useState, type FormEvent } from 'react';
import { parseShareUrl, type ParsedShareUrl } from '../flows/home/shareUrl';
import { Badge, Button, Card, Input } from './ui';

export const MALFORMED_LINK_MESSAGE =
  'That does not look like a GhostRoute link. Paste the whole link the author sent you.';
export const UNAVAILABLE_LINK_MESSAGE =
  'This link cannot be opened. It may have expired, been turned off, or been mistyped. Ask the author for a new link.';
export const OFFLINE_LINK_MESSAGE = 'You are offline. Opening a new link needs a connection. Your saved routes still work.';
export const NO_RECENT_MESSAGE = 'No routes are saved on this device yet. Paste a link above to open one.';

export type OpenLinkOutcome = 'opened' | 'unavailable' | 'offline';

export interface RecentRoute {
  routeId: string;
  name: string;
  version?: number;
  revoked?: boolean;
  updated?: boolean;
}

export interface SharedRoutePanelProps {
  recent: readonly RecentRoute[];
  onOpenLink(parsed: ParsedShareUrl): Promise<OpenLinkOutcome | void> | OpenLinkOutcome | void;
  onOpenRecent(routeId: string): void;
}

export function SharedRoutePanel({ recent, onOpenLink, onOpenRecent }: SharedRoutePanelProps) {
  const [link, setLink] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = parseShareUrl(link);
    if (!parsed) {
      setError(MALFORMED_LINK_MESSAGE);
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const outcome = await onOpenLink(parsed);
      if (outcome === 'unavailable') setError(UNAVAILABLE_LINK_MESSAGE);
      else if (outcome === 'offline') setError(OFFLINE_LINK_MESSAGE);
      else setLink('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card tone="ocean" data-testid="shared-route-panel" aria-labelledby="shared-route-heading" role="region">
      <h2 id="shared-route-heading" className="mb-1 text-2xl font-extrabold text-inkCharcoal">
        Open a shared route
      </h2>
      <p className="mb-3 text-base text-inkCharcoal">Someone sent you a route? Paste the link here.</p>
      <form onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <Input
          label="Share link"
          type="url"
          inputMode="url"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="https://…/route/…"
          value={link}
          onChange={(e) => {
            setLink(e.target.value);
            if (error) setError(null);
          }}
          error={error ?? undefined}
          wrapperClassName="flex-1"
        />
        <Button type="submit" size="lg" variant="secondary" loading={busy} className="sm:mt-7">
          Open link
        </Button>
      </form>

      <h3 className="mb-2 mt-5 text-lg font-bold text-inkCharcoal">Saved on this device</h3>
      {recent.length === 0 ? (
        <p className="m-0 text-base text-inkCharcoal" data-testid="no-recent">
          {NO_RECENT_MESSAGE}
        </p>
      ) : (
        <ul className="m-0 list-none space-y-2 p-0">
          {recent.map((r) => (
            <li key={r.routeId} className="flex flex-wrap items-center gap-2">
              <Button variant="secondary" onClick={() => onOpenRecent(r.routeId)}>
                {r.name}
                {r.version !== undefined ? ` (version ${r.version})` : ''}
              </Button>
              {r.revoked ? <Badge status="blocked">Route Revoked</Badge> : r.updated ? <Badge status="stale">Route Updated</Badge> : null}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
