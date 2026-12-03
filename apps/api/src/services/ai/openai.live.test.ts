// LIVE TEST: calls the real OpenAI API and spends a few cents at most.
// Skipped unless RUN_LIVE_OPENAI=1 AND OPENAI_API_KEY is present in the environment.
// It never prints the key.
import { loadAiConfig } from "./config";
import { describe, expect, it } from "vitest";
import { makeLedger } from "./aiTestkit";
import { compileWithAi } from "./openaiCompiler";

const live = process.env["RUN_LIVE_OPENAI"] === "1" && Boolean(process.env["OPENAI_API_KEY"]);

describe.skipIf(!live)("LIVE OpenAI compile", () => {
  it("compiles a short Nigerian Pidgin direction into a grounded draft", async () => {
    const text = "Una go start for the blue gate, turn left for Mama Ngozi shop, then waka reach the mango tree. Na there you go see white church.";
    const config = loadAiConfig({ ...process.env, AI_MAX_OUTPUT_TOKENS: "1200", AI_TIMEOUT_MS: "60000" });
    const { db, ledger } = makeLedger(config);
    const r = await compileWithAi({ text, config, ledger, now: new Date() });

    expect(r.draft.checkpoints.length).toBeGreaterThanOrEqual(1);
    for (const c of r.draft.checkpoints) {
      expect(text).toContain(c.instruction);
      expect("anchor" in c).toBe(false);
      for (const cue of c.landmarkCues) expect(text).toContain(cue.description);
    }
    expect(r.draft.clarificationQuestions.every((q) => q.status === "UNRESOLVED")).toBe(true);

    const row = db.prepare(`SELECT status, input_tokens AS i, output_tokens AS o, actual_usd AS usd FROM ai_usage`).get() as {
      status: string;
      i: number;
      o: number;
      usd: number;
    };
    expect(row.status).toBe("SETTLED");
    console.log(
      `LIVE OpenAI: model=${r.model} checkpoints=${r.draft.checkpoints.length} landmarks=${r.draft.landmarks.length} ` +
        `questions=${r.draft.clarificationQuestions.length} dropped=${r.dropped} tokens_in=${row.i} tokens_out=${row.o} usd~${row.usd}`,
    );
  }, 90_000);
});
