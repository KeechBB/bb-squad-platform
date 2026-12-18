import { NextResponse } from "next/server";

/**
 * Cron / warm / internal calls. Only the shared secret opens the door.
 * Proxy headers and static magic headers are not trusted.
 */
export function cronSecretOk(req: Request): boolean {
  const secret =
    process.env.CRON_SECRET?.trim() ||
    process.env.ATTENDANCE_CRON_SECRET?.trim() ||
    "";
  if (!secret) return false;
  const auth = req.headers.get("authorization") || "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  const header =
    req.headers.get("x-cron-secret")?.trim() ||
    req.headers.get("x-bb-cron-secret")?.trim() ||
    "";
  return bearer === secret || header === secret;
}

export function cronUnauthorized() {
  return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
}
