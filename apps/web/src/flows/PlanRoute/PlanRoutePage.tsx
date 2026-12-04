// <PlanRoutePage /> at /plan (geo-discovery 7.3, Workflow A). Needs a <DraftProvider> above it.
//
// A map for dropping a pin, the RoutePlanner for origin, destination, mode and the provider route, and
// "Turn into a GhostRoute": the pure toGeoDraft output goes into the draft store and the author lands in the
// Route_Editor (/create/edit). Landmark cues stay empty, so the Publish Gate blocks until the author adds them.
// The provider path is handed over with `setRoutedPath` when the draft store has it; the path is the author's to keep.
import type { RoutedPath } from '@ghostroute/core';
import { useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { HomeMap } from '../../components/HomeMap';
import type { LatLng } from '../../components/maps/types';
import { RoutePlanner, type PlannedRoute, type PlannerPreview, type PlanMode, type RoutePlannerProps } from '../../components/RoutePlanner';
import { useDraft } from '../../store/draftStore';
import { parsePlanOrigin } from './planOrigin';
import { RoutePreviewMap } from './RoutePreviewMap';
import { toGeoDraft } from './toGeoDraft';

export const EDITOR_PATH = '/create/edit';

type DraftWithPath = ReturnType<typeof useDraft> & { setRoutedPath?: (p: RoutedPath) => void };

export interface PlanRoutePageProps {
  /** Test seams, passed through to the planner. */
  route?: RoutePlannerProps['route'];
  search?: RoutePlannerProps['search'];
  offline?: boolean;
  now?: () => Date;
}

export function PlanRoutePage({ route, search, offline, now = () => new Date() }: PlanRoutePageProps = {}) {
  const navigate = useNavigate();
  const location = useLocation();
  // Origin from "Plan a route from here" arrives in router state only. A reload has no state: empty origin.
  const initialOrigin = useMemo(() => parsePlanOrigin(location.state), [location.state]);
  const [preview, setPreview] = useState<PlannerPreview | null>(null);
  const draft: DraftWithPath = useDraft();
  const [pin, setPin] = useState<LatLng | null>(null);
  const [focus, setFocus] = useState<LatLng | null>(null);

  const turnInto = ({ route: planned, mode }: { route: PlannedRoute; mode: PlanMode }) => {
    const result = toGeoDraft({
      route: planned,
      mode,
      attribution: planned.attribution,
      now: now().toISOString(),
      newId: draft.newId,
    });
    draft.setCompiled({ draft: result.draft, source: 'local' });
    draft.setRoutedPath?.(result.routedPath);
    navigate(EDITOR_PATH);
  };

  return (
    <div className="mx-auto grid w-full max-w-3xl gap-6 px-4 py-6" data-testid="plan-route-page">
      <header>
        <h1 className="mb-1 text-3xl font-extrabold text-inkCharcoal">Plan a route</h1>
        <p className="m-0 text-base text-inkCharcoal">
          Pick a start and a destination. The route comes from Geoapify, and you finish it by adding a landmark to every step.{' '}
          <Link to="/" className="font-semibold text-oceanBlue-ink underline">
            Back to home
          </Link>
        </p>
      </header>
      <HomeMap pin={pin} onPinChange={setPin} focus={focus} onStartRealRoute={() => navigate('/create')} />
      <RoutePreviewMap preview={preview} {...(offline !== undefined ? { offline } : {})} />
      <RoutePlanner
        initialOrigin={initialOrigin}
        onPreviewRoute={setPreview}
        mapPin={pin}
        onPreview={(c) => setFocus({ lat: c.lat, lng: c.lng })}
        onTurnIntoGhostRoute={turnInto}
        {...(route ? { route } : {})}
        {...(search ? { search } : {})}
        {...(offline !== undefined ? { offline } : {})}
      />
    </div>
  );
}
