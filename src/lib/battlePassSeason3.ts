/**
 * Season 3 · New Year Battle Pass — «Ночная смена в саду».
 * Окно: 14.12.2026 — 10.01.2027 (открытие по команде Alex).
 * XP: PB1 / PB2 / TR1–TR5. После 25 — бесконечные уровни (повтор BBC).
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

/**
 * Уровни 1–25: задания в духе S2, тематика новогодней смены.
 * target = XP до следующего уровня (накопительно на уровне).
 */
export const BP_S3_LEVELS: BpLevel[] = [
  {
    level: 1,
    title: "Калитка",
    task: "Набрать 40 XP (PB1 / PB2 / TR1–TR5)",
    hint: "Матч в зачёт при ≥80% времени в игре",
    target: 40,
    unit: "XP",
  },
  {
    level: 2,
    title: "Иней",
    task: "Набрать 60 XP",
    target: 60,
    unit: "XP",
  },
  {
    level: 3,
    title: "Гирлянда",
    task: "Набрать 80 XP",
    target: 80,
    unit: "XP",
  },
  {
    level: 4,
    title: "Тост",
    task: "Набрать 100 XP",
    target: 100,
    unit: "XP",
  },
  {
    level: 5,
    title: "Мандарин",
    task: "Набрать 120 XP",
    hint: "Награда: M9 «Тост полночи»",
    target: 120,
    unit: "XP",
  },
  {
    level: 6,
    title: "Смена+",
    task: "Набрать 140 XP",
    target: 140,
    unit: "XP",
  },
  {
    level: 7,
    title: "Двор",
    task: "Набрать 160 XP",
    target: 160,
    unit: "XP",
  },
  {
    level: 8,
    title: "Снежок",
    task: "Набрать 180 XP",
    target: 180,
    unit: "XP",
  },
  {
    level: 9,
    title: "Караул",
    task: "Набрать 200 XP",
    target: 200,
    unit: "XP",
  },
  {
    level: 10,
    title: "Полночь",
    task: "Набрать 220 XP",
    hint: "Награда: M4 «Мандариновый караул»",
    target: 220,
    unit: "XP",
  },
  {
    level: 11,
    title: "Оркестр",
    task: "Набрать 240 XP",
    target: 240,
    unit: "XP",
  },
  {
    level: 12,
    title: "Пурга",
    task: "Набрать 260 XP",
    target: 260,
    unit: "XP",
  },
  {
    level: 13,
    title: "Склад",
    task: "Набрать 280 XP",
    target: 280,
    unit: "XP",
  },
  {
    level: 14,
    title: "Фейерверк",
    task: "Набрать 300 XP",
    target: 300,
    unit: "XP",
  },
  {
    level: 15,
    title: "Гирлянда двора",
    task: "Набрать 320 XP",
    hint: "Награда: АК-74М «Гирлянда двора»",
    target: 320,
    unit: "XP",
  },
  {
    level: 16,
    title: "Север",
    task: "Набрать 340 XP",
    target: 340,
    unit: "XP",
  },
  {
    level: 17,
    title: "Звезда",
    task: "Набрать 360 XP",
    target: 360,
    unit: "XP",
  },
  {
    level: 18,
    title: "Куранты",
    task: "Набрать 380 XP",
    target: 380,
    unit: "XP",
  },
  {
    level: 19,
    title: "Залп",
    task: "Набрать 400 XP",
    target: 400,
    unit: "XP",
  },
  {
    level: 20,
    title: "Клык",
    task: "Набрать 420 XP",
    hint: "Награда: Нож «Северный клык»",
    target: 420,
    unit: "XP",
  },
  {
    level: 21,
    title: "Клён",
    task: "Набрать 440 XP",
    hint: "Награда: C7A2 «Кленовый неон»",
    target: 440,
    unit: "XP",
  },
  {
    level: 22,
    title: "Аврора",
    task: "Набрать 460 XP",
    hint: "Награда: C7A2 «Аврора льда»",
    target: 460,
    unit: "XP",
  },
  {
    level: 23,
    title: "Вольт",
    task: "Набрать 480 XP",
    hint: "Награда: QBZ-191 «Оранжевый вольт» · Immortal",
    target: 480,
    unit: "XP",
  },
  {
    level: 24,
    title: "Разрез",
    task: "Набрать 500 XP",
    hint: "Награда: QBZ-191 «Розовый разрез» · Immortal",
    target: 500,
    unit: "XP",
  },
  {
    level: 25,
    title: "Новогодняя жатва",
    task: "Набрать 520 XP",
    hint: "Финал сезона · статуэтка",
    target: 520,
    unit: "XP",
  },
];

/** После 25 — бесконечные уровни (UI показывает «26+»). */
export const BP_S3_INFINITE = {
  fromLevel: 26,
  title: "Смена+",
  task: "Набрать 400 XP",
  target: 400,
  unit: "XP",
  rewardShort: "BBC",
  rewardName: "Черничные монеты · повтор",
} as const;

/**
 * Награды:
 * 5/10/15/20 — наши 4 NY Immortal (~25k B$ на площадке)
 * 21–24 — 4 скина с Жатвы (C7A2 + QBZ Immortal 100k-класс на конце)
 * 25 — статуэтка финала
 */
