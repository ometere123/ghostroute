// Autosave for the authoring draft (task 57.1, Requirement 27.1). Render once inside <DraftProvider>.
//
// Every change to the draft state is written to IndexedDB (`drafts` store) after a short pause, and at once
// when the page is hidden or closed. A blank state (nothing typed, no draft) is not saved. The draft id
// lives in this module: `adoptDraftId(id)` continues an existing draft, `releaseDraftId()` starts the next
// one fresh (after publishing, queuing, or "reset"). Saving needs no network and failures never interrupt
// the author.
import { useEffect, useRef } from 'react';
import { saveDraft } from '../idb/drafts';
import { useDraft, type DraftState } from './draftStore';

export const AUTOSAVE_DELAY_MS = 500;

let currentDraftId: string | null = null;

export function getCurrentDraftId(): string | null {
  return currentDraftId;
}
/** Continue saving into an existing draft (used when the author resumes one). */
export function adoptDraftId(id: string): void {
  currentDraftId = id;
}
/** The next edit starts a new draft record. */
export function releaseDraftId(): void {
  currentDraftId = null;
}
/** The id to save under, creating one on first use. */
export function ensureDraftId(): string {
  if (!currentDraftId) currentDraftId = globalThis.crypto.randomUUID();
  return currentDraftId;
}

function isBlank(state: DraftState): boolean {
  return state.text.trim() === '' && state.routeName.trim() === '' && state.draft === null;
}

export function DraftAutosave({ delayMs = AUTOSAVE_DELAY_MS }: { delayMs?: number }) {
  const { state } = useDraft();
  const latest = useRef(state);
  const dirty = useRef(false);
  latest.current = state;

  useEffect(() => {
    if (isBlank(state)) {
      // After a reset the next draft gets a new id. Nothing is written for an empty editor.
      dirty.current = false;
      releaseDraftId();
      return undefined;
    }
    dirty.current = true;
    const id = ensureDraftId();
    const timer = setTimeout(() => {
      dirty.current = false;
      void saveDraft(id, state).catch(() => undefined);
    }, delayMs);
    return () => clearTimeout(timer);
  }, [state, delayMs]);

  useEffect(() => {
    const flush = () => {
      if (!dirty.current || isBlank(latest.current)) return;
      dirty.current = false;
      void saveDraft(ensureDraftId(), latest.current).catch(() => undefined);
    };
    const onHide = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, []);

  return null;
}
