/**
 * Season 3 · New Year Battle Pass — «Ночная смена в саду».
 * Окно: 14.12.2026 — 10.01.2027 (открытие по команде Alex).
 * XP: PB1 / PB2 / TR1–TR5. После 25 — бесконечные уровни (повтор BBC).
 *
 * Награды (цикл с ур. 2):
 *   2 → 10 000 BBC
 *   3 → 1 000 B$ (черничные доллары)
 *   4 → нашивка
 *   5 → случайный фон из всех доступных
 *   … и так до 24; ур. 1 — пусто; ур. 25 — статуэтка на полку.
 */

import type { BpLevel, BpReward } from "@/lib/battlePass";

/** XP за матч ≥80% на сервере (черновик скорера). */
export const BP_S3_XP = {
  pb1: 12,
  pb2: 12,
  tr1: 10,
  tr2: 10,
  tr3: 10,
  tr4: 10,
  tr5: 10,
  /** После 25 ур. каждый следующий уровень */
  infiniteStep: 400,
} as const;

export const BP_S3_BBC_AMOUNT = 10_000;
export const BP_S3_BD_AMOUNT = 1_000;

/** Нашивки на уровнях 4 / 8 / 12 / 16 / 20 / 24. */
const S3_PATCHES: Array<{
  level: number;
  id: string;
  name: string;
  short: string;
  image: string;
  preview: string;
}> = [
  {
    level: 4,
    id: "bp-ny3-immortal-m9-midnight-toast",
    name: "M9 «Тост полночи»",
    short: "Пистолет",
    image: "/bp-assets/nick-flat/bp-ny3-immortal-m9-midnight-toast-v1.png?v=flat12",
    preview: "Immortal-нашивка M9 у ника · продажа на площадке ≈ 25 000 B$",
  },
  {
    level: 8,
    id: "bp-ny3-immortal-m4-mandarin-watch",
    name: "M4 «Мандариновый караул»",
    short: "Пушка",
    image: "/bp-assets/nick-flat/bp-ny3-immortal-m4-mandarin-watch-v1.png?v=flat12",
    preview: "Immortal-нашивка M4 у ника · продажа на площадке ≈ 25 000 B$",
  },
  {
    level: 12,
    id: "bp-ny3-immortal-ak74-orchard-lights",
    name: "АК-74М «Гирлянда двора»",
    short: "Пушка",
    image: "/bp-assets/nick-flat/bp-ny3-immortal-ak74-orchard-lights-v1.png?v=flat12",
    preview: "Immortal-нашивка АК-74М у ника · продажа на площадке ≈ 25 000 B$",
  },
  {
    level: 16,
    id: "bp-ny3-immortal-knife-north-fang",
    name: "Нож «Северный клык»",
    short: "Нож",
    image: "/bp-assets/nick-flat/bp-ny3-immortal-knife-north-fang-v1.png?v=flat12",
    preview: "Карамбит Immortal у ника · продажа на площадке ≈ 25 000 B$",
  },
  {
    level: 20,
    id: "creator-immortal-c7a2-maple-neon",
    name: "C7A2 «Кленовый неон»",
    short: "Rare",
    image: "/bp-assets/nick-flat/immortal-c7a2-maple-neon-v1.png?v=flat12",
    preview: "Нашивка C7A2 из Жатвы · mid-tier Immortal сезона",
  },
  {
    level: 24,
    id: "creator-immortal-qbz191-orange-volt",
    name: "QBZ-191 «Оранжевый вольт»",
    short: "Immortal",
    image: "/bp-assets/nick-flat/immortal-qbz191-orange-volt-v1.png?v=flat12",
    preview: "Immortal QBZ · класс ≈ 100 000 B$ на площадке",
  },
];

const S3_LEVEL_TITLES: Record<number, { title: string; hint?: string }> = {
  1: { title: "Калитка" },
  2: { title: "Иней", hint: "Награда: 10 000 BBC" },
  3: { title: "Гирлянда", hint: "Награда: 1 000 B$" },
  4: { title: "Тост", hint: "Награда: нашивка M9" },
  5: { title: "Мандарин", hint: "Награда: случайный фон" },
  6: { title: "Смена+", hint: "Награда: 10 000 BBC" },
  7: { title: "Двор", hint: "Награда: 1 000 B$" },
  8: { title: "Снежок", hint: "Награда: нашивка M4" },
  9: { title: "Караул", hint: "Награда: случайный фон" },
  10: { title: "Полночь", hint: "Награда: 10 000 BBC" },
  11: { title: "Оркестр", hint: "Награда: 1 000 B$" },
  12: { title: "Пурга", hint: "Награда: нашивка АК-74М" },
  13: { title: "Склад", hint: "Награда: случайный фон" },
  14: { title: "Фейерверк", hint: "Награда: 10 000 BBC" },
  15: { title: "Гирлянда двора", hint: "Награда: 1 000 B$" },
  16: { title: "Север", hint: "Награда: нож Immortal" },
  17: { title: "Звезда", hint: "Награда: случайный фон" },
  18: { title: "Куранты", hint: "Награда: 10 000 BBC" },
  19: { title: "Залп", hint: "Награда: 1 000 B$" },
  20: { title: "Клён", hint: "Награда: C7A2 Immortal" },
  21: { title: "Аврора", hint: "Награда: случайный фон" },
  22: { title: "Вольт", hint: "Награда: 10 000 BBC" },
  23: { title: "Разрез", hint: "Награда: 1 000 B$" },
  24: { title: "Жатва", hint: "Награда: QBZ Immortal" },
  25: { title: "Новогодняя жатва", hint: "Финал · статуэтка на полку" },
};

