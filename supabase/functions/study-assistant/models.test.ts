import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { buildModelChain } from "./models.ts";
import { OPENAI_DEFAULT_MODEL } from "../_shared/ai-label.ts";

const labels = (c: { provider: string; model: string }[]) => c.map((e) => `${e.provider}:${e.model}`);

Deno.test("no setting: the current OpenAI default first, then the Lovable fallbacks", () => {
  assertEquals(labels(buildModelChain(undefined)), [
    `openai:${OPENAI_DEFAULT_MODEL}`, "lovable:google/gemini-3-flash-preview", "lovable:google/gemini-2.5-flash",
  ]);
});

Deno.test("a configured model goes first, and the default is still tried after it (a removed model cannot take the tutor down)", () => {
  assertEquals(labels(buildModelChain("gpt-5-mini")).slice(0, 2), ["openai:gpt-5-mini", `openai:${OPENAI_DEFAULT_MODEL}`]);
});

Deno.test("a malformed or duplicate setting is ignored", () => {
  assertEquals(buildModelChain("bad model; drop table").length, 3);
  assertEquals(buildModelChain(42).length, 3);
  assertEquals(buildModelChain(OPENAI_DEFAULT_MODEL).length, 3);
});
