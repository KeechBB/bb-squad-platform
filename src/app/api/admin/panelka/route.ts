import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requirePanelkaAccess } from "@/lib/requireAdmin";
import { isPanelkaKey, readPanelkaRosterDiskCache, runPanelka } from "@/lib/panelkaRcon";
import {
  listSteamNickHistory,
  recordSteamNicks,
} from "@/lib/steamNickHistory";
import {
  addPanelkaLabel,
  addPanelkaNote,
  listPanelkaMemos,
  removePanelkaMemo,
} from "@/lib/panelkaMemos";
import { enrichPanelkaRosterPaint } from "@/lib/panelkaRosterPaint";
import {
  canUsePanelkaKey,
  isTrainingPanelRole,
  panelkaAllowedKeys,
  type AppRole,
} from "@/lib/roles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ACTIONS = new Set([
  "restart",
  "end",
  "change-now",
  "change-next",
  "kick",
  "ban",
  "team",
  "unsquad",
  "disband-squad",
  "rename-squad",
  "warn",
  "say",
  "mod-install",
  "mod-remove",
  "server-restart",
  "server-restart-multi",
  "server-update",
  "server-update-multi",
  "camera-add",
]);
const LAYER_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const PANELKA_KEYS = ["TR1", "TR2", "TR3", "TR4", "PB1", "PB2"] as const;
const TEAM_ID_RE = /^[12]$/;
const SQUAD_ID_RE = /^\d{1,3}$/;

const STEAM_RE = /^7656\d{13}$/;
const DURATION_RE = /^(0|\d+[mhd])$/i;
const FACTION_RE = /^(WPMC|TLF|USMC|GFI|USA|RGF|CRF|VDV|CAF|MEI|BAF|IMF|ADF|PLA|AFU)$/;
const DECK_RE = /^(AirAssault|Armored|LightInfantry|Mechanized|Motorized|Support)$/;