/**
 * Уровни 1–25: XP-лестница. target = XP до следующего уровня.
 */
export const BP_S3_LEVELS: BpLevel[] = Array.from({ length: 25 }, (_, i) => {
  const level = i + 1;
  const meta = S3_LEVEL_TITLES[level]!;
  return {
    level,
    title: meta.title,
    task:
      level === 1
        ? "Набрать 40 XP (PB1 / PB2 / TR1–TR5)"
        : `Набрать ${40 + (level - 1) * 20} XP`,
    hint:
      level === 1
        ? "Матч в зачёт при ≥80% времени в игре"
        : meta.hint,
    target: 40 + (level - 1) * 20,
    unit: "XP",
  };
});

/** После 25 — бесконечные уровни (UI показывает «26+»). */
export const BP_S3_INFINITE = {
  fromLevel: 26,
  title: "Смена+",
  task: "Набрать 400 XP",
  target: 400,
  unit: "XP",
  rewardShort: "BBC",
  rewardName: "10 000 BBC · повтор",
} as const;

const BBC_IMG = "/market-cases/case-loot-bbc-20k.png";
const BD_IMG = "/market-cases/case-loot-bd-1m.png";
const BG_RANDOM_IMG = "/profile-bgs/ny2027-bg-02-velvet-fir.jpg";
export const BP_S3_TROPHY_ID = "ny3-trophy-tree" as const;
export const BP_S3_TROPHY_IMG =
  "/bp-ny/ny3-trophy-tree-podium-cutout.png?v=1";

function buildS3Rewards(): BpReward[] {
  const out: BpReward[] = [];
  for (let level = 2; level <= 24; level++) {
    const slot = ((level - 2) % 4) + 1; // 1=BBC, 2=BD, 3=patch, 4=bg
    if (slot === 1) {
      out.push({
        level,
        id: `ny3-bbc-l${level}`,
        name: `${BP_S3_BBC_AMOUNT.toLocaleString("ru-RU")} BBC`,
        short: "BBC",
        kind: "bbc",
        amount: BP_S3_BBC_AMOUNT,
        preview: `На личный баланс · ${BP_S3_BBC_AMOUNT.toLocaleString("ru-RU")} BBC`,
        hover: `${BP_S3_BBC_AMOUNT.toLocaleString("ru-RU")} BBC · ур. ${level} Battle Pass Season 3`,
        image: BBC_IMG,
      });
    } else if (slot === 2) {
      out.push({
        level,
        id: `ny3-bd-l${level}`,
        name: `${BP_S3_BD_AMOUNT.toLocaleString("ru-RU")} B$`,
        short: "B$",
        kind: "bd",
        amount: BP_S3_BD_AMOUNT,
        preview: `Черничные доллары на личный баланс · ${BP_S3_BD_AMOUNT.toLocaleString("ru-RU")} B$`,
        hover: `${BP_S3_BD_AMOUNT.toLocaleString("ru-RU")} B$ · ур. ${level} Battle Pass Season 3`,
        image: BD_IMG,
      });
    } else if (slot === 3) {
      const patch = S3_PATCHES.find((p) => p.level === level);
      if (!patch) continue;
      out.push({
        level,
        id: patch.id,
        name: patch.name,
        short: patch.short,
        kind: "customize",
        preview: patch.preview,
        hover: `${patch.name} · ур. ${level} Battle Pass Season 3`,
        image: patch.image,
      });
    } else {
      out.push({
        level,
        id: `ny3-bg-random-l${level}`,
        name: "Случайный фон",
        short: "Фон",
        kind: "bg",
        preview:
          "Случайный фон профиля из всех доступных в каталоге. Остаётся в списке фонов навсегда",
        hover: `Случайный фон · ур. ${level} Battle Pass Season 3`,
        image: BG_RANDOM_IMG,
      });
    }
  }
  out.push({
    level: 25,
    id: BP_S3_TROPHY_ID,
    name: "Ёлка «Ночная смена»",
    short: "Статуэтка",
    kind: "medal",
    preview:
      "Финиш Season 3 — ёлка на золотом подиуме BattlePass Season 3. Ставится на полку профиля",
    hover: "Ёлка «Ночная смена» · ур. 25 Battle Pass Season 3",
    image: BP_S3_TROPHY_IMG,
  });
  return out;
}

export const BP_S3_REWARDS: BpReward[] = buildS3Rewards();

export const BP_S3_HERO_ART = "/bp-ny/preview-dawn-orchard-4k.jpg";
export const BP_S3_IDLE_ART = "/bp-ny/preview-dawn-orchard-4k.jpg";

export function s3RewardFullImage(reward: BpReward): string {
  if (reward.id === BP_S3_TROPHY_ID) return BP_S3_TROPHY_IMG;
  return reward.image || BP_S3_IDLE_ART;
}

export function s3RewardMileImage(reward: BpReward): string {
  if (reward.id === BP_S3_TROPHY_ID) return BP_S3_TROPHY_IMG;
  return reward.image || BP_S3_IDLE_ART;
}
