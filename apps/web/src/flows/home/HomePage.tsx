// <HomePage /> at /. Map first (geo-discovery 6.5), then six actions:
//   Where are you going?       -> /plan (route planner)
//   Use my location            -> opens the consent panel inline; a fix centres the map, nothing is sent or stored
//   Convert written directions -> /create
//   Try a demo                 -> /demo (local-only, synthetic)
//   Open a shared route        -> opens the paste-link panel and the routes saved on this device inline
//   Saved routes               -> /saved
// The two inline panels are progressive disclosure: closed until asked for. Every list states why it is empty and
// offers a working action. Status is shown by badge text and icon, never colour alone.
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { HomeMap } from '../../components/HomeMap';
import { AdventureCard } from '../../components/illustrated/AdventureCard';
import { CompassRose } from '../../components/illustrated/CompassRose';
import { DraftsIllustration, MapPinIllustration, SatelliteIllustration, SparkleIllustration } from '../../components/illustrated/GeoIllustrations';
import { HowItWorksIllustration, type HowItWorksKind } from '../../components/illustrated/HowItWorksIllustrations';
import { LocationConsent } from '../../components/LocationConsent';
import type { LatLng } from '../../components/maps/types';
import { MALFORMED_LINK_MESSAGE, SharedRoutePanel, type OpenLinkOutcome, type RecentRoute } from '../../components/SharedRoutePanel';
import { Badge, Card } from '../../components/ui';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { getAllRoutes } from '../../idb/routes';
import { isRevoked } from '../saved/savedRouteModel';
import type { PlanOriginState } from '../PlanRoute/planOrigin';
import { shareUrlToPath, type ParsedShareUrl } from './shareUrl';

export const INVALID_LINK_MESSAGE = MALFORMED_LINK_MESSAGE;
export const LOCATION_FOUND_MESSAGE = 'Position found. The map is centred there. It stays on this device.';
export const SAVED_LOAD_ERROR_MESSAGE = 'Could not read the routes saved on this device. Open "Saved routes" to try again.';

const STEPS = [
  {
    kind: 'write',
    title: '1. Write it down',
    text: 'Type or paste directions the way you would say them, in Nigerian English or Pidgin too. GhostRoute splits them into checkpoints and landmark cues. Optional AI assistance can help read informal wording, and it only uses your own words.',
  },
  {
    kind: 'clarify',
    title: '2. Clear up the doubts',
    text: 'Anything unclear becomes a question for you. You answer each one. Nothing is guessed, and a route with open questions cannot be shared.',
  },
  {
    kind: 'offline',
    title: '3. Follow it offline',
    text: 'Travelers save the route once, then follow it one checkpoint at a time with no signal. They confirm each landmark themselves.',
  },
  {
    kind: 'repair',
    title: '4. Repair it together',
    text: 'If a landmark is missing or changed, travelers report it. You publish a corrected version and saved copies show a "Route Updated" badge.',
  },
] as const satisfies readonly { kind: HowItWorksKind; title: string; text: string }[];

const tile =
  'flex min-h-[4.5rem] w-full min-w-[44px] items-center gap-3 rounded-2xl border-[3px] border-inkCharcoal p-3 text-left font-display text-lg font-bold text-inkCharcoal no-underline shadow-sticker-sm focus-visible:outline-none focus-visible:shadow-focus';

type Panel = 'location' | 'shared' | null;

export interface HomePageProps {
  /** Test seam. Defaults to the saved-route reader (IndexedDB). */
  loadRecent?: () => Promise<RecentRoute[]>;
}

async function defaultLoadRecent(): Promise<RecentRoute[]> {
  const records = await getAllRoutes();
  return records.map((r) => ({
    routeId: r.snapshot.id,
    name: r.snapshot.name,
    version: r.snapshot.version,
    revoked: isRevoked(r),
    updated: r.serverVersion !== undefined && r.serverVersion > r.snapshot.version,
  }));
}

