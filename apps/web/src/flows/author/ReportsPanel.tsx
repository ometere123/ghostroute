// Traveler reports for one route, grouped by checkpoint (Requirements 13.4, 14.1). Open reports can be
// resolved, or dismissed with a written justification (3 to 500 characters, checked inline).
// Report notes come from travelers, so they are rendered as plain text only.
import { MAX_JUSTIFICATION_LENGTH } from '@ghostroute/core';
import type { Report } from '@ghostroute/core';
import { useState } from 'react';
import { GhostCheckpoint } from '../../components/illustrated/GhostCheckpoint';
import { Badge, Button, Dialog, Textarea } from '../../components/ui';
import { groupReportsByCheckpoint, isOpen, justificationError, REPORT_TYPE_LABELS } from './authorModel';

export const NO_OPEN_REPORTS = 'No open reports. Travelers have not flagged anything on this version.';

export interface ReportsPanelProps {
  reports: readonly Report[];
  /** Resolves with an error message, or null on success. Never throws. */
  onResolve(report: Report): Promise<string | null>;
  /** Resolves with an error message, or null on success. Never throws. */
  onDismiss(report: Report, justification: string): Promise<string | null>;
}

function ReportCard({
  report,
  actions,
}: {
  report: Report;
  actions?: { onResolve(): void; onDismiss(): void; busy: boolean };
}) {
  const label = REPORT_TYPE_LABELS[report.type];
  return (
    <li data-testid="report" data-report-id={report.id} className="rounded-lg border-2 border-inkCharcoal bg-paper p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-display text-lg font-bold">{label}</span>
        <span data-testid="report-count" className="text-base">
          Reported {report.occurrenceCount} {report.occurrenceCount === 1 ? 'time' : 'times'}
        </span>
        {report.authorNotifiedAt ? (
          <Badge status="current" data-testid="report-notified">
            Notified
          </Badge>
        ) : (
          <span data-testid="report-notified" className="text-sm text-inkCharcoal-muted">
            Not notified
          </span>
        )}
        <span className="text-sm text-inkCharcoal-muted">Version {report.routeVersion}</span>
      </div>
      {report.note ? <p className="mt-2 text-base">“{report.note}”</p> : null}
      {!isOpen(report) ? (
        <p className="mt-2 text-sm font-semibold" data-testid="report-status">
          {report.status === 'DISMISSED'
            ? 'Dismissed'
            : report.status === 'RESOLVED'
              ? 'Resolved'
              : 'Replaced by a newer version'}
          {report.justification ? <span className="font-normal">: {report.justification}</span> : null}
        </p>
      ) : null}
      {actions ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button
            variant="secondary"
            disabled={actions.busy}
            aria-label={`Resolve ${label} report`}
            onClick={actions.onResolve}
          >
            Resolve
          </Button>
          <Button variant="secondary" disabled={actions.busy} aria-label={`Dismiss ${label} report`} onClick={actions.onDismiss}>
            Dismiss
          </Button>
        </div>
      ) : null}
    </li>
  );
}

function Groups({
  reports,
  actionsFor,
}: {
  reports: readonly Report[];
  actionsFor?: (r: Report) => { onResolve(): void; onDismiss(): void; busy: boolean };
}) {
  return (
    <ul className="m-0 flex list-none flex-col gap-4 p-0">
      {groupReportsByCheckpoint(reports).map((group) => (
        <li key={group.checkpointIndex} data-testid="report-group" data-checkpoint-index={group.checkpointIndex}>
          <div className="mb-2 flex items-center gap-2">
            <GhostCheckpoint variant="reported" label="Reported" showLabel={false} size={36} />
            <h4 className="font-display text-xl font-bold">Checkpoint {group.checkpointIndex + 1}</h4>
          </div>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {group.reports.map((r) => (
              <ReportCard key={r.id} report={r} {...(actionsFor ? { actions: actionsFor(r) } : {})} />
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}

export function ReportsPanel({ reports, onResolve, onDismiss }: ReportsPanelProps) {
  const open = reports.filter(isOpen);
  const closed = reports.filter((r) => !isOpen(r));
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [target, setTarget] = useState<Report | null>(null);
  const [justification, setJustification] = useState('');
  const [touched, setTouched] = useState(false);

  const fieldError = touched ? justificationError(justification) : null;

  const closeDialog = () => {
    setTarget(null);
    setJustification('');
    setTouched(false);
  };

  const resolve = async (report: Report) => {
    setBusyId(report.id);
    setError(null);
    const message = await onResolve(report);
    setBusyId(null);
    if (message) setError(message);
  };

  const submitDismiss = async () => {
    if (!target) return;
    setTouched(true);
    if (justificationError(justification) !== null) return;
    setBusyId(target.id);
    setError(null);
    const message = await onDismiss(target, justification.trim());
    setBusyId(null);
    if (message) setError(message);
    closeDialog();
  };

  return (
    <section aria-labelledby="reports-heading" data-testid="reports-panel">
      <h2 id="reports-heading" className="mb-3 font-display text-2xl font-bold">
        Reports from travelers
      </h2>
      {error ? (
        <p role="alert" className="mb-3 font-semibold text-coral-ink">
          {error}
        </p>
      ) : null}
      {open.length === 0 ? (
        <p data-testid="no-open-reports" className="text-lg">
          {NO_OPEN_REPORTS}
        </p>
      ) : (
        <Groups
          reports={open}
          actionsFor={(r) => ({
            busy: busyId === r.id,
            onResolve: () => void resolve(r),
            onDismiss: () => {
              setTarget(r);
              setJustification('');
              setTouched(false);
            },
          })}
        />
      )}
      {closed.length > 0 ? (
        <details className="mt-5" data-testid="closed-reports">
          <summary className="min-h-touch cursor-pointer py-2 font-display text-lg font-semibold">
            Closed reports ({closed.length})
          </summary>
          <Groups reports={closed} />
        </details>
      ) : null}

      <Dialog
        open={target !== null}
        onClose={closeDialog}
        title="Dismiss this report?"
        description="Say why. Your reason is kept with the report."
        footer={
          <>
            <Button variant="secondary" onClick={closeDialog}>
              Cancel
            </Button>
            <Button variant="danger" loading={busyId !== null && busyId === target?.id} onClick={() => void submitDismiss()}>
              Dismiss report
            </Button>
          </>
        }
      >
        <Textarea
          label="Why are you dismissing it?"
          description="Required, 3 to 500 characters."
          value={justification}
          maxLength={MAX_JUSTIFICATION_LENGTH}
          showCounter
          onChange={(e) => {
            setJustification(e.target.value);
            setTouched(true);
          }}
          error={fieldError}
        />
      </Dialog>
    </section>
  );
}
