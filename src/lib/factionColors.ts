/**
 * Канон цветов фракций BlackBerry — всегда эти, не из логотипа и не «на глаз».
 * Ключ: имя/slug без пробелов и регистра.
 */
const FACTION_CANON_COLORS: Record<string, string> = {
  орда: "#ef4444",
  улей: "#facc15",
  сброд: "#22c55e",
  легион: "#a855f7",
  стая: "#3b82f6",
  табор: "#f97316",
  // Бездна (бывшая Нора): бездонный фиолет — страх/тьма, не путать с Легионом (#a855f7)
  бездна: "#4c1d95",
  bezdna: "#4c1d95",
  нора: "#4c1d95",
  nora: "#4c1d95",
};

function colorKey(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[\s_-]+/g, "");
}

/** Канон по имени или slug. Нет в таблице — null. */
export function factionCanonColor(...parts: (string | null | undefined)[]): string | null {
  for (const part of parts) {
    if (!part) continue;
    const hit = FACTION_CANON_COLORS[colorKey(part)];
    if (hit) return hit;
  }
  return null;
}

/** Цвет для UI: канон, иначе fallback. */
export function factionUiColor(
  name: string,
  slug?: string | null,
  fallback = "#f4f0e8"
): string {
  return factionCanonColor(name, slug) || fallback;
}

/** Имя фракции из подписи письма «Штаб · Табор» / просто «Табор». */
export function factionNameFromMailSender(label: string): string {
  const raw = String(label || "").trim();
  const m = /^штаб\s*[·•—\-–]\s*(.+)$/i.exec(raw);
  if (m?.[1]) return m[1].trim();
  return raw;
}

/** Цвет письма штаба фракции по senderLabel. */
export function factionMailAccent(senderLabel: string): string | null {
  const name = factionNameFromMailSender(senderLabel);
  return factionCanonColor(name);
}
