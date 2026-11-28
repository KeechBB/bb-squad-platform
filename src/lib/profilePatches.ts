/**
 * Нашивки ника (рейтинг паблика / КВ / тренировок). Файлы в /public/bp-assets/.
 *
 * Канон на будущее (торговая площадка): каждая полученная нашивка — предмет
 * инвентаря. Игрок сможет выставить её лотом, продать и купить чужие.
 * Сейчас хранение — `User.unlockedNickPatches` (флаг наличия). Перед маркетом
 * перейдём на количественный инвентарь / владение экземплярами, не ломая id.
 * См. docs/PATCH-MARKETPLACE-CANON.md
 */

import { SITE_CREATOR_STEAM_ID } from "@/lib/profileBg";
import { MARKET_PATCH_IDS } from "@/lib/marketPatchIds";

export const PROFILE_PATCH_OPTIONS = [
  {
    id: "bp-l15-keech",
    file: "keech-m4a1-gold-standard-v2.png",
    label: "M4A1 «Золотой стандарт» · BP L15",
    tip: "M4A1 «Золотой стандарт» · Награда за достижение 15 уровня Battle Pass Тестовый сезон",
    gate: "bp-l15" as const,
  },
  {
    id: "creator-orange-phantom",
    file: "keech-hidden-orange-phantom.png",
    label: "Протокол: Оранжевый призрак",
    tip: "Протокол: «Оранжевый призрак» · Как получить: скрытая награда",
    gate: "creator" as const,
  },
  {
    id: "creator-svd-faction-lord",
    file: "svd-faction-lord-v3.png",
    label: "СВД «Повелитель фракций»",
    tip: "СВД «Повелитель фракций»",
    gate: "creator" as const,
  },
  {
    id: "creator-gp-drum-berry-lore",
    file: "gp-drum-berry-lore-v2.png",
    label: "РГ-6 «Ягодный барабан»",
    tip: "РГ-6 «Ягодный барабан»",
    gate: "creator" as const,
  },
  {
    id: "creator-rpg7-orchard-harvest",
    file: "rpg7-orchard-harvest-v2.png",
    label: "РПГ-7 «Урожайный удар»",
    tip: "РПГ-7 «Урожайный удар» · Кейс Жатва Черники · 0.05%",
    gate: "creator" as const,
  },
  {
    id: "creator-fruit-strike-ak-v2",
    file: "fruit-strike-place2-ak-v2.png",
    label: "АК «Цитрусовый шторм» · Fruit Strike",
    tip: "АК «Цитрусовый шторм» · Награда за 2 место в Fruit Strike",
    gate: "creator" as const,
  },
  {
    id: "creator-event-scar-lemon",
    file: "event-day-scar-lemon-squall-v1.png",
    label: "АК-74 «Лимонный шквал» · Ивент дня",
    tip: "АК-74 «Лимонный шквал» · Ивент дня: 50 ресов (подъёмы союзников из нока) на паблике «Фруктовый сад» с 00:00 до 23:59 МСК",
    gate: "event-day-res" as const,
  },
  {
    id: "creator-event-saiga-apple",
    file: "event-day-saiga-apple-spread-v1.png",
    label: "АК-74 «Яблочный разброс» · Ивент дня",
    tip: "АК-74 «Яблочный разброс» · Ивент дня: 100 киллов на паблике «Фруктовый сад» с 00:00 до 23:59 МСК",
    gate: "event-day-kills" as const,
  },
  {
    id: "hw2-knife-hook",
    file: "halloween-s2-knife-hook.png",
    label: "Крюк «Жнец сада» · Halloween S2",
    tip: "Крюк «Жнец сада» · Награда за 5 уровень Halloween Season 2",
    gate: "bp-hw2" as const,
  },
  {
    id: "hw2-ak-pumpkin",
    file: "halloween-s2-ak-pumpkin.png",
    label: "АК «Тыквенный магазин» · Halloween S2",
    tip: "АК «Тыквенный магазин» · Награда за 20 уровень Halloween Season 2",
    gate: "bp-hw2" as const,
  },
  {
    id: "public-100-vehicles-t62",
    file: "public-100-vehicles-t62-neon-harvest-v2.png",
    label: "Т-62 «Неоновый урожай»",
    tip: "Т-62 «Неоновый урожай» · Награда за 100 уничтоженных единиц техники на паблике «Фруктовый сад»",
    gate: "public-vehicles-100" as const,
  },
  // Превью B$ — разные штурмовые Squad, цвета фракций; холст как Orange Phantom
  {
    id: "bd-faction-legion-ak74",
    file: "bd-faction-legion-m4.png",
    label: "M4A1 «Орёл Легиона»",
    tip: "M4A1 «Орёл Легиона»",
    gate: "creator" as const,
  },
  {
    id: "bd-faction-orda-m4a1",
    file: "bd-faction-orda-ak74.png",
    label: "АК-74 «Клык Орды»",
    tip: "АК-74 «Клык Орды»",
    gate: "creator" as const,
  },
  {
    id: "bd-faction-sbord-scar",
    file: "bd-faction-sbord-fal.png",
    label: "FN FAL «Скрап-протокол»",
    tip: "FN FAL «Скрап-протокол»",
    gate: "creator" as const,
  },
  {
    id: "bd-faction-staya-svd",
    file: "bd-faction-staya-ak12.png",
    label: "AK-12 «Лунная Стая»",
    tip: "AK-12 «Лунная Стая»",
    gate: "creator" as const,
  },
  {
    id: "bd-faction-tabor-m4",
    file: "bd-faction-tabor-akm.png",
    label: "AKM «Золото Табора»",
    tip: "AKM «Золото Табора»",
    gate: "creator" as const,
  },
  {
    id: "bd-faction-uley-pkm",
    file: "bd-faction-uley-qbz191.png",
    label: "QBZ-191 «Янтарь Улья»",
    tip: "QBZ-191 «Янтарь Улья»",
    gate: "creator" as const,
  },
  // Immortal превью — только личный профиль Keech (gate creator), не в маркет
  {
    id: "creator-immortal-qbz191-orange-volt",
    file: "immortal-qbz191-orange-volt-v1.png",
    label: "QBZ-191 «Оранжевый вольт»",
    tip: "QBZ-191 «Оранжевый вольт» · Immortal превью · личный профиль",
    gate: "creator" as const,
  },
  {
    id: "creator-immortal-qbz191-pink-slash",
    file: "immortal-qbz191-pink-slash-v1.png",
    label: "QBZ-191 «Розовый разрез»",
    tip: "QBZ-191 «Розовый разрез» · Immortal превью · личный профиль",
    gate: "creator" as const,
  },
  {
    id: "creator-immortal-c7a2-maple-neon",
    file: "immortal-c7a2-maple-neon-v1.png",
    label: "C7A2 «Кленовый неон»",
    tip: "C7A2 «Кленовый неон» · Immortal превью · личный профиль",
    gate: "creator" as const,
  },
  {
    id: "creator-immortal-c7a2-aurora-ice",
    file: "immortal-c7a2-aurora-ice-v1.png",
    label: "C7A2 «Аврора льда»",
    tip: "C7A2 «Аврора льда» · Immortal превью · личный профиль",
    gate: "creator" as const,
  },
  {
    id: "creator-immortal-malyuk-sunflower",
    file: "immortal-malyuk-sunflower-v1.png",
    label: "Малюк «Подсолнух»",
    tip: "Малюк «Подсолнух» · Immortal превью · личный профиль",
    gate: "creator" as const,
  },
  {
    id: "creator-immortal-malyuk-hex-tryzub",
    file: "immortal-malyuk-hex-tryzub-v1.png",
    label: "Малюк «Тризуб-соты»",
    tip: "Малюк «Тризуб-соты» · Immortal превью · личный профиль",
    gate: "creator" as const,
  },
  {
    id: "creator-immortal-ak74m-ember-hex",
    file: "immortal-ak74m-ember-hex-v1.png",
    label: "АК-74М «Тлеющий гекс»",
    tip: "АК-74М «Тлеющий гекс» · Immortal превью · личный профиль",
    gate: "creator" as const,
  },
] as const;

