/**
 * Послематчевая аналитика КВ для вкладки в ProfileMatchStatsModal.
 */
import { loadKvJsonCached } from "@/lib/kvLocal";
import { isBbHostMatch } from "@/lib/kvStats";

export type AnalyticsBullet = {
  tone: "good" | "bad" | "neutral";
  text: string;
};

export type PlayerSwing = {
  nick: string;
  kills: number;
  avgKills: number;
  delta: number;
  deaths: number;
  kd: number;
};

export type CwMatchAnalytics = {
  matchId: string;
  title: string;
  rounds: {
    key: "r1" | "r2";
    tickets: string;
    ours: number;
    theirs: number;
    delta: number;
    lenMin: number | null;
    bleedPerMin: number | null;
    note: string;
  }[];
  ticketSum: { ours: number; theirs: number; meeting: string };
  bullets: AnalyticsBullet[];
  worse: PlayerSwing[];
  better: PlayerSwing[];
  flagNote: string;
};

type PlayersFile = {
  clan?: string;
  opp?: string;
  meeting?: string;
  details?: {
    r1?: { tickets?: string; len?: string };
    r2?: { tickets?: string; len?: string };
  };
  total?: Array<{
    nick?: string;
    kills?: number;
    deaths?: number;
    nok?: number;
    res?: number;
    dmg?: number;
  }>;
  r1?: Array<{ nick?: string; kills?: number; deaths?: number }>;
  r2?: Array<{ nick?: string; kills?: number; deaths?: number }>;
};

function parseTickets(raw?: string | null): { ours: number; theirs: number } | null {
  const m = String(raw || "")
    .trim()
    .match(/^(\d+)\s*:\s*(\d+)$/);
  if (!m) return null;
  return { ours: Number(m[1]), theirs: Number(m[2]) };
}

