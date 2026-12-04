// Notices for queued publications (task 57.2, Requirements 27.4, 27.5). Mounted once in the app shell.
//
// After the sync manager replays a queued draft, this banner tells the author what happened:
//   done        "<name> was published." with a link to the published page, where the share link and the one-time
//               author token are shown once. The token is already saved on this device. Opening the page removes
//               the token copy from the queue entry.
//   done (409)  an earlier attempt already created it, so nothing was duplicated. Tokens cannot be shown again.
//   blocked     the server refused the draft (422). The draft is kept, the server's reasons are listed, and
//               "Fix the draft" opens it for editing. It is not retried until the author queues it again.
//   rejected    another 4xx. Same handling, not retried.
// Text is Ink charcoal on Warm cream with an icon and a label (never colour alone). Targets are 44 px.
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { GhostCheckpoint } from '../../components/illustrated/GhostCheckpoint';
import { Badge, Button } from '../../components/ui';
import { useSyncStatus } from '../../hooks/useSyncManager';
import { acknowledgePublication } from '../../idb/syncManager';
import { listPublications, type Publication } from '../../idb/publishQueue';
import { humanizePublishMessages, isStaleRoutedPathText } from './publishIssues';
import type { PublishedState } from './publishRoute';

export function QueuedPublishBanner() {
  const status = useSyncStatus();
  const navigate = useNavigate();
  const [items, setItems] = useState<Publication[]>([]);

  const refresh = useCallback(async () => {
    try {
      setItems((await listPublications()).filter((p) => p.status !== 'queued'));
    } catch {
      setItems([]);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh, status.publicationNotices, status.queuedPublications]);

  if (items.length === 0) return null;

  async function open(p: Publication) {
    const r = p.result;
    if (r && r.authorToken) {
      const published: PublishedState = {
        routeId: r.routeId,
        version: r.version,
        routeName: r.routeName,
        authorToken: r.authorToken,
        shareUrl: r.shareUrl,
        createdAt: r.createdAt,
        savedOnDevice: true,
      };
      // The token is handed to the page in router state (never the URL) and removed from the queue entry.
      await acknowledgePublication(p.draftId).catch(() => undefined);
      navigate('/create/published', { state: published });
    } else {
      await acknowledgePublication(p.draftId).catch(() => undefined);
      navigate('/author');
    }
    await refresh();
  }

  async function fix(p: Publication) {
    await acknowledgePublication(p.draftId).catch(() => undefined);
    navigate(`/create?resume=${encodeURIComponent(p.draftId)}`);
    await refresh();
  }

  async function dismiss(p: Publication) {
    await acknowledgePublication(p.draftId).catch(() => undefined);
    await refresh();
  }

  return (
    <section aria-label="Queued publications" className="mx-auto w-full max-w-3xl px-4 pt-3">
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {items.map((p) => {
          const done = p.status === 'done';
          const duplicate = done && p.result?.duplicate === true;
          return (
            <li
              key={p.draftId}
              data-publication={p.status}
              className={`rounded-lg border-2 border-inkCharcoal p-3 text-inkCharcoal shadow-sticker ${done ? 'bg-leafGreen-tint' : 'bg-coral-tint'}`}
            >
              <div className="flex items-start gap-3" role="status">
                {done ? null : <GhostCheckpoint variant="reported" label="Not published" showLabel={false} size={44} />}
                <div className="min-w-0 flex-1">
                  <p className="m-0 flex flex-wrap items-center gap-2 font-bold">
                    <Badge status={done ? 'confirmed' : 'blocked'}>{done ? 'Published' : 'Not published'}</Badge>
                    <span className="break-words">
                      {done
                        ? duplicate
                          ? `“${p.payload.name}” was already published earlier`
                          : `“${p.payload.name}” was published`
                        : `“${p.payload.name}” could not be published`}
                    </span>
                  </p>
                  {done && !duplicate ? (
                    <p className="mt-1">
                      It was sent when you came back online. Open it to see the share link and your one-time author token.
                    </p>
                  ) : null}
                  {duplicate ? (
                    <p className="mt-1">
                      An earlier attempt had already created it, so no second copy was made. The author token is shown only
                      once and cannot be shown again. If it was saved on this device, you can find it under your routes.
                    </p>
                  ) : null}
                  {!done ? (
                    <>
                      <p className="mt-1">
                        {p.status === 'blocked'
                          ? 'The server says this draft is not ready to publish. Your draft is kept.'
                          : 'The server did not accept this draft. Your draft is kept.'}
                      </p>
                      {p.issues && p.issues.length > 0 ? (
                        <ul className="mt-1 list-disc pl-6">
                          {humanizePublishMessages(p.issues).map((m, i) => (
                            <li key={i}>
                              {m}
                              {isStaleRoutedPathText(m) ? (
                                <>
                                  {' '}
                                  <button type="button" className="min-h-11 font-semibold underline" onClick={() => void fix(p)}>
                                    Back to the editor
                                  </button>
                                </>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </>
                  ) : null}
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {done ? (
                  <Button onClick={() => void open(p)}>{duplicate ? 'See my routes' : 'Open share link'}</Button>
                ) : (
                  <Button onClick={() => void fix(p)}>Fix the draft</Button>
                )}
                {!done || duplicate ? (
                  <Button variant="secondary" onClick={() => void dismiss(p)}>
                    Dismiss
                  </Button>
                ) : null}
              </div>
            </li>          );
        })}
      </ul>
    </section>
  );
}
