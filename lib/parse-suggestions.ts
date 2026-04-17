import { SuggestionsPayloadSchema } from "./types";

function extractJsonObject(text: string): string | null {
  const t = text.trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence?.[1]) return fence[1].trim();
  const start = t.indexOf("{");
  const end = t.lastIndexOf("}");
  if (start >= 0 && end > start) return t.slice(start, end + 1);
  return null;
}

export function parseSuggestionsPayload(raw: string) {
  const jsonStr = extractJsonObject(raw);
  if (!jsonStr) return { ok: false as const, error: "No JSON object found" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonStr);
  } catch {
    return { ok: false as const, error: "Invalid JSON" };
  }
  // Some model outputs return a JSON-encoded string instead of an object.
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return { ok: false as const, error: "Nested JSON string is invalid" };
    }
  }
  const r = SuggestionsPayloadSchema.safeParse(parsed);
  if (!r.success) {
    return { ok: false as const, error: r.error.issues.map((i) => i.message).join("; ") };
  }
  return { ok: true as const, data: r.data };
}
