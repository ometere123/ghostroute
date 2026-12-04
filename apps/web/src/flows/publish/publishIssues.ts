// Turns the server's 422 field messages into honest, actionable text. The API keeps one VALIDATION_ERROR
// envelope and puts the specific code at the start of the field message ("STALE_ROUTED_PATH: ...").
// Users never see that prefix. Pure, no I/O.
export const STALE_ROUTED_PATH_TEXT = 'The route path is out of date — recalculate it or remove it.';
export const UNRESOLVED_QUESTIONS_TEXT = 'Answer the open questions about these landmarks';

export interface IssueField {
  field: string;
  message: string;
}

const PREFIX = /^\s*([A-Z][A-Z_]{2,}):\s*/;

function checkpointNumber(field: string): number | null {
  const m = /^checkpoints\.(\d+)$/.exec(field);
  return m ? Number(m[1]) + 1 : null;
}

function clean(message: string): string {
  const m = PREFIX.exec(message);
  if (!m) return message;
  const code = m[1];
  if (code === 'STALE_ROUTED_PATH') return STALE_ROUTED_PATH_TEXT;
  if (code === 'UNRESOLVED_QUESTIONS') return `${UNRESOLVED_QUESTIONS_TEXT}.`;
  return message; // gate categories (MISSING_INSTRUCTIONS: ...) keep their existing wording
}

/** Humanize field errors. All UNRESOLVED_QUESTIONS fields collapse into one line naming the checkpoints. */
export function humanizePublishFields(fields: readonly IssueField[]): string[] {
  const out: string[] = [];
  const unresolved: (number | null)[] = [];
  let sawUnresolved = false;
  for (const f of fields) {
    if (/^\s*UNRESOLVED_QUESTIONS:/.test(f.message)) {
      sawUnresolved = true;
      unresolved.push(checkpointNumber(f.field));
      continue;
    }
    const text = clean(f.message);
    if (!out.includes(text)) out.push(text);
  }
  if (sawUnresolved) {
    const nums = [...new Set(unresolved.filter((n): n is number => n !== null))].sort((a, b) => a - b);
    out.unshift(
      nums.length > 0
        ? `${UNRESOLVED_QUESTIONS_TEXT}: ${nums.map((n) => `checkpoint ${n}`).join(', ')}.`
        : `${UNRESOLVED_QUESTIONS_TEXT}.`,
    );
  }
  return out;
}

/** Humanize already-stored message strings (for example queued publication issues). Idempotent. */
export function humanizePublishMessages(messages: readonly string[]): string[] {
  const out: string[] = [];
  for (const m of messages) {
    const text = clean(m);
    if (!out.includes(text)) out.push(text);
  }
  return out;
}

export function isStaleRoutedPathText(text: string): boolean {
  return text === STALE_ROUTED_PATH_TEXT;
}
