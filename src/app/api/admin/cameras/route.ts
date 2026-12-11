import { NextResponse } from "next/server";
import { requirePanelkaAccess } from "@/lib/requireAdmin";
import {
  grantPublicCamera,
  listPublicCameras,
  normalizeCameraScope,
  revokePublicCamera,
  type CameraScope,
} from "@/lib/panelkaCameras";
import { prisma } from "@/lib/prisma";
import { isTrainingPanelRole } from "@/lib/roles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STEAM_RE = /^7656\d{13}$/;

export async function GET(req: Request) {
  const { role, error } = await requirePanelkaAccess();
  if (error) return error;
  try {
    const steamId = new URL(req.url).searchParams.get("steamId") || "";
    let cameras = await listPublicCameras();
    if (isTrainingPanelRole(role)) {
      cameras = cameras.filter((c) => c.scope === "train" || c.scope === "full");
    }
    if (STEAM_RE.test(steamId)) {
      return NextResponse.json({
        ok: true,
        cameras,
        count: cameras.length,
        has: cameras.some((c) => c.steamId === steamId),
        scopes: [
          ...new Set(
            cameras.filter((c) => c.steamId === steamId).map((c) => c.scope)
          ),
        ],
        steamId,
        cameraScopesAllowed: isTrainingPanelRole(role)
          ? (["train"] as const)
          : (["full", "train", "public"] as const),
      });
    }
    return NextResponse.json({
      ok: true,
      cameras,
      count: cameras.length,
      cameraScopesAllowed: isTrainingPanelRole(role)
        ? (["train"] as const)
        : (["full", "train", "public"] as const),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "ошибка";
    return NextResponse.json({ ok: false, error: message }, { status: 502 });
  }
}

export async function POST(req: Request) {
  const { session, role, error } = await requirePanelkaAccess();
  if (error) return error;
  const body = (await req.json().catch(() => null)) as {
    action?: string;
    steamId?: string;
    nick?: string;
    note?: string;
    scope?: string;
  } | null;
  const action = body?.action || "";
  const steamId = String(body?.steamId || "").trim();
  const byNick =
    String(session?.user?.nick || session?.user?.name || "штаб").trim().slice(0, 32) ||
    "штаб";
  const bySteamId = session?.user?.steamId || "";
  const trainingOnly = isTrainingPanelRole(role);

  try {
    if (action === "grant") {
      if (!STEAM_RE.test(steamId)) {
        return NextResponse.json({ ok: false, error: "укажи Steam ID" }, { status: 400 });
      }
      let scope = normalizeCameraScope(body?.scope);
      if (trainingOnly) {
        if (scope && scope !== "train") {
          return NextResponse.json(
            { ok: false, error: "модератор тренировочных: только камера на TR" },
            { status: 403 }
          );
        }
        scope = "train";
      }
      if (!scope) {
        return NextResponse.json(
          { ok: false, error: "выбери: фул / тренировочные (TR) / паблик (PB)" },
          { status: 400 }
        );
      }
      let nick = String(body?.nick || "").trim();
      if (!nick) {
        const user = await prisma.user.findFirst({
          where: { steamId },
          select: { nick: true, steamName: true },
        });
        nick = (user?.nick || user?.steamName || "").trim();
      }
      const res = await grantPublicCamera({
        steamId,
        nick,
        byNick,
        bySteamId,
        note: body?.note,
        scope,
      });
      if (!res.ok) return NextResponse.json(res, { status: 400 });
      let cameras = await listPublicCameras();
      if (trainingOnly) {
        cameras = cameras.filter((c) => c.scope === "train" || c.scope === "full");
      }
      return NextResponse.json({
        ok: true,
        reply: res.reply || "камера выдана",
        cameras,
        scope,
      });
    }
    if (action === "revoke") {
      if (!STEAM_RE.test(steamId)) {
        return NextResponse.json({ ok: false, error: "укажи Steam ID" }, { status: 400 });
      }
      let scope = normalizeCameraScope(body?.scope) as CameraScope | null;
      if (trainingOnly) {
        if (scope && scope !== "train") {
          return NextResponse.json(
            { ok: false, error: "модератор тренировочных: только камера на TR" },
            { status: 403 }
          );
        }
        scope = "train";
      }
      const res = await revokePublicCamera({
        steamId,
        scope: scope || "",
      });
      if (!res.ok) return NextResponse.json(res, { status: 400 });
      let cameras = await listPublicCameras();
      if (trainingOnly) {
        cameras = cameras.filter((c) => c.scope === "train" || c.scope === "full");
      }
      return NextResponse.json({
        ok: true,
        reply: res.reply || "камера снята",
        cameras,
      });
    }
    return NextResponse.json({ ok: false, error: "неизвестное действие" }, { status: 400 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "ошибка";
    return NextResponse.json({ ok: false, error: message }, { status: 502 });
  }
}
