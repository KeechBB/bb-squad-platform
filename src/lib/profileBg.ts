/** Варианты фона профиля (файлы в /public/profile-bgs/). */

import { MARKET_BG_IDS } from "@/lib/marketBgIds";

export const PROFILE_BG_OPTIONS = [
  { id: "02", file: "variant-02.jpg", label: "Вариант 2" },
  { id: "06", file: "variant-06.jpg", label: "Вариант 6" },
  {
    id: "creator-royal-core",
    file: "profile-bg-keech-blackberry-royal-core.jpg",
    label: "Keech · BlackBerry Royal Core",
    gate: "creator",
  },
  {
    id: "creator-fruit-strike-place3-v3",
    file: "fruit-strike-place3-bg-v3.jpg",
    label: "Fruit Strike · Тактический урожай",
    gate: "creator",
  },
  {
    id: "creator-bezdna-fresco",
    file: "bezdna-orchard-portal-grove-4k.jpg",
    label: "Бездна · Сад у портала",
    gate: "creator",
  },
  {
    id: "creator-nora-pick-01",
    file: "profile-bg-nora-pick-b1-map.jpg",
    label: "Нора · B1 Карта норы",
    gate: "creator",
  },
  {
    id: "creator-nora-pick-02",
    file: "profile-bg-nora-pick-b2-void-berry.jpg",
    label: "Нора · B2 Ягода в пустоте",
    gate: "creator",
  },
  {
    id: "creator-nora-pick-03",
    file: "profile-bg-nora-pick-b3-cutaway.jpg",
    label: "Нора · B3 Разрез базы",
    gate: "creator",
  },
  {
    id: "creator-nora-pick-04",
    file: "profile-bg-nora-pick-b4-hatch.jpg",
    label: "Нора · B4 Люк под снегом",
    gate: "creator",
  },
  {
    id: "creator-nora-pick-05",
    file: "profile-bg-nora-pick-b5-stained.jpg",
    label: "Нора · B5 Витраж",
    gate: "creator",
  },
  {
    id: "hw2-night-harvest",
    file: "halloween-s2-night-harvest.jpg",
    label: "Halloween S2 · Ночной урожай",
    gate: "bp-hw2",
  },
  {
    id: "ny2027-bg-side-trees",
    file: "ny2027-bg-01-side-trees.jpg",
    label: "Новый год · Огни елей",
  },
  {
    id: "ny2027-bg-velvet-fir",
    file: "ny2027-bg-02-velvet-fir.jpg",
    label: "Новый год · Бархатная ель",
  },
  {
    id: "ny2027-bg-frost-lanterns",
    file: "ny2027-bg-03-frost-lanterns.jpg",
    label: "Новый год · Морозные фонари",
  },
  {
    id: "bp-l5-gold",
    file: "profile-bg-keech-gold-tournament-02.jpg",
    label: "Турнирное золото II",
    gate: "bp-l5",
  },
  // Фракционные фоны (B$) — каталог торговой площадки
  {
    id: "bd-faction-uley-bg",
    file: "bd-faction-uley-bg-v5.jpg",
    label: "Улей · Янтарный улей",
  },
  {
    id: "bd-faction-orda-bg",
    file: "bd-faction-orda-bg-v6.jpg",
    label: "Орда · Алая буря",
  },
  {
    id: "bd-faction-staya-bg",
    file: "bd-faction-staya-bg-v8.jpg",
    label: "Стая · Лунный вой",
  },
  {
    id: "bd-faction-legion-bg",
    file: "bd-faction-legion-bg-v5.jpg",
    label: "Легион · Имперский зал",
  },
  {
    id: "bd-faction-sbord-bg",
    file: "bd-faction-sbord-bg-v5.jpg",
    label: "Сброд · Задний двор",
  },
  {
    id: "bd-faction-tabor-bg",
    file: "bd-faction-tabor-bg-v5.jpg",
    label: "Табор · Костёр каравана",
  },
] as const;

export type ProfileBgId = (typeof PROFILE_BG_OPTIONS)[number]["id"];

export type ProfileBgChoice = {
  id: ProfileBgId;
  file: string;
  label: string;
};

/** Аккаунт создателя сайта. Не путать с другими админами из env. */
export const SITE_CREATOR_STEAM_ID = "76561198028435874";

export const BP_L5_PROFILE_BG_ID = "bp-l5-gold" as const satisfies ProfileBgId;

type ProfileBgGate = "public" | "creator" | "bp-l5" | "bp-hw2";

function gateOf(opt: (typeof PROFILE_BG_OPTIONS)[number]): ProfileBgGate {
  return "gate" in opt ? (opt.gate as ProfileBgGate) : "public";
}

export function profileBgChoicesFor(opts: {
  steamId: string;
  unlocks: readonly string[];
}): ProfileBgChoice[] {
  const unlocks = new Set(opts.unlocks);
  return PROFILE_BG_OPTIONS.filter((opt) => {
    // Каталог маркетплейса: после продажи пропадает (только явный id в unlocks).
    if (MARKET_BG_IDS.has(opt.id)) {
      return unlocks.has(opt.id);
    }
    const gate = gateOf(opt);
    if (gate === "public") return true;
    if (gate === "creator") {
      return opts.steamId === SITE_CREATOR_STEAM_ID;
    }
    if (gate === "bp-l5") {
      return (
        unlocks.has(opt.id) ||
        (opt.id === "bp-l5-gold" && unlocks.has("creator-tournament-02"))
      );
    }
    if (gate === "bp-hw2") {
      return unlocks.has(opt.id) || opts.steamId === SITE_CREATOR_STEAM_ID;
    }
    return false;
  }).map((opt) => ({ id: opt.id, file: opt.file, label: opt.label }));
}

export function canUseProfileBg(
  id: ProfileBgId | null,
  opts: { steamId: string; unlocks: readonly string[] }
): boolean {
  if (!id) return true;
  return profileBgChoicesFor(opts).some((opt) => opt.id === id);
}

export const PROFILE_BG_IDS = PROFILE_BG_OPTIONS.map((o) => o.id) as unknown as readonly ProfileBgId[];

const BY_ID = new Map(
  PROFILE_BG_OPTIONS.map((o) => [o.id, o] as const)
);

export function isProfileBgId(v: unknown): v is ProfileBgId {
  return typeof v === "string" && BY_ID.has(v as ProfileBgId);
}

export function profileBgUrl(id: ProfileBgId | null | undefined): string | null {
  if (!id) return null;
  const opt = BY_ID.get(id);
  return opt ? `/profile-bgs/${opt.file}` : null;
}

export function profileBgLabel(id: ProfileBgId): string {
  return BY_ID.get(id)?.label || id;
}

/** Старые id → актуальные (после смены награды L5). */
const PROFILE_BG_ALIASES: Record<string, ProfileBgId> = {
  "creator-tournament-02": "bp-l5-gold",
  // временные A–D → финальный «Туманный центр»
  "hw2-night-harvest-a": "hw2-night-harvest",
  "hw2-night-harvest-b": "hw2-night-harvest",
  "hw2-night-harvest-c": "hw2-night-harvest",
  "hw2-night-harvest-d": "hw2-night-harvest",
};

export function normalizeProfileBg(v: unknown): ProfileBgId | null {
  if (v == null || v === "" || v === "none" || v === "default") return null;
  if (typeof v !== "string") return null;
  const aliased = PROFILE_BG_ALIASES[v];
  if (aliased) return aliased;
  return isProfileBgId(v) ? v : null;
}
