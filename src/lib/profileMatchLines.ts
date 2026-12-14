/**
 * Flat profile history. One row per player match, written when the history
 * is built, read with LIMIT/OFFSET. The page does not assemble the model.
 */
import { prisma } from "@/lib/prisma";
import { trainHistoryChronoKey } from "@/lib/homeTrainPwr";
import {
  collisionBySiteNick,
  collisionBySteamId,
  isCollidingAngelNick,
  profileHistoryKey,
  publicRpLookupNick,
  type NickCollision,
} from "@/lib/nickCollisions";
import type { Prisma } from "@prisma/client";

export type ProfileHistoryKind = "public" | "train" | "cw";

const KINDS = new Set<ProfileHistoryKind>(["public", "train", "cw"]);

export function isProfileHistoryKind(v: string): v is ProfileHistoryKind {
  return KINDS.has(v as ProfileHistoryKind);
}

async function resolveCollision(
  nick: string,
  steamId?: string | null
): Promise<NickCollision | null> {
  const clean = String(nick || "").trim();
  const bySteam =
    collisionBySteamId(steamId) ||
    (/^7656\d{13}$/.test(clean) ? collisionBySteamId(clean) : null);
  if (bySteam) return bySteam;
  const exact = collisionBySiteNick(clean);
  if (exact) return exact;
  if (!isCollidingAngelNick(clean)) return null;
  const users = await prisma.user.findMany({
    where: {
      OR: [
        { nick: { equals: clean, mode: "insensitive" } },
        { steamId: clean },
      ],
      profileComplete: true,
    },
    select: { nick: true, steamId: true },
    take: 8,
  });
  const preferred =
    users.find((u) => u.steamId && collisionBySteamId(u.steamId)) ||
    users.find((u) => u.nick === clean) ||
    users[0];
  return collisionBySteamId(preferred?.steamId);
}

/** Legacy nickKeys still readable during Steam-first migration. */
function legacyHistoryKeys(
  nick: string,
  steamId?: string | null,
  primary?: string
): string[] {
  const out = new Set<string>();
  const steam = String(steamId || "").trim();
  const clean = String(nick || "").trim();
  if (primary) out.add(primary);
  if (/^7656\d{13}$/.test(steam)) {
    out.add(`s#${steam}`);
    out.add(`angel#${steam}`);
  }
  if (clean) {
    out.add(clean.toLowerCase().replace(/\s+/g, ""));
    const hit = collisionBySiteNick(clean);
    if (hit) {
      out.add(hit.historyKey);
      out.add(`s#${hit.steamId}`);
      out.add(`angel#${hit.steamId}`);
    }
  }
  return [...out].filter(Boolean);
}

async function resolveSteamIdForNick(
  nick: string,
  steamId?: string | null
): Promise<string | null> {
  const direct = String(steamId || "").trim();
  if (/^7656\d{13}$/.test(direct)) return direct;
  const clean = String(nick || "").trim();
  if (/^7656\d{13}$/.test(clean)) return clean;
  if (!clean) return null;
  const user = await prisma.user.findFirst({
    where: {
      nick: { equals: clean, mode: "insensitive" },
      profileComplete: true,
    },
    select: { steamId: true },
  });
  const sid = String(user?.steamId || "").trim();
  return /^7656\d{13}$/.test(sid) ? sid : null;
}

async function historyKeyFor(
  nick: string,
  steamId?: string | null
): Promise<string> {
  const hit = await resolveCollision(nick, steamId);
  const resolved =
    hit?.steamId ||
    steamId ||
    (await resolveSteamIdForNick(nick, steamId));
  // Steam-first: always s#steam when known (не angel# / plain nick).
  return profileHistoryKey(hit?.siteNick || nick, resolved);
}

function playedOn(dateLabel: string): string {
  const d = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(String(dateLabel || "").trim());
  return d ? `${d[3]}-${d[2]}-${d[1]}` : "0000-00-00";
}

