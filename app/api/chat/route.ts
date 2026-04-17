import { NextResponse } from "next/server";
import { getBearerToken, unauthorized } from "@/lib/groq-auth";
import { LLM_MODEL } from "@/lib/models";

export const runtime = "nodejs";

type Msg = { role: "system" | "user" | "assistant"; content: string };

type Body = {
  messages: Msg[];
  temperature?: number;
  max_tokens?: number;
};

export async function POST(req: Request) {
  const token = getBearerToken(req);
  if (!token) return unauthorized();

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    return NextResponse.json({ error: "messages required" }, { status: 400 });
  }

  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: LLM_MODEL,
      stream: true,
      temperature: typeof body.temperature === "number" ? body.temperature : 0.4,
      max_tokens: typeof body.max_tokens === "number" ? body.max_tokens : 1200,
      messages: body.messages,
    }),
  });

  if (!res.ok) {
    const t = await res.text();
    return NextResponse.json({ error: t || "Chat failed" }, { status: res.status });
  }

  if (!res.body) {
    return NextResponse.json({ error: "No stream body" }, { status: 502 });
  }

  return new Response(res.body, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
