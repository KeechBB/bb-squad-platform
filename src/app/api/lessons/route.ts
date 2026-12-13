import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  canEditKeechLessons,
  canViewKeechLessons,
  listKeechLessons,
  toDto,
} from "@/lib/keechLessons";
import type { KeechLessonStatus } from "@/lib/keechLessonsShared";
import { readFile } from "node:fs/promises";
import path from "node:path";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await getSession();
  const userId = session?.user?.id;
  const steamId = session?.user?.steamId;
  if (!(await canViewKeechLessons(userId, steamId))) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const lessons = await listKeechLessons();
  return NextResponse.json({
    lessons,
    canEdit: canEditKeechLessons(steamId),
  });
}

/** Keech: создать слот вручную. */
export async function POST(req: Request) {
  const session = await getSession();
  if (!canEditKeechLessons(session?.user?.steamId)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const body = (await req.json().catch(() => null)) as {
    action?: string;
    idA?: string;
    idB?: string;
    nick?: string;
    steamId?: string | null;
    theoryYmd?: string;
    theoryHour?: number;
    faction?: string | null;
    status?: KeechLessonStatus;
    comment?: string;
  } | null;

  /** Обмен слотами: два человека меняются датой/часом теории. */
  if (body?.action === "swap") {
    const idA = String(body.idA || "").trim();
    const idB = String(body.idB || "").trim();
    if (!idA || !idB || idA === idB) {
      return NextResponse.json({ error: "bad_payload" }, { status: 400 });
    }
    try {
      const [lessonA, lessonB] = await prisma.$transaction(async (tx) => {
        const a = await tx.keechLesson.findUnique({ where: { id: idA } });
        const b = await tx.keechLesson.findUnique({ where: { id: idB } });
        if (!a || !b) throw new Error("not_found");
        if (a.theoryYmd === b.theoryYmd && a.theoryHour === b.theoryHour) {
          return [a, b] as const;
        }
        const aYmd = a.theoryYmd;
        const aHour = a.theoryHour;
        const bYmd = b.theoryYmd;
        const bHour = b.theoryHour;
        // Уникальный ключ nick+ymd+hour — паркуем A на временный слот.
        await tx.keechLesson.update({
          where: { id: a.id },
          data: { theoryYmd: "1970-01-01", theoryHour: -1 },
        });
        const updatedB = await tx.keechLesson.update({
          where: { id: b.id },
          data: { theoryYmd: aYmd, theoryHour: aHour },
        });
        const updatedA = await tx.keechLesson.update({
          where: { id: a.id },
          data: { theoryYmd: bYmd, theoryHour: bHour },
        });
        return [updatedA, updatedB] as const;
      });
      return NextResponse.json({
        ok: true,
        lessons: [toDto(lessonA), toDto(lessonB)],
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "swap_failed";
      const status = msg === "not_found" ? 404 : 400;
      return NextResponse.json({ error: msg }, { status });
    }
  }

  // Seed from schedule file (once / upsert).
  if (body?.action === "seed") {
    const seedPath = path.join(
      process.cwd(),
      "data",
      "keech-lessons-seed.json"
    );
    let rows: {
      nick: string;
      steamId?: string;
      theoryYmd: string;
      theoryHour: number;
      faction?: string;
    }[] = [];
    try {
      const raw = await readFile(seedPath, "utf8");
      rows = JSON.parse(raw) as typeof rows;
    } catch {
      return NextResponse.json(
        { error: "seed file missing: data/keech-lessons-seed.json" },
        { status: 400 }
      );
    }
    let upserted = 0;
    for (const r of rows) {
      const nick = String(r.nick || "").trim();
      const theoryYmd = String(r.theoryYmd || "").trim();
      const theoryHour = Number(r.theoryHour);
      if (!nick || !/^\d{4}-\d{2}-\d{2}$/.test(theoryYmd) || !Number.isFinite(theoryHour)) {
        continue;
      }
      await prisma.keechLesson.upsert({
        where: {
          nick_theoryYmd_theoryHour: { nick, theoryYmd, theoryHour },
        },
        create: {
          nick,
          steamId: r.steamId ? String(r.steamId) : null,
          theoryYmd,
          theoryHour,
          faction: r.faction ? String(r.faction) : null,
        },
        update: {
          steamId: r.steamId ? String(r.steamId) : null,
          faction: r.faction ? String(r.faction) : null,
        },
      });
      upserted += 1;
    }
    const lessons = await listKeechLessons();
    return NextResponse.json({ ok: true, upserted, lessons });
  }

  const nick = String(body?.nick || "").trim();
  const theoryYmd = String(body?.theoryYmd || "").trim();
  const theoryHour = Number(body?.theoryHour);
  if (!nick || !/^\d{4}-\d{2}-\d{2}$/.test(theoryYmd) || !Number.isFinite(theoryHour)) {
    return NextResponse.json({ error: "bad_payload" }, { status: 400 });
  }
  const status = body?.status;
  const row = await prisma.keechLesson.create({
    data: {
      nick,
      steamId: body?.steamId ? String(body.steamId) : null,
      theoryYmd,
      theoryHour,
      faction: body?.faction ? String(body.faction) : null,
      status:
        status === "PRESENT" || status === "ABSENT" || status === "PENDING"
          ? status
          : "PENDING",
      comment: String(body?.comment || ""),
    },
  });
  return NextResponse.json({ lesson: toDto(row) });
}
