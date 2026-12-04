// Preview mode and publish (task 27, Requirements 4.6, 5.4-5.6, 6.x, 7.1). Route: /create/preview.
//
// A read-only "traveler's-eye" walk-through built from core `buildPreviewSteps`: checkpoints appear in
// exactly the array order with their text unmodified. The recovery section shows the author's text or
// the fixed fallback message (core `getRecoveryText`), so the author sees what travelers will see.
// The author may step forward and back here. Travelers cannot: they see one step and confirm each.
//
// Publishing calls POST /api/routes with one Idempotency-Key per attempt (see publishRoute.ts). On
// success the author token is saved on this device (store/authorCredentials.ts) and the result is passed
// to /create/published in router state, never in the URL. When offline (or the server cannot be reached)
// and the publish gate passes locally, "Publish when I'm back online" puts the draft in the publish queue
// (idb/publishQueue.ts) with its own Idempotency-Key. The sync manager replays it on reconnect.
import {
  buildPreviewSteps,
  getRecoveryText,
  type Checkpoint,
  type CreateRouteRequest,
} from "@ghostroute/core";
import { useRef, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router";
import { AdventureMap } from "../../components/illustrated/AdventureMap";
import { Button, Card, Input } from "../../components/ui";
import { describeAnchor } from "./AnchorEditor";
import { isStaleRoutedPathText } from "../publish/publishIssues";
import { createPublisher, type PublishOutcome, type PublishedState } from "../publish/publishRoute";
import { publishableRoutedPath, useDraft } from "../../store/draftStore";
import { ensureDraftId, getCurrentDraftId, releaseDraftId } from "../../store/DraftAutosave";
import { useOnlineStatus } from "../../hooks/useOnlineStatus";
import { saveDraft, setDraftStatus } from "../../idb/drafts";
import { enqueuePublication } from "../../idb/publishQueue";
import { refreshSyncCounts, syncPublications } from "../../idb/syncManager";

export const AUTHOR_PREVIEW_LABEL =
  "Author preview — travelers only see one step at a time and confirm each";

export function PreviewMode() {
  const { state, checkpoints, gate, setRouteName, reset } = useDraft();
  const navigate = useNavigate();
  const publisher = useRef(createPublisher());
  // react-router 7 applies navigations in a transition, so after reset() clears the draft this component can
  // re-render once before the new location commits. Don't bounce to /create in that window.
  const leaving = useRef(false);
  const [stepIndex, setStepIndex] = useState(0);
  const [publishing, setPublishing] = useState(false);
  const [failure, setFailure] = useState<Exclude<PublishOutcome, { kind: "success" }> | null>(null);
  const [queueError, setQueueError] = useState<string | null>(null);
  const online = useOnlineStatus();

  if (!state.draft || !gate) return leaving.current ? null : <Navigate to="/create" replace />;

  // Checkpoint and CheckpointCandidate share one shape. A candidate that is still blank keeps the gate shut.
  const steps = buildPreviewSteps(checkpoints as Checkpoint[]);
  const total = steps.length;
  const current = steps[Math.min(stepIndex, total - 1)];
  const routeName = state.routeName.trim();
  const clarificationQuestions = state.draft.clarificationQuestions;
  const canPublish = gate.canPublish && routeName.length > 0;

  const onPublish = async () => {
    if (!canPublish || publishing) return;
    setPublishing(true);
    setFailure(null);
    const req: CreateRouteRequest = {
      name: routeName,
      checkpoints: checkpoints as Checkpoint[],
      clarificationQuestions,
      // Only a non-stale path is sent. The server rejects a stale one with 422 STALE_ROUTED_PATH.
      ...(publishableRoutedPath(state) ? { routedPath: publishableRoutedPath(state)! } : {}),
    };
    const outcome = await publisher.current.publish(req);
    if (outcome.kind !== "success") {
      setFailure(outcome);
      setPublishing(false);
      return;
    }
    const { routeId, version, authorToken, shareUrl, createdAt, savedOnDevice } = outcome.published;
    const published: PublishedState = {
      routeId,
      version,
      routeName,
      authorToken,
      shareUrl,
      createdAt,
      savedOnDevice,
    };
    const draftId = getCurrentDraftId();
    if (draftId) void setDraftStatus(draftId, "published").catch(() => undefined);
    leaving.current = true;
    navigate("/create/published", { state: published, replace: true });
    reset();
  };

  // Offline publishing: only a draft that passes the gate locally can be queued (Requirement 27.3).
  const canQueue = canPublish && (!online || failure?.kind === "offline");
  const onQueue = async () => {
    if (!canQueue || publishing) return;
    setQueueError(null);
    try {
      const draftId = ensureDraftId();
      const req: CreateRouteRequest = {
        name: routeName,
        checkpoints: checkpoints as Checkpoint[],
        clarificationQuestions,
      };
      await saveDraft(draftId, state, undefined, "queued");
      await enqueuePublication(draftId, req);
      await refreshSyncCounts();
      releaseDraftId();
      leaving.current = true;
      reset();
      navigate("/create", { replace: true });
      // If the connection is actually fine (a one-off failure), this publishes right away.
      void syncPublications();
    } catch {
      setQueueError("Could not save this to the queue on your device. Your draft is still here.");
    }
  };

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-6">
      <h1 className="mb-2 text-3xl font-extrabold text-inkCharcoal">Preview</h1>
      <p className="mb-4 rounded-md border-2 border-inkCharcoal bg-sunshine-tint p-3 font-semibold text-inkCharcoal">
        {AUTHOR_PREVIEW_LABEL}
      </p>

      <AdventureMap
        routeId="preview"
        checkpoints={steps}
        currentIndex={current ? current.index : 0}
        routeName={routeName || "Your route"}
        className="mb-4 w-full"
      />

      {current ? (
        <Card tone="ocean" className="mb-4" aria-label={`Step ${current.index + 1} of ${total}`}>
          <section aria-labelledby="preview-step-heading" data-testid="preview-step">
            <h2 id="preview-step-heading" className="mb-2 text-xl font-bold">
              Step {current.index + 1} of {total}
            </h2>
            <p className="mb-3 whitespace-pre-wrap text-lg" data-testid="preview-instruction">
              {current.instruction}
            </p>
            <h3 className="mb-1 font-bold">Landmarks to look for</h3>
            <ul className="mb-3 list-disc pl-6 text-lg" data-testid="preview-cues">
              {current.landmarkCues.map((c) => (
                <li key={c.id} className="whitespace-pre-wrap">
                  {c.description}
                </li>
              ))}
            </ul>
            {checkpoints[current.index]?.anchor ? (
              <p className="mb-3 text-base" data-testid="preview-anchor">
                GPS point: {describeAnchor(checkpoints[current.index]!.anchor!)}
              </p>
            ) : null}
            <h3 className="mb-1 font-bold">If the traveler cannot find it</h3>
            <p className="whitespace-pre-wrap text-lg" data-testid="preview-recovery">
              {getRecoveryText(current)}
            </p>
          </section>
          <div className="mt-4 flex gap-3">
            <Button
              variant="secondary"
              disabled={current.index === 0}
              onClick={() => setStepIndex(current.index - 1)}
            >
              Previous
            </Button>
            <Button
              disabled={current.index >= total - 1}
              onClick={() => setStepIndex(current.index + 1)}
            >
              Next
            </Button>
          </div>
        </Card>
      ) : null}

      <section aria-labelledby="preview-overview-heading" className="mb-6">
        <h2 id="preview-overview-heading" className="mb-2 text-xl font-bold text-inkCharcoal">
          All checkpoints (author view)
        </h2>
        <ol className="flex flex-col gap-2" aria-label="All checkpoints">
          {steps.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                onClick={() => setStepIndex(s.index)}
                aria-current={current && s.index === current.index ? "step" : undefined}
                className="min-h-touch w-full rounded-md border-2 border-inkCharcoal bg-paper p-3 text-left text-inkCharcoal focus-visible:outline-none focus-visible:shadow-focus"
              >
                <span className="font-bold">{s.index + 1}. </span>
                <span data-testid="overview-instruction">{s.instruction}</span>
              </button>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="preview-publish-heading" className="flex flex-col gap-3">
        <h2 id="preview-publish-heading" className="text-xl font-bold text-inkCharcoal">
          Publish
        </h2>
        <Input
          label="Route name"
          value={state.routeName}
          onChange={(e) => setRouteName(e.target.value)}
          maxLength={120}
          autoComplete="off"
        />
        {!gate.canPublish ? (
          <div
            role="alert"
            className="rounded-md border-2 border-coral-ink bg-paper p-3 text-inkCharcoal"
          >
            <p className="font-semibold">{gate.summary}</p>
            <Link to="/create/edit" className="font-semibold underline underline-offset-4">
              Back to editing
            </Link>
          </div>
        ) : routeName.length === 0 ? (
          <p className="text-inkCharcoal">Give your route a name to publish it.</p>
        ) : null}

        {canQueue ? (
          <p className="text-inkCharcoal" data-testid="queue-hint">
            No connection to the GhostRoute server. You can keep this draft and publish it
            automatically when you are back online. Nothing is shared until then.
          </p>
        ) : null}
        {queueError ? (
          <p role="alert" className="font-semibold text-coral-ink">
            <span aria-hidden="true">⚠ </span>
            {queueError}
          </p>
        ) : null}

        {failure ? (
          <div
            role="alert"
            className="rounded-md border-2 border-coral-ink bg-paper p-3 text-inkCharcoal"
          >
            <p className="font-semibold">{failure.message}</p>
            {failure.kind === "blocked" && failure.details.length > 0 ? (
              <ul className="mt-2 list-disc pl-6">
                {failure.details.map((d, i) => (
                  <li key={i}>
                    {d}
                    {isStaleRoutedPathText(d) ? (
                      <>
                        {" "}
                        <Link to="/create" className="font-semibold underline">
                          Back to the editor
                        </Link>
                      </>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
            {failure.kind === "already-published" && failure.routeId ? (
              <p className="mt-2">Route id: {failure.routeId}</p>
            ) : null}
          </div>
        ) : null}

        <div className="flex flex-wrap gap-3">
          <Button
            size="lg"
            disabled={!canPublish}
            loading={publishing}
            onClick={() => void onPublish()}
          >
            Publish route
          </Button>
          {canQueue ? (
            <Button size="lg" variant="secondary" onClick={() => void onQueue()}>
              Publish when I&apos;m back online
            </Button>
          ) : null}
          <Link
            to="/create/edit"
            className="inline-flex min-h-touch items-center font-semibold text-inkCharcoal underline underline-offset-4"
          >
            Back to editing
          </Link>
        </div>
      </section>
    </div>
  );
}
