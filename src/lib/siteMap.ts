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

/** Разделы, которые человек видит на карте сайта. */
export const SITE_MAP_SECTIONS: SiteMapSection[] = [
  {
    id: "open",
    title: "Открытые разделы",
    lead: "Эти страницы можно смотреть без входа.",
    items: [
      { href: "/", title: "Главная", note: "Хаб сайта, онлайн серверов и быстрые разделы.", access: "all" },
      { href: "/public", title: "Рейтинг паблика", note: "Таблица игроков Фруктового сада. Карточка игрока открывается из этой таблицы.", access: "all" },
      { href: "/vip", title: "VIP Доступ", note: "Тарифы Яблоко, Киви и Банан.", access: "all" },
      { href: "/battle-pass", title: "Battle Pass", note: "Сезон, уровни и награды.", access: "all" },
      { href: "/marketplace", title: "Торговая площадка", note: "Витрина. Покупка и продажа — после входа.", access: "all" },
      { href: "/aim", title: "Тренировка стрельбы", note: "Страница открыта, сам тренажёр — после входа.", access: "all" },
      { href: "/sitemap", title: "Карта сайта", note: "Эта страница: вся структура bb-squad.ru.", access: "all" },
    ],
  },
  {
    id: "steam",
    title: "После входа через Steam",
    lead: "Эти разделы открываются после входа через Steam.",
    items: [
      { href: "/clans", title: "Список кланов", note: "Кланы сообщества. Без входа страница просит Steam.", access: "steam" },
      { href: "/clans/new", title: "Создать клан", note: "Заявка на новый клан.", access: "steam" },
      { href: "/profile", title: "Мой профиль", note: "Анкета, статистика и история матчей.", access: "steam" },
      { href: "/tournaments", title: "Турниры", note: "Хаб лиги: команды и текущий турнир.", access: "steam" },
      { href: "/tournaments/bracket", title: "Сетка турнира", note: "Сетка матчей лиги.", access: "steam" },
      { href: "/tournaments/bets", title: "Прогнозы турнира", note: "Ставки на матчи лиги.", access: "steam" },
      { href: "/rating", title: "Рейтинг кланов", note: "Сила кланов и соперников.", access: "steam" },
      { href: "/register", title: "Регистрация", note: "Анкета после первого входа через Steam.", access: "steam" },
    ],
  },
  {
    id: "clan",
    title: "Клановые разделы",
    lead: "Нужен вход и членство в клане.",
    items: [
      { href: "/cw", title: "Клановые войны", note: "Календарь, составы и результаты КВ.", access: "clan" },
      { href: "/cw-find", title: "Поиск КВ", note: "Заявки и поиск соперника.", access: "clan" },
      { href: "/tm", title: "Тренировочные матчи", note: "Тренировки клана, составы и статистика.", access: "clan" },
      { href: "/map", title: "Карта сообщества", note: "Карта кланов.", access: "clan" },
      { href: "/factions/me", title: "Моя фракция", note: "Страница своей фракции, если ты в ней состоишь.", access: "clan" },
    ],
  },
  {
    id: "docs",
    title: "Документы",
    lead: "Оферта и правила обработки персональных данных.",
    items: [
      { href: "/offer", title: "Публичная оферта", note: "Договор на VIP-доступ.", access: "all" },
      { href: "/privacy", title: "Политика ПДн", note: "Как сайт обрабатывает персональные данные.", access: "all" },
      { href: "/consent", title: "Согласие ПДн", note: "Текст согласия на обработку данных.", access: "all" },
    ],
  },
  {
    id: "staff",
    title: "Штаб",
    lead: "Служебные экраны. Обычному игроку они не открываются.",
    items: [
      { href: "/admin", title: "Админка", note: "Управление сайтом, серверами и логами.", access: "staff" },
    ],
  },
];

/** Страницы, которые робот может открыть без входа и получить ответ 200. */
export const SITEMAP_PUBLIC_PATHS = [
  "/",
  "/sitemap",
  "/public",
  "/vip",
  "/battle-pass",
  "/marketplace",
  "/aim",
  "/clans",
  "/offer",
  "/privacy",
  "/consent",
] as const;

function xmlEscape(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function absoluteUrl(path: string): string {
  if (path === "/") return `${SITE_URL}/`;
  const encoded = path
    .split("/")
    .map((part, index) => (index === 0 ? part : encodeURIComponent(part)))
    .join("/");
  return `${SITE_URL}${encoded}`;
}

export async function loadPublicFactionLinks(): Promise<SiteMapItem[]> {
  try {
    const rows = await prisma.faction.findMany({
      orderBy: { name: "asc" },
      select: { slug: true, name: true },
    });
    return rows.map((row) => ({
      href: `/factions/${row.slug}`,
      title: row.name,
      note: "Публичная страница фракции.",
      access: "all" as const,
    }));
  } catch {
    return [];
  }
}

export async function loadFactionInnerLinks(): Promise<SiteMapItem[]> {
  try {
    const rows = await prisma.faction.findMany({
      orderBy: { name: "asc" },
      select: { slug: true, name: true },
    });
    return rows.flatMap((row) => [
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
    ]);
  } catch {
    return [];
  }
}

export async function loadClanLinks(): Promise<SiteMapItem[]> {
  try {
    const rows = await prisma.clan.findMany({
      orderBy: { tag: "asc" },
      select: { id: true, tag: true, name: true },
    });
    return rows.map((row) => ({
      href: `/clans/${row.id}`,
      title: `[${row.tag}] ${row.name}`,
      note: "Карточка клана открывается после входа через Steam.",
      access: "steam" as const,
    }));
  } catch {
    return [];
  }
}

export async function sitemapPublicUrls(): Promise<string[]> {
  const factions = await loadPublicFactionLinks();
  return [
    ...SITEMAP_PUBLIC_PATHS.map((path) => absoluteUrl(path)),
    ...factions.map((item) => absoluteUrl(item.href)),
  ];
}

export async function buildSitemapXml(): Promise<string> {
  const urls = await sitemapPublicUrls();
  const body = urls
    .map((url) => `  <url>\n    <loc>${xmlEscape(url)}</loc>\n  </url>`)
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}
