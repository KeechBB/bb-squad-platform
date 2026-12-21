/**
 * Public (PB1+PB2) match detail for ProfileMatchStatsModal — total + teamA/teamB.
 * Built from slim rp-ladder (no full ledger parse). PB2 ledger ids end with `-pb2`.
 */
import { pickMvps, type MvpBlock } from "@/lib/homeMvp";
import { abbreviateFaction } from "@/lib/factionAbbrev";
import { prisma } from "@/lib/prisma";
import { loadPublicRpLadder } from "@/lib/publicRp";
import { publicServerLabel } from "@/lib/publicMatches";

export type PublicMatchStatRow = {
  nick: string;
  res: number;
  nok: number;
  kills: number;
  /** Уничтоженная техника. Не входит в kills. */
  vehicleKills: number;
  deaths: number;
  dmg: number;
  kd: number;
  team?: string;
  net?: number;
};

export type PublicMatchStatsPayload = {
  ok: true;
  matchId: string;
  ledgerMatchId: string | null;
  title: string;
  sub: string;
  dateLabel: string;
  timeLabel: string;
  factionA: string;
  factionB: string;
  factionAAbbr: string;
  factionBAbbr: string;
  ticketsA: number;
  ticketsB: number;
  winnerTeam: number;
  teamA: PublicMatchStatRow[];
  teamB: PublicMatchStatRow[];
  players: PublicMatchStatRow[];
  mvp: { train: MvpBlock; public: MvpBlock };
  deltas: Record<string, number>;
};

function nickKey(n: string) {
  return String(n || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "");
}

function countStat(v: unknown): number {
  if (typeof v === "number" && Number.isFinite(v)) return Math.max(0, Math.round(v));
  if (Array.isArray(v)) return v.length;
  return 0;
}

function kdOf(kills: number, deaths: number) {
  return deaths === 0 ? kills : Math.round((kills / deaths) * 100) / 100;
}