type AnyRow = {
  matchId?: string;
  dateLabel?: string;
  timeLabel?: string;
  map?: string;
  ticketsA?: number | null;
  ticketsB?: number | null;
  factionA?: string;
  factionB?: string;
  meeting?: string;
  kills?: number;
  deaths?: number;
  res?: number;
  nok?: number;
  rpAfter?: number | null;
  rpDelta?: number | null;
};

function scoreOf(row: AnyRow): string {
  if (row.meeting && row.meeting !== "—") return String(row.meeting);
  if (row.ticketsA == null && row.ticketsB == null) return "";
  return `${row.ticketsA ?? "—"}:${row.ticketsB ?? "—"}`;
}

const rebuilding = new Map<string, Promise<void>>();

export async function replaceProfileLines(
  nick: string,
  kind: ProfileHistoryKind,
  rows: AnyRow[],
  steamId?: string | null
): Promise<number> {
  const clean = String(nick || "").trim();
  const key = await historyKeyFor(clean, steamId);
  if (!key) return 0;
  if (kind === "public") {
    const prev = await prisma.profileMatchLine.findMany({
      where: { kind, nickKey: key },
      select: { matchId: true, payload: true },
    });
    const byId = new Map(prev.map((line) => [line.matchId, line.payload]));
    for (const row of rows) {
      const old = byId.get(row.matchId) as
        | {
            ticketsA?: number | null;
            ticketsB?: number | null;
            factionA?: string;
            factionB?: string;
            won?: boolean | null;
          }
        | undefined;
      if (!old) continue;
      // Slim ladder часто отдаёт won:null (teamsByKey на nick, hist на s#) —
      // не затираем уже проставленный Результат / счёт.
      const rowWon = (row as { won?: boolean | null }).won;
      if (rowWon !== true && rowWon !== false && (old.won === true || old.won === false)) {
        (row as { won?: boolean | null }).won = old.won;
      }
      if (row.ticketsA != null && row.ticketsB != null) continue;
      if (old.ticketsA == null || old.ticketsB == null) continue;
      row.ticketsA = old.ticketsA;
      row.ticketsB = old.ticketsB;
      if (old.factionA && old.factionA !== "—") row.factionA = old.factionA;
      if (old.factionB && old.factionB !== "—") row.factionB = old.factionB;
    }
  }
  const data: Prisma.ProfileMatchLineCreateManyInput[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const matchId = String(row.matchId || "").trim();
    if (!matchId || seen.has(matchId)) continue;
    seen.add(matchId);
    const dateLabel = String(row.dateLabel || "");
    const timeLabel = String(row.timeLabel || "");
    data.push({
      kind,
      nickKey: key,
      nick: clean,
      matchId,
      playedOn: playedOn(dateLabel),
      timeLabel,
      sortKey: trainHistoryChronoKey({
        matchId,
        dateLabel,
        timeLabel: timeLabel || "—",
      }),
      map: String(row.map || ""),
      score: scoreOf(row),
      kills: Math.max(0, Math.round(Number(row.kills) || 0)),
      deaths: Math.max(0, Math.round(Number(row.deaths) || 0)),
      res: Math.max(0, Math.round(Number(row.res) || 0)),
      nok: Math.max(0, Math.round(Number(row.nok) || 0)),
      rpAfter:
        row.rpAfter == null || !Number.isFinite(Number(row.rpAfter))
          ? null
          : Number(row.rpAfter),
      rpDelta:
        row.rpDelta == null || !Number.isFinite(Number(row.rpDelta))
          ? null
          : Number(row.rpDelta),
      payload: JSON.parse(JSON.stringify(row)) as Prisma.InputJsonValue,
    });
  }

  // Never replace a rich history with an empty rebuild (train/cw/public).
  // Empty source + deleteMany wiped roster values after training-index mtime bumps.
  if (data.length === 0) {
    const existing = await prisma.profileMatchLine.count({ where: { kind, nickKey: key } });
    if (existing > 0) {
      return existing;
    }
    // Truly empty player: still stamp so we don't rebuild every request.
    await prisma.profileMatchStamp.upsert({
      where: { kind_nickKey: { kind, nickKey: key } },
      create: { kind, nickKey: key },
      update: { builtAt: new Date() },
    });
    return 0;
  }

  const legacyKeys = legacyHistoryKeys(clean, steamId, key).filter((k) => k !== key);

  // skipDuplicates: 4 PM2 workers иначе гоняются delete→create и ловят P2002.
  // Public history can be huge — default 5s interactive tx dies mid-createMany
  // and piles up pool wait that freezes «Открываю профиль…».
  const runTx = () =>
    prisma.$transaction(
      async (tx) => {
        await tx.profileMatchLine.deleteMany({ where: { kind, nickKey: key } });
        // Сносим legacy ключи того же игрока (plain / angel# / старый s#).
        if (legacyKeys.length) {
          await tx.profileMatchLine.deleteMany({
            where: { kind, nickKey: { in: legacyKeys } },
          });
          await tx.profileMatchStamp.deleteMany({
            where: { kind, nickKey: { in: legacyKeys } },
          });
        }
        // Старый общий ключ «angel» больше не используем — иначе чужие катки всплывают.
        if (
          key.startsWith("s#") ||
          key.startsWith("angel#") ||
          isCollidingAngelNick(clean)
        ) {
          await tx.profileMatchLine.deleteMany({
            where: { kind, nickKey: { in: ["angel", "angelbb"] } },
          });
        }
        const CHUNK = 2500;
        for (let i = 0; i < data.length; i += CHUNK) {
          await tx.profileMatchLine.createMany({
            data: data.slice(i, i + CHUNK),
            skipDuplicates: true,
          });
        }
        await tx.profileMatchStamp.upsert({
          where: { kind_nickKey: { kind, nickKey: key } },
          create: { kind, nickKey: key },
          update: { builtAt: new Date() },
        });
      },
      { timeout: 60_000, maxWait: 10_000 }
    );

  try {
    await runTx();
  } catch (e) {
    // Pool recycle / concurrent warm: "Transaction not found" — one retry.
    const msg = e instanceof Error ? e.message : String(e);
    if (!/Transaction not found|Transaction already closed|P2028/i.test(msg)) {
      throw e;
    }
    await new Promise((r) => setTimeout(r, 400));
    await runTx();
  }
  return data.length;
}

