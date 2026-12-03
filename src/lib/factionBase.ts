/**
 * База фракции (Tarkov-like). Каталог построек + цены + локальный стейт уровней.
 * Сейчас используется тестовой «Норой»; позже — любой фракции.
 */
import { promises as fs } from "fs";
import path from "path";
import { BD_MARK } from "@/lib/blueberryDollar";
import { SECRET_FACTION_SLUG } from "@/lib/secretFaction";

export type FactionBaseModuleKey =
  | "farm"
  | "wire"
  | "stash"
  | "vault"
  | "hq"
  | "buy"
  | "sell";

export type FactionBaseModuleDef = {
  key: FactionBaseModuleKey;
  name: string;
  maxLevel: number;
  /** Кратко на карточке */
  blurb: string;
  /** Эффект на уровне L (1..max) */
  effectAt: (level: number) => string;
  /** Стоимость перехода на уровень L (1..max) */
  costTo: (level: number) => number;
  /** Позиция на схеме (% left/top) */
  x: number;
  y: number;
};

/** Черновые цены — специально тяжело. */
export const FACTION_BASE_MODULES: FactionBaseModuleDef[] = [
  {
    key: "farm",
    name: "Спальня",
    maxLevel: 5,
    blurb: "Койки и шкафчики · буст гринда TR",
    x: 8,
    y: 50,
    effectAt: (l) => `+${l * 5}% к гринду игроков за тренировку`,
    costTo: (l) => [0, 400_000, 900_000, 1_800_000, 3_500_000, 7_000_000][l] || 0,
  },
  {
    key: "wire",
    name: "Узел связи",
    maxLevel: 5,
    blurb: "Рации и мониторы · комиссия переводов ↓",
    x: 22,
    y: 50,
    effectAt: (l) =>
      `Комиссия перевода для членов: ${Math.max(0, 5 - l)}% (было 5%)`,
    costTo: (l) => [0, 300_000, 700_000, 1_400_000, 2_800_000, 5_500_000][l] || 0,
  },
  {
    key: "stash",
    name: "Оружейка",
    maxLevel: 5,
    blurb: "Стеллажи и ящики · скидка на кейсы",
    x: 36,
    y: 50,
    effectAt: (l) => `−${l * 5}% к цене кейсов для участников фракции`,
    costTo: (l) => [0, 350_000, 800_000, 1_600_000, 3_200_000, 6_500_000][l] || 0,
  },
  {
    key: "vault",
    name: "Касса",
    maxLevel: 10,
    blurb: "Сейф за решёткой · пассив в 12:00 МСК",
    x: 50,
    y: 50,
    effectAt: (l) =>
      `+${(l * 50_000).toLocaleString("ru-RU")} ${BD_MARK} в казну каждый день в 12:00 МСК`,
    costTo: (l) =>
      [
        0, 1_500_000, 2_500_000, 4_000_000, 6_500_000, 10_000_000, 15_000_000,
        22_000_000, 32_000_000, 45_000_000, 65_000_000,
      ][l] || 0,
  },
  {
    key: "hq",
    name: "Штаб",
    maxLevel: 3,
    blurb: "Карта и стол брифинга · grace гонки",
    x: 64,
    y: 50,
    effectAt: (l) => `+${l * 8} ч на выбор игрока при провале гонки`,
    costTo: (l) => [0, 800_000, 2_000_000, 5_000_000][l] || 0,
  },
  {
    key: "buy",
    name: "Приёмка",
    maxLevel: 5,
    blurb: "Входящие коробки · скидка покупок на ТП",
    x: 78,
    y: 50,
    effectAt: (l) => `−${l * 2}% к цене покупки на торговой площадке`,
    costTo: (l) => [0, 500_000, 1_100_000, 2_200_000, 4_500_000, 9_000_000][l] || 0,
  },
  {
    key: "sell",
    name: "Отгрузка",
    maxLevel: 5,
    blurb: "Исходящий штабель · наценка продаж на ТП",
    x: 92,
    y: 50,
    effectAt: (l) => `+${l * 2}% к цене продажи на торговой площадке`,
    costTo: (l) => [0, 500_000, 1_100_000, 2_200_000, 4_500_000, 9_000_000][l] || 0,
  },
];
export type FactionBaseLevels = Record<FactionBaseModuleKey, number>;

export function emptyBaseLevels(): FactionBaseLevels {
  return {
    farm: 0,
    wire: 0,
    stash: 0,
    vault: 0,
    hq: 0,
    buy: 0,
    sell: 0,
  };
}

function statePath(slug: string): string {
  const root = process.env.FACTION_BASE_DIR || path.join(process.cwd(), "data", "faction-base");
  return path.join(root, `${slug}.json`);
}

export async function readBaseLevels(slug: string): Promise<FactionBaseLevels> {
  const base = emptyBaseLevels();
  try {
    const raw = await fs.readFile(statePath(slug), "utf8");
    const parsed = JSON.parse(raw) as Partial<FactionBaseLevels>;
    for (const m of FACTION_BASE_MODULES) {
      const n = Math.max(0, Math.min(m.maxLevel, Math.round(Number(parsed[m.key]) || 0)));
      base[m.key] = n;
    }
  } catch {
    /* missing = all zero */
  }
  return base;
}

export async function writeBaseLevels(slug: string, levels: FactionBaseLevels): Promise<void> {
  const file = statePath(slug);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(levels, null, 2), "utf8");
  await fs.rename(tmp, file);
}

export function moduleByKey(key: string): FactionBaseModuleDef | null {
  return FACTION_BASE_MODULES.find((m) => m.key === key) || null;
}

/** Сумма B$, уже вложенная в модуль до текущего уровня включительно. */
export function investedInModule(def: FactionBaseModuleDef, level: number): number {
  const L = Math.max(0, Math.min(def.maxLevel, Math.round(level)));
  let sum = 0;
  for (let i = 1; i <= L; i += 1) sum += def.costTo(i);
  return sum;
}

/** Стоимость докачки модуля с текущего до макса. */
export function remainingToMax(def: FactionBaseModuleDef, level: number): number {
  const L = Math.max(0, Math.min(def.maxLevel, Math.round(level)));
  let sum = 0;
  for (let i = L + 1; i <= def.maxLevel; i += 1) sum += def.costTo(i);
  return sum;
}

/** Дефолтный slug тестовой базы. */
export function labBaseSlug(): string {
  return SECRET_FACTION_SLUG;
}
