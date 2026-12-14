/** Client-safe replay helpers (no node:fs). */

export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r.toString().padStart(2, "0")}`;
}

/** Fallback ISO from id `bb_YYYYMMDD_HHMMSS_…` (MSK). */
export function recordedAtFromId(id?: string | null): string | null {
  const m = /^bb_(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})_/.exec(id || "");
  if (!m) return null;
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}+03:00`;
}

/** Human date for cards / rail — Moscow wall clock. */
export function formatRecordedAt(
  iso?: string | null,
  idFallback?: string | null
): string {
  const raw = iso || recordedAtFromId(idFallback);
  if (!raw) return "";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleString("ru-RU", {
    timeZone: "Europe/Moscow",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
