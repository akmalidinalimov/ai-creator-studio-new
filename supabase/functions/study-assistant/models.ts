// The lesson tutor's model chain (pure: unit-tested in models.test.ts).
import { OPENAI_DEFAULT_MODEL } from "../_shared/ai-label.ts";

// Primary: OpenAI via the direct API (OpenAI_AIStudentSupport secret). The model is platform_settings
// .ai_assistant.openai_model when set, else OPENAI_DEFAULT_MODEL — and the default is ALWAYS tried after a
// configured model, so a model OpenAI removes can no longer take the tutor down (gpt-5-mini was shut down
// 2026-12-11 and every question failed for 13 days). Fallbacks: Lovable gateway models (LOVABLE_API_KEY).
export type ModelEntry = { provider: "openai" | "lovable"; model: string };
const LOVABLE_CHAIN: ModelEntry[] = [
  { provider: "lovable", model: "google/gemini-3-flash-preview" },
  { provider: "lovable", model: "google/gemini-2.5-flash" },
];
const MODEL_RE = /^[A-Za-z0-9._:-]{1,80}$/;

export function buildModelChain(configured: unknown): ModelEntry[] {
  const chain: ModelEntry[] = [];
  if (typeof configured === "string" && MODEL_RE.test(configured.trim()) && configured.trim() !== OPENAI_DEFAULT_MODEL) {
    chain.push({ provider: "openai", model: configured.trim() });
  }
  chain.push({ provider: "openai", model: OPENAI_DEFAULT_MODEL }, ...LOVABLE_CHAIN);
  return chain;
}
