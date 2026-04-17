import type { SuggestionItem } from "./types";
import { streamChatDeltas } from "./sse-stream";

function inferExtFromMime(mime: string): string {
  const t = mime.toLowerCase();
  if (t.includes("webm")) return "webm";
  if (t.includes("mp4")) return "mp4";
  if (t.includes("mpeg")) return "mp3";
  if (t.includes("wav")) return "wav";
  if (t.includes("ogg")) return "ogg";
  return "webm";
}

function sanitizeMime(raw: string): string {
  const base = raw.split(";")[0]?.trim().toLowerCase();
  if (!base) return "audio/webm";
  const allowed = new Set([
    "audio/flac",
    "audio/mp3",
    "audio/mp4",
    "audio/mpeg",
    "audio/mpga",
    "audio/m4a",
    "audio/ogg",
    "audio/opus",
    "audio/wav",
    "audio/webm",
  ]);
  return allowed.has(base) ? base : "audio/webm";
}

function normalizeAudioFile(blob: Blob): File {
  const mime = sanitizeMime(blob.type?.trim() || "");
  const ext = inferExtFromMime(mime);
  return new File([blob], `chunk.${ext}`, { type: mime });
}

export async function transcribeChunk(
  apiKey: string,
  blob: Blob,
): Promise<string> {
  const fd = new FormData();
  const file = normalizeAudioFile(blob);
  fd.append("file", file, file.name);
  const res = await fetch("/api/transcribe", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}` },
    body: fd,
  });
  const text = await res.text();
  if (!res.ok) {
    let msg = text || "Transcription failed";
    try {
      const parsed = JSON.parse(text) as {
        error?: string | { message?: string; error?: { message?: string } };
      };
      if (typeof parsed.error === "string") {
        msg = parsed.error;
      } else if (parsed.error?.error?.message) {
        msg = parsed.error.error.message;
      } else if (parsed.error?.message) {
        msg = parsed.error.message;
      }
    } catch {
      // keep raw text fallback
    }
    if (/could not process file|valid media file/i.test(msg)) {
      throw new Error("TRANSCRIBE_MEDIA_INVALID");
    }
    throw new Error(msg);
  }
  const json = JSON.parse(text) as { text?: string };
  return (json.text ?? "").trim();
}

export async function fetchSuggestions(
  apiKey: string,
  params: {
    systemPrompt: string;
    recentTranscript: string;
    prioritySnippet: string;
    temperature: number;
    max_tokens: number;
  },
): Promise<SuggestionItem[]> {
  const res = await fetch("/api/suggestions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      systemPrompt: params.systemPrompt,
      recentTranscript: params.recentTranscript,
      prioritySnippet: params.prioritySnippet,
      temperature: params.temperature,
      max_tokens: params.max_tokens,
    }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(text || "Suggestions failed");
  const json = JSON.parse(text) as { suggestions: SuggestionItem[] };
  return json.suggestions;
}

export async function streamChatCompletion(
  apiKey: string,
  params: {
    messages: { role: "system" | "user" | "assistant"; content: string }[];
    temperature: number;
    max_tokens: number;
  },
  onDelta: (t: string) => void,
): Promise<void> {
  const res = await fetch("/api/chat", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    const t = await res.text();
    throw new Error(t || "Chat failed");
  }
  for await (const d of streamChatDeltas(res.body)) {
    onDelta(d);
  }
}
