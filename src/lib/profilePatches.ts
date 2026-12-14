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
  // Дроп Жатвы Черники · v2 (+ creator-превью до дропа)
  {
    id: "creator-immortal-qbz191-orange-volt",
    file: "immortal-qbz191-orange-volt-v1.png",
    label: "QBZ-191 «Оранжевый вольт»",
    tip: "QBZ-191 «Оранжевый вольт» · Immortal · Жатва v2 · продажа по цене площадки",
    gate: "creator" as const,
  },
  {
    id: "creator-immortal-qbz191-pink-slash",
    file: "immortal-qbz191-pink-slash-v1.png",
    label: "QBZ-191 «Розовый разрез»",
    tip: "QBZ-191 «Розовый разрез» · Immortal · Жатва v2 · продажа по цене площадки",
    gate: "creator" as const,
  },
  {
    id: "creator-immortal-c7a2-maple-neon",
    file: "immortal-c7a2-maple-neon-v1.png",
    label: "C7A2 «Кленовый неон»",
    tip: "C7A2 «Кленовый неон» · Rare · Жатва v2 / Ивент дня · продажа по цене площадки",
    gate: "creator" as const,
  },
  {
    id: "creator-immortal-c7a2-aurora-ice",
    file: "immortal-c7a2-aurora-ice-v1.png",
    label: "C7A2 «Аврора льда»",
    tip: "C7A2 «Аврора льда» · Rare · Жатва v2 / Ивент дня · продажа по цене площадки",
    gate: "creator" as const,
  },
  {
    id: "creator-immortal-malyuk-sunflower",
    file: "immortal-malyuk-sunflower-v1.png",
    label: "Малюк «Подсолнух»",
    tip: "Малюк «Подсолнух» · Rare · Жатва v2 / Ивент дня · продажа по цене площадки",
    gate: "creator" as const,
  },
  {
    id: "creator-immortal-malyuk-hex-tryzub",
    file: "immortal-malyuk-hex-tryzub-v1.png",
    label: "Малюк «Тризуб-соты»",
    tip: "Малюк «Тризуб-соты» · Rare · Жатва v2 / Ивент дня · продажа по цене площадки",
    gate: "creator" as const,
  },
  {
    id: "creator-immortal-ak74m-ember-hex",
    file: "immortal-ak74m-ember-hex-v1.png",
    label: "АК-74М «Тлеющий гекс»",
    tip: "АК-74М «Тлеющий гекс» · Rare · Жатва v2 / Ивент дня · продажа по цене площадки",
    gate: "creator" as const,
  },
  // Превью · Новый год 2027 · кейс позже (пока только профиль Keech)
  {
    id: "ny2027-arcana-m110-aurora",
    file: "ny2027-arcana-m110-aurora-v3.png",
    label: "M110 «Северное сияние»",
    tip: "M110 SASS «Северное сияние» · Arcana · только из Новогоднего кейса · продажа на площадке",
    gate: "creator" as const,
  },
  {
    id: "ny2027-immortal-m4-midnight-crown",
    file: "ny2027-immortal-m4-midnight-crown-v3.png",
    label: "M4 «Корона полночи»",
    tip: "M4 «Корона полночи» · Immortal · Новогодний кейс / площадка",
    gate: "creator" as const,
  },
  {
    id: "ny2027-immortal-m249-snowfall",
    file: "ny2027-immortal-m249-snowfall-v3.png",
    label: "M249 «Снегопад»",
    tip: "M249 SAW «Снегопад» · Immortal · Новогодний кейс / площадка",
    gate: "creator" as const,
  },
  {
    id: "ny2027-rare-g36-frost",
    file: "ny2027-rare-g36-frost-v3.png",
    label: "G3 «Иней»",
    tip: "G3 «Иней» · Интересное · Новогодний кейс / площадка",
    gate: "creator" as const,
  },
  {
    id: "ny2027-rare-l129a1-polar-hunter",
    file: "ny2027-rare-l129a1-polar-hunter-v3.png",
    label: "L129A1 «Полярный охотник»",
    tip: "L129A1 «Полярный охотник» · Интересное · Новогодний кейс / площадка",
    gate: "creator" as const,
  },
  {
    id: "ny2027-rare-m9-champagne",
    file: "ny2027-rare-m9-champagne-v3.png",
    label: "M9 «Шампанское»",
    tip: "M9 «Шампанское» · Rare · Новогодний кейс / площадка",
    gate: "creator" as const,
  },
  {
    id: "ny2027-rare-mp443-frost-grach",
    file: "ny2027-rare-mp443-frost-grach-v3.png",
    label: "MP-443 «Морозный грач»",
    tip: "MP-443 «Морозный грач» · Rare · Новогодний кейс / площадка",
    gate: "creator" as const,
  },
  {
    id: "ny2027-common-m72-cracker",
    file: "ny2027-common-m72-cracker-v3.png",
    label: "M72 «Хлопушка»",
    tip: "M72 LAW «Хлопушка» · Common · Новогодний кейс / площадка",
    gate: "creator" as const,
  },
  {
    id: "ny2027-common-at4-garland",
    file: "ny2027-common-at4-garland-v3.png",
    label: "AT4 «Гирлянда»",
    tip: "AT4 «Гирлянда» · Common · Новогодний кейс / площадка",
    gate: "creator" as const,
  },
  // NY BP S3 Immortal — только инвентарь (площадка после ОКра Alex)
  {
    id: "bp-ny3-immortal-m4-mandarin-watch",
    file: "bp-ny3-immortal-m4-mandarin-watch-v1.png",
    label: "M4 «Мандариновый караул»",
    tip: "M4 «Мандариновый караул» · Immortal · NY Battle Pass S3 / площадка",
    gate: "bp-ny3" as const,
  },
  {
    id: "bp-ny3-immortal-ak74-orchard-lights",
    file: "bp-ny3-immortal-ak74-orchard-lights-v1.png",
    label: "АК-74М «Гирлянда двора»",
    tip: "АК-74М «Гирлянда двора» · Immortal · NY Battle Pass S3 / площадка",
    gate: "bp-ny3" as const,
  },
  {
    id: "bp-ny3-immortal-m9-midnight-toast",
    file: "bp-ny3-immortal-m9-midnight-toast-v1.png",
    label: "M9 «Тост полночи»",
    tip: "M9 «Тост полночи» · Immortal · NY Battle Pass S3 / площадка",
    gate: "bp-ny3" as const,
  },
  {
    id: "bp-ny3-immortal-knife-north-fang",
    file: "bp-ny3-immortal-knife-north-fang-v1.png",
    label: "Нож «Северный клык»",
    tip: "Карамбит «Северный клык» · Immortal · NY Battle Pass S3 / площадка",
    gate: "bp-ny3" as const,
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
/** Снята с сайта 2026-11-28 — только для cleanup unlock/stock. */
export const REMOVED_PUBLIC_100_VEHICLES_PATCH_ID =
  "public-100-vehicles-t62" as const;

type PatchGate =
  | "bp-l15"
  | "creator"
  | "bp-hw2"
  | "bp-ny3"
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
  // снятый Т-62 «Неоновый урожай»
  if (v === REMOVED_PUBLIC_100_VEHICLES_PATCH_ID) return null;
  return isProfilePatchId(v) ? v : null;
}

export function profilePatchUrl(
  id: ProfilePatchId | null | undefined
): string | null {
  if (!id) return null;
  const opt = BY_ID.get(id);
  if (!opt) return null;
  // nick-flat/ = hard binary cutouts, no baked bloom (idle flat; glow only on hover)
  return `/bp-assets/nick-flat/${opt.file}?v=flat12`;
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
          opt.id === "creator-rpg7-orchard-harvest" ||
          opt.id.startsWith("creator-immortal-")) &&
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
    if (gate === "bp-ny3") {
      // Пока не на площадке: только unlock (инвентарь) или Keech для QA.
      return unlocks.has(opt.id) || opts.steamId === SITE_CREATOR_STEAM_ID;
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