async function sourceRows(
  nick: string,
  kind: ProfileHistoryKind,
  steamIdHint?: string | null
) {
  const clean = String(nick || "").trim();
  const hit = await resolveCollision(clean, steamIdHint);
  const steamId = hit?.steamId || steamIdHint || null;
  const publicNick = publicRpLookupNick(clean, steamId);
  if (kind === "public") {
    const { buildPlayerPublicMatchHistory } = await import(
      "@/lib/publicMatchHistory"
    );
    return buildPlayerPublicMatchHistory(publicNick, { steamId });
  }
  if (kind === "train") {
    const { buildPlayerTrainMatchHistory } = await import("@/lib/homeTrainPwr");
    return buildPlayerTrainMatchHistory(clean, { steamId });
  }
  const { buildPlayerCwMatchHistory } = await import("@/lib/homeCwPwr");
  return buildPlayerCwMatchHistory(clean, { steamId });
}

async function sourceChangedAt(kind: ProfileHistoryKind): Promise<number | null> {
  if (kind === "public") {
    // RpMeta.updatedAt can lag behind the on-disk ladder (writer forgets to bump).
    // Prefer the ladder JSON stamp / mtime so history rebuilds after new PB1 maps.
    const stamps: number[] = [];
    try {
      const { loadPublicRpUpdatedAt } = await import("@/lib/rpDbRead");
      const stamp = await loadPublicRpUpdatedAt();
      if (stamp) {
        const t = Date.parse(stamp);
        if (Number.isFinite(t)) stamps.push(t);
      }
    } catch {
      /* ignore */
    }
    // File mtime only — do not JSON.parse the slim ladder just for freshness.
    try {
      const { stat } = await import("fs/promises");
      const { join } = await import("path");
      const st = await stat(join(process.cwd(), "data", "public", "rp-ladder.json"));
      stamps.push(st.mtimeMs);
    } catch {
      /* ignore */
    }
    if (!stamps.length) return null;
    return Math.max(...stamps);
  }
  const stamps: number[] = [];
  const latest = await prisma.canonMatch.findFirst({
    where: { kind: kind === "train" ? "TRAIN" : "CW" },
    orderBy: { updatedAt: "desc" },
    select: { updatedAt: true },
  });
  if (latest) stamps.push(latest.updatedAt.getTime());
  // Train sync often writes calendar/players JSON without bumping CanonMatch
  // (short ids like 02-mutaha). Without mtime, stamps stay "fresh" and history
  // never picks up the new evening matches.
  if (kind === "train") {
    try {
      const { readdir, stat } = await import("fs/promises");
      const { join } = await import("path");
      const { kvLocalRoots } = await import("@/lib/kvLocal");
      for (const root of kvLocalRoots()) {
        const dir = join(root, "data", "training");
        try {
          const names = await readdir(dir);
          await Promise.all(
            names.map(async (name) => {
              if (
                name === "rp-ladder.json" ||
                /^\d{4}-\d{2}\.json$/.test(name)
              ) {
                stamps.push((await stat(join(dir, name))).mtimeMs);
              }
            })
          );
          stamps.push(
            (await stat(join(root, "data", "training-index.json"))).mtimeMs
          );
          break;
        } catch {
          /* next root */
        }
      }
    } catch {
      /* ignore */
    }
  }
  if (!stamps.length) return null;
  return Math.max(...stamps);
}

