import { z } from "zod";
import type { HandlerResult } from "./http";

export const HealthResponseSchema = z.object({ status: z.literal("ok") });

export function handleHealth(): HandlerResult {
  return { status: 200, body: HealthResponseSchema.parse({ status: "ok" }) };
}
