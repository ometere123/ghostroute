// Author dashboard (task 30). Routes: /author (routes you can manage from this device) and
// /author/:routeId (one route: reports, publish a correction, rotate the link, revoke).
//
// Managing a route needs the AUTHOR credential saved on this device when the route was published. The list
// below comes from those saved credentials, so it works offline; the route details and reports need the
// server and are never shown from a cache.
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AdventureCard } from '../../components/illustrated/AdventureCard';
import { CompassRose } from '../../components/illustrated/CompassRose';
import { Skeleton } from '../../components/ui';
import { listAuthorCredentials, type AuthorCredential } from '../../store/authorCredentials';
import { AuthorRouteManager, type AuthorApi, type CredentialStore } from './AuthorRouteManager';

export const NO_AUTHOR_ROUTES_TITLE = 'No routes to manage on this device';
export const NO_AUTHOR_ROUTES_TEXT =
  'Routes you publish from this device appear here, so you can read reports and publish corrections.';

export interface AuthorDashboardProps {
  api?: AuthorApi;
  credentials?: CredentialStore;
  /** Test seam for the list. Defaults to the credentials saved on this device. */
  listCredentials?: () => Promise<AuthorCredential[]>;
}

function AuthorRouteList({ list }: { list: () => Promise<AuthorCredential[]> }) {
  const [items, setItems] = useState<AuthorCredential[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    list().then(
      (rows) => {
        if (!cancelled) setItems(rows);
      },
      () => {
        if (!cancelled) setFailed(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [list]);

  if (failed) {
    return (
      <p role="alert" className="text-lg font-semibold">
        Could not read the author keys saved on this device.
      </p>
    );
  }
  if (items === null) {
    return (
      <div role="status" aria-busy="true" className="flex flex-col gap-4">
        <span className="sr-only">Loading your routes…</span>
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }
  if (items.length === 0) {
    return (
      <div data-testid="author-empty" className="flex flex-col items-center gap-3 py-8 text-center">
        <CompassRose size={96} />
        <h2 className="text-2xl font-extrabold">{NO_AUTHOR_ROUTES_TITLE}</h2>
        <p className="max-w-md text-lg">{NO_AUTHOR_ROUTES_TEXT}</p>
        <Link to="/create" className="min-h-touch font-semibold underline underline-offset-4">
          Create a route
        </Link>
      </div>
    );
  }
  return (
    <ul className="m-0 flex list-none flex-col gap-5 p-0" aria-label="Routes you can manage">
      {items.map((c) => (
        <li key={c.routeId} data-testid="author-route">
          <AdventureCard
            title={c.routeName}
            headingLevel={2}
            subtitle={`Version ${c.version} on this device`}
            footer={
              <Link
                to={`/author/${encodeURIComponent(c.routeId)}`}
                aria-label={`Manage ${c.routeName}`}
                className="inline-flex min-h-touch items-center rounded-md border-2 border-inkCharcoal bg-tangerine px-4 py-2 font-display font-semibold text-inkCharcoal no-underline shadow-sticker-sm"
              >
                Manage
              </Link>
            }
          />
        </li>
      ))}
    </ul>
  );
}

export function AuthorDashboard({ api, credentials, listCredentials = listAuthorCredentials }: AuthorDashboardProps = {}) {
  const { routeId } = useParams();
  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-6">
      <h1 className="mb-4 text-3xl font-extrabold text-inkCharcoal">{routeId ? 'Manage route' : 'Your routes'}</h1>
      {routeId ? (
        <>
          <p className="mb-4">
            <Link to="/author" className="font-semibold underline underline-offset-4">
              All your routes
            </Link>
          </p>
          <AuthorRouteManager
            key={routeId}
            routeId={routeId}
            {...(api ? { api } : {})}
            {...(credentials ? { credentials } : {})}
          />
        </>
      ) : (
        <AuthorRouteList list={listCredentials} />
      )}
    </div>
  );
}
