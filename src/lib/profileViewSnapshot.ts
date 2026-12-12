import { promises as fs } from "node:fs";
import { prisma } from "@/lib/prisma";
import { readSnapshot, snapshotFile, writeSnapshot } from "@/lib/diskSnapshot";
import { loadUserTrainingStats } from "@/lib/trainingStats";
import { loadUserPublicAttendanceStats } from "@/lib/publicAttendance";
import {
  buildPlayerPublicCombatStats,
  publicMvpCountsForNick,
} from "@/lib/publicCombat";
import { loadPublicRpOneFromDb } from "@/lib/rpDbRead";
import { lookupPlayerPublicRp } from "@/lib/publicRp";
import { lookupPlayerTrainPwr } from "@/lib/homeTrainPwr";
import { loadPlayerProfileHeavy } from "@/lib/playerProfileHeavy";
import { loadReadyHistories } from "@/lib/profileMatchLines";
import { buildPlayerCwAttendance } from "@/lib/homeCwPwr";
import { takeStaleNicks } from "@/lib/profileViewQueue";
import {
  collisionBySiteNick,
  publicRpLookupNick,
} from "@/lib/nickCollisions";

export type ProfileViewPayload = {
  trainPwr: unknown;
  publicSummary: { rp: unknown; combat: unknown };
  training: unknown;
  publicAtt: unknown;
  cwAtt: unknown;
  stats: unknown;
  histories: unknown;
};

function fileFor(nick: string): string {
  const key = nick
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9а-яё_-]+/gi, "_")
    .slice(0, 80);
  return `profiles/lines/${key || "unknown"}.json`;
}

function emptyLane() {
  return {
    sessions: [] as unknown[],
    presentDays: [] as string[],
    lateDays: [] as string[],
    reserveDays: [] as string[],
    dayOffDays: [] as string[],
    visitBounds: {} as Record<string, { joinHm: string; leaveHm: string | null }>,
    minutes30d: 0,
    sessions30d: 0,
    openNow: false,
  };
}

function emptyPayload(): ProfileViewPayload {
  return {
    trainPwr: null,
    publicSummary: { rp: null, combat: null },
    training: { tr1: emptyLane(), tr2: emptyLane() },
    publicAtt: {
      sessions: [],
      presentDays: [],
      lateDays: [],
      visitBounds: {},
      minutes30d: 0,
      sessions30d: 0,
      openNow: false,
    },
    cwAtt: { byDay: {} },
    stats: {
      kvStats: null,
      kvError: null,
      trainCombat: null,
      publicCombat: null,
    },
    histories: {
      trainHistory: [],
      publicHistory: [],
      cwHistory: [],
      trainTotal: 0,
      publicTotal: 0,
      cwTotal: 0,
    },
  };
}

/** Пустые поля файла не оставляем null — иначе карточки висят на «Загрузка…». */
function present(data: ProfileViewPayload): ProfileViewPayload {
  const base = emptyPayload();
  const publicSummary = data.publicSummary ?? base.publicSummary;
  const stats = { ...(data.stats ?? base.stats) };
  // Битый warm: publicSummary.combat есть, stats.publicCombat=null → пустая вкладка.
  if (stats.publicCombat == null && publicSummary?.combat != null) {
    stats.publicCombat = publicSummary.combat;
  }
  return {
    trainPwr: data.trainPwr ?? null,
    publicSummary,
    training: data.training ?? base.training,
    publicAtt: data.publicAtt ?? base.publicAtt,
    cwAtt: data.cwAtt ?? base.cwAtt,
    stats,
    histories: data.histories ?? base.histories,
  };
}