export const BP_S3_REWARDS: BpReward[] = [
  {
    level: 5,
    id: "bp-ny3-immortal-m9-midnight-toast",
    name: "M9 «Тост полночи»",
    short: "Пистолет",
    kind: "customize",
    preview:
      "Immortal-нашивка M9 у ника. Ставится в «Кастомизация профиля» · продажа на площадке ≈ 25 000 B$",
    hover: "M9 «Тост полночи» · ур. 5 Battle Pass Season 3",
    image: "/bp-assets/nick-flat/bp-ny3-immortal-m9-midnight-toast-v1.png?v=flat12",
  },
  {
    level: 10,
    id: "bp-ny3-immortal-m4-mandarin-watch",
    name: "M4 «Мандариновый караул»",
    short: "Пушка",
    kind: "customize",
    preview:
      "Immortal-нашивка M4 у ника · продажа на площадке ≈ 25 000 B$",
    hover: "M4 «Мандариновый караул» · ур. 10 Battle Pass Season 3",
    image: "/bp-assets/nick-flat/bp-ny3-immortal-m4-mandarin-watch-v1.png?v=flat12",
  },
  {
    level: 15,
    id: "bp-ny3-immortal-ak74-orchard-lights",
    name: "АК-74М «Гирлянда двора»",
    short: "Пушка",
    kind: "customize",
    preview:
      "Immortal-нашивка АК-74М у ника · продажа на площадке ≈ 25 000 B$",
    hover: "АК-74М «Гирлянда двора» · ур. 15 Battle Pass Season 3",
    image: "/bp-assets/nick-flat/bp-ny3-immortal-ak74-orchard-lights-v1.png?v=flat12",
  },
  {
    level: 20,
    id: "bp-ny3-immortal-knife-north-fang",
    name: "Нож «Северный клык»",
    short: "Нож",
    kind: "customize",
    preview:
      "Карамбит Immortal у ника · продажа на площадке ≈ 25 000 B$",
    hover: "Нож «Северный клык» · ур. 20 Battle Pass Season 3",
    image: "/bp-assets/nick-flat/bp-ny3-immortal-knife-north-fang-v1.png?v=flat12",
  },
  {
    level: 21,
    id: "creator-immortal-c7a2-maple-neon",
    name: "C7A2 «Кленовый неон»",
    short: "Rare",
    kind: "customize",
    preview: "Нашивка C7A2 из Жатвы · последние уровни сезона",
    hover: "C7A2 «Кленовый неон» · ур. 21 Battle Pass Season 3",
    image: "/bp-assets/nick-flat/immortal-c7a2-maple-neon-v1.png?v=flat12",
  },
  {
    level: 22,
    id: "creator-immortal-c7a2-aurora-ice",
    name: "C7A2 «Аврора льда»",
    short: "Rare",
    kind: "customize",
    preview: "Нашивка C7A2 из Жатвы · последние уровни сезона",
    hover: "C7A2 «Аврора льда» · ур. 22 Battle Pass Season 3",
    image: "/bp-assets/nick-flat/immortal-c7a2-aurora-ice-v1.png?v=flat12",
  },
  {
    level: 23,
    id: "creator-immortal-qbz191-orange-volt",
    name: "QBZ-191 «Оранжевый вольт»",
    short: "Immortal",
    kind: "customize",
    preview:
      "Immortal QBZ · класс ≈ 100 000 B$ на площадке · последние уровни BP",
    hover: "QBZ-191 «Оранжевый вольт» · ур. 23 Battle Pass Season 3",
    image: "/bp-assets/nick-flat/immortal-qbz191-orange-volt-v1.png?v=flat12",
  },
  {
    level: 24,
    id: "creator-immortal-qbz191-pink-slash",
    name: "QBZ-191 «Розовый разрез»",
    short: "Immortal",
    kind: "customize",
    preview:
      "Immortal QBZ · класс ≈ 100 000 B$ на площадке · последние уровни BP",
    hover: "QBZ-191 «Розовый разрез» · ур. 24 Battle Pass Season 3",
    image: "/bp-assets/nick-flat/immortal-qbz191-pink-slash-v1.png?v=flat12",
  },
  {
    level: 25,
    id: "ny3-finale-ornament",
    name: "Ёлочный заряд",
    short: "Статуэтка",
    kind: "medal",
    preview:
      "Финиш Season 3 — статуэтка на полке профиля (арт подставим к открытию)",
    hover: "Ёлочный заряд · ур. 25 Battle Pass Season 3",
    image: "/bp-ny/preview-dawn-orchard-4k.jpg",
  },
];

export const BP_S3_HERO_ART = "/bp-ny/preview-dawn-orchard-4k.jpg";
export const BP_S3_IDLE_ART = "/bp-ny/preview-dawn-orchard-4k.jpg";

export function s3RewardFullImage(reward: BpReward): string {
  return reward.image || BP_S3_IDLE_ART;
}

export function s3RewardMileImage(reward: BpReward): string {
  return reward.image || BP_S3_IDLE_ART;
}
