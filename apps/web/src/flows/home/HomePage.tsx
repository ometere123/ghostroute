// <HomePage /> at /. Public landing page: what GhostRoute does, a labelled synthetic demo map, and two
// actions: "Create a route" (/create) and "Open a shared link" (paste a share URL, go to /route/:id).
// No network calls. The demo route is made up and describes no real place.
import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AdventureMap, type MapCheckpoint, type MapCheckpointStatus } from '../../components/illustrated/AdventureMap';
import { AdventureCard } from '../../components/illustrated/AdventureCard';
import { CompassRose } from '../../components/illustrated/CompassRose';
import { GhostCheckpoint } from '../../components/illustrated/GhostCheckpoint';
import { HowItWorksIllustration, type HowItWorksKind } from '../../components/illustrated/HowItWorksIllustrations';
import { Button, Input } from '../../components/ui';
import { parseShareUrl, shareUrlToPath } from './shareUrl';

export const INVALID_LINK_MESSAGE =
  'That does not look like a GhostRoute link. Paste the whole link the author sent you.';

// Synthetic demo: ids are not UUIDs because this never leaves the page.
const DEMO_CHECKPOINTS: readonly MapCheckpoint[] = [
  { id: 'demo-1', landmarkCues: [{ description: 'Blue gate' }] },
  { id: 'demo-2', landmarkCues: [{ description: 'Mango tree' }] },
  { id: 'demo-3', landmarkCues: [{ description: 'Yellow kiosk' }] },
  { id: 'demo-4', landmarkCues: [{ description: 'Green water tank' }] },
];
const DEMO_STATUSES: readonly MapCheckpointStatus[] = ['confirmed', 'confirmed', 'uncertain', 'pending'];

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

const linkButton =
  'inline-flex min-h-[3.5rem] min-w-[44px] items-center justify-center rounded-md border-2 border-inkCharcoal px-6 py-3 font-display text-lg font-semibold text-inkCharcoal no-underline focus-visible:outline-none focus-visible:shadow-focus';

export function HomePage() {
  const navigate = useNavigate();
  const [link, setLink] = useState('');
  const [error, setError] = useState<string | null>(null);

  function openLink(e: FormEvent) {
    e.preventDefault();
    const parsed = parseShareUrl(link);
    if (!parsed) {
      setError(INVALID_LINK_MESSAGE);
      return;
    }
    setError(null);
    navigate(shareUrlToPath(parsed));
  }

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-6">
      <section aria-labelledby="hero-heading" className="mb-10">
        <div className="mb-4 flex items-start gap-4">
          <div className="min-w-0 flex-1">
            <h1 id="hero-heading" className="mb-3 text-3xl font-extrabold text-inkCharcoal md:text-4xl">
              Turn landmark directions into a route anyone can follow, even offline
            </h1>
            <p className="text-lg text-inkCharcoal">
              &ldquo;Turn left at the blue gate, then go past the kiosk.&rdquo; GhostRoute turns directions like that
              into checkpoints your travelers confirm one at a time. It uses only what you write or confirm.
            </p>
          </div>
          <CompassRose size={72} className="hidden shrink-0 sm:block" />
        </div>

        <div className="mb-6 flex flex-wrap gap-3">
          <Link to="/create" className={`${linkButton} bg-tangerine shadow-sticker`}>
            Create a route
          </Link>
        </div>

        <figure className="m-0" aria-label="Demo route">
          <p className="mb-2 inline-block rounded-full border-2 border-inkCharcoal bg-sunshine px-3 py-1 text-sm font-bold text-inkCharcoal">
            Demo route: made up for illustration, not a real place
          </p>
          <AdventureMap
            routeId="demo-route"
            routeName="the demo route"
            checkpoints={DEMO_CHECKPOINTS}
            statuses={DEMO_STATUSES}
          />
          <figcaption className="mt-2 flex flex-wrap items-center gap-2 text-base text-inkCharcoal">
            <GhostCheckpoint variant="uncertain" size={36} showLabel={false} />
            <span>A purple ghost marks a landmark the author was unsure about.</span>
          </figcaption>
        </figure>
      </section>

      <section aria-labelledby="open-heading" className="mb-10 rounded-2xl border-[3px] border-inkCharcoal bg-oceanBlue-tint p-4">
        <h2 id="open-heading" className="mb-1 text-2xl font-extrabold text-inkCharcoal">
          Open a shared link
        </h2>
        <p className="mb-3 text-base text-inkCharcoal">Someone sent you a route? Paste the link here.</p>
        <form onSubmit={openLink} noValidate className="flex flex-col gap-3 sm:flex-row sm:items-start">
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
            error={error}
            wrapperClassName="flex-1"
          />
          <Button type="submit" size="lg" variant="secondary" className="sm:mt-7">
            Open link
          </Button>
        </form>
      </section>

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
          It is not a map app. It never makes up distances, street names or landmarks, and it has no road routing or turn-by-turn
          directions. The map you see is a sketch of the order of the checkpoints, not a real drawing of the area.
        </p>
        <p className="mb-2 text-base text-inkCharcoal">
          GPS is optional help. If you allow it, GhostRoute can show a straight-line distance to a checkpoint and say whether you
          look close. It never confirms a checkpoint for you: you tap &ldquo;I&rsquo;m here&rdquo; yourself. Say no to location and
          everything still works.
        </p>
        <p className="text-base text-inkCharcoal">
          AI is optional too. It can help read Nigerian English and Pidgin, and every landmark it suggests must come from your own
          words. You can turn it off, and you answer every question before a route can be shared.
        </p>
      </section>
    </div>
  );
}