/** 00:18 записан как 24:18 и висит выше дневных каток. Паблик, ТМ и КВ. */
async function clockSortStale(
  nickKey: string,
  kind: ProfileHistoryKind
): Promise<boolean> {
  const bad = await prisma.profileMatchLine.findFirst({
    where: {
      kind,
      nickKey,
      timeLabel: { startsWith: "00:" },
      sortKey: { contains: "T24:" },
    },
    select: { id: true },
  });
  return Boolean(bad);
}

async function linesAreFresh(
  nick: string,
  kind: ProfileHistoryKind,
  steamId?: string | null
): Promise<boolean> {
  const key = await historyKeyFor(nick, steamId);
  const built = await prisma.profileMatchStamp.findUnique({
    where: { kind_nickKey: { kind, nickKey: key } },
    select: { builtAt: true },
  });
  if (!built) return false;
  if (await clockSortStale(key, kind)) return false;
  // Пустая история при живом stamp — пересобираем (кейс Gadler: stamp без train-линий).
  const lineCount = await prisma.profileMatchLine.count({
    where: { kind, nickKey: key },
  });
  if (lineCount === 0) {
    const ageMs = Date.now() - built.builtAt.getTime();
    if (ageMs > 30 * 60_000) return false;
  }
  const sourceAt = await sourceChangedAt(kind);
  if (sourceAt == null || Number.isNaN(sourceAt)) return true;
  return built.builtAt.getTime() + 1000 >= sourceAt;
}

/** Принудительная пересборка истории (игнор freshness). */
export async function forceRebuildProfileLines(
  nick: string,
  kind: ProfileHistoryKind,
  steamId?: string | null
): Promise<number> {
  const rows = await sourceRows(nick, kind, steamId);
  return replaceProfileLines(nick, kind, rows, steamId);
}

export async function ensureProfileLines(
  nick: string,
  kind: ProfileHistoryKind,
  steamId?: string | null
): Promise<void> {
  const key = await historyKeyFor(nick, steamId);
  if (!key) return;
  const lock = `${kind}:${key}`;
  const pending = rebuilding.get(lock);
  if (pending) {
    await pending;
    return;
  }
  const job = (async () => {
    if (await linesAreFresh(nick, kind, steamId)) return;
    const rows = await sourceRows(nick, kind, steamId);
    await replaceProfileLines(nick, kind, rows, steamId);
  })().finally(() => {
    rebuilding.delete(lock);
  });
  rebuilding.set(lock, job);
  await job;
}

