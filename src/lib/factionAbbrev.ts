/**
 * Short faction tags for scoreboards (WPMC, USA, …).
 * Canon for profile public history — только аббревиатуры из списка капитана.
 */

/** Уже короткий тег (2–8 латиница). */
const KNOWN_TAGS = new Set([
  "WPMC",
  "TLF",
  "USMC",
  "GFI",
  "USA",
  "RGF",
  "CRF",
  "VDV",
  "CAF",
  "MEI",
  "BAF",
  "IMF",
  "ADF",
  "PLA",
  "MEA",
  "INS",
  "AFU",
  "PLANMC",
]);

/** Полные имена / алиасы → тег. */
const KNOWN: Record<string, string> = {
  // EN — канон Squad
  "western private military contractors": "WPMC",
  "private military contractors": "WPMC",
  "turkish land forces": "TLF",
  "turkish armed forces": "TLF",
  "united states marine corps": "USMC",
  "us marine corps": "USMC",
  "ground forces of iran": "GFI",
  "iranian ground forces": "GFI",
  "united states army": "USA",
  "us army": "USA",
  "russian ground forces": "RGF",
  "canadian resistance forces": "CRF",
  "canadian rebels": "CRF",
  "russian airborne forces": "VDV",
  "canadian armed forces": "CAF",
  "canadian army": "CAF",
  "middle eastern insurgents": "MEI",
  "middle eastern alliance": "MEA",
  "british armed forces": "BAF",
  "irregular militia forces": "IMF",
  "irregular militia": "IMF",
  "australian defence force": "ADF",
  "australian defense force": "ADF",
  "people's liberation army": "PLA",
  "peoples liberation army": "PLA",
  "pla navy marine corps": "PLA",
  "people's liberation army navy marine corps": "PLA",
  "pla amphibious ground forces": "PLA",
  "armed forces of ukraine": "AFU",
  "insurgent forces": "INS",

  // RU — как в списке капитана / чате
  чвк: "WPMC",
  турция: "TLF",
  "морская пехота": "USMC",
  иран: "GFI",
  америка: "USA",
  сша: "USA",
  россия: "RGF",
  "новая канада": "CRF",
  вдв: "VDV",
  канада: "CAF",
  талибы: "MEI",
  англия: "BAF",
  сербы: "IMF",
  австралия: "ADF",
  китай: "PLA",
};

function normalizeKey(raw: string): string {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[''′]/g, "'")
    .replace(/\s+/g, " ");
}

/** PEOPLE'S LIBERATION ARMY → PLA; USA stays USA. */
export function abbreviateFaction(raw: string): string {
  const s = String(raw || "").trim();
  if (!s || s === "—") return s || "—";

  const upper = s.toUpperCase();
  if (KNOWN_TAGS.has(upper)) return upper;

  const key = normalizeKey(s);
  if (KNOWN[key]) return KNOWN[key];

  // Уже короткий тег без пробелов
  if (/^[A-Za-zА-Яа-яЁё0-9]{2,8}$/u.test(s) && !/\s/.test(s)) {
    const u = s.toUpperCase();
    return KNOWN_TAGS.has(u) ? u : u;
  }

  // Ищем известный тег внутри строки (напр. «USA / USMC»)
  for (const tag of KNOWN_TAGS) {
    const re = new RegExp(`(?:^|[^A-Za-z])${tag}(?:[^A-Za-z]|$)`, "i");
    if (re.test(s)) return tag;
  }

  // Подстрока полного имени (длинные юнит-имена сюда не попадают)
  for (const [name, tag] of Object.entries(KNOWN)) {
    if (name.length >= 8 && key.includes(name)) return tag;
  }

  // Юнит («112th Medium…») без стороны — не выдумывать 1MCAB
  if (/\d+(st|nd|rd|th)\b/i.test(s) || /brigade|regiment|battalion|division/i.test(s)) {
    return "—";
  }

  const parts = s.split(/[\s\-_./]+/).filter(Boolean);
  if (parts.length >= 2) {
    const abbr = parts
      .map((w) => w[0] || "")
      .join("")
      .toUpperCase();
    if (abbr.length >= 2 && abbr.length <= 6) return abbr;
  }
  return s.length > 8 ? s.slice(0, 6).toUpperCase() : s.toUpperCase();
}