export async function buildProfileViewPayload(
  userId: string,
  nick: string
): Promise<ProfileViewPayload> {
  const steamForNick =
    collisionBySiteNick(nick)?.steamId ||
    (await prisma.user
      .findFirst({
        where: { id: userId },
        select: { steamId: true },
      })
      .then((u) => u?.steamId || null)
      .catch(() => null));
  const publicNick = publicRpLookupNick(nick, steamForNick);
  const collision = collisionBySiteNick(nick);
  const [trainPwr, livePlayer, combat, training, publicAtt, cwAtt, heavy] =
    await Promise.all([
      lookupPlayerTrainPwr(nick).catch(() => null),
      lookupPlayerPublicRp(nick, { steamId: steamForNick }).catch(() => null),
      buildPlayerPublicCombatStats(nick, { steamId: steamForNick }).catch(
        () => null
      ),
      loadUserTrainingStats(userId),
      loadUserPublicAttendanceStats(userId).catch(() => null),
      buildPlayerCwAttendance(nick).catch(() => ({ byDay: {} })),
      loadPlayerProfileHeavy(nick).catch(() => null),
    ]);

  // Саня/Алан: RP только из Steam-фильтрованного combat, не из общего ledger.
  const ownedCombat =
    (heavy?.publicCombat as {
      rp?: number | null;
      rankLabel?: string | null;
      rankKey?: string | null;
      predatorPlace?: number | null;
    } | null) ||
    (combat as {
      rp?: number | null;
      rankLabel?: string | null;
      rankKey?: string | null;
      predatorPlace?: number | null;
    } | null);
  const rp =
    (collision?.steamId || steamForNick) && ownedCombat?.rp != null
      ? {
          nick: publicNick,
          rp: ownedCombat.rp,
          rankLabel: ownedCombat.rankLabel,
          rankKey: ownedCombat.rankKey,
          predatorPlace: ownedCombat.predatorPlace ?? null,
        }
      : livePlayer
        ? {
            nick: livePlayer.nick || publicNick,
            rp: livePlayer.rp,
            rankLabel: livePlayer.rankLabel,
            rankKey: livePlayer.rankKey,
            predatorPlace: livePlayer.predatorPlace ?? null,
          }
        : await loadPublicRpOneFromDb(publicNick).catch(() => null);

  const base = emptyPayload();
  return {
    trainPwr,
    publicSummary: { rp, combat: ownedCombat || combat },
    training: training ?? base.training,
    publicAtt: publicAtt ?? base.publicAtt,
    cwAtt: cwAtt ?? base.cwAtt,
    stats: heavy
      ? {
          kvStats: heavy.kvStats,
          kvError: heavy.kvError,
          trainCombat: heavy.trainCombat,
          // heavy и combat считают один и тот же public combat параллельно —
          // при узком Prisma pool один может упасть; не теряем удачный.
          publicCombat: heavy.publicCombat ?? combat,
        }
      : {
          ...base.stats,
          publicCombat: combat,
        },
    histories: heavy
      ? {
          trainHistory: heavy.trainHistory,
          publicHistory: heavy.publicHistory,
          cwHistory: heavy.cwHistory,
          trainTotal: heavy.trainTotal || heavy.trainHistory.length,
          publicTotal: heavy.publicTotal || heavy.publicHistory.length,
          cwTotal: heavy.cwTotal || heavy.cwHistory.length,
        }
      : base.histories,
  };
}

/**
 * Шапка профиля берёт живое RP из базы. История — уже записанные строки.
 * Пустой ответ не затирает снимок: пересборка идёт в фоне и не держит экран.
 */
async function resolveSteamIdForProfileNick(
  name: string
): Promise<string | null> {
  const hit = collisionBySiteNick(name)?.steamId;
  if (hit && /^7656\d{13}$/.test(hit)) return hit;
  const user = await prisma.user.findFirst({
    where: {
      nick: { equals: name, mode: "insensitive" },
      profileComplete: true,
    },
    select: { steamId: true },
  });
  const sid = String(user?.steamId || "").trim();
  return /^7656\d{13}$/.test(sid) ? sid : null;
}

