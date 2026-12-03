// Pure helpers for the author dashboard (Requirements 13.4, 14.1 to 14.4). No I/O.
import { MAX_JUSTIFICATION_LENGTH, MIN_JUSTIFICATION_LENGTH } from '@ghostroute/core';
import type { Report, ReportType } from '@ghostroute/core';

export const REPORT_TYPE_LABELS: Record<ReportType, string> = {
  MISSING_LANDMARK: 'Missing landmark',
  CHANGED_LANDMARK: 'Changed landmark',
  BLOCKED_PATH: 'Blocked path',
};

export interface ReportGroup {
  checkpointIndex: number;
  reports: Report[];
}

/** Reports grouped by checkpoint (ascending), most reported first, then newest first, inside a group. */
export function groupReportsByCheckpoint(reports: readonly Report[]): ReportGroup[] {
  const byIndex = new Map<number, Report[]>();
  for (const r of reports) {
    const list = byIndex.get(r.checkpointIndex);
    if (list) list.push(r);
    else byIndex.set(r.checkpointIndex, [r]);
  }
  return [...byIndex.entries()]
    .sort(([a], [b]) => a - b)
    .map(([checkpointIndex, list]) => ({
      checkpointIndex,
      reports: [...list].sort(
        (x, y) => y.occurrenceCount - x.occurrenceCount || (x.createdAt < y.createdAt ? 1 : x.createdAt > y.createdAt ? -1 : 0),
      ),
    }));
}

export const isOpen = (r: Report): boolean => r.status === 'OPEN';

/** Message when the justification cannot be sent, or null when it is valid. Counts the trimmed text. */
export function justificationError(text: string): string | null {
  const length = text.trim().length;
  if (length < MIN_JUSTIFICATION_LENGTH) {
    return `Write at least ${MIN_JUSTIFICATION_LENGTH} characters to explain why you are dismissing this report.`;
  }
  if (length > MAX_JUSTIFICATION_LENGTH) {
    return `Keep it to ${MAX_JUSTIFICATION_LENGTH} characters or fewer (now ${length}).`;
  }
  return null;
}

export const FORBIDDEN_MESSAGE =
  'The author key saved on this device is not accepted for this route. The route may have been revoked.';
export const OFFLINE_MESSAGE =
  'You are offline. Reports and publishing need a connection, so nothing is shown here until you are back online.';
export const CONFLICT_MESSAGE = 'Someone published a newer version — reload';
