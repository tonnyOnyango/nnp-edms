// AI chat-completions endpoint for Edge Functions.
//
// Default (Lovable Cloud): the Lovable AI gateway with LOVABLE_API_KEY.
// Self-hosted: set AI_API_KEY and, optionally, AI_GATEWAY_URL and AI_MODEL to
// any OpenAI-compatible chat-completions endpoint. For Google Gemini:
//   AI_GATEWAY_URL=https://generativelanguage.googleapis.com/v1beta/openai/chat/completions
//   AI_MODEL=gemini-2.5-flash
// When AI_MODEL is unset, each function keeps the model it asks for today.

const LOVABLE_AI_URL = "https://ai.gateway.lovable.dev/v1/chat/completions";
const customKey = Deno.env.get("AI_API_KEY") ?? "";

export const AI_MODE: "custom" | "lovable" = customKey ? "custom" : "lovable";

export const AI_URL = AI_MODE === "custom"
  ? (Deno.env.get("AI_GATEWAY_URL") || "https://api.openai.com/v1/chat/completions")
  : LOVABLE_AI_URL;

/** The API key in use; empty when AI is not configured. */
export const AI_KEY = AI_MODE === "custom" ? customKey : (Deno.env.get("LOVABLE_API_KEY") ?? "");

export function aiHeaders(): Record<string, string> {
  return AI_MODE === "custom"
    ? { Authorization: `Bearer ${AI_KEY}` }
    : { "Lovable-API-Key": AI_KEY };
}

export function aiModel(defaultModel: string): string {
  return AI_MODE === "custom" ? (Deno.env.get("AI_MODEL") || defaultModel) : defaultModel;
}
