// Publish success page (task 27, Requirements 6.x, 7.1). Route: /create/published.
//
// Receives the publish result in router state (never in the URL): the recipient share link and the
// one-time AUTHOR token. The token is shown until the author confirms "I've saved it". The page copies
// the state into component state and then clears the history entry's state, so a reload shows the safe
// message instead of the token. Tokens are never re-fetched (the API cannot show them twice) and never
// logged.
import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { CompassRoseShape } from '../../components/illustrated/CompassRose';
import { Button, Card } from '../../components/ui';
import { isPublishedState, type PublishedState } from './publishRoute';

export const NO_SECRET_MESSAGE =
  'Your route is published. The one-time author token is no longer shown on this page. ' +
  'If you saved it on this device, you can find it under your saved author credentials.';
export const SAVE_TOKEN_NOTICE =
  "Save this — it's the key to edit this route. It's saved on this device. It is shown only once, so keep a copy somewhere safe.";
export const SAVE_TOKEN_FAILED_NOTICE =
  "Save this — it's the key to edit this route. We could not save it on this device, so it is shown only here, once. Copy it now.";

type CopyTarget = 'share' | 'token';

async function writeClipboard(text: string): Promise<boolean> {
  try {
    if (!navigator.clipboard?.writeText) return false;
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function Celebration() {
  return (
    <svg viewBox="0 0 200 120" width={200} height={120} aria-hidden="true" focusable="false" className="mx-auto mb-2">
      <g strokeLinecap="round">
        <path d="M30 20 l8 10 M170 24 l-9 9 M100 6 v12 M52 62 l-12 4 M150 64 l12 4" className="stroke-tangerine" strokeWidth={4} />
        <circle cx={44} cy={90} r={5} className="fill-sunshine stroke-inkCharcoal" strokeWidth={2} />
        <circle cx={160} cy={96} r={5} className="fill-ghostPurple stroke-inkCharcoal" strokeWidth={2} />
        <circle cx={22} cy={52} r={4} className="fill-oceanBlue stroke-inkCharcoal" strokeWidth={2} />
        <circle cx={182} cy={56} r={4} className="fill-leafGreen stroke-inkCharcoal" strokeWidth={2} />
      </g>
      <g transform="translate(60 20)">
        <CompassRoseShape />
      </g>
    </svg>
  );
}

export function PublishSuccessPage() {
  const location = useLocation();
  const navigate = useNavigate();
  // Captured once. A reload has no state, so the secret cannot reappear.
  const [published] = useState<PublishedState | null>(() => (isPublishedState(location.state) ? location.state : null));
  const [acknowledged, setAcknowledged] = useState(false);
  const [copied, setCopied] = useState<CopyTarget | 'failed' | null>(null);

  useEffect(() => {
    if (location.state != null) navigate(location.pathname, { replace: true, state: null });
  }, [location.pathname, location.state, navigate]);

  if (!published) {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 py-6">
        <h1 className="mb-3 text-3xl font-extrabold text-inkCharcoal">Published</h1>
        <p role="status" className="mb-4 text-lg text-inkCharcoal">
          {NO_SECRET_MESSAGE}
        </p>
        <div className="flex flex-wrap gap-4">
          <Link to="/author" className="font-semibold text-inkCharcoal underline underline-offset-4">
            Your saved author credentials
          </Link>
          <Link to="/" className="font-semibold text-inkCharcoal underline underline-offset-4">
            Back to home
          </Link>
        </div>
      </div>
    );
  }

  const copy = async (target: CopyTarget, text: string) => {
    setCopied((await writeClipboard(text)) ? target : 'failed');
  };
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const share = async () => {
    try {
      await navigator.share({ title: published.routeName, url: published.shareUrl });
    } catch {
      /* The traveler-side dialog was dismissed or is unavailable. Nothing to report. */
    }
  };

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-6">
      <Celebration />
      <h1 className="mb-1 text-3xl font-extrabold text-inkCharcoal">Your route is published!</h1>
      <p className="mb-4 text-lg text-inkCharcoal">
        “{published.routeName}” is live as version {published.version}.
      </p>

      <Card tone="ocean" className="mb-4">
        <h2 className="mb-1 text-xl font-bold">Share with travelers</h2>
        <p className="mb-2">Send this link to the people who will follow the route.</p>
        <label htmlFor="share-link" className="mb-1 block font-semibold">
          Share link
        </label>
        <input
          id="share-link"
          readOnly
          value={published.shareUrl}
          onFocus={(e) => e.currentTarget.select()}
          className="mb-3 block min-h-touch w-full rounded-md border-2 border-inkCharcoal bg-paper px-3 py-2 text-base text-inkCharcoal focus-visible:outline-none focus-visible:shadow-focus"
        />
        <div className="flex flex-wrap gap-3">
          <Button variant="secondary" onClick={() => void copy('share', published.shareUrl)}>
            Copy share link
          </Button>
          {canShare ? (
            <Button variant="secondary" onClick={() => void share()}>
              Share…
            </Button>
          ) : null}
        </div>
      </Card>

      <Card tone="sunshine" className="mb-4">
        <h2 className="mb-1 text-xl font-bold">Your author token</h2>
        {acknowledged ? (
          <p role="status">
            Token hidden. It is saved on this device{published.savedOnDevice === false ? ' only if you copied it' : ''}; it
            will not be shown again.
          </p>
        ) : (
          <>
            <p role="note" className="mb-3 font-bold">
              {published.savedOnDevice === false ? SAVE_TOKEN_FAILED_NOTICE : SAVE_TOKEN_NOTICE}
            </p>
            <label htmlFor="author-token" className="mb-1 block font-semibold">
              Author token
            </label>
            <input
              id="author-token"
              readOnly
              value={published.authorToken}
              onFocus={(e) => e.currentTarget.select()}
              className="mb-3 block min-h-touch w-full rounded-md border-2 border-inkCharcoal bg-paper px-3 py-2 font-mono text-base text-inkCharcoal focus-visible:outline-none focus-visible:shadow-focus"
            />
            <div className="flex flex-wrap gap-3">
              <Button variant="secondary" onClick={() => void copy('token', published.authorToken)}>
                Copy author token
              </Button>
              <Button onClick={() => setAcknowledged(true)}>I've saved it</Button>
            </div>
          </>
        )}
      </Card>

      <p role="status" className="mb-4 min-h-[1.5rem] font-semibold text-inkCharcoal">
        {copied === 'share' ? 'Share link copied.' : null}
        {copied === 'token' ? 'Author token copied.' : null}
        {copied === 'failed' ? "Copying isn't available here. Select the text and copy it by hand." : null}
      </p>

      <div className="flex flex-wrap gap-4">
        <Link
          to={`/author/${encodeURIComponent(published.routeId)}`}
          className="inline-flex min-h-touch items-center font-semibold text-inkCharcoal underline underline-offset-4"
        >
          Manage this route
        </Link>
        <Link to="/" className="inline-flex min-h-touch items-center font-semibold text-inkCharcoal underline underline-offset-4">
          Back to home
        </Link>
      </div>
    </div>
  );
}
