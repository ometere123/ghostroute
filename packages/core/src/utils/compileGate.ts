import { MAX_DIRECTION_TEXT_LENGTH, MIN_DIRECTION_TEXT_LENGTH } from "../schemas/index";

/**
 * Compile action gating (Requirement 1.3).
 *
 * Returns true when the compile action should be enabled. The text is NOT
 * trimmed: the length is measured exactly as submitted, matching
 * `CompileRequestSchema` (`z.string().min(10).max(10000)`, which does not trim),
 * so the UI gate never disagrees with server-side validation.
 */
export function canCompile(text: string): boolean {
  return text.length >= MIN_DIRECTION_TEXT_LENGTH && text.length <= MAX_DIRECTION_TEXT_LENGTH;
}
