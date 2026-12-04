// <DemoJourney onStartRealRoute /> : the local-only Demo_Journey (geo-discovery Requirement 10).
//
// Walks a bundled SYNTHETIC route using the core state machine. It confirms checkpoints, asks one
// clarification question, shows uncertainty + author recovery text, and lets the visitor file a landmark
// report that stays in memory ("Demo: not sent"). It makes no fetch call and imports none of the real
// IndexedDB modules; all state lives in `createDemoStore()`. It never navigates by itself: leaving is
// only via the "Start a real route" button, which calls `onStartRealRoute`.
import {
  availableActions,
  confirmedCount,
  createInitialState,
  tryTransition,
  visibleCheckpointIndex,
  type ClarificationQuestion,
  type NavigationAction,
  type NavigationState,
} from '@ghostroute/core';
import { useMemo, useState } from 'react';
import { RecoveryView } from '../flows/navigate/RecoveryView';
import { createDemoStore, type DemoReportType } from '../idb/demoStore';
import { ClarificationQuestionCard } from './ClarificationQuestionCard';
import {
  DEMO_CHECKPOINTS,
  DEMO_QUESTION,
  DEMO_QUESTION_CHECKPOINT,
  DEMO_ROUTE_ID,
  DEMO_ROUTE_NAME,
} from './demoFixture';
import { AdventureMap, type MapCheckpointStatus } from './illustrated/AdventureMap';
import { GhostCheckpoint } from './illustrated/GhostCheckpoint';
import { IllustratedLandmark } from './illustrated/IllustratedLandmark';
import { Badge, Button, Card, Dialog, Textarea } from './ui';

export const DEMO_LABEL = 'Synthetic demo';
export const DEMO_NOT_SENT_MESSAGE = 'Demo: not sent';
export const START_REAL_ROUTE_LABEL = 'Start a real route';

const REPORT_OPTIONS: ReadonlyArray<{ type: DemoReportType; label: string }> = [
  { type: 'MISSING_LANDMARK', label: 'Missing Landmark' },
  { type: 'CHANGED_LANDMARK', label: 'Changed Landmark' },
  { type: 'BLOCKED_PATH', label: 'Blocked Path' },
];

export interface DemoJourneyProps {
  /** Called only when the visitor activates "Start a real route". The demo never navigates on its own. */
  onStartRealRoute: () => void;
}

