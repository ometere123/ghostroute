/**
 * Minimal logger that redacts capability tokens before anything is written.
 * Tokens are 43-char base64url strings (32 random bytes).
 */
export const REDACTED = "[REDACTED]";

const TOKEN_LIKE = /(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/g;
const TOKEN_PARAM = /([?&;](?:[^=&#\s]*token[^=&#\s]*)=)[^&#\s]*/gi;
const BEARER = /(Bearer\s+)\S+/gi;

/** Replace token values in any string (URLs, messages, headers). */
export function redactString(input: string): string {
  return input.replace(TOKEN_PARAM, `$1${REDACTED}`).replace(BEARER, `$1${REDACTED}`).replace(TOKEN_LIKE, REDACTED);
}

export interface Logger {
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

export function createLogger(
  sink: (level: "info" | "warn" | "error", line: string) => void = (level, line) => {
    (level === "info" ? console.log : level === "warn" ? console.warn : console.error)(line);
  },
): Logger {
  const emit = (level: "info" | "warn" | "error") => (message: string) => sink(level, redactString(message));
  return { info: emit("info"), warn: emit("warn"), error: emit("error") };
}

/** Short, payload-free description of a value for mismatch logs. */
export function summarizeValue(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return `array(length=${value.length})`;
  if (typeof value === "object") {
    const keys = Object.keys(value as object).slice(0, 20);
    return `object(keys=${keys.join(",")})`;
  }
  return typeof value;
}
