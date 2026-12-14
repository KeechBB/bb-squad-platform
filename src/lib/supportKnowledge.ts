/**
 * Grounded facts for support bot — curated, not invented.
 * Keep in sync with live site / CHANGELOG when behaviour changes.
 */
import fs from "fs";
import path from "path";

export type KnowledgeFact = {
  keys: string[];
  answer: (name: string) => string;
};

/** Fresh product facts the static FAQ often misses or drifts from. */
export const SUPPORT_KNOWLEDGE: KnowledgeFact[] = [
  {
    keys: [
      "заняти с кич",
      "график занят",
      "теори",
      "/lessons",
      "уроки кич",
      "занятия кич",
      "кичом",
    ],
    answer: (name) =>
      `${name}: «График занятий с Кичом» — кнопка на главной (только [BB]), страница /lessons. Там ник, дата теории, статус и комментарии. Статусы и комментарии правит Keech; остальные смотрят. Двух человек можно поменять местами в слотах.`,
  },
  {
    keys: [
      "ивент дня",
      "100 килл",
      "100 убийств",
      "50 рес",
      "50 подъе",
      "нашивк дня",
      "ежедневн ивент",
      "фруктовый сад",
    ],
    answer: (name) =>
      `${name}: ивент дня на паблике — каждый день МСК две нашивки: 100 киллов и 50 ресов (подъёмы из нока), окно 00:00–23:59. Прогресс считается по Steam (slim ladder kills/revives), не по чужому нику. Блок на главной, если ты вошёл.`,
  },
  {
    keys: [
      "сумма тикет",
      "победа встреч",
      "ничья кв",
      "ничья по тикет",
      "кто выиграл кв",
      "серия 2-0",
      "1-1 по раунд",
    ],
    answer: (name) =>
      `${name}: победитель встречи КВ — по сумме тикетов двух раундов (наши vs их), не по счёту раундов. Ничьей не бывает: статус win/lose. Если сумма равная (редко) — решает капитан, автомат «ничью» не ставит.`,
  },
  {
    keys: [
      "фракц",
      "казн",
      "blueberry",
      " b$",
      "гринд",
      "seed pay",
      "сид ",
      "seed на паблик",
    ],
    answer: (name) =>
      `${name}: фракции копят B$ в казну. На TR — гринд со статы матча; на Seed PB1/PB2 — оплата сида (доля в казну, пока слой Seed). Переводы, аукцион, рынок и апгрейды базы — в разделе фракции на сайте. Баланс и журнал — у офицеров/лидера.`,
  },
  {
    keys: [
      "глаз бога",
      "автомод",
      "кикнул за",
      "бан за мат",
      "лох ",
      "токсик чат",
      "god.?s eye",
    ],
    answer: (name) =>
      `${name}: на PB1 работает автомод («Глаз Бога»): мат и токсик в чате, teamkill-лестница. Жёсткий kick за оскорбление — когда есть адрес (ты / ник онлайн); ситуативное «лох карта» без цели больше не кикает. Иммунитет у капитана и орг-стримера. Спорный kick — пиши оператору с ником и временем.`,
  },
  {
    keys: [
      "вип",
      "vip",
      "камера",
      "freecam",
      "панельк",
      "panelka",
      "админ панел",
    ],
    answer: (name) =>
      `${name}: VIP и камеры выдаются через панельку админам/модам и пишутся в конфиги серверов. Freecam после выдачи камеры — часто нужен релог. Если VIP «пропал» — напиши оператору Steam ID и сервер (PB1/TR).`,
  },
  {
    keys: [
      "выбитая техник",
      "vehicle kill",
      "уничтожил техник",
      "танк в стат",
      "технику в rp",
    ],
    answer: (name) =>
      `${name}: уничтоженная техника на паблике идёт отдельно от пехотных киллов (vehicle kills → RP). Смотри детальный разбор матча в рейтинге паблика / профиле. Если техника «0», а ты её выбил — напиши оператору с каткой и Steam.`,
  },
  {
    keys: [
      "что нового",
      "что обновил",
      "changelog",
      "чейнджлог",
      "обновлени сайта",
      "патчноут",
    ],
    answer: (name) => {
      const lines = recentChangelogTitles(5);
      if (!lines.length) {
        return `${name}: свежие правки пишем в CHANGELOG сайта (docs). Спроси конкретный раздел — отвечу точечно или позову оператора.`;
      }
      return `${name}: свежие пункты CHANGELOG:\n• ${lines.join("\n• ")}\nЕсли нужно по конкретному багу/кнопке — напиши страницу.`;
    },
  },
  {
    keys: ["снег на главн", "снежинки", "зимн главн"],
    answer: (name) =>
      `${name}: на главной сейчас зимний фон и снег поверх хаба — клики по кнопкам не мешает. Это оформление, не баг.`,
  },
  {
    keys: ["pb1", "pb2", "паблик сервер", "два паблик", "tpub"],
    answer: (name) =>
      `${name}: публичный рейтинг считает PB1 и PB2 отдельно (ключ матча с сервером). В рейтинге паблика видно обе площадки; RP и история — в профиле по Steam.`,
  },
];

function scoreKeys(q: string, keys: string[]): number {
  const soft = ` ${q.replace(/[?!.,:;…]+/g, " ").replace(/\s+/g, " ").trim()} `;
  let n = 0;
  for (const k of keys) {
    const needle = k.trim().toLowerCase();
    if (!needle) continue;
    if (soft.includes(needle) || q.includes(needle)) n += needle.length;
  }
  return n;
}

export function matchSupportKnowledge(
  q: string
): { score: number; answer: (name: string) => string } | null {
  let best = 0;
  let hit: KnowledgeFact | null = null;
  for (const row of SUPPORT_KNOWLEDGE) {
    const n = scoreKeys(q, row.keys);
    if (n > best) {
      best = n;
      hit = row;
    }
  }
  if (!hit || best < 4) return null;
  return { score: best, answer: hit.answer };
}

/** Titles only — never dump full CHANGELOG bodies into chat. */
export function recentChangelogTitles(limit = 5): string[] {
  try {
    const fp = path.join(process.cwd(), "docs", "CHANGELOG.md");
    const text = fs.readFileSync(fp, "utf8");
    const out: string[] = [];
    for (const m of text.matchAll(/^##\s+(v\.\s*[^\n]+)/gm)) {
      const title = String(m[1] || "")
        .replace(/\s+/g, " ")
        .trim();
      if (!title) continue;
      out.push(title.slice(0, 160));
      if (out.length >= limit) break;
    }
    return out;
  } catch {
    return [];
  }
}
