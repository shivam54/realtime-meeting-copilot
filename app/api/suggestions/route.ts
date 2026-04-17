import { NextResponse } from "next/server";
import { getBearerToken, unauthorized } from "@/lib/groq-auth";
import { LLM_MODEL } from "@/lib/models";
import { parseSuggestionsPayload } from "@/lib/parse-suggestions";

export const runtime = "nodejs";

type Body = {
  systemPrompt: string;
  /** Rolling window (end-weighted). */
  recentTranscript: string;
  /** Most recent chunk / speech - model should weight this highest. */
  prioritySnippet?: string;
  temperature?: number;
  max_tokens?: number;
};

type SuggestionOut = {
  kind: "question" | "talking_point" | "answer" | "fact_check" | "clarify";
  title: string;
  preview: string;
  anchor?: string;
};

function snippet(input: string, n = 120): string {
  const t = input.replace(/\s+/g, " ").trim();
  if (!t) return "-";
  return t.slice(0, n);
}

function fallbackSuggestions(priority: string, recent: string): SuggestionOut[] {
  const anchor = snippet(priority !== "(empty)" ? priority : recent);
  return [
    {
      kind: "question",
      title: "Best next question",
      preview:
        "Ask one concrete follow-up that surfaces decision criteria, owner, and timeline from the latest discussion.",
      anchor,
    },
    {
      kind: "talking_point",
      title: "Concise talking point",
      preview:
        "Summarize the trade-off in one sentence, then recommend the highest-impact next step with clear rationale.",
      anchor,
    },
    {
      kind: "clarify",
      title: "Clarify assumptions",
      preview:
        "Call out the key assumption that could be wrong and ask what evidence is needed before committing.",
      anchor,
    },
  ];
}

export async function POST(req: Request) {
  const token = getBearerToken(req);
  if (!token) return unauthorized();

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (!body.systemPrompt?.trim() || typeof body.recentTranscript !== "string") {
    return NextResponse.json(
      { error: "systemPrompt and recentTranscript are required" },
      { status: 400 },
    );
  }

  const priority = (body.prioritySnippet ?? "").trim() || "(empty)";
  const recent = body.recentTranscript || "(empty)";

  const userContent = `PRIORITY - most recent speech (weight this highest for timing and relevance):
---
${priority}
---

RECENT - rolling context (names, thread, earlier claims; may overlap PRIORITY):
---
${recent}
---`;

  const cap =
    typeof body.max_tokens === "number" && Number.isFinite(body.max_tokens)
      ? body.max_tokens
      : 560;
  const maxTokens = Math.min(2000, Math.max(200, Math.round(cap)));

  async function requestSuggestions(tokens: number) {
    return fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: LLM_MODEL,
        temperature:
          typeof body.temperature === "number" ? body.temperature : 0.35,
        max_tokens: tokens,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: body.systemPrompt },
          { role: "user", content: userContent },
        ],
      }),
    });
  }

  let res = await requestSuggestions(maxTokens);
  let rawText = await res.text();
  if (!res.ok) {
    const isJsonIncomplete =
      /json_validate_failed|Failed to generate JSON|max completion tokens reached/i.test(
        rawText,
      );
    if (isJsonIncomplete) {
      const bumped = Math.min(2000, Math.max(900, maxTokens + 450));
      res = await requestSuggestions(bumped);
      rawText = await res.text();
    }
  }
  if (!res.ok) {
    return NextResponse.json(
      { error: rawText || "Suggestions request failed" },
      { status: res.status },
    );
  }

  let content = "";
  try {
    const json = JSON.parse(rawText) as {
      choices?: { message?: { content?: string } }[];
    };
    content = json.choices?.[0]?.message?.content ?? "";
  } catch {
    return NextResponse.json({ error: "Bad LLM response" }, { status: 502 });
  }

  const parsed = parseSuggestionsPayload(content);
  if (!parsed.ok) {
    // Self-heal once: ask the same model to repair into exact schema.
    const repairRes = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: LLM_MODEL,
        temperature: 0,
        max_tokens: Math.min(maxTokens, 900),
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content:
              "Return ONLY valid JSON with exactly 3 suggestions. Preserve intent from the candidate output but fix schema/count. Fields per suggestion: kind,title,preview,anchor.",
          },
          {
            role: "user",
            content: `Context:\n${userContent}\n\nCandidate output to repair:\n${content}`,
          },
        ],
      }),
    });
    if (repairRes.ok) {
      const repairRaw = await repairRes.text();
      try {
        const repairJson = JSON.parse(repairRaw) as {
          choices?: { message?: { content?: string } }[];
        };
        const repaired = repairJson.choices?.[0]?.message?.content ?? "";
        const reparsed = parseSuggestionsPayload(repaired);
        if (reparsed.ok) {
          return NextResponse.json({ suggestions: reparsed.data.suggestions });
        }
      } catch {
        // fall through to deterministic fallback
      }
    }

    return NextResponse.json({
      suggestions: fallbackSuggestions(priority, recent),
      degraded: true,
      warning: `Model output invalid (${parsed.error}); served deterministic fallback.`,
    });
  }

  return NextResponse.json({ suggestions: parsed.data.suggestions });
}
