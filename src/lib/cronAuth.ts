import { NextResponse } from "next/server";

/** Общий секрет для cron / warm / internal (не для браузера).
 * Как attendance-publish: секрет ИЛИ loopback на plaza (cron с 127.0.0.1).
 */
export function cronSecretOk(req: Request): boolean {
  const secret =
    process.env.CRON_SECRET?.trim() ||
    process.env.ATTENDANCE_CRON_SECRET?.trim() ||
    "";
  const auth = req.headers.get("authorization") || "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  const header =
    req.headers.get("x-cron-secret")?.trim() ||
    req.headers.get("x-bb-cron-secret")?.trim() ||
    "";
  if (secret && (bearer === secret || header === secret)) return true;

  const host = (req.headers.get("host") || "").toLowerCase();
  const xf = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim();
  const loopbackHost =
    host.startsWith("127.0.0.1") ||
    host.startsWith("localhost") ||
    host.startsWith("[::1]");
  const loopbackXf = !xf || xf === "127.0.0.1" || xf === "::1";
  if (loopbackHost && loopbackXf) return true;
  // nginx local warm: Host bb-squad.ru, client 127.0.0.1
  if (loopbackXf && (host.includes("bb-squad.ru") || host.includes("localhost"))) {
    return true;
  }
  return false;
}

export function cronUnauthorized() {
  return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
}