export function HomePage({ loadRecent = defaultLoadRecent }: HomePageProps = {}) {
  const navigate = useNavigate();
  const online = useOnlineStatus();
  const [panel, setPanel] = useState<Panel>(null);
  const [pin, setPin] = useState<LatLng | null>(null);
  const [focus, setFocus] = useState<LatLng | null>(null);
  const [located, setLocated] = useState(false);
  // The point "Plan a route from here" hands to /plan as the origin, through router state (not the URL).
  // A device position is stored here only from LocationConsent's consented-fix callback.
  const [here, setHere] = useState<PlanOriginState['origin'] | null>(null);
  const [recent, setRecent] = useState<RecentRoute[]>([]);
  const [recentError, setRecentError] = useState(false);

  useEffect(() => {
    if (panel !== 'shared') return;
    let cancelled = false;
    loadRecent()
      .then((r) => {
        if (cancelled) return;
        setRecent(r);
        setRecentError(false);
      })
      .catch(() => {
        if (!cancelled) setRecentError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [panel, loadRecent]);

  const toggle = (p: Exclude<Panel, null>) => setPanel((cur) => (cur === p ? null : p));

  const openLink = (parsed: ParsedShareUrl): OpenLinkOutcome => {
    // A link that is not saved yet is fetched from the server, so it needs a connection.
    if (!online) return 'offline';
    navigate(shareUrlToPath(parsed));
    return 'opened';
  };

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-6">
      <header className="mb-4 flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <h1 className="mb-2 text-3xl font-extrabold text-inkCharcoal md:text-4xl">Find your way by landmarks, even offline</h1>
          <p className="m-0 text-lg text-inkCharcoal">
            Plan a route, or turn directions like &ldquo;turn left at the blue gate&rdquo; into checkpoints travelers confirm one at a time.
          </p>
        </div>
        <CompassRose size={72} className="hidden shrink-0 sm:block" />
      </header>

      <section aria-label="Map" className="mb-6">
        <HomeMap
          pin={pin}
          onPinChange={setPin}
          focus={focus}
          onStartRealRoute={() => navigate('/create')}
        />
        {pin ? (
          <p className="mb-0 mt-2" data-testid="pin-plan">
            <Link
              to="/plan"
              state={{ origin: { lat: pin.lat, lng: pin.lng, source: 'map-pin' } } satisfies PlanOriginState}
              className="font-semibold text-oceanBlue-ink underline"
            >
              Plan a route from the map pin
            </Link>
          </p>
        ) : null}
      </section>

      <section aria-labelledby="actions-heading" className="mb-6">
        <h2 id="actions-heading" className="mb-3 text-2xl font-extrabold text-inkCharcoal">
          What would you like to do?
        </h2>
        <ul className="m-0 grid list-none grid-cols-1 gap-3 p-0 sm:grid-cols-2 lg:grid-cols-3">
          <li>
            <Link to="/plan" className={`${tile} bg-tangerine`}>
              <MapPinIllustration size={40} />
              <span>Where are you going?</span>
            </Link>
          </li>
          <li>
            <button
              type="button"
              aria-expanded={panel === 'location'}
              aria-controls="panel-location"
              onClick={() => toggle('location')}
              className={`${tile} bg-oceanBlue`}
            >
              <SatelliteIllustration size={40} />
              <span>Use my location</span>
            </button>
          </li>
          <li>
            <Link to="/create" className={`${tile} bg-sunshine`}>
              <SparkleIllustration size={40} />
              <span>Convert written directions</span>
            </Link>
          </li>
          <li>
            <Link to="/demo" className={`${tile} bg-ghostPurple-tint`}>
              <CompassRose size={40} />
              <span>Try a demo</span>
            </Link>
          </li>
          <li>
            <button
              type="button"
              aria-expanded={panel === 'shared'}
              aria-controls="panel-shared"
              onClick={() => toggle('shared')}
              className={`${tile} bg-oceanBlue-tint`}
            >
              <MapPinIllustration size={40} />
              <span>Open a shared route</span>
            </button>
          </li>
          <li>
            <Link to="/saved" className={`${tile} bg-leafGreen-tint`}>
              <DraftsIllustration size={40} />
              <span>Saved routes</span>
            </Link>
          </li>
        </ul>
      </section>

      {panel === 'location' ? (
        <section id="panel-location" aria-label="Use my location" className="mb-6 grid gap-3">
          <LocationConsent
            onConsentedFix={(fix) => {
              setFocus({ lat: fix.lat, lng: fix.lng });
              setHere({ lat: fix.lat, lng: fix.lng, source: 'device' });
              setLocated(true);
            }}
            onManualPoint={(p) => {
              setFocus(p);
              setHere({ lat: p.lat, lng: p.lng, source: 'manual' });
              setLocated(true);
            }}
            onDecline={() => {
              setLocated(false);
              setHere((h) => (h?.source === 'device' ? null : h));
            }}
          />
          {located ? (
            <Card tone="cream" role="status" data-testid="location-found">
              <Badge status="confirmed">Position set</Badge>
              <p className="mb-2 mt-2 text-base">{LOCATION_FOUND_MESSAGE}</p>
              <Link
                to="/plan"
                {...(here ? { state: { origin: here } satisfies PlanOriginState } : {})}
                className="font-semibold text-oceanBlue-ink underline"
              >
                Plan a route from here
              </Link>
            </Card>
          ) : null}
        </section>
      ) : null}

      {panel === 'shared' ? (
        <section id="panel-shared" aria-label="Open a shared route" className="mb-6 grid gap-3">
          <SharedRoutePanel recent={recent} onOpenLink={openLink} onOpenRecent={(id) => navigate(`/route/${encodeURIComponent(id)}`)} />
          {recentError ? (
            <p role="alert" className="m-0 text-base font-semibold text-inkCharcoal">
              {SAVED_LOAD_ERROR_MESSAGE}
            </p>
          ) : null}
        </section>
      ) : null}

      <section aria-labelledby="how-heading" className="mb-10">
        <h2 id="how-heading" className="mb-4 text-2xl font-extrabold text-inkCharcoal">
          How it works
        </h2>
        <ul className="m-0 grid list-none grid-cols-1 gap-4 p-0 sm:grid-cols-2">
          {STEPS.map((s) => (
            <li key={s.title}>
              <AdventureCard title={s.title} headingLevel={3} className="h-full" illustration={<HowItWorksIllustration kind={s.kind} />}>
                <p>{s.text}</p>
              </AdventureCard>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="not-heading" className="rounded-2xl border-[3px] border-inkCharcoal bg-ghostPurple-tint p-4">
        <h2 id="not-heading" className="mb-1 text-xl font-extrabold text-inkCharcoal">
          What GhostRoute is not
        </h2>
        <p className="mb-2 text-base text-inkCharcoal">
          It is not a turn-by-turn map app. It never makes up distances, street names or landmarks. Places and routes you look up come
          from Geoapify and are labelled as such. The route map you follow is a sketch of the order of the checkpoints, not a drawing of
          the area.
        </p>
        <p className="mb-2 text-base text-inkCharcoal">
          GPS is optional help. If you allow it, GhostRoute can show a straight-line distance to a checkpoint and say whether you look
          close. It never confirms a checkpoint for you: you tap &ldquo;I&rsquo;m here&rdquo; yourself. Say no to location and everything
          still works.
        </p>
        <p className="text-base text-inkCharcoal">
          AI is optional too. It can help read Nigerian English and Pidgin, and every landmark it suggests must come from your own words.
          You can turn it off, and you answer every question before a route can be shared.
        </p>
      </section>
    </div>
  );
}
