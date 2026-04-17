import { NextResponse } from "next/server";

export function getBearerToken(req: Request): string | null {
  const h = req.headers.get("authorization") ?? "";
  const m = /^Bearer\s+(.+)$/i.exec(h.trim());
  return m?.[1]?.trim() ? m[1].trim() : null;
}

export function unauthorized() {
  return NextResponse.json(
    { error: "Missing or invalid Authorization Bearer token" },
    { status: 401 },
  );
}
