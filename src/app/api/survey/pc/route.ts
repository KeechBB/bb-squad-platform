import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  canExportPcSurvey,
  findBbMembership,
  joinedYmFromDate,
  loadPcSurveyRoster,
  parsePcSurveyBody,
  rowsToCsv,
  type PcSurveyPayload,
} from "@/lib/pcSurvey";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  const steamId = session?.user?.steamId;
  if (!steamId) {
    return NextResponse.json({ error: "Нужен вход через Steam" }, { status: 401 });
  }

  const user = await prisma.user.findUnique({
    where: { steamId },
    select: { id: true, role: true, nick: true },
  });
  if (!user) {
    return NextResponse.json({ error: "Пользователь не найден" }, { status: 404 });
  }

  const membership = await findBbMembership(user.id);
  if (!membership) {
    return NextResponse.json(
      { error: "Анкета только для игроков BlackBerry" },
      { status: 403 },
    );
  }

  const url = new URL(req.url);
  const wantExport = url.searchParams.get("export") === "1";
  const canExport = canExportPcSurvey(steamId, membership.role, user.role);

  if (wantExport) {
    if (!canExport) {
      return NextResponse.json({ error: "Нет прав на выгрузку" }, { status: 403 });
    }
    const rows = await loadPcSurveyRoster();
    const csv = rowsToCsv(rows);
    const stamp = new Date().toISOString().slice(0, 10);
    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="bb-pc-survey-${stamp}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  }

  const survey = await prisma.pcSurvey.findUnique({ where: { userId: user.id } });

  return NextResponse.json({
    nick: membership.user.nick || membership.user.steamName || user.nick,
    joinedAtHint: joinedYmFromDate(membership.joinedAt),
    canExport,
    survey: survey
      ? {
          cpu: survey.cpu,
          gpu: survey.gpu,
          fpsApprox: survey.fpsApprox,
          ramAmount: survey.ramAmount,
          ramType: survey.ramType,
          joinedClanYm: survey.joinedClanYm,
          squadHours: survey.squadHours,
          updatedAt: survey.updatedAt.toISOString(),
        }
      : null,
    stats: canExport
      ? await (async () => {
          const rows = await loadPcSurveyRoster();
          const filled = rows.filter((r) => r.filled).length;
          return { total: rows.length, filled, missing: rows.length - filled };
        })()
      : null,
  });
}

export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  const steamId = session?.user?.steamId;
  if (!steamId) {
    return NextResponse.json({ error: "Нужен вход через Steam" }, { status: 401 });
  }

  const user = await prisma.user.findUnique({
    where: { steamId },
    select: { id: true },
  });
  if (!user) {
    return NextResponse.json({ error: "Пользователь не найден" }, { status: 404 });
  }

  const membership = await findBbMembership(user.id);
  if (!membership) {
    return NextResponse.json(
      { error: "Анкета только для игроков BlackBerry" },
      { status: 403 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Некорректный JSON" }, { status: 400 });
  }

  const parsed = parsePcSurveyBody(body);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  const data: PcSurveyPayload = parsed.data;
  const saved = await prisma.pcSurvey.upsert({
    where: { userId: user.id },
    create: { userId: user.id, ...data },
    update: { ...data },
  });

  return NextResponse.json({
    ok: true,
    updatedAt: saved.updatedAt.toISOString(),
  });
}
