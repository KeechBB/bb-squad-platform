import fs from "fs";
import path from "path";
import { guestAllowed } from "@/lib/guestAccess";
import { prisma } from "@/lib/prisma";

export const SITE_URL = "https://bb-squad.ru";

export type SiteMapAccess = "all" | "steam" | "clan" | "staff";

export type SiteMapItem = {
  href: string;
  title: string;
  note: string;
  access: SiteMapAccess;
};

export type SiteMapSection = {
  id: string;
  title: string;
  lead: string;
  items: SiteMapItem[];
};

export const SITE_MAP_ACCESS_LABEL: Record<SiteMapAccess, string> = {
  all: "Открыто всем",
  steam: "Нужен вход через Steam",
  clan: "Участникам клана",
  staff: "Штаб",
};

const ROUTE_COPY: Record<string, { title: string; note: string }> = {
  "/": { title: "Главная", note: "Хаб сайта, онлайн серверов и быстрые разделы." },
  "/public": {
    title: "Рейтинг паблика",
    note: "Таблица игроков Фруктового сада. Карточка игрока открывается из этой таблицы.",
  },
  "/vip": { title: "VIP Доступ", note: "Тарифы Яблоко, Киви и Банан." },
  "/battle-pass": { title: "Battle Pass", note: "Сезон, уровни и награды." },
  "/marketplace": {
    title: "Торговая площадка",
    note: "Витрина. Покупка и продажа — после входа.",
  },
  "/aim": {
    title: "Тренировка стрельбы",
    note: "Страница открыта, сам тренажёр — после входа.",
  },
  "/sitemap": { title: "Карта сайта", note: "Эта страница: вся структура bb-squad.ru." },
  "/clans": {
    title: "Список кланов",
    note: "Кланы сообщества. Без входа страница просит Steam.",
  },
  "/clans/new": { title: "Создать клан", note: "Заявка на новый клан." },
  "/profile": { title: "Мой профиль", note: "Анкета, статистика и история матчей." },
  "/tournaments": { title: "Турниры", note: "Хаб лиги: команды и текущий турнир." },
  "/tournaments/bracket": { title: "Сетка турнира", note: "Сетка матчей лиги." },
  "/tournaments/bets": { title: "Прогнозы турнира", note: "Ставки на матчи лиги." },
  "/rating": { title: "Рейтинг кланов", note: "Сила кланов и соперников." },
  "/register": { title: "Регистрация", note: "Анкета после первого входа через Steam." },
  "/cw": { title: "Клановые войны", note: "Календарь, составы и результаты КВ." },
  "/cw-find": { title: "Поиск КВ", note: "Заявки и поиск соперника." },
  "/tm": { title: "Тренировочные матчи", note: "Тренировки клана, составы и статистика." },
  "/tm/sapper": { title: "Сапёр", note: "Тренировочный раздел сапёра." },
  "/map": { title: "Карта сообщества", note: "Карта кланов." },
  "/factions/me": {
    title: "Моя фракция",
    note: "Страница своей фракции, если ты в ней состоишь.",
  },
  "/offer": { title: "Публичная оферта", note: "Договор на VIP-доступ." },
  "/privacy": { title: "Политика ПДн", note: "Как сайт обрабатывает персональные данные." },
  "/consent": { title: "Согласие ПДн", note: "Текст согласия на обработку данных." },
  "/admin": { title: "Админка", note: "Управление сайтом, серверами и логами." },
};

const HIDDEN_PREFIXES = [
  "/vip/success",
  "/vip/fail",
  "/wip",
  "/staging-gate",
  "/replays",
  "/lessons",
  "/bb-report",
  "/tiers-fit",
  "/base",
  "/profile/web",
];

const CLAN_PREFIXES = ["/cw", "/cw-find", "/tm", "/map", "/factions/me"];

const SECTION_ORDER: Record<string, number> = {
  "/": 0,
  "/public": 1,
  "/vip": 2,
  "/battle-pass": 3,
  "/marketplace": 4,
  "/aim": 5,
  "/sitemap": 6,
  "/clans": 10,
  "/clans/new": 11,
  "/profile": 12,
  "/tournaments": 13,
  "/tournaments/bracket": 14,
  "/tournaments/bets": 15,
  "/rating": 16,
  "/register": 17,
  "/cw": 20,
  "/cw-find": 21,
  "/tm": 22,
  "/tm/sapper": 23,
  "/map": 24,
  "/factions/me": 25,
  "/offer": 30,
  "/privacy": 31,
  "/consent": 32,
  "/admin": 40,
};

function xmlEscape(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function absoluteUrl(pathname: string): string {
  if (pathname === "/") return `${SITE_URL}/`;
  const encoded = pathname
    .split("/")
    .map((part, index) => (index === 0 ? part : encodeURIComponent(part)))
    .join("/");
  return `${SITE_URL}${encoded}`;
}

function hiddenPath(pathname: string): boolean {
  if (HIDDEN_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))) {
    return true;
  }
  if (pathname.startsWith("/battle-pass/") && pathname.includes("preview")) return true;
  if (pathname.startsWith("/admin/")) return true;
  return false;
}

function discoverPagePatterns(): string[] {
  const appDir = path.join(process.cwd(), "src", "app");
  const found: string[] = [];

  function walk(dir: string, parts: string[]) {
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    if (entries.some((entry) => entry.isFile() && /^page\.(tsx|ts|jsx|js)$/.test(entry.name))) {
      found.push(parts.length === 0 ? "/" : `/${parts.join("/")}`);
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const name = entry.name;
      if (name.startsWith("_") || name.startsWith("(") || name === "api") continue;
      walk(path.join(dir, name), [...parts, name]);
    }
  }

  walk(appDir, []);
  return found;
}

