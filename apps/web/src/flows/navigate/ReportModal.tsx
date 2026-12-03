// Report modal (Requirements 12.1-12.3). Opened from the journey screen with one tap.
//
// Submit always writes the report to IndexedDB (`pendingReports`) first. Only then, if the device is online
// and a recipient token is available (this session's, or the one stored on the device), it tries the API with
// the same Idempotency-Key. If that fails the report stays queued; the sync manager (idb/syncManager.ts)
// sends it later with the device-stored token.
import { MAX_NOTE_LENGTH, type CreateReportRequest, type ReportType } from '@ghostroute/core';
import { useState } from 'react';
import { createReport as apiCreateReport } from '../../api/client';
import { Button, Dialog, Textarea } from '../../components/ui';
import { isStorageError } from '../../idb/db';
import { enqueueReport, markReportSynced } from '../../idb/pendingReports';
import { refreshSyncCounts } from '../../idb/syncManager';

export const REPORT_TYPE_OPTIONS: ReadonlyArray<{ type: ReportType; label: string }> = [
  { type: 'MISSING_LANDMARK', label: 'Missing Landmark' },
  { type: 'CHANGED_LANDMARK', label: 'Changed Landmark' },
  { type: 'BLOCKED_PATH', label: 'Blocked Path' },
];

export const REPORT_QUEUED_MESSAGE = "Saved — will send when you're back online";
export const REPORT_SENT_MESSAGE = 'Sent';

export type ReportOutcome = 'sent' | 'queued';

export interface SubmitReportParams {
  routeId: string;
  routeVersion: number;
  checkpointIndex: number;
  type: ReportType;
  note?: string | undefined;
  /** Recipient token: from this session's share link, or the credential stored on the device. */
  token?: string | undefined;
  online: boolean;
  /** Injectable for tests that run against a local server. Defaults to the API client. */
  send?: typeof apiCreateReport;
}

/**
 * Queue first, then try to send. Throws StorageError if the queue write fails (nothing was saved).
 * Returns 'sent' only when the API accepted the report.
 */
export async function submitReport(params: SubmitReportParams): Promise<ReportOutcome> {
  const record = await enqueueReport({
    routeId: params.routeId,
    routeVersion: params.routeVersion,
    checkpointIndex: params.checkpointIndex,
    type: params.type,
    note: params.note,
  });
  void refreshSyncCounts();
  if (!params.online || !params.token) return 'queued';
  const note = record.report.note;
  const body: CreateReportRequest = {
    routeVersion: params.routeVersion,
    checkpointIndex: params.checkpointIndex,
    type: params.type,
    ...(note ? { note } : {}),
  };
  try {
    await (params.send ?? apiCreateReport)(params.routeId, params.token, body, record.idempotencyKey);
  } catch {
    return 'queued';
  }
  try {
    await markReportSynced(record.id);
  } catch {
    /* the API has it; a stale queue entry is deduplicated by the idempotency key on resend */
  }
  void refreshSyncCounts();
  return 'sent';
}

export interface ReportModalProps {
  open: boolean;
  onClose: () => void;
  routeId: string;
  routeVersion: number;
  checkpointIndex: number;
  recipientToken?: string | undefined;
  online: boolean;
  /** Called after the report is saved (queued or sent), so the checkpoint can render as a ghost. */
  onReported: (checkpointIndex: number, outcome: ReportOutcome) => void;
}

export function ReportModal({
  open,
  onClose,
  routeId,
  routeVersion,
  checkpointIndex,
  recipientToken,
  online,
  onReported,
}: ReportModalProps) {
  const [type, setType] = useState<ReportType | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [typeError, setTypeError] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<ReportOutcome | null>(null);

  const close = () => {
    setType(null);
    setNote('');
    setTypeError(false);
    setSaveError(null);
    setOutcome(null);
    onClose();
  };

  const onSubmit = async (): Promise<void> => {
    if (busy) return;
    if (!type) {
      setTypeError(true);
      return;
    }
    setBusy(true);
    setSaveError(null);
    try {
      const result = await submitReport({
        routeId,
        routeVersion,
        checkpointIndex,
        type,
        note,
        token: recipientToken,
        online,
      });
      setOutcome(result);
      onReported(checkpointIndex, result);
    } catch (e) {
      setSaveError(
        isStorageError(e) && e.kind === 'quota'
          ? 'Your device is out of storage space, so the report was not saved. Free some space and try again.'
          : 'The report could not be saved on this device. Please try again.',
      );
    } finally {
      setBusy(false);
    }
  };

  const done = outcome !== null;

  return (
    <Dialog
      open={open}
      onClose={close}
      title="Report a problem"
      description="Tell the author what is wrong at this step so they can fix the route."
      footer={
        done ? (
          <Button onClick={close}>Done</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={close}>
              Cancel
            </Button>
            <Button onClick={() => void onSubmit()} loading={busy}>
              Send report
            </Button>
          </>
        )
      }
    >
      {done ? (
        <p role="status" data-testid="report-status" className="text-lg font-semibold text-inkCharcoal">
          {outcome === 'sent' ? REPORT_SENT_MESSAGE : REPORT_QUEUED_MESSAGE}
        </p>
      ) : (
        <div className="flex flex-col gap-4">
          <fieldset>
            <legend className="font-display text-base font-semibold">What is wrong?</legend>
            <div className="mt-2 flex flex-col gap-2">
              {REPORT_TYPE_OPTIONS.map((opt) => (
                <label
                  key={opt.type}
                  className="flex min-h-touch cursor-pointer items-center gap-3 rounded-md border-2 border-inkCharcoal bg-paper px-3 py-2 text-lg"
                >
                  <input
                    type="radio"
                    name="report-type"
                    value={opt.type}
                    checked={type === opt.type}
                    onChange={() => {
                      setType(opt.type);
                      setTypeError(false);
                    }}
                    className="h-5 w-5"
                  />
                  {opt.label}
                </label>
              ))}
            </div>
            {typeError ? (
              <p role="alert" className="mt-2 text-sm font-semibold text-coral-ink">
                <span aria-hidden="true">⚠ </span>
                Choose a report type.
              </p>
            ) : null}
          </fieldset>
          <Textarea
            label="Note (optional)"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={MAX_NOTE_LENGTH}
            showCounter
          />
          {!online ? (
            <p data-testid="report-offline-note" className="text-base font-semibold text-inkCharcoal">
              You are offline. Your report will be saved on this device and sent when you reconnect.
            </p>
          ) : null}
          {saveError ? (
            <p role="alert" className="text-base font-semibold text-coral-ink">
              <span aria-hidden="true">⚠ </span>
              {saveError}
            </p>
          ) : null}
        </div>
      )}
    </Dialog>
  );
}
