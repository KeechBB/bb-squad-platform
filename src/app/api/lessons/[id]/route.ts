import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { canEditKeechLessons, toDto } from "@/lib/keechLessons";
import type { KeechLessonStatus } from "@/lib/keechLessonsShared";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, ctx: Ctx) {
  const session = await getSession();
  if (!canEditKeechLessons(session?.user?.steamId)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as {
    status?: KeechLessonStatus;
    comment?: string;
    nick?: string;
    steamId?: string | null;
    theoryYmd?: string;
    theoryHour?: number;
    faction?: string | null;
  } | null;
  if (!body) {
    return NextResponse.json({ error: "bad_payload" }, { status: 400 });
  }

  const data: {
    status?: KeechLessonStatus;
    comment?: string;
    nick?: string;
    steamId?: string | null;
    theoryYmd?: string;
    theoryHour?: number;
    faction?: string | null;
  } = {};
  if (body.status === "PRESENT" || body.status === "ABSENT" || body.status === "PENDING") {
    data.status = body.status;
  }
  if (typeof body.comment === "string") data.comment = body.comment;
  if (typeof body.nick === "string" && body.nick.trim()) data.nick = body.nick.trim();
  if (body.steamId !== undefined) {
    data.steamId = body.steamId ? String(body.steamId) : null;
  }
  if (typeof body.theoryYmd === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.theoryYmd)) {
    data.theoryYmd = body.theoryYmd;
  }
  if (typeof body.theoryHour === "number" && Number.isFinite(body.theoryHour)) {
    data.theoryHour = body.theoryHour;
  }
  if (body.faction !== undefined) {
    data.faction = body.faction ? String(body.faction) : null;
  }

  try {
    const row = await prisma.keechLesson.update({
      where: { id },
      data,
    });
    return NextResponse.json({ lesson: toDto(row) });
  } catch {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
}

export async function DELETE(_req: Request, ctx: Ctx) {
  const session = await getSession();
  if (!canEditKeechLessons(session?.user?.steamId)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const { id } = await ctx.params;
  try {
    await prisma.keechLesson.delete({ where: { id } });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
}