async function withLivePublicRp(
  name: string,
  data: ProfileViewPayload
): Promise<ProfileViewPayload> {
  // Не только nickCollisions (angel): любой зареганный User → s#steam,
  // иначе история паблика залипает на legacy-ключе ника (обрыв 03.12).
  const steamId = await resolveSteamIdForProfileNick(name);
  const ready = await loadReadyHistories(name, steamId).catch(() => null);
  const readyRows =
    (ready?.trainHistory?.length || 0) +
    (ready?.publicHistory?.length || 0) +
    (ready?.cwHistory?.length || 0);
  if (ready && readyRows > 0) {
    const prev =
      data.histories && typeof data.histories === "object"
        ? (data.histories as Record<string, unknown>)
        : {};
    data.histories = {
      ...prev,
      trainHistory: ready.trainHistory,
      publicHistory: ready.publicHistory,
      cwHistory: ready.cwHistory,
      trainTotal: ready.trainTotal,
      publicTotal: ready.publicTotal,
      cwTotal: ready.cwTotal,
    };
  }
  // Саня/Алан: общий DB-ledger «angel» смешанный — не перетираем Steam-RP.
  // Берём уже посчитанный publicCombat.rp (катки только этого Steam).
  const collision = collisionBySiteNick(name);
  if (collision?.steamId) {
    const stats = data.stats as {
      publicCombat?: {
        rp?: number | null;
        rankLabel?: string | null;
        rankKey?: string | null;
        predatorPlace?: number | null;
      } | null;
    } | null;
    const owned = stats?.publicCombat;
    if (owned && owned.rp != null && Number.isFinite(Number(owned.rp))) {
      const official = Math.round(Number(owned.rp));
      const combat = data.publicSummary?.combat;
      const prevRp =
        data.publicSummary?.rp && typeof data.publicSummary.rp === "object"
          ? (data.publicSummary.rp as Record<string, unknown>)
          : {};
      data.publicSummary = {
        rp: {
          ...prevRp,
          nick: publicRpLookupNick(name, collision.steamId),
          rp: owned.rp,
          rankLabel: owned.rankLabel,
          rankKey: owned.rankKey,
          predatorPlace: owned.predatorPlace ?? null,
        },
        combat: combat
          ? {
              ...(combat as object),
              rp: official,
              rankLabel: owned.rankLabel,
              rankKey: owned.rankKey,
              predatorPlace: owned.predatorPlace ?? null,
            }
          : combat ?? null,
      };
    }
  } else {
  // Steam-first: иначе RP 1000 с legacy nick-ключа при живом s#steam.
  const livePlayer = steamId
    ? await lookupPlayerPublicRp(name, { steamId }).catch(() => null)
    : null;
  const rp = livePlayer
    ? {
        nick: livePlayer.nick || name,
        rp: livePlayer.rp,
        rankLabel: livePlayer.rankLabel,
        rankKey: livePlayer.rankKey,
        predatorPlace: livePlayer.predatorPlace ?? null,
      }
    : await loadPublicRpOneFromDb(name).catch(() => null);
  if (rp && Number.isFinite(Number(rp.rp))) {
    const official = Math.round(Number(rp.rp));
    const combat = data.publicSummary?.combat;
    const prevRp =
      data.publicSummary?.rp && typeof data.publicSummary.rp === "object"
        ? (data.publicSummary.rp as Record<string, unknown>)
        : {};
    data.publicSummary = {
      rp: {
        ...prevRp,
        nick: rp.nick,
        rp: rp.rp,
        rankLabel: rp.rankLabel,
        rankKey: rp.rankKey,
        predatorPlace: rp.predatorPlace,
      },
      combat: combat
        ? {
            ...combat,
            rp: official,
            rankLabel: rp.rankLabel,
            rankKey: rp.rankKey,
            predatorPlace: rp.predatorPlace ?? null,
          }
        : combat ?? null,
    };
    const stats = data.stats as {
      publicCombat?: {
        rp?: number | null;
        rankLabel?: string | null;
        rankKey?: string | null;
        predatorPlace?: number | null;
      } | null;
    } | null;
    if (stats?.publicCombat) {
      data.stats = {
        ...stats,
        publicCombat: {
          ...stats.publicCombat,
          rp: official,
          rankLabel: rp.rankLabel,
          rankKey: rp.rankKey,
          predatorPlace: rp.predatorPlace ?? null,
        },
      };
    }
    const hist = data.histories as { publicHistory?: unknown[] } | null;
    const rows = hist?.publicHistory;
    const newest = rows?.[0];
    if (rows && newest && typeof newest === "object") {
      const first = { ...(newest as Record<string, unknown>) };
      const shown =
        first.rpAfter == null || !Number.isFinite(Number(first.rpAfter))
          ? null
          : Math.round(Number(first.rpAfter));
      // Align header RP only when history is already near it — otherwise a
      // stale top match looks like a random +1000 spike.
      if (shown == null || Math.abs(shown - official) <= 5) {
        first.rpAfter = official;
        first.pwrAfter = official;
      }
      first.rankLabel = rp.rankLabel;
      first.rankKey = rp.rankKey;
      data.histories = { ...hist, publicHistory: [first, ...rows.slice(1)] };
    }
  }
  } // else: non-colliding nick — live RP from shared DB ledger
  data.histories = await fillPublicTicketScores(data.histories);
  return data;
}

