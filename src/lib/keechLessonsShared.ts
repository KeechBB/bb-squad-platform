export type KeechLessonStatus = "PENDING" | "PRESENT" | "ABSENT";

export type KeechLessonDto = {
  id: string;
  nick: string;
  steamId: string | null;
  theoryYmd: string;
  theoryHour: number;
  theoryLabel: string;
  status: KeechLessonStatus;
  statusLabel: string;
  comment: string;
  faction: string | null;
};

export function statusLabel(s: KeechLessonStatus): string {
  if (s === "PRESENT") return "был";
  if (s === "ABSENT") return "не был";
  return "ожидает";
}

export function theoryLabel(ymd: string, hour: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return `${ymd} ${String(hour).padStart(2, "0")}:00`;
  return `${m[3]}.${m[2]}.${m[1]} ${String(hour).padStart(2, "0")}:00`;
}
