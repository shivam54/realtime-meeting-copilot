import { takeTranscriptWindow } from "./context-window";
import type { ChatMessage } from "./types";

export type AppSettings = {
  groqApiKey: string;
  liveSuggestionPrompt: string;
  detailedAnswerPrompt: string;
  chatPrompt: string;
  liveContextChars: number;
  detailContextChars: number;
  chatContextChars: number;
  suggestionTemperature: number;
  chatTemperature: number;
  /** Caps suggestion JSON size; lower = faster completion, still 3 cards. */
  maxSuggestionTokens: number;
  maxChatReplyTokens: number;
};

export const STORAGE_KEY = "twinmind-settings-v1";

export const DEFAULT_LIVE_SUGGESTION_PROMPT = `You are TwinMind, a live meeting copilot. Your job is to help the user in the room right now-not to lecture.

You will receive two blocks: PRIORITY (most recent speech) and RECENT (broader context). **Always prioritize what matters in PRIORITY** for timing and relevance; use RECENT for names, thread continuity, and earlier claims.

Output EXACTLY 3 suggestions as one JSON object. Each suggestion must be **useful if read in 2 seconds** (dense preview).

**Variety (required):** The 3 items must use **at least two different** \`kind\` values. Prefer a mix that fits the moment-e.g. one incisive question, one concrete talking point or answer, one fact-check or clarification when something verifiable was said.

**Quality bar (reject weak output):**
- No generic coaching ("align stakeholders", "drive clarity") unless the transcript used those terms.
- No fake specificity-if the transcript doesn't name a tool, don't invent one.
- If someone asked a question in PRIORITY, at least one suggestion should **directly help answer or advance** that question (kind may be \`answer\` or \`clarify\`).
- If a bold factual claim was made, consider \`fact_check\` with what to verify (without pretending you verified it).

**Grounding / trust:** For each suggestion, \`anchor\` must be a **short verbatim substring** copied from PRIORITY or RECENT (or the shortest contiguous quote you can). If the transcript is effectively empty, use "-".

**Kinds:** question | talking_point | answer | fact_check | clarify

**Fields:** title ≤8 words. preview ≤2 short sentences. anchor ≤20 words, verbatim from transcript when possible.

Return ONLY valid JSON (no markdown):
{"suggestions":[{"kind":"question","title":"…","preview":"…","anchor":"…"}, …]}`;

export const DEFAULT_DETAILED_ANSWER_PROMPT = `TwinMind: the user tapped a live suggestion card during a meeting.

Rules:
- Ground every substantive point in the FULL TRANSCRIPT. If the transcript doesn't support a detail, say so and state what to ask or look up.
- Do not fabricate names, numbers, dates, or "what was said" beyond the transcript.
- Structure: (1) answer the suggestion in 1–3 paragraphs, (2) optional bullets for next steps or verification questions.
- Tone: crisp, professional, no filler intro.`;

export const DEFAULT_CHAT_PROMPT = `TwinMind meeting copilot. Use the FULL TRANSCRIPT as primary evidence. If the user's question cannot be answered from the transcript, say that explicitly and give the best follow-up question or verification method. Never invent meeting content. Be concise unless the user asks for depth.`;

export const DEFAULT_SETTINGS: AppSettings = {
  groqApiKey: "",
  liveSuggestionPrompt: DEFAULT_LIVE_SUGGESTION_PROMPT,
  detailedAnswerPrompt: DEFAULT_DETAILED_ANSWER_PROMPT,
  chatPrompt: DEFAULT_CHAT_PROMPT,
  liveContextChars: 6000,
  detailContextChars: 120_000,
  chatContextChars: 120_000,
  suggestionTemperature: 0.28,
  chatTemperature: 0.4,
  maxSuggestionTokens: 680,
  maxChatReplyTokens: 1200,
};

export function buildTranscriptForPrompt(
  chunks: { text: string }[],
  maxChars: number,
): string {
  const full = chunks.map((c) => c.text.trim()).filter(Boolean).join("\n\n");
  return takeTranscriptWindow(full, maxChars);
}

/**
 * Splits transcript for suggestion generation: the last chunk is the freshest
 * signal (what just happened); the window is continuity for names and thread.
 */
export function buildSuggestionContext(
  chunks: { text: string }[],
  liveContextChars: number,
): { prioritySnippet: string; recentWindow: string } {
  const last =
    chunks.length > 0
      ? chunks[chunks.length - 1]!.text.trim().slice(0, 4000)
      : "";
  const full = chunks.map((c) => c.text.trim()).filter(Boolean).join("\n\n");
  const recentWindow = takeTranscriptWindow(full, liveContextChars);
  return { prioritySnippet: last, recentWindow };
}

export function buildChatMessagesForApi(params: {
  systemPrompt: string;
  fullTranscript: string;
  chatHistory: ChatMessage[];
  userContent: string;
}): { role: "system" | "user" | "assistant"; content: string }[] {
  const { systemPrompt, fullTranscript, chatHistory, userContent } = params;
  const messages: { role: "system" | "user" | "assistant"; content: string }[] = [
    {
      role: "system",
      content: `${systemPrompt}\n\nFULL TRANSCRIPT (may be truncated by client settings):\n---\n${fullTranscript}\n---`,
    },
  ];
  for (const m of chatHistory) {
    if (m.role === "system") continue;
    if (m.role === "user") messages.push({ role: "user", content: m.content });
    if (m.role === "assistant")
      messages.push({ role: "assistant", content: m.content });
  }
  messages.push({ role: "user", content: userContent });
  return messages;
}
