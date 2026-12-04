// In-memory sandbox for the Demo_Journey (geo-discovery Requirement 10, Property 50).
// A plain object: no IndexedDB connection, no network. It deliberately imports nothing from
// idb/routes.ts, journeys.ts or pendingReports.ts, so demo actions can never reach the real stores.
// State vanishes on reload or when the store is reset.

export type DemoReportType = 'MISSING_LANDMARK' | 'CHANGED_LANDMARK' | 'BLOCKED_PATH';

export interface DemoReport {
  checkpointIndex: number;
  type: DemoReportType;
  note: string;
}

export interface DemoStore {
  /** Clarification answers by question id. */
  getAnswer(questionId: string): string | undefined;
  setAnswer(questionId: string, answer: string): void;
  addReport(report: DemoReport): void;
  listReports(): readonly DemoReport[];
  reset(): void;
}

export function createDemoStore(): DemoStore {
  let answers = new Map<string, string>();
  let reports: DemoReport[] = [];
  return {
    getAnswer: (id) => answers.get(id),
    setAnswer: (id, answer) => {
      answers.set(id, answer);
    },
    addReport: (report) => {
      reports = [...reports, report];
    },
    listReports: () => reports,
    reset: () => {
      answers = new Map();
      reports = [];
    },
  };
}
