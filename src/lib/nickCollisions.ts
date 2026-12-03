/**
 * Одинаковый игровой ник у разных Steam — не склеивать истории профилей.
 * Канон по тегу: [BB] Саня / 〔 A 〕 ALPHA / Алан — scripts/angel_tag_canon.py
 * + .cursor/rules/bb-angel-tag-split.mdc
 *
 * Саня [BB]: ник на сайте `angel`; старый slug AngelBB и ник → 301 на /players/<steamId>.
 */
import { prisma } from "@/lib/prisma";

export type NickCollision = {
  steamId: string;
  /** Точный ник аккаунта в User.nick. */
  siteNick: string;
  /** Слаг в /players/[slug] (может отличаться от siteNick). */
  profileSlug: string;
  /** Ключ ProfileMatchLine / ProfileMatchStamp — не lower(nick). */
  historyKey: string;
  /** Ник в public RP ledger / ladder. */
  publicNick: string;
};

/**
 * Три Angel с одним игровым ярлыком «angel» на табло:
 * Саня [BB], Алан, angel ·8062 [ALPHA].
 */
export const ANGEL_COLLISIONS: readonly NickCollision[] = [
  {
    steamId: "76561198941350361",
    siteNick: "angel",
    profileSlug: "AngelBB",
    // Steam-first: s#steam. Dual-read ещё читает legacy angel#steam.
    historyKey: "s#76561198941350361",
    publicNick: "angel",
  },
  {
    steamId: "76561198421145708",
    // Алан менял декор ника — все варианты ведут на его Steam.
    siteNick: "✝︎Angel✝︎🪽",
    profileSlug: "Angel",
    historyKey: "s#76561198421145708",
    publicNick: "Angel 🪽",
  },
  {
    steamId: "76561198730638062",
    siteNick: "angel ·8062",
    profileSlug: "angel-8062",
    historyKey: "s#76561198730638062",
    publicNick: "angel ·8062",
  },
] as const;

/** «angel» после снятия тега клана / декора — одинаковый игровой ярлык у разных Steam. */
export function isPlainAngelLabel(nick: string | null | undefined): boolean {
  let s = String(nick || "").trim();
  // [BB] angel / 〔 A 〕 angel — тег снимаем, иначе «bbangel» не матчится.
  s = s.replace(/^[\[【〔][^\]】〕]*[\]】〕]\s*/u, "");
  s = s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  return s === "angel";
}

/** Саня [BB] — канон для фракций / стоимости / гринда. */
export const BB_ANGEL = ANGEL_COLLISIONS[0]!;
export const BB_ANGEL_STEAM_ID = BB_ANGEL.steamId;
export const ALAN_ANGEL_STEAM_ID = ANGEL_COLLISIONS[1]!.steamId;
export const ALPHA_ANGEL_STEAM_ID = ANGEL_COLLISIONS[2]!.steamId;
export const ALL_ANGEL_STEAM_IDS = ANGEL_COLLISIONS.map((c) => c.steamId);

/**
 * Во фракциях всё про «angel» = Саня BB, не Алан и не ALPHA «angel ·8062».
 * Явный Steam распознаётся; steamName «angel» один у нескольких — не угадываем.
 */
export function resolveFactionAngel(opts: {
  nick?: string | null;
  steamId?: string | null;
  steamName?: string | null;
}): NickCollision | null {
  const bySteam = collisionBySteamId(opts.steamId);
  if (bySteam) return bySteam;

  const rawNick = String(opts.nick || "").trim();
  const lower = (s: string) => s.toLowerCase();
  // Только сайт-ник/слаг BB. steamName «angel» есть и у ALPHA ·8062.
  const exactBb = rawNick === "angel" || lower(rawNick) === "angelbb";
  if (exactBb && !/·|\d{3,}/.test(rawNick)) return BB_ANGEL;
  return null;
}

export function isBbAngelSteam(steamId: string | null | undefined): boolean {
  return String(steamId || "").trim() === BB_ANGEL_STEAM_ID;
}

const bySteam = new Map(ANGEL_COLLISIONS.map((c) => [c.steamId, c]));
const bySiteNickExact = new Map(
  [
    ...ANGEL_COLLISIONS.map((c) => [c.siteNick, c] as const),
    // Старые/альтернативные ярлыки Алана
    ["Angel", ANGEL_COLLISIONS[1]!] as const,
    ["Angel 🪽", ANGEL_COLLISIONS[1]!] as const,
    ["✝︎Angel✝︎🪽", ANGEL_COLLISIONS[1]!] as const,
    // ALPHA ·8062
    ["angel ·8062", ANGEL_COLLISIONS[2]!] as const,
    ["angel·8062", ANGEL_COLLISIONS[2]!] as const,
  ].filter((pair) => Boolean(pair[0]))
);
/** Только URL-слаги (AngelBB), без lower(siteNick) — иначе Angel/angel схлопнутся. */
const bySlugLower = new Map(
  ANGEL_COLLISIONS.map((c) => [c.profileSlug.toLowerCase(), c])
);