/** Счёт катки уже лежит в RpScoredMatch. Снимок профиля его часто не содержит. */
async function fillPublicTicketScores(histories: unknown): Promise<unknown> {
  if (!histories || typeof histories !== "object") return histories;
  const bag = histories as { publicHistory?: unknown[] };
  const rows = bag.publicHistory;
  if (!Array.isArray(rows) || rows.length === 0) return histories;
  const need: string[] = [];
  for (const row of rows) {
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
  if (!need.length) return histories;
  const found = await prisma.rpScoredMatch
    .findMany({
      // First page only — profile ready histories are ~40 rows, not 800.
      where: { scope: "PUBLIC", matchKey: { in: need.slice(0, 60) } },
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
  if (!byId.size) return histories;
  return {
    ...bag,
    publicHistory: rows.map((row) => {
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

/**
 * Календарь КВ: если в снимке поле уже есть (даже пустой byDay) — отдаём сразу.
 * Иначе каждый заход читает все month JSON + players/*.json. Живой пересчёт
 * (актуальный клан) — в фоне через очередь снимка.
 */
async function withLiveCwAtt(
  nick: string,
  data: ProfileViewPayload
): Promise<ProfileViewPayload> {
  if (data.cwAtt && typeof data.cwAtt === "object") {
    void import("@/lib/profileViewQueue")
      .then((m) => m.markProfileViewStale(nick))
      .catch(() => undefined);
    return data;
  }
  const cwAtt = await buildPlayerCwAttendance(nick).catch(() => null);
  if (cwAtt) data.cwAtt = cwAtt;
  return data;
}

/**
 * Календарь ТМ / паблика / резерв / выходной — всегда из БД.
 * Снимок на диске часто старше суток (warm выключен с 2026-12-04): иначе
 * «был» за вчера и резерв не попадают в UI, а день красится как «не был».
 * Тяжёлая история матчей остаётся из файла; в фон — полная пересборка.
 */
async function withLiveAttendance(
  nick: string,
  data: ProfileViewPayload,
  builtAt?: number
): Promise<ProfileViewPayload> {
  const user = await prisma.user.findFirst({
    where: {
      nick: { equals: nick, mode: "insensitive" },
      profileComplete: true,
    },
    select: { id: true, nick: true },
  });
  if (!user?.nick) return data;

  const [training, publicAtt] = await Promise.all([
    loadUserTrainingStats(user.id).catch(() => null),
    loadUserPublicAttendanceStats(user.id).catch(() => null),
  ]);
  if (training) data.training = training;
  if (publicAtt) data.publicAtt = publicAtt;

  const STALE_MS = 6 * 60 * 60 * 1000;
  if (builtAt == null || Date.now() - builtAt >= STALE_MS) {
    void import("@/lib/profileViewQueue")
      .then((m) => m.markProfileViewStale(user.nick!))
      .catch(() => undefined);
  }
  return data;
}

/**
 * Сломанный warm (tsx без Next cache) писал trainCombat:null.
 * matches:0 у паблик-онли игрока — валидно; не гоняем heavy (~9с) на каждый заход.
 */
async function withLiveCombatIfEmpty(
  nick: string,
  data: ProfileViewPayload,
  steamIdHint?: string | null
): Promise<ProfileViewPayload> {
  const stats =
    data.stats && typeof data.stats === "object"
      ? (data.stats as { trainCombat?: unknown | null; publicCombat?: unknown | null })
      : null;
  const summaryCombat =
    data.publicSummary && typeof data.publicSummary === "object"
      ? (data.publicSummary as { combat?: unknown | null }).combat
      : null;
  // null/undefined = битый warm / нет файла; объект (в т.ч. matches:0) = снимок ок.
  // publicCombat может быть null отдельно (pool race), даже при живом trainCombat.
  if (stats && stats.trainCombat != null && stats.publicCombat != null) {
    return data;
  }
  if (stats && stats.trainCombat != null && stats.publicCombat == null && summaryCombat != null) {
    data.stats = { ...stats, publicCombat: summaryCombat };
    return data;
  }

  // Не блокируем открытие профиля на heavy (~9с). Лёгкий public combat + фон.
  const prev =
    data.stats && typeof data.stats === "object"
      ? (data.stats as Record<string, unknown>)
      : {};
  const steamId =
    steamIdHint !== undefined
      ? steamIdHint
      : await resolveSteamIdForProfileNick(nick);
  const publicCombat = await buildPlayerPublicCombatStats(nick, {
    steamId,
  }).catch(() => null);
  data.stats = {
    ...prev,
    kvStats: prev.kvStats ?? null,
    kvError: prev.kvError ?? null,
    trainCombat: prev.trainCombat ?? { matches: 0 },
    publicCombat: publicCombat ?? summaryCombat ?? prev.publicCombat ?? null,
  };

  void import("@/lib/profileViewQueue")
    .then((m) => m.markProfileViewStale(nick))
    .catch(() => undefined);
  return data;
}

function paintPublicMvp(
  data: ProfileViewPayload,
  mvp: { killer: number; medic: number; armor: number } | null
): ProfileViewPayload {
  if (!mvp) return data;
  const paint = (combat: unknown) => {
    if (!combat || typeof combat !== "object") return combat;
    return {
      ...(combat as Record<string, unknown>),
      mvpKiller: mvp.killer,
      mvpMedic: mvp.medic,
      mvpArmor: mvp.armor,
    };
  };
  if (data.publicSummary && typeof data.publicSummary === "object") {
    const summary = data.publicSummary as { combat?: unknown };
    data.publicSummary = { ...summary, combat: paint(summary.combat) };
  }
  if (data.stats && typeof data.stats === "object") {
    const stats = data.stats as { publicCombat?: unknown };
    data.stats = { ...stats, publicCombat: paint(stats.publicCombat) };
  }
  return data;
}

/**
 * Attendance / combat / CW / MVP — параллельно (разные поля).
 * RP+история после combat (angel collision читает publicCombat.rp).
 */
async function enrichProfileLive(
  name: string,
  data: ProfileViewPayload,
  builtAt?: number
): Promise<ProfileViewPayload> {
  const steamId = await resolveSteamIdForProfileNick(name);
  const statsObj =
    data.stats && typeof data.stats === "object"
      ? (data.stats as {
          trainCombat?: unknown | null;
          publicCombat?: unknown | null;
        })
      : null;
  // Раньше смотрели только trainCombat — у Keech/др. train был объектом,
  // publicCombat null, и вкладка «Статистика паблика» так и оставалась пустой.
  const needsCombat = !(
    statsObj &&
    statsObj.trainCombat != null &&
    statsObj.publicCombat != null
  );
  const needsCw = !(data.cwAtt && typeof data.cwAtt === "object");

  const [, , , mvp] = await Promise.all([
    withLiveAttendance(name, data, builtAt),
    needsCombat
      ? withLiveCombatIfEmpty(name, data, steamId)
      : Promise.resolve(data),
    needsCw ? withLiveCwAtt(name, data) : Promise.resolve(data),
    publicMvpCountsForNick(name).catch(() => null),
  ]);

  const withRp = await withLivePublicRp(name, data);
  return paintPublicMvp(withRp, mvp);
}

/**
 * Готовый файл для календаря и статы. RP паблика и его история — из лестницы.
 * live:false — только диск (быстрый первый кадр RSC); живые поля догоняет клиент.
 */
export async function readStoredProfileView(
  nick: string,
  opts?: { live?: boolean }
): Promise<ProfileViewPayload> {
  const name = (nick || "").trim();
  if (!name) return emptyPayload();
  const live = opts?.live !== false;
  const hit = await readSnapshot<ProfileViewPayload>(fileFor(name));
  if (hit?.data && typeof hit.data === "object") {
    const painted = present(hit.data);
    return live
      ? enrichProfileLive(name, painted, hit.builtAt)
      : painted;
  }
  // Нет файла: RSC/первый кадр не ждёт loadReadyHistories (это секунды на
  // холодном нике). Клиент догонит через /api/profile/view-data, cron — файл.
  void import("@/lib/profileViewQueue")
    .then((m) => m.markProfileViewStale(name))
    .catch(() => undefined);
  if (!live) return emptyPayload();
  const steamHint =
    collisionBySiteNick(name)?.steamId ||
    (await resolveSteamIdForProfileNick(name));
  const histories = await loadReadyHistories(name, steamHint).catch(() => null);
  const base = emptyPayload();
  if (histories) base.histories = histories;
  return enrichProfileLive(name, base);
}

/** Совместимость: старые вызовы больше не пересчитывают профиль. */
export async function loadProfileViewSnapshot(
  _userId: string,
  nick: string
): Promise<ProfileViewPayload> {
  return readStoredProfileView(nick);
}

export async function rebuildProfileViewFile(
  userId: string,
  nick: string
): Promise<ProfileViewPayload> {
  const raw = await buildProfileViewPayload(userId, nick);
  // Иначе в файл уходит пустая publicHistory (heavy успел прочитать
  // до createMany), а «Открываю профиль…» потом ждёт живой догруз.
  const data = await enrichProfileLive(nick, raw);
  await writeSnapshot(fileFor(nick), data);
  return data;
}

/**
 * Следующие N профилей вне Next workers.
 * Только очередь + небольшой сэмпл недавних юзеров без файла —
 * без fs.stat по всем 750+ аккаунтам (это вешало Prisma pool в 1.3.156).
 */
export async function warmNextProfileViews(limit = 1): Promise<string[]> {
  const cap = Math.max(1, Math.min(2, limit));
  const done: string[] = [];

  for (const nick of await takeStaleNicks(cap)) {
    const user = await prisma.user.findFirst({
      where: {
        nick: { equals: nick, mode: "insensitive" },
        profileComplete: true,
      },
      select: { id: true, nick: true },
    });
    if (!user?.nick) continue;
    await rebuildProfileViewFile(user.id, user.nick);
    done.push(user.nick);
  }

  const room = cap - done.length;
  if (room <= 0) return done;

  const candidates = await prisma.user.findMany({
    where: { profileComplete: true, NOT: { nick: "" } },
    select: { id: true, nick: true },
    orderBy: { updatedAt: "desc" },
    take: 40,
  });
  for (const user of candidates) {
    if (done.length >= cap) break;
    const nick = (user.nick || "").trim();
    if (!nick) continue;
    if (done.some((d) => d.toLowerCase() === nick.toLowerCase())) continue;
    try {
      await fs.access(snapshotFile(fileFor(nick)));
      continue; // already have a file — queue handles refresh
    } catch {
      /* missing snapshot */
    }
    await rebuildProfileViewFile(user.id, nick);
    done.push(nick);
  }
  return done;
}

/** Кладёт ники в очередь cron (без синхронного пересчёта в воркере Next). */
export function kickProfileWarm(nicks: string[]) {
  for (const nick of nicks) {
    const name = String(nick || "").trim();
    if (!name) continue;
    void import("@/lib/profileViewQueue")
      .then((m) => m.markProfileViewStale(name))
      .catch(() => undefined);
  }
}
