/**
 * Поиск игроков панели: ник / Steam ID по всем, кто заходил (сессии + история ников).
 * Индекс на диске + in-memory; fuzzy через foldSearch (латиница≈кириллица).
 */
import fs from "fs";
import path from "path";
import { prisma } from "@/lib/prisma";
import { foldSearch, fuzzyScore } from "@/lib/adminFuzzyList";
import { cleanNick, nickKeyOf, recordSteamNick } from "@/lib/steamNickHistory";

const STEAM_RE = /^7656\d{13}$/;
const INDEX_REL = path.join("data", "cache", "panelka-player-search-index.json");
const TTL_MS = 30 * 60_000;
const MAX_ROWS = 80_000;

export type PanelkaSearchHit = {
  steamId: string;
  nick: string;
  score: number;
  lastSeenAt: string | null;
};

type IndexRow = {
  steamId: string;
  nick: string;
  nickFold: string;
  lastSeenAt: number;
};

type IndexDoc = {
  updatedAt: number;
  count: number;
  rows: IndexRow[];
};

let mem: IndexDoc | null = null;
let rebuildLock: Promise<IndexDoc> | null = null;

function indexPath(): string {
  return path.join(process.cwd(), INDEX_REL);
}

function readDisk(): IndexDoc | null {
  try {
    const raw = fs.readFileSync(indexPath(), "utf8");
    const doc = JSON.parse(raw) as IndexDoc;
    if (!doc || !Array.isArray(doc.rows)) return null;
    return doc;
  } catch {
    return null;
  }
}

function writeDisk(doc: IndexDoc): void {
  try {
    const p = indexPath();
    fs.mkdirSync(path.dirname(p), { recursive: true });
    const tmp = `${p}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(doc), "utf8");
    fs.renameSync(tmp, p);
  } catch {
    /* ignore */
  }
}

function upsertMap(
  map: Map<string, IndexRow>,
  steamId: string,
  nickRaw: string,
  seenMs: number,
): void {
  if (!STEAM_RE.test(steamId)) return;
  const nick = cleanNick(nickRaw);
  if (!nick || nickKeyOf(nick).length < 1) return;
  const prev = map.get(steamId);
  if (!prev || seenMs >= prev.lastSeenAt) {
    map.set(steamId, {
      steamId,
      nick,
      nickFold: foldSearch(nick),
      lastSeenAt: seenMs,
    });
  }
}

async function buildIndex(): Promise<IndexDoc> {
  const map = new Map<string, IndexRow>();

  // 1) История ников — все варианты, берём самый свежий как основной ник
  const hist = await prisma.steamNickHistory.findMany({
    select: { steamId: true, nick: true, lastSeenAt: true },
    take: MAX_ROWS,
  });
  for (const h of hist) {
    upsertMap(map, h.steamId, h.nick, h.lastSeenAt.getTime());
  }

  // 2) Сессии серверов — кто когда-либо заходил
  const sessions = await prisma.$queryRawUnsafe<
    { steamId: string; nickAtJoin: string | null; joinedAt: Date }[]
  >(
    `SELECT DISTINCT ON ("steamId") "steamId", "nickAtJoin", "joinedAt"
     FROM "SquadServerSession"
     WHERE "steamId" LIKE '7656%' AND "nickAtJoin" IS NOT NULL AND "nickAtJoin" <> ''
     ORDER BY "steamId", "joinedAt" DESC
     LIMIT ${MAX_ROWS}`,
  );
  for (const s of sessions) {
    if (s.nickAtJoin) {
      upsertMap(map, s.steamId, s.nickAtJoin, new Date(s.joinedAt).getTime());
    }
  }

  // 3) EOS↔Steam карта
  const eos = await prisma.squadEosSteamMap.findMany({
    where: { nick: { not: null } },
    select: { steamId: true, nick: true, updatedAt: true },
    take: MAX_ROWS,
  });
  for (const e of eos) {
    if (e.nick) upsertMap(map, e.steamId, e.nick, e.updatedAt.getTime());
  }

  // 4) Аккаунты сайта
  const users = await prisma.user.findMany({
    where: { steamId: { startsWith: "7656" } },
    select: {
      steamId: true,
      nick: true,
      steamName: true,
      name: true,
      lastSeenAt: true,
      updatedAt: true,
    },
    take: 20_000,
  });
  for (const u of users) {
    if (!u.steamId) continue;
    const nick = u.nick || u.steamName || u.name || "";
    const seen = (u.lastSeenAt || u.updatedAt).getTime();
    if (nick) upsertMap(map, u.steamId, nick, seen);
  }

  const rows = [...map.values()].sort((a, b) => b.lastSeenAt - a.lastSeenAt);
  const doc: IndexDoc = {
    updatedAt: Date.now(),
    count: rows.length,
    rows,
  };
  writeDisk(doc);
  mem = doc;

  // Фоном докинем свежие ники из сессий в SteamNickHistory (не блокируем поиск)
  void (async () => {
    for (const s of sessions.slice(0, 5000)) {
      if (s.nickAtJoin) {
        await recordSteamNick(s.steamId, s.nickAtJoin, "session").catch(() => undefined);
      }
    }
  })();

  return doc;
}

async function getIndex(force = false): Promise<IndexDoc> {
  if (!force && mem && Date.now() - mem.updatedAt < TTL_MS) return mem;
  if (!force) {
    const disk = readDisk();
    if (disk && Date.now() - disk.updatedAt < TTL_MS) {
      mem = disk;
      return disk;
    }
  }
  if (rebuildLock) return rebuildLock;
  rebuildLock = buildIndex().finally(() => {
    rebuildLock = null;
  });
  return rebuildLock;
}

export async function searchPanelkaPlayers(
  query: string,
  limit = 25,
): Promise<{ hits: PanelkaSearchHit[]; indexed: number; updatedAt: number }> {
  const q = String(query || "").trim();
  const take = Math.min(40, Math.max(5, Math.trunc(limit) || 25));
  if (!q) return { hits: [], indexed: mem?.count || 0, updatedAt: mem?.updatedAt || 0 };

  const index = await getIndex(false);

  if (STEAM_RE.test(q)) {
    const row = index.rows.find((r) => r.steamId === q);
    return {
      hits: [
        {
          steamId: q,
          nick: row?.nick || q,
          score: 100,
          lastSeenAt: row ? new Date(row.lastSeenAt).toISOString() : null,
        },
      ],
      indexed: index.count,
      updatedAt: index.updatedAt,
    };
  }

  if (q.length < 2) {
    return { hits: [], indexed: index.count, updatedAt: index.updatedAt };
  }

  const scored: PanelkaSearchHit[] = [];
  for (const r of index.rows) {
    const byNick = fuzzyScore(r.nick, q);
    const bySteam = r.steamId.includes(q) ? 70 : 0;
    const score = Math.max(byNick, bySteam);
    if (score <= 0) continue;
    scored.push({
      steamId: r.steamId,
      nick: r.nick,
      score,
      lastSeenAt: new Date(r.lastSeenAt).toISOString(),
    });
  }
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const at = a.lastSeenAt ? Date.parse(a.lastSeenAt) : 0;
    const bt = b.lastSeenAt ? Date.parse(b.lastSeenAt) : 0;
    return bt - at;
  });

  return {
    hits: scored.slice(0, take),
    indexed: index.count,
    updatedAt: index.updatedAt,
  };
}

export async function rebuildPanelkaPlayerSearchIndex(): Promise<IndexDoc> {
  return getIndex(true);
}
