// "Continue your draft" (task 57.1, Requirement 27.2). Lists the drafts saved on this device (IndexedDB),
// newest first, so the author can pick up after a reload or with no connection. Each draft can be continued
// or deleted. A draft that is waiting in the publish queue is shown as "Waiting to publish" and cannot be
// edited until it has been sent. Render inside <DraftProvider>.
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { DraftsIllustration } from '../../components/illustrated/GeoIllustrations';
import { Badge, Button } from '../../components/ui';
import { deleteDraft, listDrafts, loadDraft, type DraftRecord } from '../../idb/drafts';
import { removePublication } from '../../idb/publishQueue';
import { refreshPublicationCounts } from '../../idb/syncManager';
import { useDraft } from '../../store/draftStore';
import { adoptDraftId, getCurrentDraftId } from '../../store/DraftAutosave';

export function draftTitle(r: DraftRecord): string {
  const name = r.state.routeName.trim();
  if (name) return name;
  const first = r.state.text.trim().replace(/\s+/g, ' ');
  return first ? (first.length > 60 ? `${first.slice(0, 57)}…` : first) : 'Untitled draft';
}

/** Where a resumed draft should open: review while questions are open, otherwise the editor, or the text screen. */
export function resumePath(r: DraftRecord): string {
  const draft = r.state.draft;
  if (!draft) return '/create';
  return draft.clarificationQuestions.some((q) => q.status === 'UNRESOLVED') ? '/create/review' : '/create/edit';
}

export function SavedDrafts({ resumeId }: { resumeId?: string | null }) {
  const navigate = useNavigate();
  const { hydrate } = useDraft();
  const [records, setRecords] = useState<DraftRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const mine = getCurrentDraftId();
      setRecords((await listDrafts()).filter((r) => r.id !== mine));
    } catch {
      setRecords([]);
    }
  }, []);

  const resume = useCallback(
    async (id: string) => {
      const rec = await loadDraft(id);
      if (!rec || rec.status === 'queued') {
        setError('That draft is not available to edit.');
        return;
      }
      adoptDraftId(id);
      hydrate({ version: 1, ...rec.state });
      navigate(resumePath(rec));
    },
    [hydrate, navigate],
  );

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // /create?resume=<id> (from the "Fix the draft" button) opens that draft straight away.
  useEffect(() => {
    if (resumeId) void resume(resumeId);
  }, [resumeId, resume]);

  if (!records || records.length === 0) return null;

  async function remove(r: DraftRecord) {
    try {
      await removePublication(r.id).catch(() => undefined);
      await deleteDraft(r.id);
      await refreshPublicationCounts();
      setError(null);
    } catch {
      setError('Could not delete that draft.');
    }
    await refresh();
  }

  return (
    <section
      aria-labelledby="saved-drafts-heading"
      className="mt-8 rounded-lg border-2 border-inkCharcoal bg-sunshine-tint p-4 shadow-sticker"
      data-testid="saved-drafts"
    >
      <div className="mb-3 flex items-center gap-3">
        <DraftsIllustration size={48} />
        <div className="min-w-0">
          <h2 id="saved-drafts-heading" className="m-0 text-xl font-bold text-inkCharcoal">
            Continue your draft
          </h2>
          <p className="m-0 text-base text-inkCharcoal">Saved on this device. You do not need a connection.</p>
        </div>
      </div>
      {error ? (
        <p role="alert" className="mb-2 rounded-md border-2 border-inkCharcoal bg-coral-tint p-2 font-semibold text-inkCharcoal">
          <span aria-hidden="true">⚠ </span>
          {error}
        </p>
      ) : null}
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {records.map((r) => {
          const queued = r.status === 'queued';
          const title = draftTitle(r);
          return (
            <li
              key={r.id}
              className="rounded-md border-2 border-inkCharcoal bg-paper p-3 text-inkCharcoal shadow-sticker-sm"
              data-draft-id={r.id}
            >
              <p className="m-0 break-words font-bold">{title}</p>
              <p className="m-0 mt-1 text-sm">
                {queued ? (
                  <Badge status="stale" className="bg-sunshine">
                    Waiting to publish when you are back online
                  </Badge>
                ) : (
                  <>Saved {new Date(r.updatedAt).toLocaleString()}</>
                )}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {queued ? null : (
                  <Button onClick={() => void resume(r.id)}>
                    Continue<span className="sr-only">: {title}</span>
                  </Button>
                )}
                <Button variant="secondary" onClick={() => void remove(r)}>
                  Delete<span className="sr-only"> draft: {title}</span>
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}