export function collisionBySteamId(
  steamId: string | null | undefined
): NickCollision | null {
  const s = String(steamId || "").trim();
  return s ? bySteam.get(s) || null : null;
}

/** По никку аккаунта или URL-слагу. Без Steam не угадываем чужой scoreboard «angel». */
export function collisionBySiteNick(
  nick: string | null | undefined
): NickCollision | null {
  const n = String(nick || "").trim();
  if (!n) return null;
  const exact = bySiteNickExact.get(n);
  if (exact) return exact;
  const slug = bySlugLower.get(n.toLowerCase());
  if (slug) return slug;
  // Сайт-ник Сани — строго lowercase angel без декора.
  if (n === "angel") return BB_ANGEL;
  // Декор Алана (крылья / кресты / Title Case) → Алан.
  if (isPlainAngelLabel(n) && (/[🪽✝†]/.test(n) || n !== n.toLowerCase())) {
    return ANGEL_COLLISIONS[1]!;
  }
  return null;
}

export function isCollidingAngelNick(nick: string): boolean {
  if (collisionBySiteNick(nick)) return true;
  return isPlainAngelLabel(nick);
}

/**
 * Канон URL-слага. Если в адресе `angel` — вернёт `AngelBB`,
 * чтобы редиректнуть на красивую ссылку без смены ника.
 */
export function canonicalProfileSlug(
  nick: string | null | undefined
): string | null {
  const hit = collisionBySiteNick(nick);
  return hit ? hit.profileSlug : null;
}

/** Реальный User.nick для загрузки профиля. */
export function resolveProfileAccountNick(
  urlNick: string | null | undefined
): string {
  const hit = collisionBySiteNick(urlNick);
  return hit ? hit.siteNick : String(urlNick || "").trim();
}

export function profileHistoryKey(
  nick: string,
  steamId?: string | null
): string {
  // Steam-first (миграция 2026-12-03): любой валидный Steam → s#<id>.
  const steam = String(steamId || "").trim();
  if (/^7656\d{13}$/.test(steam)) {
    return `s#${steam}`;
  }
  // Steam ID в слоте ника (канон URL /players/<steamId>)
  const nickTrim = String(nick || "").trim();
  if (/^7656\d{13}$/.test(nickTrim)) {
    return `s#${nickTrim}`;
  }
  // Сайт-ник/слаг angel → конкретный Steam (AngelBB / Алан / ·8062).
  const byNick = collisionBySiteNick(nick);
  if (byNick) return byNick.historyKey;
  // Plain «angel» с табло без Steam — НЕ угадываем Сане (фаза 5).
  if (isPlainAngelLabel(nick)) {
    return "angel#unresolved";
  }
  return nickTrim.toLowerCase().replace(/\s+/g, "");
}

export function publicRpLookupNick(
  nick: string,
  steamId?: string | null
): string {
  const hit = collisionBySteamId(steamId) || collisionBySiteNick(nick);
  return hit ? hit.publicNick : String(nick || "").trim();
}

async function loadSteamAngelDays(
  steamId: string,
  serverPrefix: "TR" | "TPUB"
): Promise<Set<string>> {
  const sid = String(steamId || "").trim();
  if (!sid) return new Set();
  const rows = await prisma.$queryRawUnsafe<Array<{ d: string }>>(
    `SELECT DISTINCT to_char(("spawnedAt" AT TIME ZONE 'Europe/Moscow'), 'YYYY-MM-DD') AS d
     FROM "SquadRoleEvent"
     WHERE "steamId" = $1
       AND lower(coalesce("nickAtSpawn", '')) LIKE '%angel%'
       AND "serverKey" LIKE $2`,
    sid,
    `${serverPrefix}%`
  );
  const out = new Set<string>();
  for (const r of rows) {
    const s = String(r.d || "").slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) out.add(s);
  }
  return out;
}

export type AngelSpawnServer = "TR" | "TPUB" | "ALL";

/** Дни (MSK YYYY-MM-DD), когда этот Steam заходил на TR как angel/Angel. */
export async function loadSteamAngelTrainDays(
  steamId: string
): Promise<Set<string>> {
  return loadSteamAngelDays(steamId, "TR");
}

/** Дни на PB1 (TPUB*), когда Steam был angel/Angel. */
export async function loadSteamAngelPublicDays(
  steamId: string
): Promise<Set<string>> {
  return loadSteamAngelDays(steamId, "TPUB");
}

export function matchYmdAllowed(
  ymd: string,
  allowed: Set<string> | null | undefined
): boolean {
  if (!allowed) return true;
  if (!allowed.size) return false;
  return allowed.has(String(ymd || "").slice(0, 10));
}

/**
 * Катка с общим ярлыком «angel» принадлежит этому Steam ТОЛЬКО если
 * есть его спавн в окне старта. Дневной fallback запрещён: Саня зашёл
 * утром на PB1 → иначе все вечерние катки Алана попадали ему в профиль.
 * Без времени старта — не угадываем.
 */