function cleanReason(raw: unknown, limit = 120): string {
  return String(raw || "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, limit);
}

function denyKey(role: AppRole | null | undefined) {
  return NextResponse.json(
    {
      ok: false,
      error: isTrainingPanelRole(role)
        ? "модератор тренировочных: только TR2–TR4"
        : "нет доступа к серверу",
    },
    { status: 403 }
  );
}

function filterStatusPayload(data: unknown, role: AppRole | null | undefined) {
  const allowed = panelkaAllowedKeys(role);
  if (!allowed || !data || typeof data !== "object") return data;
  const raw = data as { servers?: { key?: string }[] };
  if (!Array.isArray(raw.servers)) return data;
  return {
    ...raw,
    servers: raw.servers.filter((s) =>
      allowed.includes(String(s?.key || "").toUpperCase())
    ),
  };
}

function filterKeysForRole(
  keys: string[],
  role: AppRole | null | undefined
): string[] {
  return keys.filter((k) => canUsePanelkaKey(role, k));
}

const SAME_IP_SHOW = 16;

/** Last-IP neighbours for the admin card. Nick only, no raw IP in the list. */
async function sameIpPlayersForCard(
  steamId: string,
  cardIp: string | null
): Promise<{ total: number; players: { steamId: string; nick: string }[] }> {
  const { steamIdsSharingLastIp, readPb1StatsCache } = await import(
    "@/lib/panelkaPlayerPb1Stats"
  );
  let ip = String(cardIp || "").trim();
  if (!ip) {
    const fs = await import("fs");
    const path = await import("path");
    const mapPath = path.join(
      process.cwd(),
      "data",
      "cache",
      "panelka-player-ips.json"
    );
    try {
      const parsed = JSON.parse(fs.readFileSync(mapPath, "utf8")) as {
        ips?: Record<string, string>;
      };
      ip = String(parsed?.ips?.[steamId] || "").trim();
    } catch {
      ip = "";
    }
  }
  const ids = steamIdsSharingLastIp(steamId, ip);
  const shown = ids.slice(0, SAME_IP_SHOW);
  const nickBySteam = new Map<string, string>();
  for (const sid of shown) {
    const cached = readPb1StatsCache(sid)?.nick;
    if (cached) nickBySteam.set(sid, cached);
  }
  const missing = shown.filter((sid) => !nickBySteam.has(sid));
  if (missing.length) {
    const rows = await prisma.steamNickHistory.findMany({
      where: { steamId: { in: missing } },
      orderBy: { lastSeenAt: "desc" },
      select: { steamId: true, nick: true },
    });
    for (const row of rows) {
      if (!nickBySteam.has(row.steamId) && row.nick) {
        nickBySteam.set(row.steamId, row.nick);
      }
    }
  }
  const still = shown.filter((sid) => !nickBySteam.has(sid));
  if (still.length) {
    const users = await prisma.user.findMany({
      where: { steamId: { in: still } },
      select: { steamId: true, nick: true, steamName: true },
    });
    for (const user of users) {
      const nick = user.nick || user.steamName || "";
      if (user.steamId && nick && !nickBySteam.has(user.steamId)) {
        nickBySteam.set(user.steamId, nick);
      }
    }
  }
  const players = shown
    .map((sid) => ({
      steamId: sid,
      nick: nickBySteam.get(sid) || sid,
    }))
    .sort((a, b) => a.nick.localeCompare(b.nick, "ru"));
  return { total: ids.length, players };
}

/** Fast card shell: user + faction only (hours come from PB1 disk cache). */
async function siteProfileLight(steamId: string) {
  const user = await prisma.user.findFirst({
    where: { steamId, profileComplete: true },
    select: {
      id: true,
      nick: true,
      steamId: true,
      factionMembership: {
        select: {
          faction: { select: { name: true, slug: true } },
        },
      },
    },
  });

  return {
    found: Boolean(user),
    nick: user?.nick || null,
    steamId,
    profileUrl: `/players/${encodeURIComponent(steamId)}`,
    steamUrl: `https://steamcommunity.com/profiles/${encodeURIComponent(steamId)}`,
    faction: user?.factionMembership?.faction?.name || null,
    factionSlug: user?.factionMembership?.faction?.slug || null,
    publicHoursLabel: "—",
    publicMinutes: 0,
    sessions: 0,
  };
}

export async function GET(req: Request) {
  const { role, error } = await requirePanelkaAccess();
  if (error) return error;
  const url = new URL(req.url);
  const op = url.searchParams.get("op") || "status";
  try {
    if (op === "status") {
      const key = url.searchParams.get("key") || "";
      if (key) {
        if (!isPanelkaKey(key)) {
          return NextResponse.json({ ok: false, error: "нет такого сервера" }, { status: 400 });
        }
        if (!canUsePanelkaKey(role, key)) return denyKey(role);
        const data = await runPanelka(["status", key], 25000);
        return NextResponse.json(data);
      }
      const data = await runPanelka(["status"], 55000);
      return NextResponse.json(filterStatusPayload(data, role));
    }
    if (op === "versions") {
      const data = await runPanelka(["versions"], 45000);
      return NextResponse.json(filterStatusPayload(data, role));
    }
    if (op === "update-progress") {
      const key = (url.searchParams.get("key") || "").trim().toUpperCase();
      const keysRaw = url.searchParams.get("keys") || "";
      const keys = [
        ...new Set(
          (keysRaw ? keysRaw.split(/[,\s]+/) : key ? [key] : [])
            .map((item) => String(item || "").trim().toUpperCase())
            .filter((item): item is (typeof PANELKA_KEYS)[number] =>
              (PANELKA_KEYS as readonly string[]).includes(item)
            )
        ),
      ];
      const scoped = filterKeysForRole(keys, role);
      if (scoped.length < 1) {
        return NextResponse.json({ ok: false, error: "укажи сервер" }, { status: 400 });
      }
      if (scoped.length === 1) {
        const data = await runPanelka(["update-progress", scoped[0]], 35000);
        return NextResponse.json(data);
      }
      const data = await runPanelka(["update-progress-multi"], 45000, { keys: scoped });
      return NextResponse.json(data);
    }
    if (op === "players" || op === "roster") {
      const key = url.searchParams.get("key") || "";
      if (!isPanelkaKey(key)) {
        return NextResponse.json({ ok: false, error: "нет такого сервера" }, { status: 400 });
      }
      if (!canUsePanelkaKey(role, key)) return denyKey(role);
      // quiet=1 — автополл: без записи ников и без тяжёлой покраски ролей
      const quiet = url.searchParams.get("quiet") === "1";
      // Instant path: plaza disk cache (filled by panelka_rcon). Quiet polls love this.
      const disk = readPanelkaRosterDiskCache(key, quiet ? 12 : 8);
      if (disk) {
        let payload: typeof disk & { teams?: unknown[] } = disk;
        if (!quiet) {
          payload = (await enrichPanelkaRosterPaint(disk)) as typeof payload;
          // Refresh in background so next open stays warm (do not block UI).
          void runPanelka([op, key], 25000).catch(() => undefined);
        }
        return NextResponse.json(payload);
      }
      let data = (await runPanelka([op, key], 25000)) as {
        ok?: boolean;
        teams?: {
          squads?: {
            players?: {
              steamId?: string;
              name?: string;
              rights?: string;
              clanColor?: string | null;
            }[];
          }[];
          loose?: {
            steamId?: string;
            name?: string;
            rights?: string;
            clanColor?: string | null;
          }[];
        }[];
      };
      // Soft nick history: every roster open remembers who played as whom
      if (!quiet && data?.ok && Array.isArray(data.teams)) {
        const sightings: { steamId: string; nick: string; source: string }[] = [];
        for (const team of data.teams) {
          for (const squad of team.squads || []) {
            for (const p of squad.players || []) {
              if (p.steamId && p.name) {
                sightings.push({ steamId: p.steamId, nick: p.name, source: "panelka" });
              }
            }
          }
          for (const p of team.loose || []) {
            if (p.steamId && p.name) {
              sightings.push({ steamId: p.steamId, nick: p.name, source: "panelka" });
            }
          }
        }
        if (sightings.length) {
          void recordSteamNicks(sightings).catch(() => undefined);
        }
        data = await enrichPanelkaRosterPaint(data);
      }
      return NextResponse.json(data);
    }
    if (op === "leaves") {
      const key = url.searchParams.get("key") || "";
      if (!isPanelkaKey(key)) {
        return NextResponse.json({ ok: false, error: "нет такого сервера" }, { status: 400 });
      }
      if (!canUsePanelkaKey(role, key)) return denyKey(role);
      // Только живой лог-запись (roster-diff), TTL 30 мин. Без пересборки из БД.
      const data = await runPanelka(["leaves", key], 8000);
      return NextResponse.json(data);
    }
    if (op === "player-search") {
      const q = url.searchParams.get("q") || "";
      const limit = Number(url.searchParams.get("limit") || 25);
      const { searchPanelkaPlayers } = await import("@/lib/panelkaPlayerSearch");
      const data = await searchPanelkaPlayers(q, limit);
      return NextResponse.json({ ok: true, ...data });
    }
    if (op === "layers") {
      const key = url.searchParams.get("key") || "";
      if (key) {
        if (!isPanelkaKey(key)) {
          return NextResponse.json({ ok: false, error: "нет такого сервера" }, { status: 400 });
        }
        if (!canUsePanelkaKey(role, key)) return denyKey(role);
        const data = await runPanelka(["layers", key], 45000);
        return NextResponse.json(data);
      }
      const data = await runPanelka(["layers"], 45000);
      return NextResponse.json(data);
    }
    if (op === "chat") {
      const key = url.searchParams.get("key") || "";
      if (!isPanelkaKey(key)) {
        return NextResponse.json({ ok: false, error: "нет такого сервера" }, { status: 400 });
      }
      if (!canUsePanelkaKey(role, key)) return denyKey(role);
      const data = await runPanelka(["chat", key], 20000);
      return NextResponse.json(data);
    }
    // Fast shell: profile + memos + nickHistory + disk PB1. No RCON.
    if (op === "player-card") {
      const steamId = url.searchParams.get("steamId") || "";
      const name = url.searchParams.get("name") || "";
      if (!STEAM_RE.test(steamId)) {
        return NextResponse.json({ ok: false, error: "нет игрока" }, { status: 400 });
      }
      const {
        readPb1StatsCache,
        getPanelkaPlayerPb1Stats,
        ensureSteamHoursInCache,
        rebuildAndCachePb1Stats,
      } = await import("@/lib/panelkaPlayerPb1Stats");
      const disk = readPb1StatsCache(steamId);
      const [profile, nickHistory, memos] = await Promise.all([
        siteProfileLight(steamId),
        listSteamNickHistory(steamId, name).catch(() => []),
        listPanelkaMemos(steamId).catch(() => ({
          notes: [] as [],
          labels: [] as [],
        })),
      ]);
      // Nick for combat/KD: site nick OR roster/Steam name — registration not required
      const nickForStats = profile.nick || name || null;
      // Never block card paint on rebuild — UI polls player-pb1-stats.
      const needRebuild = !disk || (!disk.nick && Boolean(nickForStats));
      if (needRebuild) {
        void rebuildAndCachePb1Stats({
          steamId,
          nick: nickForStats,
          skipLiveIp: false,
        }).catch(() => null);
      } else if (
        disk?.stats &&
        (disk.stats.steamMinutes == null || !disk.stats.steamHoursLabel)
      ) {
        void ensureSteamHoursInCache(steamId).catch(() => null);
      }
      const pb1Stats = disk?.stats || null;
      const pb1Meta = {
        fromCache: Boolean(disk),
        updatedAt: disk?.updatedAt || null,
      };
      if (pb1Stats) {
        profile.publicHoursLabel = pb1Stats.hoursLabel;
        profile.publicMinutes = pb1Stats.publicMinutes;
        profile.sessions = pb1Stats.sessions;
        const age = Date.now() - Date.parse(disk!.updatedAt);
        if (Number.isFinite(age) && age > 6 * 3600_000) {
          void getPanelkaPlayerPb1Stats({
            steamId,
            nick: nickForStats,
          }).catch(() => null);
        }
      }
      const { panelkaTeamkillsForCard } = await import("@/lib/panelkaTeamkills");
      const { getActiveBanForSteam } = await import("@/lib/panelkaVipBan");
      const key = url.searchParams.get("key") || "";
      const teamkills = panelkaTeamkillsForCard(steamId, key || null);
      const activeBan = await getActiveBanForSteam(steamId).catch(() => null);
      const sameIp = await sameIpPlayersForCard(
        steamId,
        pb1Stats?.location?.ip || null
      ).catch(() => ({ total: 0, players: [] as { steamId: string; nick: string }[] }));
      return NextResponse.json({
        ok: true,
        profile,
        pb1Stats,
        pb1StatsMeta: pb1Meta,
        nickHistory,
        notes: memos.notes,
        labels: memos.labels,
        chat: [],
        teamkills,
        punishments: [],
        activeBan,
        sameIp,
      });
    }
    // Slow: chat / punishments from server logs (RCON). Teamkills — disk cache.
    if (op === "player-history") {
      const key = url.searchParams.get("key") || "";
      const steamId = url.searchParams.get("steamId") || "";
      const name = url.searchParams.get("name") || "";
      if (!isPanelkaKey(key) || !STEAM_RE.test(steamId)) {
        return NextResponse.json({ ok: false, error: "нет игрока" }, { status: 400 });
      }
      if (!canUsePanelkaKey(role, key)) return denyKey(role);
      const { panelkaTeamkillsForCard } = await import("@/lib/panelkaTeamkills");
      const cachedTk = panelkaTeamkillsForCard(steamId, key);
      try {
        const history = (await runPanelka(["player-card", key, steamId], 28000, {
          name,
        })) as {
          ok?: boolean;
          chat?: unknown[];
          teamkills?: unknown[];
          punishments?: unknown[];
          error?: string;
        };
        if (!history?.ok) {
          return NextResponse.json({
            ok: true,
            chat: [],
            teamkills: cachedTk,
            punishments: [],
            warning: history?.error || "история с сервера не пришла",
          });
        }
        return NextResponse.json({
          ok: true,
          chat: history.chat || [],
          // Кэш с 01.11 — канон; RCON хвост лога не подменяет.
          teamkills: cachedTk.length ? cachedTk : history.teamkills || [],
          punishments: history.punishments || [],
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : "ошибка";
        return NextResponse.json({
          ok: true,
          chat: [],
          teamkills: cachedTk,
          punishments: [],
          warning: `история не успела: ${message.slice(0, 120)}`,
        });
      }
    }
    // Disk-only PB1 stats (instant paint)
    if (op === "player-pb1-stats") {
      const steamId = url.searchParams.get("steamId") || "";
      const name = url.searchParams.get("name") || "";
      if (!STEAM_RE.test(steamId)) {
        return NextResponse.json({ ok: false, error: "нет игрока" }, { status: 400 });
      }
      const {
        getPanelkaPlayerPb1Stats,
        readPb1StatsCache,
        ensureSteamHoursInCache,
        rebuildAndCachePb1Stats,
      } = await import("@/lib/panelkaPlayerPb1Stats");
      const disk = readPb1StatsCache(steamId);
      if (disk) {
        if (
          disk.stats &&
          (disk.stats.steamMinutes == null || !disk.stats.steamHoursLabel)
        ) {
          void ensureSteamHoursInCache(steamId).catch(() => null);
        }
        const age = Date.now() - Date.parse(disk.updatedAt);
        if (Number.isFinite(age) && age < 48 * 3600_000) {
          if (age > 6 * 3600_000) {
            void getPanelkaPlayerPb1Stats({
              steamId,
              nick: disk.nick || name || null,
            }).catch(() => null);
          }
          return NextResponse.json({
            ok: true,
            pb1Stats: disk.stats,
            pb1StatsMeta: { fromCache: true, updatedAt: disk.updatedAt },
          });
        }
      }
      // Miss: kick rebuild in background — card polls until cache appears.
      void rebuildAndCachePb1Stats({
        steamId,
        nick: name || null,
        skipLiveIp: false,
      }).catch(() => null);
      return NextResponse.json({
        ok: true,
        pb1Stats: null,
        pb1StatsMeta: { fromCache: false, updatedAt: null, building: true },
      });
    }
    if (op === "mods") {
      const key = url.searchParams.get("key") || "";
      if (!isPanelkaKey(key)) {
        return NextResponse.json({ ok: false, error: "нет такого сервера" }, { status: 400 });
      }
      if (!canUsePanelkaKey(role, key)) return denyKey(role);
      const data = await runPanelka(["mods", key], 45000);
      return NextResponse.json(data);
    }
    if (op === "staff-log") {
      const limitRaw = Number(url.searchParams.get("limit") || "400");
      const limit = Math.min(800, Math.max(50, Number.isFinite(limitRaw) ? limitRaw : 400));
      const data = await runPanelka(["staff-log"], 25000, { limit });
      return NextResponse.json(data);
    }
    if (op === "automod-log") {
      const limitRaw = Number(url.searchParams.get("limit") || "500");
      const limit = Math.min(1000, Math.max(50, Number.isFinite(limitRaw) ? limitRaw : 500));
      const data = await runPanelka(["automod-log"], 25000, { limit });
      return NextResponse.json(data);
    }
    return NextResponse.json({ ok: false, error: "неизвестный запрос" }, { status: 400 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "ошибка";
    return NextResponse.json({ ok: false, error: message }, { status: 502 });
  }
}

export async function POST(req: Request) {
  const { session, role, error } = await requirePanelkaAccess();
  if (error) return error;
  const body = (await req.json().catch(() => null)) as {
    key?: string;
    action?: string;
    layer?: string;
    steamId?: string;
    message?: string;
    reason?: string;
    duration?: string;
    faction1?: string;
    faction2?: string;
    deck1?: string;
    deck2?: string;
    mod?: string;
    modId?: string;
    targetName?: string;
    teamId?: string;
    squadId?: string;
    squadName?: string;
    noteId?: string;
    memoId?: string;
    keys?: string[];
    scope?: string;
  } | null;
  const key = body?.key || "";
  const action = body?.action || "";
  const layer =
    action === "say" || action === "warn"
      ? cleanReason(body?.message || body?.reason || "", 160)
      : body?.layer || "";
  const steamId = body?.steamId || "";
  const reason = cleanReason(body?.reason || body?.message || "", 240);
  const duration = String(body?.duration || "").trim();
  const faction1 = String(body?.faction1 || "").trim().toUpperCase();
  const faction2 = String(body?.faction2 || "").trim().toUpperCase();
  const deck1 = String(body?.deck1 || "").trim();
  const deck2 = String(body?.deck2 || "").trim();
  const modRaw = String(body?.mod || body?.modId || "").trim();
  const teamId = String(body?.teamId || "").trim();
  const squadId = String(body?.squadId || "").trim();
  const squadName = cleanReason(body?.squadName || "", 48);
  const memoId = String(body?.memoId || body?.noteId || "").trim();

  const byNick =
    cleanReason(session?.user?.nick || session?.user?.name || "панель", 32) || "панель";
  const bySteamId = session?.user?.steamId || "";
  const byUserId = (session?.user as { id?: string } | undefined)?.id || null;

  // Multi-server restart / steamcmd update — key optional; selection is body.keys
  if (action === "server-restart-multi" || action === "server-update-multi") {
    const rawKeys = Array.isArray(body?.keys) ? body.keys : [];
    const keys = filterKeysForRole(
      [
        ...new Set(
          rawKeys
            .map((item) => String(item || "").trim().toUpperCase())
            .filter((item): item is (typeof PANELKA_KEYS)[number] =>
              (PANELKA_KEYS as readonly string[]).includes(item)
            )
        ),
      ],
      role
    );
    if (keys.length < 1) {
      return NextResponse.json(
        {
          ok: false,
          error: isTrainingPanelRole(role)
            ? "модератор тренировочных: только TR2–TR4"
            : "выбери сервера",
        },
        { status: 400 }
      );
    }
    try {
      const data = await runPanelka([action], 600000, { keys });
      return NextResponse.json(data);
    } catch (err) {
      const message = err instanceof Error ? err.message : "ошибка";
      return NextResponse.json({ ok: false, error: message }, { status: 502 });
    }
  }

  // Notes / labels — DB only, no RCON
  if (
    action === "note-add" ||
    action === "label-add" ||
    action === "note-remove" ||
    action === "label-remove" ||
    action === "memo-remove"
  ) {
    if (!STEAM_RE.test(steamId)) {
      return NextResponse.json({ ok: false, error: "нет Steam ID" }, { status: 400 });
    }
    try {
      if (action === "note-add") {
        const res = await addPanelkaNote({
          steamId,
          text: String(body?.message || body?.reason || ""),
          byNick,
          byUserId,
          bySteamId,
        });
        if (!res.ok) return NextResponse.json(res, { status: 400 });
        const memos = await listPanelkaMemos(steamId);
        return NextResponse.json({ ok: true, reply: "заметка сохранена", ...memos, row: res.row });
      }
      if (action === "label-add") {
        const res = await addPanelkaLabel({
          steamId,
          text: String(body?.message || body?.reason || ""),
          byNick,
          byUserId,
          bySteamId,
        });
        if (!res.ok) return NextResponse.json(res, { status: 400 });
        const memos = await listPanelkaMemos(steamId);
        return NextResponse.json({ ok: true, reply: "ярлык повешен", ...memos, row: res.row });
      }
      if (!memoId) {
        return NextResponse.json({ ok: false, error: "нет id" }, { status: 400 });
      }
      const res = await removePanelkaMemo(memoId, steamId);
      if (!res.ok) return NextResponse.json(res, { status: 400 });
      const memos = await listPanelkaMemos(steamId);
      return NextResponse.json({ ok: true, reply: "удалено", ...memos });
    } catch (err) {
      const message = err instanceof Error ? err.message : "ошибка";
      return NextResponse.json({ ok: false, error: message }, { status: 502 });
    }
  }

  if (!isPanelkaKey(key) || !ACTIONS.has(action)) {
    return NextResponse.json({ ok: false, error: "нельзя так" }, { status: 400 });
  }
  if (!canUsePanelkaKey(role, key)) return denyKey(role);
  if ((action === "change-now" || action === "change-next") && !LAYER_ID_RE.test(layer)) {
    return NextResponse.json({ ok: false, error: "карта не из списка" }, { status: 400 });
  }
  if (action === "change-now" || action === "change-next") {
    const anyFaction = Boolean(faction1 || faction2 || deck1 || deck2);
    if (anyFaction) {
      if (!FACTION_RE.test(faction1) || !FACTION_RE.test(faction2)) {
        return NextResponse.json({ ok: false, error: "выбери фракции обеих команд" }, { status: 400 });
      }
      if (faction1 === faction2) {
        return NextResponse.json({ ok: false, error: "фракции команд должны отличаться" }, { status: 400 });
      }
      if ((deck1 && !DECK_RE.test(deck1)) || (deck2 && !DECK_RE.test(deck2))) {
        return NextResponse.json({ ok: false, error: "неизвестная дека" }, { status: 400 });
      }
    }
  }
  if (
    (action === "kick" ||
      action === "ban" ||
      action === "team" ||
      action === "unsquad" ||
      action === "warn" ||
      action === "camera-add") &&
    !STEAM_RE.test(steamId)
  ) {
    return NextResponse.json({ ok: false, error: "нет Steam ID" }, { status: 400 });
  }
  if (action === "say" && (layer.length < 1 || layer.length > 160)) {
    return NextResponse.json({ ok: false, error: "напиши короткое сообщение" }, { status: 400 });
  }
  if (action === "kick" && reason.length < 2) {
    return NextResponse.json({ ok: false, error: "укажи причину кика" }, { status: 400 });
  }
  if (action === "ban") {
    if (reason.length < 2) {
      return NextResponse.json({ ok: false, error: "укажи причину бана" }, { status: 400 });
    }
    if (!DURATION_RE.test(duration)) {
      return NextResponse.json(
        { ok: false, error: "срок: число+h / число+d / 0 (навсегда)" },
        { status: 400 }
      );
    }
  }
  if (action === "warn" && reason.length < 1) {
    return NextResponse.json({ ok: false, error: "напиши сообщение игроку" }, { status: 400 });
  }
  if (action === "disband-squad" || action === "rename-squad") {
    if (!TEAM_ID_RE.test(teamId) || !SQUAD_ID_RE.test(squadId)) {
      return NextResponse.json({ ok: false, error: "укажи отряд" }, { status: 400 });
    }
  }
  if ((action === "mod-install" || action === "mod-remove") && modRaw.length < 3) {
    return NextResponse.json({ ok: false, error: "укажи ID мода или ссылку Workshop" }, { status: 400 });
  }
  try {
    if (action === "mod-install") {
      const data = await runPanelka(["mod-install", key], 480000, { mod: modRaw });
      return NextResponse.json(data);
    }
    if (action === "mod-remove") {
      const data = await runPanelka(["mod-remove", key], 60000, { mod: modRaw });
      return NextResponse.json(data);
    }
    if (action === "server-restart") {
      // Restart itself is quick; ModLoader/Seed apply in a detached worker.
      try {
        const data = await runPanelka(["server-restart", key], 180000);
        return NextResponse.json(data);
      } catch (restartErr) {
        const raw =
          restartErr instanceof Error ? restartErr.message : "ошибка рестарта";
        return NextResponse.json(
          {
            ok: false,
            error: raw.includes("вовремя")
              ? `${raw}. Рестарт мог уйти — глянь статус через минуту`
              : raw,
            action: "server-restart",
          },
          { status: 504 }
        );
      }
    }
    if (action === "server-update") {
      const data = await runPanelka(["server-update", key], 120000);
      return NextResponse.json(data);
    }
    if (action === "camera-add") {
      const scopeRaw = String(body?.scope || "").trim().toLowerCase();
      let scope =
        scopeRaw === "train" || scopeRaw === "tr" || scopeRaw === "training"
          ? "train"
          : scopeRaw === "public" || scopeRaw === "pub" || scopeRaw === "pb"
            ? "public"
            : scopeRaw === "full" || scopeRaw === "all" || scopeRaw === "both" || scopeRaw === "ful"
              ? "full"
              : "";
      if (isTrainingPanelRole(role)) {
        if (scope && scope !== "train") {
          return NextResponse.json(
            { ok: false, error: "модератор тренировочных: только камера на TR" },
            { status: 403 }
          );
        }
        scope = "train";
      }
      if (!scope) {
        return NextResponse.json(
          { ok: false, error: "выбери: фул / тренировочные (TR) / паблик (PB)" },
          { status: 400 }
        );
      }
      const data = await runPanelka(["camera-add", steamId], 45000, {
        byNick,
        bySteamId,
        key,
        name: cleanReason(body?.targetName || "", 48),
        note: reason || "",
        granted: new Date().toISOString().slice(0, 19),
        scope,
      });
      return NextResponse.json(data);
    }
    const cmdTimeoutMs =
      action === "change-now" ? 90000 : action === "change-next" ? 45000 : 35000;
    let data: {
      ok?: boolean;
      error?: string;
      reply?: string;
      verified?: boolean;
      shown?: string | null;
      layer?: string;
      defaultLayer?: { queued?: boolean; layer?: string; status?: string };
    };
    try {
      data = (await runPanelka(["cmd", key, action, layer, steamId], cmdTimeoutMs, {
        reason,
        duration,
        faction1,
        faction2,
        deck1,
        deck2,
        byNick,
        bySteamId,
        targetName: cleanReason(body?.targetName || squadName || "", 48),
        teamId,
        squadId,
        squadName,
      })) as typeof data;
    } catch (cmdErr) {
      const raw = cmdErr instanceof Error ? cmdErr.message : "ошибка";
      const hint =
        action === "change-now"
          ? "смена карты долгая — обнови статус через 30–40 сек"
          : action === "server-restart"
            ? "рестарт мог уйти, но ответ не успел — глянь статус сервера"
            : "повторите или обновите статус";
      return NextResponse.json(
        {
          ok: false,
          error:
            raw.includes("вовремя") || raw.includes("timeout")
              ? `${raw}. ${hint}`
              : raw,
          action,
        },
        { status: 504 }
      );
    }

    // Ban from player card / servers panel must land in Bans table enrichment too.
    if (action === "ban" && data?.ok !== false && STEAM_RE.test(steamId)) {
      const forever = duration === "0";
      let endsAt: Date | null = null;
      if (!forever && /^\d+d$/i.test(duration)) {
        const days = Number(duration.slice(0, -1)) || 1;
        endsAt = new Date(Date.now() + days * 86_400_000);
      } else if (!forever && /^\d+h$/i.test(duration)) {
        const hours = Number(duration.slice(0, -1)) || 1;
        endsAt = new Date(Date.now() + hours * 3_600_000);
      } else if (!forever && /^\d+m$/i.test(duration)) {
        const mins = Number(duration.slice(0, -1)) || 1;
        endsAt = new Date(Date.now() + mins * 60_000);
      }
      const { recordBanAudit } = await import("@/lib/panelkaVipBan");
      await recordBanAudit({
        steamId,
        reason,
        duration,
        endsAt,
        forever,
        byNick,
        bySteamId,
      }).catch(() => null);
      // Игрок уже снят киком. Допись Steam в Bans.cfg не держит ответ модеру.
      void runPanelka(["ban-ensure", steamId], 30000, {
        until: forever
          ? "forever"
          : endsAt
            ? endsAt.toISOString().slice(0, 19)
            : "forever",
        duration,
        byNick,
        reason,
        at: new Date().toISOString().slice(0, 19),
      }).catch(() => null);
    }

    return NextResponse.json(data);
  } catch (err) {
    const message = err instanceof Error ? err.message : "ошибка";
    return NextResponse.json({ ok: false, error: message }, { status: 502 });
  }
}
