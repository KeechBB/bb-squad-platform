import { prisma } from "@/lib/prisma";
import { viewerIsBlackberry } from "@/lib/cwReady";
import { isBuiltinSuperAdmin } from "@/lib/admin";
import type { KeechLesson } from "@prisma/client";
import {
  statusLabel,
  theoryLabel,
  type KeechLessonDto,
  type KeechLessonStatus,
} from "@/lib/keechLessonsShared";

export type { KeechLessonDto, KeechLessonStatus } from "@/lib/keechLessonsShared";
export { statusLabel, theoryLabel } from "@/lib/keechLessonsShared";

export function toDto(row: KeechLesson): KeechLessonDto {
  return {
    id: row.id,
    nick: row.nick,
    steamId: row.steamId,
    theoryYmd: row.theoryYmd,
    theoryHour: row.theoryHour,
    theoryLabel: theoryLabel(row.theoryYmd, row.theoryHour),
    status: row.status as KeechLessonStatus,
    statusLabel: statusLabel(row.status as KeechLessonStatus),
    comment: row.comment || "",
    faction: row.faction,
  };
}

export function canEditKeechLessons(
  steamId: string | null | undefined
): boolean {
  return isBuiltinSuperAdmin(steamId);
}

export async function canViewKeechLessons(
  userId: string | null | undefined,
  steamId?: string | null
): Promise<boolean> {
  if (canEditKeechLessons(steamId)) return true;
  return viewerIsBlackberry(userId);
}

export async function listKeechLessons(): Promise<KeechLessonDto[]> {
  const rows = await prisma.keechLesson.findMany({
    orderBy: [{ theoryYmd: "asc" }, { theoryHour: "asc" }, { nick: "asc" }],
  });
  return rows.map(toDto);
}