export type ProfilePatchId = (typeof PROFILE_PATCH_OPTIONS)[number]["id"];

export type ProfilePatchChoice = {
  id: ProfilePatchId;
  file: string;
  label: string;
  tip: string;
};

export const BP_L15_PATCH_ID = "bp-l15-keech" as const satisfies ProfilePatchId;
export const PUBLIC_100_VEHICLES_PATCH_ID =
  "public-100-vehicles-t62" as const satisfies ProfilePatchId;

type PatchGate =
  | "bp-l15"
  | "creator"
  | "public-vehicles-100"
  | "bp-hw2"
  | "event-day-kills"
  | "event-day-res";

function gateOf(opt: (typeof PROFILE_PATCH_OPTIONS)[number]): PatchGate {
  return opt.gate as PatchGate;
}

const BY_ID = new Map(
  PROFILE_PATCH_OPTIONS.map((o) => [o.id, o] as const)
);

export function isProfilePatchId(v: unknown): v is ProfilePatchId {
  return typeof v === "string" && BY_ID.has(v as ProfilePatchId);
}

export function normalizeProfilePatch(v: unknown): ProfilePatchId | null {
  if (v == null || v === "" || v === "none" || v === "default") return null;
  // снятый ПКМ «Громовой урожай» — больше не в каталоге
  if (v === "creator-event-pkm-harvest") return null;
  return isProfilePatchId(v) ? v : null;
}

