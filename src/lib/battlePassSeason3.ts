/**
 * Season 3 · New Year Battle Pass — «Ночная смена в саду».
 * Окно: 14.12.2026 — 10.01.2027 (открытие по команде Alex).
 * Задания — Squad-механика (как S2): киллы/ноки/ревы/техника/тикеты/MVP.
 * Серверы в зачёт: PB1 / PB2 / TR1–TR5. Матч ≥80% времени.
 * После 25 — бесконечные уровни (повтор BBC).
 *
 * Награды:
 *   1 → 5 000 B$ (регистрация на сайте)
 *   ур. 10 → стиль ника «Салатовый»
 *   цикл с ур. 2: BBC 10 000 → B$ 1 000 → нашивка → случайный фон … до 24
 *   ур. 25 — статуэтка на полку.
 */

import type { BpLevel, BpReward } from "@/lib/battlePass";
import { BB_LIME_NICK_STYLE_ID } from "@/lib/profileNickStyles";

/** Черновик XP-скорера (бесконечные уровни / доп. прогресс). */
export const BP_S3_XP = {
  pb1: 12,
  pb2: 12,
  tr1: 10,
  tr2: 10,
  tr3: 10,
  tr4: 10,
  tr5: 10,
  infiniteStep: 400,
} as const;

export const BP_S3_BBC_AMOUNT = 10_000;
export const BP_S3_BD_AMOUNT = 1_000;
/** Ур. 1 — за регистрацию на сайте. */
export const BP_S3_L1_BD_AMOUNT = 5_000;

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

/**
 * Лестница 1–25 · Squad.
 * Мягкий вход → техника / тикеты / роли → комбо и финал.
 * Названия — «ночная смена»; задания — то, что реально есть в логах.
 */