export function angelSteamOwnsMatch(
  spawns: number[] | null | undefined,
  ymd: string,
  hm: string | null | undefined
): boolean {
  if (!spawns || !spawns.length) return false;
  const clock = String(hm || "").trim().slice(0, 5);
  if (!/^\d{2}:\d{2}$/.test(clock)) return false;
  return spawnCoversMatch(spawns, ymd, clock);
}

function nearestSpawnAbsMs(spawns: number[], startMs: number): number {
  let best = Number.POSITIVE_INFINITY;
  for (const t of spawns) {
    const d = Math.abs(t - startMs);
    if (d < best) best = d;
  }
  return best;
}

/**
 * На табло один ряд «angel», а Steam несколько (BB / Алан / ALPHA ·8062).
 * Ближайший спавн = кому можно брать цифры со scoreboard / общий ledger RP,
 * когда нет combat-карточки angel#steam. В историю катка идёт у ВСЕХ, кто
 * был на сервере (angelSteamOwnsMatch) — стата у каждого своя из лога.
 */
export function angelSteamOwnsMatchExclusive(
  steamId: string,
  mySpawns: number[] | null | undefined,
  ymd: string,
  hm: string | null | undefined,
  rivals: ReadonlyArray<{ steamId: string; spawns: number[] }>
): boolean {
  if (!angelSteamOwnsMatch(mySpawns, ymd, hm)) return false;
  const clock = String(hm || "").trim().slice(0, 5);
  const day = String(ymd || "").slice(0, 10);
  const start = Date.parse(`${day}T${clock}:00+03:00`);
  if (!Number.isFinite(start)) return false;
  const myDist = nearestSpawnAbsMs(mySpawns!, start);
  const me = String(steamId || "").trim();
  for (const r of rivals) {
    const other = String(r.steamId || "").trim();
    if (!other || other === me) continue;
    if (!angelSteamOwnsMatch(r.spawns, ymd, hm)) continue;
    const d = nearestSpawnAbsMs(r.spawns, start);
    if (d < myDist) return false;
    // ничья по времени — стабильный tie-break для scoreboard/ledger
    if (d === myDist && other < me) return false;
  }
  return true;
}

/** На табло оба играют как plain angel — матчим ярлык, не сайт-ник с декором. */
export function angelScoreboardNickOk(
  scoreboardNick: string | null | undefined
): boolean {
  return isPlainAngelLabel(scoreboardNick);
}

/**
 * Спавны этого Steam под ником angel/Angel, мс.
 * server: TR = тренировки, TPUB = паблик — не смешивать (TR-спавн не «покрывает» PB1).
 */
export async function loadSteamAngelSpawnMs(
  steamId: string,
  server: AngelSpawnServer = "ALL"
): Promise<number[]> {
  const sid = String(steamId || "").trim();
  if (!sid) return [];
  const prefix =
    server === "TR" ? "TR%" : server === "TPUB" ? "TPUB%" : null;
  const rows = prefix
    ? await prisma.$queryRawUnsafe<Array<{ t: Date | string }>>(
        `SELECT "spawnedAt" AS t
         FROM "SquadRoleEvent"
         WHERE "steamId" = $1
           AND lower(coalesce("nickAtSpawn", '')) LIKE '%angel%'
           AND "serverKey" LIKE $2
           AND "spawnedAt" > now() - interval '180 days'
         ORDER BY "spawnedAt"`,
        sid,
        prefix
      )
    : await prisma.$queryRawUnsafe<Array<{ t: Date | string }>>(
        `SELECT "spawnedAt" AS t
         FROM "SquadRoleEvent"
         WHERE "steamId" = $1
           AND lower(coalesce("nickAtSpawn", '')) LIKE '%angel%'
           AND "spawnedAt" > now() - interval '180 days'
         ORDER BY "spawnedAt"`,
        sid
      );
  const out: number[] = [];
  for (const r of rows) {
    const ms = new Date(r.t).getTime();
    if (Number.isFinite(ms)) out.push(ms);
  }
  return out;
}

/**
 * Матч относится к этому Steam, если был спавн angel в широком окне катки.
 * Долгая сессия без респавна (смена кита) раньше выпадала при −20/+110 мин —
 * держим −5ч…+3ч от старта (MSK).
 * spawns == null — фильтра нет. Пустой массив — ни одного его спавна.
 */
export function spawnCoversMatch(
  spawns: number[] | null | undefined,
  ymd: string,
  hm: string | null | undefined
): boolean {
  if (!spawns) return true;
  if (!spawns.length) return false;
  const day = String(ymd || "").slice(0, 10);
  const clock = String(hm || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d{2}:\d{2}$/.test(clock)) {
    return false;
  }
  const start = Date.parse(`${day}T${clock}:00+03:00`);
  if (!Number.isFinite(start)) return false;
  const lo = start - 5 * 60 * 60 * 1000;
  const hi = start + 3 * 60 * 60 * 1000;
  let loI = 0;
  let hiI = spawns.length - 1;
  while (loI <= hiI) {
    const mid = (loI + hiI) >> 1;
    if (spawns[mid] < lo) loI = mid + 1;
    else hiI = mid - 1;
  }
  return loI < spawns.length && spawns[loI] <= hi;
}
