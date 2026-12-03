export const DEFAULT_BODY_LIMIT_BYTES = 256 * 1024;

export type BodyResult =
  | { ok: true; body: unknown }
  | { ok: false; status: 413 | 422; message: string };

/**
 * Same behavior as `express.json({ limit: "256kb" })`: only `application/json` bodies are parsed
 * (anything else leaves `{}`), top-level values must be an object or array, an empty body is `{}`,
 * bodies over the limit are 413, and invalid JSON is 422.
 */
export async function readJsonBody(request: Request, limitBytes: number): Promise<BodyResult> {
  const type = request.headers.get("content-type") ?? "";
  if (!/^application\/json\s*(;|$)/i.test(type) || request.body === null) return { ok: true, body: {} };

  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > limitBytes) return tooLarge();

  // Count bytes while streaming so a missing or false Content-Length cannot bypass the cap.
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limitBytes) {
      await reader.cancel();
      return tooLarge();
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    bytes.set(c, offset);
    offset += c.byteLength;
  }
  const text = new TextDecoder().decode(bytes);
  if (text.trim() === "") return { ok: true, body: {} };
  const first = text.trimStart()[0];
  if (first !== "{" && first !== "[") return notJson();
  try {
    return { ok: true, body: JSON.parse(text) as unknown };
  } catch {
    return notJson();
  }
}

function tooLarge(): BodyResult {
  return { ok: false, status: 413, message: "Request body is too large." };
}

function notJson(): BodyResult {
  return { ok: false, status: 422, message: "Request body is not valid JSON." };
}