export const BP_S3_LEVELS: BpLevel[] = [
  {
    level: 1,
    title: "Калитка смены",
    task: "Пройти регистрацию на сайте",
    hint: "Уже зарегистрирован — сразу ур. 2 · награда: 5 000 B$",
    target: 1,
    unit: "регистрация",
  },
  {
    level: 2,
    title: "Иней на прицеле",
    task: "4 нока за один матч",
    hint: "Награда: 10 000 BBC",
    target: 4,
    unit: "ноков",
  },
  {
    level: 3,
    title: "Три хлопка",
    task: "4 убийства за один матч",
    hint: "Награда: 1 000 B$",
    target: 4,
    unit: "убийств",
  },
  {
    level: 4,
    title: "Тост медика",
    task: "4 ревайва за один матч",
    hint: "Награда: нашивка M9 «Тост полночи»",
    target: 4,
    unit: "ревайвов",
  },
  {
    level: 5,
    title: "Первая победа двора",
    task: "Выиграть 1 матч",
    hint: "Смена команды после 5-й минуты → не в зачёт · награда: случайный фон",
    target: 1,
    unit: "победа",
  },
  {
    level: 6,
    title: "Снежный залп",
    task: "8 ноков за один матч",
    hint: "Награда: 10 000 BBC",
    target: 8,
    unit: "ноков",
  },
  {
    level: 7,
    title: "Очередь у ёлки",
    task: "8 убийств за один матч",
    hint: "Награда: 1 000 B$",
    target: 8,
    unit: "убийств",
  },
  {
    level: 8,
    title: "Пехотки под снегом",
    task: "Уничтожить 4 пехотки (накопительно на уровне)",
    hint:
      "Лёгкая техника: logi / транспорт / лёгкие вооружённые (не MRAP, не БТР/БМП, не танк) · награда: нашивка M4",
    target: 4,
    unit: "пехоток",
  },
  {
    level: 9,
    title: "Карманный медик",
    task: "10 ревайвов за один матч",
    hint: "Награда: случайный фон",
    target: 10,
    unit: "ревайвов",
  },
  {
    level: 10,
    title: "Три смены подряд",
    task: "Сыграть 3 матча (пока открыт этот уровень)",
    hint: "Матч ≥80% · награда: стиль ника «Салатовый»",
    target: 3,
    unit: "матчей",
  },
  {
    level: 11,
    title: "Полевой госпиталь",
    task: "25 ревайвов (накопительно на уровне)",
    hint: "Сумма ревов, пока открыт уровень · награда: 1 000 B$",
    target: 25,
    unit: "ревайвов",
  },
  {
    level: 12,
    title: "Зимний фронт",
    task: "Сыграть 2 зимние / лесные карты (накопительно на уровне)",
    hint:
      "Narva, Yehorivka, Gorodok, Mestia, Black Coast, Belaya · любой режим · ≥80% · награда: нашивка АК-74М",
    target: 2,
    unit: "карт",
  },
  {
    level: 13,
    title: "Сопля с мандаринами",
    task: "Уничтожить 1 соплю — logi с припасами (накопительно на уровне)",
    hint: "Только logi · любая фракция · награда: случайный фон",
    target: 1,
    unit: "соплей",
  },
  {
    level: 14,
    title: "Фейерверк по точкам",
    task: "12 убийств за один матч",
    hint: "Награда: 10 000 BBC",
    target: 12,
    unit: "убийств",
  },
  {
    level: 15,
    title: "Двойная логистика",
    task: "Уничтожить 2 сопли (накопительно на уровне)",
    hint: "Два logi на уровне · награда: 1 000 B$",
    target: 2,
    unit: "соплей",
  },
  {
    level: 16,
    title: "БТР под гирляндой",
    task: "Уничтожить 1 БТР / БМП (накопительно на уровне)",
    hint: "IFV/APC · не MRAP и не танк · награда: нож «Северный клык»",
    target: 1,
    unit: "БТР",
  },
  {
    level: 17,
    title: "Сотня курантов",
    task: "80 убийств (накопительно на уровне)",
    hint: "Сумма киллов, пока открыт уровень · награда: случайный фон",
    target: 80,
    unit: "убийств",
  },
  {
    level: 18,
    title: "Не сдаём двор",
    task: "Победить 2 карты подряд",
    hint:
      "Поражение → сброс · смена команды после 5-й минуты → не в зачёт · награда: 10 000 BBC",
    target: 2,
    unit: "побед",
  },
  {
    level: 19,
    title: "Танк на площади",
    task: "Уничтожить 1 танк (накопительно на уровне)",
    hint: "Награда: 1 000 B$",
    target: 1,
    unit: "танков",
  },
  {
    level: 20,
    title: "Пять смен",
    task: "Сыграть 5 матчей (пока открыт этот уровень)",
    hint: "Матч ≥80% · награда: C7A2 «Кленовый неон»",
    target: 5,
    unit: "матчей",
  },
  {
    level: 21,
    title: "Холодная голова",
    task: "Закончить матч с ≥8 убийствами и ≤2 смертями",
    hint: "Награда: случайный фон",
    target: 1,
    unit: "матч",
  },
  {
    level: 22,
    title: "MVP под ёлкой",
    task: "Заработать 1 MVP Медик или MVP Убийца",
    hint: "Любой из двух MVP с матча · награда: 10 000 BBC",
    target: 1,
    unit: "MVP",
  },
  {
    level: 23,
    title: "Штурм HAB",
    task: "За один матч: 10 убийств, 5 ревайвов и победа команды",
    hint: "Всё в одном матче · награда: 1 000 B$",
    target: 1,
    unit: "матч",
  },
  {
    level: 24,
    title: "Разгром тикетов",
    task: "Победить с разницей более 120 тикетов",
    hint:
      "Смена команды после 5-й минуты → не в зачёт · награда: QBZ «Оранжевый вольт»",
    target: 1,
    unit: "матч",
  },
  {
    level: 25,
    title: "Новогодняя жатва",
    task: "За один матч: 12 убийств и победа команды",
    hint: "Финал · статуэтка «Ёлка Ночная смена» на полку",
    target: 1,
    unit: "матч",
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
  rewardName: "10 000 BBC · повтор",
} as const;

const BBC_IMG = "/market-cases/case-loot-bbc-20k.png";
const BD_IMG = "/market-cases/case-loot-bd-1m.png";
const BG_RANDOM_IMG = "/profile-bgs/ny2027-bg-02-velvet-fir.jpg";
export const BP_S3_TROPHY_ID = "ny3-trophy-tree" as const;
export const BP_S3_TROPHY_IMG =
  "/bp-ny/ny3-trophy-tree-podium-cutout.png?v=1";

function buildS3Rewards(): BpReward[] {
  const out: BpReward[] = [
    {
      level: 1,
      id: "ny3-bd-l1",
      name: `${BP_S3_L1_BD_AMOUNT.toLocaleString("ru-RU")} B$`,
      short: "B$",
      kind: "bd",
      amount: BP_S3_L1_BD_AMOUNT,
      preview: `Черничные доллары на личный баланс · ${BP_S3_L1_BD_AMOUNT.toLocaleString("ru-RU")} B$`,
      hover: `${BP_S3_L1_BD_AMOUNT.toLocaleString("ru-RU")} B$ · ур. 1 · регистрация на сайте`,
      image: BD_IMG,
    },
  ];
  for (let level = 2; level <= 24; level++) {
    if (level === 10) {
      out.push({
        level: 10,
        id: BB_LIME_NICK_STYLE_ID,
        name: "Салатовый",
        short: "Стиль ника",
        kind: "nick",
        preview:
          "Металлический салатовый стиль ника для рейтингов паблика, КВ и тренировок. Ставится и снимается в «Кастомизация профиля»",
        hover: "Салатовый · ур. 10 Battle Pass Season 3",
      });
      continue;
    }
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