export function DemoJourney({ onStartRealRoute }: DemoJourneyProps) {
  const total = DEMO_CHECKPOINTS.length;
  const store = useMemo(() => createDemoStore(), []);
  const [nav, setNav] = useState<NavigationState>(() => createInitialState(total));
  const [, setTick] = useState(0);
  const [exited, setExited] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportType, setReportType] = useState<DemoReportType | null>(null);
  const [reportNote, setReportNote] = useState('');
  const [reportTypeError, setReportTypeError] = useState(false);
  const [reportDone, setReportDone] = useState(false);

  const rerender = () => setTick((n) => n + 1);

  function run(types: NavigationAction['type'][]) {
    let current = nav;
    for (const type of types) {
      const result = tryTransition(current, { type }, { routeId: DEMO_ROUTE_ID, routeVersion: 1, now: new Date().toISOString() });
      if (!result.ok) break;
      current = result.state;
    }
    setNav(current);
  }

  const reports = store.listReports();
  const reportedIdx = new Set(reports.map((r) => r.checkpointIndex));

  if (exited || nav.status === 'COMPLETE') {
    return (
      <div className="mx-auto w-full max-w-xl px-4 py-6 text-center text-inkCharcoal" data-testid="demo-end">
        <Badge status="info">{DEMO_LABEL}</Badge>
        <div className="mt-4 flex justify-center">
          <GhostCheckpoint variant="stale" label="A friendly ghost" />
        </div>
        <h1 className="mt-2 text-3xl font-extrabold">{nav.status === 'COMPLETE' ? 'You finished the demo!' : 'Leaving the demo'}</h1>
        <p className="mt-2 text-lg">
          Nothing from this demo was saved or sent. Ready to make or follow a real route?
        </p>
        <div className="mt-6 flex flex-col items-stretch gap-3 sm:flex-row sm:justify-center">
          <Button size="lg" onClick={onStartRealRoute}>
            {START_REAL_ROUTE_LABEL}
          </Button>
          {exited && nav.status !== 'COMPLETE' ? (
            <Button size="lg" variant="secondary" onClick={() => setExited(false)}>
              Back to the demo
            </Button>
          ) : null}
        </div>
      </div>
    );
  }

  const actions = availableActions(nav);
  const index = visibleCheckpointIndex(nav) ?? nav.currentCheckpointIndex;
  const checkpoint = DEMO_CHECKPOINTS[index];
  const answer = store.getAnswer(DEMO_QUESTION.id);
  const question: ClarificationQuestion =
    answer === undefined ? DEMO_QUESTION : { ...DEMO_QUESTION, status: 'RESOLVED', answer };
  const needsAnswer = index === DEMO_QUESTION_CHECKPOINT && answer === undefined;

  const statuses: MapCheckpointStatus[] = [];
  for (let i = 0; i <= index; i += 1) {
    if (reportedIdx.has(i)) statuses.push('reported');
    else if (i < index) statuses.push('confirmed');
    else if (nav.status === 'UNCERTAIN') statuses.push('uncertain');
    else if (nav.status === 'CHECKPOINT_CONFIRMED') statuses.push('confirmed');
    else statuses.push('current');
  }

  function closeReport() {
    setReportOpen(false);
    setReportType(null);
    setReportNote('');
    setReportTypeError(false);
    setReportDone(false);
  }

  function submitReport() {
    if (!reportType) {
      setReportTypeError(true);
      return;
    }
    store.addReport({ checkpointIndex: index, type: reportType, note: reportNote });
    setReportDone(true);
    rerender();
  }

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-6 text-inkCharcoal" data-testid="demo-journey">
      <div className="flex flex-wrap items-center gap-3">
        <Badge status="info">{DEMO_LABEL}</Badge>
        <Button variant="ghost" className="min-h-[44px]" onClick={() => setExited(true)}>
          Exit demo
        </Button>
      </div>
      <h1 className="mt-2 text-2xl font-bold">{DEMO_ROUTE_NAME}</h1>
      <p className="mt-1 text-base">
        This is a made-up route to practise with. Nothing here is saved or sent.
      </p>
      <p className="mt-2 text-base font-semibold" data-testid="demo-progress">
        {confirmedCount(nav)} of {total} checkpoints confirmed
      </p>

      {nav.status === 'IDLE' ? (
        <Card className="mt-4" data-testid="demo-start-panel">
          <h2 className="font-display text-2xl font-bold">Ready to start?</h2>
          <p className="mt-2 text-lg">Press Start. You will see one checkpoint at a time.</p>
          <Button className="mt-4" size="lg" fullWidth onClick={() => run(['START'])}>
            Start
          </Button>
        </Card>
      ) : checkpoint ? (
        <>
          <Card className="mt-4" data-testid="demo-checkpoint-card">
            <p className="font-display text-base font-semibold">
              Checkpoint {index + 1} of {total}
            </p>
            <p className="mt-2 whitespace-pre-wrap break-words text-xl font-semibold leading-snug" data-testid="demo-instruction">
              {checkpoint.instruction}
            </p>
            <ul className="mt-4 flex flex-col gap-3" aria-label="Landmarks to look for">
              {checkpoint.landmarkCues.map((cue) => (
                <li key={cue.id} className="flex items-center gap-3 text-lg">
                  <IllustratedLandmark text={cue.description} size={44} decorative className="shrink-0" />
                  <span className="break-words">{cue.description}</span>
                </li>
              ))}
            </ul>
            {reportedIdx.has(index) ? (
              <div className="mt-4">
                <GhostCheckpoint variant="reported" label="You reported this step" />
                <p className="mt-1 text-base font-semibold" data-testid="demo-report-badge">
                  {DEMO_NOT_SENT_MESSAGE}
                </p>
              </div>
            ) : null}
          </Card>

          {nav.status === 'ACTIVE' && index === DEMO_QUESTION_CHECKPOINT ? (
            <div className="mt-4" data-testid="demo-clarification">
              <ClarificationQuestionCard
                question={question}
                onResolve={(id, text) => {
                  store.setAnswer(id, text.trim());
                  rerender();
                  return { ok: true };
                }}
              />
            </div>
          ) : null}

          {nav.status === 'ACTIVE' ? (
            <div className="mt-4 flex flex-col gap-3">
              <Button size="lg" fullWidth onClick={() => run(['CONFIRM', 'ADVANCE'])} disabled={!actions.includes('CONFIRM') || needsAnswer}>
                I&apos;m here
              </Button>
              {needsAnswer ? <p className="text-base font-semibold">Answer the question above to continue.</p> : null}
              <Button size="lg" variant="secondary" fullWidth onClick={() => run(['REPORT_UNCERTAIN'])}>
                I can&apos;t find it
              </Button>
            </div>
          ) : null}

          {nav.status === 'UNCERTAIN' ? (
            <div className="mt-4">
              <RecoveryView
                checkpoint={checkpoint}
                onConfirm={() => run(['CONFIRM', 'ADVANCE'])}
                onBack={() => run(['BACK'])}
              />
            </div>
          ) : null}

          {nav.status === 'CHECKPOINT_CONFIRMED' ? (
            <div className="mt-4">
              <p className="mb-2 text-lg font-semibold">Arrival confirmed.</p>
              <Button size="lg" fullWidth onClick={() => run(['ADVANCE'])}>
                Continue
              </Button>
            </div>
          ) : null}

          <div className="mt-4">
            <Button variant="secondary" className="min-h-[44px]" onClick={() => setReportOpen(true)}>
              Report a problem
            </Button>
          </div>

          <div className="mt-6">
            <AdventureMap
              routeId={DEMO_ROUTE_ID}
              checkpoints={DEMO_CHECKPOINTS}
              statuses={statuses}
              currentIndex={index}
              routeName={DEMO_ROUTE_NAME}
              hideFuture
            />
          </div>

          <Dialog
            open={reportOpen}
            onClose={closeReport}
            title="Report a problem"
            description="Demo only. Your report stays in this tab and is never sent."
            footer={
              reportDone ? (
                <Button onClick={closeReport}>Done</Button>
              ) : (
                <>
                  <Button variant="secondary" onClick={closeReport}>
                    Cancel
                  </Button>
                  <Button onClick={submitReport}>Save demo report</Button>
                </>
              )
            }
          >
            {reportDone ? (
              <p role="status" data-testid="demo-report-status" className="text-lg font-semibold">
                {DEMO_NOT_SENT_MESSAGE}
              </p>
            ) : (
              <div className="flex flex-col gap-4">
                <fieldset>
                  <legend className="font-display text-base font-semibold">What is wrong?</legend>
                  <div className="mt-2 flex flex-col gap-2">
                    {REPORT_OPTIONS.map((opt) => (
                      <label
                        key={opt.type}
                        className="flex min-h-touch cursor-pointer items-center gap-3 rounded-md border-2 border-inkCharcoal bg-paper px-3 py-2 text-lg"
                      >
                        <input
                          type="radio"
                          name="demo-report-type"
                          value={opt.type}
                          checked={reportType === opt.type}
                          onChange={() => {
                            setReportType(opt.type);
                            setReportTypeError(false);
                          }}
                          className="h-5 w-5"
                        />
                        {opt.label}
                      </label>
                    ))}
                  </div>
                  {reportTypeError ? (
                    <p role="alert" className="mt-2 text-sm font-semibold text-coral-ink">
                      <span aria-hidden="true">⚠ </span>
                      Choose a report type.
                    </p>
                  ) : null}
                </fieldset>
                <Textarea
                  label="Note (optional)"
                  value={reportNote}
                  onChange={(e) => setReportNote(e.target.value)}
                  maxLength={500}
                />
              </div>
            )}
          </Dialog>
        </>
      ) : null}
    </div>
  );
}