/** Уже записанные строки. Без пересборки истории на заходе. */
export async function readProfileLines(
  nick: string,
  kind: ProfileHistoryKind,
  page: number,
  pageSize: number,
  steamId?: string | null
) {
  const key = await historyKeyFor(nick, steamId);
  const size = Math.min(40, Math.max(1, Math.floor(pageSize) || 15));
  let whereNickKeys = key ? [key] : [];
  let total = key
    ? await prisma.profileMatchLine.count({ where: { kind, nickKey: key } })
    : 0;
  // Dual-read: пока история не пересобрана на s#steam — читаем legacy ключи.
  if (total === 0 && key) {
    const legacy = legacyHistoryKeys(nick, steamId, key);
    if (legacy.length) {
      const legacyTotal = await prisma.profileMatchLine.count({
        where: { kind, nickKey: { in: legacy } },
      });
      if (legacyTotal > 0) {
        whereNickKeys = legacy;
        total = legacyTotal;
      }
    }
  }
  const pageCount = Math.max(1, Math.ceil(total / size) || 1);
  const safe = Math.min(Math.max(1, Math.floor(page) || 1), pageCount);
  const lines =
    whereNickKeys.length > 0
      ? await prisma.profileMatchLine.findMany({
          where: { kind, nickKey: { in: whereNickKeys } },
          orderBy: { sortKey: "desc" },
          skip: (safe - 1) * size,
          take: size,
        })
      : [];
  return {
    page: safe,
    pageSize: size,
    pageCount,
    total,
    rows: lines.map((line) => line.payload),
  };
}

const READY_TAKE = 40;

/**
 * Первая страница из таблицы. Пересборка истории не блокирует открытие профиля:
 * экран берёт уже записанные строки, свежесть догоняется после ответа.
 */
export async function loadReadyHistories(
  nick: string,
  steamId?: string | null
) {
  const [train, pub, cw] = await Promise.all([
    readProfileLines(nick, "train", 1, READY_TAKE, steamId),
    readProfileLines(nick, "public", 1, READY_TAKE, steamId),
    readProfileLines(nick, "cw", 1, READY_TAKE, steamId),
  ]);
  refreshProfileLinesBackground(nick, steamId);
  return {
    trainHistory: train.rows,
    publicHistory: pub.rows,
    cwHistory: cw.rows,
    trainTotal: train.total,
    publicTotal: pub.total,
    cwTotal: cw.total,
  };
}

/** Свежесть догоняем после ответа, экран на это не ждёт. */
export function refreshProfileLinesBackground(
  nick: string,
  steamId?: string | null
) {
  const clean = String(nick || "").trim();
  if (!clean) return;
  for (const kind of ["train", "public", "cw"] as const) {
    void ensureProfileLines(clean, kind, steamId).catch(() => {});
  }
}

async function attachPublicScores<T extends { rows: unknown[] }>(
  kind: ProfileHistoryKind,
  ready: T
): Promise<T> {
  if (kind !== "public" || ready.rows.length === 0) return ready;
  const need: string[] = [];
  for (const row of ready.rows) {
    if (!row || typeof row !== "object") continue;
    const item = row as {
      matchId?: string;
      ticketsA?: number | null;
      ticketsB?: number | null;
    };
    if (item.ticketsA != null && item.ticketsB != null) continue;
    const id = String(item.matchId || "").trim();
    if (id) need.push(id);
  }
  if (!need.length) return ready;
  const found = await prisma.rpScoredMatch
    .findMany({
      where: { scope: "PUBLIC", matchKey: { in: need } },
      select: { matchKey: true, rawJson: true },
    })
    .catch(() => []);
  const byId = new Map<string, { a: number; b: number }>();
  for (const row of found) {
    const raw = row.rawJson as { score1?: unknown; score2?: unknown } | null;
    const a = Number(raw?.score1);
    const b = Number(raw?.score2);
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    byId.set(row.matchKey, { a, b });
  }
  if (!byId.size) return ready;
  return {
    ...ready,
    rows: ready.rows.map((row) => {
      if (!row || typeof row !== "object") return row;
      const item = row as {
        matchId?: string;
        ticketsA?: number | null;
        ticketsB?: number | null;
      };
      if (item.ticketsA != null && item.ticketsB != null) return row;
      const hit = byId.get(String(item.matchId || ""));
      if (!hit) return row;
      return { ...item, ticketsA: hit.a, ticketsB: hit.b };
    }),
  };
}