function accessFor(pathname: string): SiteMapAccess {
  if (pathname === "/admin" || pathname.startsWith("/admin/")) return "staff";
  if (pathname.includes("/base") || pathname.includes("/management")) return "clan";
  if (CLAN_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))) {
    return "clan";
  }
  if (pathname === "/clans" || pathname.startsWith("/clans/")) return "steam";
  if (guestAllowed(pathname)) return "all";
  return "steam";
}

function itemFor(pathname: string): SiteMapItem {
  const copy = ROUTE_COPY[pathname];
  const tail = pathname.split("/").filter(Boolean).pop() || "Главная";
  return {
    href: pathname,
    title: copy?.title || tail,
    note: copy?.note || `Раздел ${pathname}.`,
    access: accessFor(pathname),
  };
}

function sortItems(items: SiteMapItem[]): SiteMapItem[] {
  return [...items].sort((a, b) => {
    const ao = SECTION_ORDER[a.href] ?? 100;
    const bo = SECTION_ORDER[b.href] ?? 100;
    if (ao !== bo) return ao - bo;
    return a.title.localeCompare(b.title, "ru");
  });
}

async function loadFactions(): Promise<{ slug: string; name: string }[]> {
  try {
    return await prisma.faction.findMany({
      orderBy: { name: "asc" },
      select: { slug: true, name: true },
    });
  } catch {
    return [];
  }
}

async function loadClans(): Promise<{ id: string; tag: string; name: string }[]> {
  try {
    return await prisma.clan.findMany({
      orderBy: { tag: "asc" },
      select: { id: true, tag: true, name: true },
    });
  } catch {
    return [];
  }
}

function staticHumanPaths(): string[] {
  return discoverPagePatterns().filter((pathname) => {
    if (pathname.includes("[")) return false;
    if (hiddenPath(pathname)) return false;
    return true;
  });
}

export async function loadHumanSiteMap(): Promise<SiteMapSection[]> {
  const [factions, clans] = await Promise.all([loadFactions(), loadClans()]);
  const items = staticHumanPaths().map(itemFor);
  const byAccess = (access: SiteMapAccess) =>
    sortItems(items.filter((item) => item.access === access && !["/offer", "/privacy", "/consent"].includes(item.href)));

  const sections: SiteMapSection[] = [
    {
      id: "open",
      title: "Открытые разделы",
      lead: "Эти страницы можно смотреть без входа. Список собирается по текущим страницам сайта.",
      items: byAccess("all"),
    },
    {
      id: "steam",
      title: "После входа через Steam",
      lead: "Эти разделы открываются после входа через Steam.",
      items: byAccess("steam"),
    },
    {
      id: "clan",
      title: "Клановые разделы",
      lead: "Нужен вход и членство в клане.",
      items: byAccess("clan"),
    },
    {
      id: "docs",
      title: "Документы",
      lead: "Оферта и правила обработки персональных данных.",
      items: sortItems(items.filter((item) => ["/offer", "/privacy", "/consent"].includes(item.href))),
    },
    {
      id: "staff",
      title: "Штаб",
      lead: "Служебные экраны. Обычному игроку они не открываются.",
      items: byAccess("staff"),
    },
  ];

  if (factions.length > 0) {
    sections.push({
      id: "factions",
      title: "Фракции",
      lead: "Страницы фракций открыты всем. Список берётся из текущих фракций.",
      items: factions.map((row) => ({
        href: `/factions/${row.slug}`,
        title: row.name,
        note: "Публичная страница фракции.",
        access: "all",
      })),
    });
    sections.push({
      id: "faction-inner",
      title: "База и менеджмент фракций",
      lead: "Эти экраны открываются участникам фракции после входа.",
      items: factions.flatMap((row) => [
        {
          href: `/factions/${row.slug}/base`,
          title: `${row.name} · база`,
          note: "База фракции. Открывается участникам.",
          access: "clan" as const,
        },
        {
          href: `/factions/${row.slug}/management`,
          title: `${row.name} · менеджмент`,
          note: "Управление фракцией.",
          access: "clan" as const,
        },
      ]),
    });
  }

  if (clans.length > 0) {
    sections.push({
      id: "clans",
      title: "Карточки кланов",
      lead: "Список кланов на сайте. Сама карточка открывается после входа через Steam.",
      items: clans.map((row) => ({
        href: `/clans/${row.id}`,
        title: `[${row.tag}] ${row.name}`,
        note: "Карточка клана открывается после входа через Steam.",
        access: "steam",
      })),
    });
  }

  return sections.filter((section) => section.items.length > 0);
}

export async function sitemapPublicUrls(): Promise<string[]> {
  const factions = await loadFactions();
  const paths = staticHumanPaths().filter((pathname) => {
    if (!guestAllowed(pathname)) return false;
    if (pathname === "/clans/new") return false;
    if (pathname === "/factions/me") return false;
    if (pathname.startsWith("/clans/")) return false;
    return true;
  });
  const factionPaths = factions.map((row) => `/factions/${row.slug}`);
  const unique = [...new Set([...paths, ...factionPaths])];
  unique.sort((a, b) => {
    if (a === "/") return -1;
    if (b === "/") return 1;
    return a.localeCompare(b, "ru");
  });
  return unique.map(absoluteUrl);
}

export async function buildSitemapXml(): Promise<string> {
  const urls = await sitemapPublicUrls();
  const body = urls
    .map((url) => `  <url>\n    <loc>${xmlEscape(url)}</loc>\n  </url>`)
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}