export function profilePatchUrl(
  id: ProfilePatchId | null | undefined
): string | null {
  if (!id) return null;
  const opt = BY_ID.get(id);
  if (!opt) return null;
  const bust =
    id === "hw2-knife-hook" || id === "hw2-ak-pumpkin"
      ? "?v=blood1"
      : id === "creator-event-scar-lemon" || id === "creator-event-saiga-apple"
        ? "?v=fs6"
        : id === "creator-rpg7-orchard-harvest"
          ? "?v=orch4"
        : id.startsWith("bd-faction-")
          ? "?v=bd9"
          : id.startsWith("creator-immortal-")
            ? "?v=imm3"
            : "";
  return `/bp-assets/${opt.file}${bust}`;
}

export function profilePatchTip(id: ProfilePatchId): string {
  return BY_ID.get(id)?.tip || BY_ID.get(id)?.label || id;
}

export function profilePatchLabel(id: ProfilePatchId): string {
  return BY_ID.get(id)?.label || id;
}

export function profilePatchChoicesFor(opts: {
  steamId: string;
  unlocks: readonly string[];
}): ProfilePatchChoice[] {
  const unlocks = new Set(opts.unlocks);
  return PROFILE_PATCH_OPTIONS.filter((opt) => {
    // Каталог маркетплейса: после продажи пропадает у всех, включая Keech.
    if (MARKET_PATCH_IDS.has(opt.id)) {
      return unlocks.has(opt.id);
    }
    const gate = gateOf(opt);
    if (gate === "creator") {
      if (
        (opt.id === "creator-fruit-strike-ak-v2" ||
          opt.id === "creator-svd-faction-lord" ||
          opt.id === "creator-gp-drum-berry-lore" ||
          opt.id === "creator-rpg7-orchard-harvest") &&
        unlocks.has(opt.id)
      ) {
        return true;
      }
      return opts.steamId === SITE_CREATOR_STEAM_ID;
    }
    if (gate === "bp-l15") {
      return (
        unlocks.has(opt.id) ||
        unlocks.has("pb1-gold-nick") ||
        unlocks.has("pb1-profile-customize")
      );
    }
    if (gate === "bp-hw2") {
      return unlocks.has(opt.id) || opts.steamId === SITE_CREATOR_STEAM_ID;
    }
    if (gate === "public-vehicles-100") {
      return unlocks.has(opt.id);
    }
    if (gate === "event-day-kills" || gate === "event-day-res") {
      return unlocks.has(opt.id) || opts.steamId === SITE_CREATOR_STEAM_ID;
    }
    return false;
  }).map((opt) => ({
    id: opt.id,
    file: opt.file,
    label: opt.label,
    tip: opt.tip,
  }));
}

export function canUseProfilePatch(
  id: ProfilePatchId | null,
  opts: { steamId: string; unlocks: readonly string[] }
): boolean {
  if (!id) return true;
  return profilePatchChoicesFor(opts).some((opt) => opt.id === id);
}

export const PROFILE_PATCH_IDS = PROFILE_PATCH_OPTIONS.map(
  (o) => o.id
) as unknown as readonly ProfilePatchId[];
