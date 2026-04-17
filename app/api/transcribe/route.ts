import { NextResponse } from "next/server";
import { getBearerToken, unauthorized } from "@/lib/groq-auth";
import { WHISPER_MODEL } from "@/lib/models";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const token = getBearerToken(req);
  if (!token) return unauthorized();

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return NextResponse.json({ error: "Invalid form data" }, { status: 400 });
  }

  const file = formData.get("file");
  if (!(file instanceof Blob) || file.size === 0) {
    return NextResponse.json({ error: "Missing audio file" }, { status: 400 });
  }

  const upstream = new FormData();
  upstream.append("model", WHISPER_MODEL);
  upstream.append("response_format", "json");
  const incoming = file as File;
  const type = incoming.type?.trim() || "audio/webm";
  const name = incoming.name || "audio.webm";
  const normalized = incoming.type
    ? incoming
    : new File([incoming], name, { type });
  upstream.append("file", normalized, normalized.name);

  const res = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
    },
    body: upstream,
  });

  const text = await res.text();
  if (!res.ok) {
    return NextResponse.json(
      { error: text || "Transcription failed" },
      { status: res.status },
    );
  }

  try {
    const json = JSON.parse(text) as { text?: string };
    return NextResponse.json({ text: (json.text ?? "").trim() });
  } catch {
    return NextResponse.json({ error: "Bad upstream JSON" }, { status: 502 });
  }
}