function parseLenMin(raw?: string | null): number | null {
  const s = String(raw || "").trim();
  if (!s) return null;
  const hm = s.match(/^(\d+)\s*:\s*(\d+)$/);
  if (hm) return Number(hm[1]) + Number(hm[2]) / 60;
  const m = s.match(/^(\d+)\s*m/i);
  if (m) return Number(m[1]);
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function nickKey(n: string) {
  return n.trim().toLowerCase();
}

async function loadPlayerCwAverages(
  nicks: string[]
): Promise<Map<string, { avgKills: number; games: number }>> {
  const out = new Map<string, { avgKills: number; games: number }>();
  const want = new Set(nicks.map(nickKey));
  if (!want.size) return out;

  const index = await loadKvJsonCached<{
    months?: { url?: string }[];
  }>("data/index.json");
  const sums = new Map<string, { kills: number; games: number }>();

  for (const m of index?.months || []) {
    const data = await loadKvJsonCached<{
      matches?: Array<{
        status?: string;
        clan?: string;
        playersUrl?: string;
      }>;
    }>(String(m.url || "").replace(/^\//, ""));
    for (const match of data?.matches || []) {
      if (
        match.status !== "win" &&
        match.status !== "lose" &&
        match.status !== "draw"
      ) {
        continue;
      }
      if (!isBbHostMatch(match)) continue;
      const purl = String(match.playersUrl || "").replace(/^\/+/, "");
      if (!purl) continue;
      const pj = await loadKvJsonCached<PlayersFile>(purl);
      if (!pj) continue;
      const seen = new Set<string>();
      for (const p of pj.total || []) {
        const nick = String(p.nick || "").trim();
        const k = nickKey(nick);
        if (!want.has(k) || seen.has(k)) continue;
        seen.add(k);
        const prev = sums.get(k) || { kills: 0, games: 0 };
        prev.kills += Number(p.kills) || 0;
        prev.games += 1;
        sums.set(k, prev);
      }
    }
  }

  for (const [k, v] of sums) {
    out.set(k, {
      avgKills: v.games ? Math.round((10 * v.kills) / v.games) / 10 : 0,
      games: v.games,
    });
  }
  return out;
}

export async function buildCwMatchAnalytics(opts: {
  matchId: string;
  playersUrl: string;
  title?: string;
  meeting?: string;
  r1Tickets?: string;
  r2Tickets?: string;
}): Promise<CwMatchAnalytics | { error: string }> {
  const matchId = String(opts.matchId || "").trim();
  const purl = String(opts.playersUrl || "").replace(/^\/+/, "");
  if (!matchId || !purl) return { error: "bad_args" };

  const pj = await loadKvJsonCached<PlayersFile>(purl);
  if (!pj) return { error: "no_players" };

  const r1t =
    opts.r1Tickets ||
    pj.details?.r1?.tickets ||
    "";
  const r2t =
    opts.r2Tickets ||
    pj.details?.r2?.tickets ||
    "";
  const r1 = parseTickets(r1t);
  const r2 = parseTickets(r2t);

  const rounds: CwMatchAnalytics["rounds"] = [];
  for (const key of ["r1", "r2"] as const) {
    const t = key === "r1" ? r1 : r2;
    const raw = key === "r1" ? r1t : r2t;
    const lenMin = parseLenMin(
      key === "r1" ? pj.details?.r1?.len : pj.details?.r2?.len
    );
    if (!t) continue;
    const delta = t.ours - t.theirs;
    const bleedPerMin =
      lenMin && lenMin > 0
        ? Math.round((10 * Math.abs(delta)) / lenMin) / 10
        : null;
    let note = "";
    if (delta >= 40) note = "крупный набор тикетов";
    else if (delta <= -40) note = "быстрый/жёсткий слив";
    else if (delta >= 10) note = "уверенный плюс";
    else if (delta <= -10) note = "минус по тикетам";
    else note = "ровный раунд";
    if (bleedPerMin != null) {
      note +=
        delta < 0
          ? ` · ~${bleedPerMin} тик/мин против нас`
          : ` · ~${bleedPerMin} тик/мин в нашу пользу`;
    }
    rounds.push({
      key,
      tickets: raw || `${t.ours}:${t.theirs}`,
      ours: t.ours,
      theirs: t.theirs,
      delta,
      lenMin,
      bleedPerMin,
      note,
    });
  }

  const ours = (r1?.ours || 0) + (r2?.ours || 0);
  const theirs = (r1?.theirs || 0) + (r2?.theirs || 0);
  const meeting =
    opts.meeting ||
    pj.meeting ||
    (ours === theirs ? "—" : ours > theirs ? "победа по сумме" : "поражение по сумме");

  const bullets: AnalyticsBullet[] = [];
  if (rounds.length) {
    const worst = [...rounds].sort((a, b) => a.delta - b.delta)[0];
    const best = [...rounds].sort((a, b) => b.delta - a.delta)[0];
    if (worst && worst.delta < 0) {
      bullets.push({
        tone: "bad",
        text: `${worst.key.toUpperCase()}: ${worst.tickets} — ${worst.note}. Здесь основной провал по тикетам.`,
      });
    }
    if (best && best.delta > 0) {
      bullets.push({
        tone: "good",
        text: `${best.key.toUpperCase()}: ${best.tickets} — ${best.note}.`,
      });
    }
  } else {
    bullets.push({
      tone: "neutral",
      text: "В файле матча нет тикетов раундов — разбор слива ограничен.",
    });
  }

  bullets.push({
    tone: ours >= theirs ? "good" : "bad",
    text: `Сумма тикетов ${ours}:${theirs} · ${meeting}.`,
  });

  const rows = pj.total || [];
  const avgs = await loadPlayerCwAverages(
    rows.map((r) => String(r.nick || "")).filter(Boolean)
  );

  const swings: PlayerSwing[] = [];
  for (const p of rows) {
    const nick = String(p.nick || "").trim();
    if (!nick) continue;
    const avg = avgs.get(nickKey(nick));
    if (!avg || avg.games < 2) continue;
    const kills = Number(p.kills) || 0;
    const deaths = Number(p.deaths) || 0;
    const delta = Math.round((kills - avg.avgKills) * 10) / 10;
    swings.push({
      nick,
      kills,
      avgKills: avg.avgKills,
      delta,
      deaths,
      kd: deaths > 0 ? Math.round((100 * kills) / deaths) / 100 : kills,
    });
  }

  const worse = [...swings]
    .filter((s) => s.delta <= -3)
    .sort((a, b) => a.delta - b.delta)
    .slice(0, 6);
  const better = [...swings]
    .filter((s) => s.delta >= 3)
    .sort((a, b) => b.delta - a.delta)
    .slice(0, 6);

  if (worse.length) {
    bullets.push({
      tone: "bad",
      text: `Ниже обычного: ${worse
        .slice(0, 3)
        .map((s) => `${s.nick} (${s.kills} vs ср. ${s.avgKills})`)
        .join(", ")}.`,
    });
  }
  if (better.length) {
    bullets.push({
      tone: "good",
      text: `Выше обычного: ${better
        .slice(0, 3)
        .map((s) => `${s.nick} (${s.kills} vs ср. ${s.avgKills})`)
        .join(", ")}.`,
    });
  }

  return {
    matchId,
    title: opts.title || matchId,
    rounds,
    ticketSum: { ours, theirs, meeting: String(meeting) },
    bullets,
    worse,
    better,
    flagNote:
      "Таймлайна захвата флагов в заливе пока нет — удержание/момент потери флага появятся, когда начнём писать timeline в players JSON.",
  };
}