function mapBlob(...parts: (string | null | undefined)[]) {
  return parts
    .map((x) => String(x || "").toLowerCase())
    .join(" ")
    .replace(/[^a-z0-9а-яё\s-]/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseLedgerId(id: string): { ymd: string; hm: string; slug: string } | null {
  const m = /^(\d{8})-(\d{4})-(.+)$/.exec(String(id || "").trim());
  if (!m) return null;
  return { ymd: m[1], hm: m[2], slug: m[3].toLowerCase() };
}

function mskYmd(iso: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Moscow",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
    .format(iso)
    .replace(/-/g, "");
}

/** Предыдущий календарный день МСК (катки через полночь: старт 23:xx / конец 00:xx). */
function mskYmdPrev(iso: Date): string {
  const prev = new Date(iso.getTime() - 24 * 60 * 60 * 1000);
  return mskYmd(prev);
}

function mskHm(iso: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Moscow",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(iso);
  const h = parts.find((p) => p.type === "hour")?.value || "00";
  const mi = parts.find((p) => p.type === "minute")?.value || "00";
  return `${h}${mi}`;
}

function mskDateLabel(iso: Date): string {
  return iso.toLocaleDateString("ru-RU", {
    timeZone: "Europe/Moscow",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

function mskTimeLabel(iso: Date): string {
  return iso.toLocaleTimeString("ru-RU", {
    timeZone: "Europe/Moscow",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function hmDiffMinutes(a: string, b: string): number {
  const toMin = (hm: string) => {
    const h = Number(hm.slice(0, 2)) || 0;
    const m = Number(hm.slice(2, 4)) || 0;
    return h * 60 + m;
  };
  let d = Math.abs(toMin(a) - toMin(b));
  // Через полночь: 2340 vs 0025 → 1395 мин сырьём, реально ~45.
  if (d > 12 * 60) d = 24 * 60 - d;
  return d;
}

function factionLabel(side: string | null | undefined, unit: string | null | undefined, fallback: string) {
  const s = String(side || "").trim();
  if (s) return s;
  const u = String(unit || "").trim();
  if (u) return u;
  return fallback;
}

type SlimMatch = {
  id?: string;
  date?: string;
  map?: string;
  score1?: number;
  score2?: number;
  server?: string;
  serverKey?: string;
};

function slimMatchServer(m: SlimMatch): "PB1" | "PB2" | null {
  const label = publicServerLabel(
    String(m.serverKey || m.server || "")
  ) as "PB1" | "PB2" | string;
  if (label === "PB1" || label === "PB2") return label;
  const id = String(m.id || "").toLowerCase();
  if (id.endsWith("-pb2") || id.includes("-pb2-")) return "PB2";
  if (id) return "PB1";
  return null;
}

function pickLedgerMatchId(
  endedAt: Date,
  mapName: string,
  layerName: string | null,
  score1: number,
  score2: number,
  ladderMatches: SlimMatch[],
  preferServer?: string | null
): string | null {
  // Ledger id = старт катки (МСК). PublicMatch.endedAt = конец — после
  // полуночи ymd расходится (11.12 23:40 → 12.12 00:25).
  const ymdEnd = mskYmd(endedAt);
  const ymdStartGuess = mskYmdPrev(endedAt);
  const okYmds = new Set([ymdEnd, ymdStartGuess]);
  const hm = mskHm(endedAt);
  const blob = mapBlob(mapName, layerName);
  const wantSrv = publicServerLabel(preferServer || "") as
    | "PB1"
    | "PB2"
    | string;
  let best: string | null = null;
  let bestScore = 1e12;

  for (const m of ladderMatches) {
    const id = String(m.id || "");
    if (!id) continue;
    const srv = slimMatchServer(m);
    if ((wantSrv === "PB1" || wantSrv === "PB2") && srv && srv !== wantSrv) {
      continue;
    }
    const parsed = parseLedgerId(id);
    const matchDate = String(m.date || "").replace(/-/g, "");
    const dateOk =
      (parsed && okYmds.has(parsed.ymd)) ||
      (matchDate && okYmds.has(matchDate));
    if (!dateOk) continue;

    // slug «fallujah-pb2» → match map tokens without the pb2 suffix
    const slugClean = (parsed?.slug || "").replace(/-pb2$/, "");
    const mapStr = mapBlob(m.map, slugClean);
    const mapHit =
      !blob ||
      !mapStr ||
      blob.includes(mapStr) ||
      mapStr.includes(blob.split(" ")[0] || "") ||
      (slugClean && blob.includes(slugClean.replace(/-/g, " ")));
    if (!mapHit && slugClean) {
      const slugToks = slugClean.split("-").filter((t) => t.length > 2);
      if (!slugToks.some((t) => blob.includes(t))) continue;
    } else if (!mapHit) {
      continue;
    }

    let score = 0;
    if (parsed) {
      const dt = hmDiffMinutes(parsed.hm, hm);
      // Layer id = start MSK; PublicMatch.endedAt = end. Long pubs 50–90 мин.
      if (dt > 120) continue;
      score += dt;
    } else {
      score += 30;
    }
    if (m.score1 != null && m.score2 != null) {
      if (Number(m.score1) !== score1 || Number(m.score2) !== score2) {
        score += 500;
      }
    }
    if (score < bestScore) {
      bestScore = score;
      best = id;
    }
  }
  return best;
}

export async function buildPublicMatchStats(
  matchId: string
): Promise<PublicMatchStatsPayload | { ok: false; error: string }> {
  const id = String(matchId || "").trim();
  if (!id) return { ok: false, error: "matchId required" };

  const row = await prisma.publicMatch.findUnique({ where: { id } });
  if (!row) return { ok: false, error: "not_found" };

  const ladder = await loadPublicRpLadder();
  if (!ladder?.players) {
    return { ok: false, error: "no_ladder" };
  }

  const ledgerMatchId = pickLedgerMatchId(
    row.endedAt,
    row.mapName,
    row.layerName,
    row.score1,
    row.score2,
    (ladder.matches || []) as SlimMatch[],
    row.serverKey
  );

  const teamA: PublicMatchStatRow[] = [];
  const teamB: PublicMatchStatRow[] = [];
  const unknown: PublicMatchStatRow[] = [];
  const deltas: Record<string, number> = {};

  if (ledgerMatchId) {
    for (const p of Object.values(ladder.players)) {
      const nick = String(p.nick || "").trim();
      if (!nick) continue;
      const hit = (p.matches || []).find((m) => String(m.id) === ledgerMatchId);
      if (!hit) continue;
      const vehicleKills = countStat(
        (hit as { vehicleKills?: number }).vehicleKills
      );
      const rawKills = countStat(hit.kills);
      // Старый ladder: len(die+vehicle_kill+driver_share). Технику вычитаем.
      const kills = (hit as { giveupKills?: boolean }).giveupKills
        ? rawKills
        : Math.max(0, rawKills - vehicleKills);
      const deaths = countStat(hit.deaths);
      const res = countStat(hit.revives);
      const nok = Math.max(countStat(hit.noks), kills);
      const dmg = Math.round(Number(hit.dmg) || 0);
      const net = Math.round((Number((hit as { net?: number }).net) || 0) * 10) / 10;
      const stat: PublicMatchStatRow = {
        nick,
        kills,
        vehicleKills,
        deaths,
        res,
        nok,
        dmg,
        kd: kdOf(kills, deaths),
        net,
      };
      deltas[nick.trim().toLowerCase()] = net;
      // won=true → winning team (1→A / 2→B); unknown winner → keep in total only
      if (hit.won === true && row.winnerTeam === 1) {
        stat.team = "1";
        teamA.push(stat);
      } else if (hit.won === true && row.winnerTeam === 2) {
        stat.team = "2";
        teamB.push(stat);
      } else if (hit.won === false && row.winnerTeam === 1) {
        stat.team = "2";
        teamB.push(stat);
      } else if (hit.won === false && row.winnerTeam === 2) {
        stat.team = "1";
        teamA.push(stat);
      } else {
        unknown.push(stat);
      }
    }
  }

  const dedupe = (rows: PublicMatchStatRow[]) => {
    const seen = new Set<string>();
    return rows.filter((r) => {
      const k = nickKey(r.nick);
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  };
  const teamAClean = dedupe(teamA);
  const teamBClean = dedupe(teamB);
  const unknownClean = dedupe(unknown);
  const players = [...teamAClean, ...teamBClean, ...unknownClean];
  if (!ledgerMatchId || players.length === 0) {
    const server = publicServerLabel(row.serverKey);
    return {
      ok: false,
      error: !ledgerMatchId
        ? `Статистика игроков для ${server} ещё считается — открой катку через пару минут`
        : `В лестнице RP нет игроков по этой катке (${server})`,
    };
  }
  // If sides unknown and everyone went to A, keep as total-only split empty B
  const mvpBlock = pickMvps(
    players.map((p) => ({
      nick: p.nick,
      res: p.res,
      nok: p.nok,
      kills: p.kills,
      deaths: p.deaths,
      dmg: p.dmg,
    }))
  );

  const factionA = factionLabel(row.faction1Side, row.faction1, "Команда 1");
  const factionB = factionLabel(row.faction2Side, row.faction2, "Команда 2");
  const abbrA = abbreviateFaction(factionA);
  const abbrB = abbreviateFaction(factionB);
  const server = publicServerLabel(row.serverKey);
  const dateLabel = mskDateLabel(row.endedAt);
  const timeLabel = mskTimeLabel(row.endedAt);
  const winAbbr =
    row.winnerTeam === 1 ? abbrA : row.winnerTeam === 2 ? abbrB : "—";

  return {
    ok: true,
    matchId: row.id,
    ledgerMatchId,
    title: `${dateLabel} · ${row.mapName}`,
    sub: `${row.layerName || row.mapName} · ${server} · ${abbrA} ${row.score1}:${row.score2} ${abbrB} · ${winAbbr}`,
    dateLabel,
    timeLabel,
    factionA,
    factionB,
    factionAAbbr: abbrA,
    factionBAbbr: abbrB,
    ticketsA: row.score1,
    ticketsB: row.score2,
    winnerTeam: row.winnerTeam,
    teamA: teamAClean,
    teamB: teamBClean,
    players,
    mvp: { train: mvpBlock, public: mvpBlock },
    deltas,
  };
}

function matchStatsRel(id: string): string {
  const safe = String(id || "").replace(/[^a-zA-Z0-9_-]/g, "");
  return `public/match-stats/${safe || "unknown"}.json`;
}

/** Модалка матча читает готовый файл. Лестницу RP запрос не открывает. */
export async function readStoredPublicMatchStats(
  matchId: string
): Promise<PublicMatchStatsPayload | { ok: false; error: string }> {
  const id = String(matchId || "").trim();
  if (!id) return { ok: false, error: "matchId required" };
  const { readSnapshot } = await import("@/lib/diskSnapshot");
  const hit = await readSnapshot<PublicMatchStatsPayload>(matchStatsRel(id));
  if (hit?.data?.ok) return hit.data;
  return {
    ok: false,
    error: "Статистика игроков ещё считается — открой катку через пару минут",
  };
}

/** Фоновая запись статистики матча. */
export async function rebuildPublicMatchStatsFile(
  matchId: string
): Promise<boolean> {
  const payload = await buildPublicMatchStats(matchId);
  if (!payload.ok) return false;
  const { writeSnapshot } = await import("@/lib/diskSnapshot");
  await writeSnapshot(matchStatsRel(matchId), payload);
  return true;
}