export async function pageProfileLines(
  nick: string,
  kind: ProfileHistoryKind,
  page: number,
  pageSize: number,
  steamId?: string | null
) {
  // Stale-first: never block the history tab on a full rebuild (same as loadReadyHistories).
  const ready = await attachPublicScores(
    kind,
    await readProfileLines(nick, kind, page, pageSize, steamId)
  );
  void ensureProfileLines(nick, kind, steamId).catch(() => {});
  if (kind === "public" && ready.page === 1 && ready.rows.length) {
    const { loadPublicRpOneFromDb: loadRpOne } = await import("@/lib/rpDbRead");
    const hit = await resolveCollision(nick, steamId);
    const live =
      typeof loadRpOne === "function"
        ? await loadRpOne(publicRpLookupNick(nick, hit?.steamId)).catch(
            () => null
          )
        : null;
    const first = ready.rows[0];
    if (live && Number.isFinite(live.rp) && first && typeof first === "object") {
      const official = Math.round(live.rp);
      const row = { ...(first as Record<string, unknown>) };
      const shown =
        row.rpAfter == null || !Number.isFinite(Number(row.rpAfter))
          ? null
          : Math.round(Number(row.rpAfter));
      // Never invent a +1000 jump on a stale top row: only align when close.
      if (shown == null || Math.abs(shown - official) <= 5) {
        row.rpAfter = official;
        row.pwrAfter = official;
      }
      row.rankLabel = live.rankLabel;
      row.rankKey = live.rankKey;
      ready.rows = [row, ...ready.rows.slice(1)];
    }
  }
  return ready;
}

/** Public ladder only. Train and clan rows are built when that profile opens. */
export async function rebuildAllPublicLines(): Promise<number> {
  // Зареганные с Steam — канон s#… (не leaderboard-ники без steamId,
  // иначе снова пишем legacy shmeliysyoutube и обрыв на 03.12).
  const users = await prisma.user.findMany({
    where: {
      profileComplete: true,
      steamId: { not: null },
    },
    select: { nick: true, steamId: true },
  });
  const sourceAt = await sourceChangedAt("public");
  const stamps = await prisma.profileMatchStamp.findMany({
    where: { kind: "public" },
    select: { nickKey: true, builtAt: true },
  });
  const stampMs = new Map(
    stamps.map((s) => [s.nickKey, s.builtAt.getTime()] as const)
  );

  type Job = { nick: string; steamId: string };
  const work: Job[] = [];
  for (const u of users) {
    const nick = String(u.nick || "").trim();
    const steamId = String(u.steamId || "").trim();
    if (!nick || !/^7656\d{13}$/.test(steamId)) continue;
    const key = `s#${steamId}`;
    const built = stampMs.get(key);
    // Fresh stamp vs ladder/source — skip full rebuild.
    if (
      built != null &&
      (sourceAt == null || Number.isNaN(sourceAt) || built + 1000 >= sourceAt)
    ) {
      continue;
    }
    work.push({ nick, steamId });
  }

  const CONCURRENCY = 2;
  let n = 0;
  for (let i = 0; i < work.length; i += CONCURRENCY) {
    const slice = work.slice(i, i + CONCURRENCY);
    await Promise.all(
      slice.map(async ({ nick, steamId }) => {
        const rows = await sourceRows(nick, "public", steamId);
        await replaceProfileLines(nick, "public", rows, steamId);
        n += 1;
      })
    );
  }
  return n;
}
