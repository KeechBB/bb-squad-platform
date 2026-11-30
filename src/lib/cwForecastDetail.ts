/**
 * Подробный прогноз для карточки КВ на главной.
 * Режимы: baseline (без игроков) / roster (с «Буду на КВ»).
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import {
  buildCalendarMatches,
  type MatchForecast,
  type ForecastFactor,
} from "@/lib/kvForecast";
import { isBbHostMatch } from "@/lib/kvStats";
import { homeCwAnnounces, readyNicks } from "@/lib/cwReady";
import { loadKvJsonCached } from "@/lib/kvLocal";

export type ForecastMode = "baseline" | "roster";

export type CwForecastDetail = MatchForecast & {
  mode: ForecastMode;
  matchId: string;
  stack: string;
  opp: string;
  map: string;
  size: string;
  ready: string[];
  sections: {
    title: string;
    lines: string[];
  }[];
  learningNote: string;
};

type TicketPair = { ours: number; theirs: number };

function parseTickets(raw?: string | null): TicketPair | null {
  const m = String(raw || "")
    .trim()
    .match(/^(\d+)\s*:\s*(\d+)$/);
  if (!m) return null;
  return { ours: Number(m[1]), theirs: Number(m[2]) };
}

function ticketMargin(m: {
  r1?: string;
  r2?: string;
  meeting?: string;
  note?: string;
}): number | null {
  const a = parseTickets(m.r1);
  const b = parseTickets(m.r2);
  if (a && b) return a.ours + b.ours - (a.theirs + b.theirs);
  const note = String(m.note || "");
  const sum = note.match(/сумма\s+(\d+)\s*:\s*(\d+)/i);
  if (sum) return Number(sum[1]) - Number(sum[2]);
  return null;
}

function shortMap(map: string): string {
  let s = map.trim();
  s = s.replace(/^(SEC|BALT|OOTB)\s+/i, "");
  s = s.replace(/^\d+\s+/, "");
  s = s.replace(/\s+(AAS|PAAS|RAAS|TC|Invasion|Seed).*$/i, "");
  s = s.replace(/\s+v\d+$/i, "");
  return s.trim() || map;
}

function modeLabel(map: string): string {
  const u = map.toUpperCase();
  if (u.includes("FCL")) return "FCL";
  if (u.includes("CSL")) return "CSL";
  if (u.includes("INVASION")) return "Invasion";
  if (u.includes("RAAS") || u.includes("AAS")) return "Layer";
  return "CW";
}

function clamp(n: number, min: number, max: number) {
  return Math.max(min, Math.min(max, n));
}

function toneForRate(rate: number | null): ForecastFactor["tone"] {
  if (rate == null) return "neutral";
  if (rate >= 55) return "good";
  if (rate <= 40) return "bad";
  return "neutral";
}

type PlayersFile = {
  total?: Array<{ nick?: string }>;
  players?: Array<{ nick?: string }>;
  r1?: Array<{ nick?: string }>;
  r2?: Array<{ nick?: string }>;
};

async function lineupOf(playersUrl?: string | null): Promise<string[]> {
  const purl = String(playersUrl || "").replace(/^\/+/, "");
  if (!purl) return [];
  try {
    const pj = await loadKvJsonCached<PlayersFile>(purl);
    if (!pj) return [];
    const set = new Set<string>();
    for (const key of ["total", "players", "r1", "r2"] as const) {
      for (const p of pj[key] || []) {
        const n = String(p?.nick || "").trim();
        if (n) set.add(n);
      }
    }
    return [...set];
  } catch {
    return [];
  }
}

function nickKey(n: string) {
  return n.trim().toLowerCase();
}

const LOG_PATH = path.join(
  process.cwd(),
  "data",
  "public",
  "cw-forecast-log.json"
);

type LogEntry = {
  at: string;
  matchId: string;
  mode: ForecastMode;
  winPct: number;
  stack: string;
  opp: string;
  map: string;
  readyCount: number;
  settled?: boolean;
  actual?: string;
};

async function appendForecastLog(entry: LogEntry): Promise<void> {
  try {
    let list: LogEntry[] = [];
    try {
      const raw = await fs.readFile(LOG_PATH, "utf8");
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      list = [];
    }
    list.push(entry);
    if (list.length > 400) list = list.slice(-400);
    await fs.mkdir(path.dirname(LOG_PATH), { recursive: true });
    await fs.writeFile(LOG_PATH, JSON.stringify(list, null, 2), "utf8");
  } catch {
    /* non-fatal */
  }
}

/** Settle open predictions when a match closes (best-effort). */
export async function settleForecastLog(
  matchId: string,
  actualStatus: string
): Promise<void> {
  try {
    const raw = await fs.readFile(LOG_PATH, "utf8");
    const list = JSON.parse(raw) as LogEntry[];
    if (!Array.isArray(list)) return;
    let changed = false;
    for (const e of list) {
      if (e.matchId === matchId && !e.settled) {
        e.settled = true;
        e.actual = actualStatus;
        changed = true;
      }
    }
    if (changed) {
      await fs.writeFile(LOG_PATH, JSON.stringify(list, null, 2), "utf8");
    }
  } catch {
    /* ignore */
  }
}

export async function buildHomeCwForecastDetail(opts: {
  matchId: string;
  mode: ForecastMode;
}): Promise<CwForecastDetail | { error: string }> {
  const matchId = String(opts.matchId || "").trim();
  const mode: ForecastMode = opts.mode === "roster" ? "roster" : "baseline";
  if (!matchId) return { error: "no_match" };

  const slots = await homeCwAnnounces();
  const slot = slots.find((s) => s.id === matchId);
  if (!slot) {
    return { error: "not_home_preview" };
  }

  const { previews } = await buildCalendarMatches();
  const preview = previews.find((p) => p.key === matchId || p.key.includes(matchId));
  // Calendar key may be id — also search by day/opp/stack
  const hit =
    preview ||
    previews.find(
      (p) =>
        p.status === "upcoming" &&
        p.opp.toLowerCase() === slot.opp.toLowerCase() &&
        p.stack.toLowerCase() === slot.stack.toLowerCase() &&
        p.map.toLowerCase().includes(slot.map.split(" ")[0]?.toLowerCase() || "")
    );

  const ready = await readyNicks(matchId);

  // Pull raw month rows for richer ticket / foreign H2H
  const index = await loadKvJsonCached<{
    months?: { url?: string; year?: number; month?: number }[];
  }>("data/index.json");
  const months = index?.months || [];
  type Row = {
    id?: string;
    day?: number;
    year?: number;
    month?: number;
    clan?: string;
    opp?: string;
    map?: string;
    stack?: string;
    status?: string;
    r1?: string;
    r2?: string;
    note?: string;
    meeting?: string;
    playersUrl?: string;
    size?: string;
  };
  const rows: Row[] = [];
  for (const m of months) {
    const data = await loadKvJsonCached<{ matches?: Row[]; month?: string }>(
      String(m.url || "").replace(/^\//, "")
    );
    const year =
      Number(m.year) || Number(String(data?.month || "").slice(0, 4)) || 0;
    const month =
      Number(m.month) || Number(String(data?.month || "").slice(5, 7)) || 0;
    for (const row of data?.matches || []) {
      rows.push({ ...row, year, month });
    }
  }

  const stamp = (r: Row) =>
    (Number(r.year) || 0) * 10000 +
    (Number(r.month) || 0) * 100 +
    (Number(r.day) || 0);

  const target =
    rows.find((r) => r.id === matchId) ||
    rows.find(
      (r) =>
        String(r.status) === "upcoming" &&
        String(r.opp || "").toLowerCase() === slot.opp.toLowerCase() &&
        String(r.stack || "").toLowerCase() === slot.stack.toLowerCase()
    );

  const stackName = slot.stack;
  const oppKey = slot.opp.toLowerCase();
  const mapKey = shortMap(slot.map);
  const mod = modeLabel(slot.map);

  const playedBb = rows
    .filter(
      (r) =>
        isBbHostMatch(r) &&
        (r.status === "win" || r.status === "lose" || r.status === "draw") &&
        String(r.stack || "").toLowerCase() === stackName.toLowerCase() &&
        (!target || stamp(r) < stamp(target))
    )
    .sort((a, b) => stamp(b) - stamp(a));

  const recent = playedBb.slice(0, 5);
  const recentWins = recent.filter((r) => r.status === "win").length;
  const recentRate = recent.length
    ? Math.round((100 * recentWins) / recent.length)
    : null;

  const margins = recent
    .map((r) => ticketMargin(r))
    .filter((x): x is number => x != null);
  const avgMargin = margins.length
    ? Math.round(margins.reduce((s, x) => s + x, 0) / margins.length)
    : null;

  const h2h = playedBb.filter((r) => String(r.opp || "").toLowerCase() === oppKey);
  const h2hWins = h2h.filter((r) => r.status === "win").length;
  const h2hRate = h2h.length ? Math.round((100 * h2hWins) / h2h.length) : null;

  const mapHist = playedBb.filter(
    (r) => shortMap(r.map || "").toLowerCase() === mapKey.toLowerCase()
  );
  const mapWins = mapHist.filter((r) => r.status === "win").length;
  const mapRate = mapHist.length
    ? Math.round((100 * mapWins) / mapHist.length)
    : null;

  const modHist = playedBb.filter((r) => modeLabel(r.map || "") === mod);
  const modWins = modHist.filter((r) => r.status === "win").length;
  const modRate = modHist.length
    ? Math.round((100 * modWins) / modHist.length)
    : null;

  // How other clans fared vs this opponent
  const foreignVsOpp = rows
    .filter(
      (r) =>
        !isBbHostMatch(r) &&
        String(r.opp || "").toLowerCase() === oppKey &&
        (r.status === "win" || r.status === "lose" || r.status === "draw")
    )
    .sort((a, b) => stamp(b) - stamp(a))
    .slice(0, 12);
  // From host perspective in calendar: status is relative to host clan, not BB.
  // For "how hard is opp": if host lost vs opp → opp strong; if host won → opp beatable.
  const oppBeatHost = foreignVsOpp.filter((r) => r.status === "lose").length;
  const hostBeatOpp = foreignVsOpp.filter((r) => r.status === "win").length;
  const foreignPlayed = foreignVsOpp.length;
  const oppThreatRate =
    foreignPlayed > 0
      ? Math.round((100 * oppBeatHost) / foreignPlayed)
      : null;

  const factors: ForecastFactor[] = [];
  const weights: { w: number; rate: number }[] = [];

  if (recentRate != null) {
    factors.push({
      label: `Форма ${stackName}`,
      value: `${recentWins}W / ${recent.length} посл.`,
      tone: toneForRate(recentRate),
    });
    weights.push({ w: 0.26, rate: recentRate });
  }

  if (avgMargin != null) {
    factors.push({
      label: "Тикет-маржа",
      value:
        avgMargin >= 40
          ? `+${avgMargin} · разгромы`
          : avgMargin <= -40
            ? `${avgMargin} · тяжёлые`
            : `${avgMargin >= 0 ? "+" : ""}${avgMargin} · в среднем`,
      tone: avgMargin >= 20 ? "good" : avgMargin <= -20 ? "bad" : "neutral",
    });
    weights.push({
      w: 0.14,
      rate: clamp(50 + avgMargin / 4, 20, 85),
    });
  }

  if (h2hRate != null) {
    factors.push({
      label: `H2H ${stackName} vs ${slot.opp}`,
      value: `${h2hWins}W / ${h2h.length}`,
      tone: toneForRate(h2hRate),
    });
    weights.push({ w: h2h.length >= 2 ? 0.28 : 0.16, rate: h2hRate });
  } else {
    factors.push({
      label: `H2H ${stackName} vs ${slot.opp}`,
      value: "прямых встреч ещё нет",
      tone: "neutral",
    });
  }

  if (mapRate != null) {
    factors.push({
      label: `Карта ${mapKey}`,
      value: `${mapRate}% · ${mapHist.length} игр`,
      tone: toneForRate(mapRate),
    });
    weights.push({ w: mapHist.length >= 2 ? 0.2 : 0.1, rate: mapRate });
  } else {
    factors.push({
      label: `Карта ${mapKey}`,
      value: "у состава нет сыгранных",
      tone: "neutral",
    });
  }

  if (modRate != null) {
    factors.push({
      label: `Мод ${mod}`,
      value: `${modRate}% · ${modHist.length} игр`,
      tone: toneForRate(modRate),
    });
    weights.push({ w: 0.1, rate: modRate });
  }

  if (oppThreatRate != null) {
    // Invert: high threat → lower our win%
    const ourImplied = 100 - oppThreatRate;
    factors.push({
      label: `Чужие vs ${slot.opp}`,
      value: `${hostBeatOpp}W / ${oppBeatHost}L хостов · угроза ${oppThreatRate}%`,
      tone: toneForRate(ourImplied),
    });
    weights.push({
      w: foreignPlayed >= 3 ? 0.18 : 0.1,
      rate: ourImplied,
    });
  } else {
    factors.push({
      label: `Чужие vs ${slot.opp}`,
      value: "мало чужих КВ в календаре",
      tone: "neutral",
    });
  }

  let rosterBoost = 0;
  const rosterLines: string[] = [];
  if (mode === "roster") {
    if (!ready.length) {
      rosterLines.push(
        "Пока никто не нажал «Буду на КВ» — считаем как базовый прогноз состава."
      );
    } else {
      const lastLine = recent[0]
        ? await lineupOf(recent[0].playersUrl)
        : [];
      const lastSet = new Set(lastLine.map(nickKey));
      const overlap = ready.filter((n) => lastSet.has(nickKey(n)));
      const overlapPct = lastLine.length
        ? Math.round((100 * overlap.length) / Math.min(lastLine.length, ready.length || 1))
        : 0;
      rosterLines.push(
        `Отметились: ${ready.length} чел. · пересечение с последним выходом: ${overlap.length}${
          lastLine.length ? ` / ядро ${lastLine.length}` : ""
        }.`
      );
      if (overlap.length) {
        rosterLines.push(`Ядро на месте: ${overlap.slice(0, 8).join(", ")}${overlap.length > 8 ? "…" : ""}.`);
      }
      const missingCore = lastLine
        .filter((n) => !ready.some((r) => nickKey(r) === nickKey(n)))
        .slice(0, 6);
      if (missingCore.length) {
        rosterLines.push(
          `Пока нет в «буду» из прошлого состава: ${missingCore.join(", ")}.`
        );
      }
      // Soft boost/penalty by overlap
      if (lastLine.length >= 6) {
        if (overlapPct >= 55) rosterBoost = 6;
        else if (overlapPct <= 25) rosterBoost = -7;
        else rosterBoost = 0;
      } else if (ready.length >= 10) {
        rosterBoost = 3;
      } else if (ready.length <= 4) {
        rosterBoost = -5;
      }
      factors.push({
        label: "Состав «буду»",
        value: `${ready.length} отметок · пересечение ${overlap.length}`,
        tone: rosterBoost >= 3 ? "good" : rosterBoost <= -3 ? "bad" : "neutral",
      });
    }
  }

  let winPct = 50;
  if (weights.length) {
    const sumW = weights.reduce((s, x) => s + x.w, 0);
    winPct = Math.round(weights.reduce((s, x) => s + x.rate * x.w, 0) / sumW);
  }
  winPct = clamp(winPct + rosterBoost, 15, 90);

  const drawPct = clamp(8, 4, 16);
  let losePct = 100 - winPct - drawPct;
  if (losePct < 5) {
    losePct = 5;
    winPct = 100 - losePct - drawPct;
  }

  const sample =
    (recent.length || 0) + (h2h.length || 0) + (mapHist.length || 0) + (foreignPlayed || 0);
  const confidence: MatchForecast["confidence"] =
    sample >= 10 ? "high" : sample >= 4 ? "medium" : "low";

  const sections: CwForecastDetail["sections"] = [
    {
      title: "Слот",
      lines: [
        `${stackName} vs ${slot.opp}`,
        `${slot.dateLabel} · ${slot.timeMsk} МСК`,
        `${slot.map}${slot.size ? ` · ${slot.size}` : ""} · мод ${mod}`,
      ],
    },
    {
      title: "Форма состава",
      lines: [
        recent.length
          ? `Последние ${recent.length}: ${recentWins}W · тикет-маржа ${
              avgMargin == null ? "н/д" : `${avgMargin >= 0 ? "+" : ""}${avgMargin}`
            }`
          : "Сыгранных матчей состава ещё нет в календаре.",
        ...recent.slice(0, 3).map((r) => {
          const m = ticketMargin(r);
          return `${r.day}.${String(r.month).padStart(2, "0")} vs ${r.opp} · ${
            r.status
          }${m != null ? ` · Δ${m >= 0 ? "+" : ""}${m}` : ""} · ${shortMap(r.map || "")}`;
        }),
      ],
    },
    {
      title: "Соперник",
      lines: [
        h2h.length
          ? `Личные ${stackName}: ${h2hWins}W / ${h2h.length}`
          : `Личных встреч ${stackName} с ${slot.opp} нет.`,
        foreignPlayed
          ? `Чужие хосты vs ${slot.opp}: ${hostBeatOpp} побед хоста / ${oppBeatHost} побед соперника (выборка ${foreignPlayed}).`
          : `Чужих КВ против ${slot.opp} в календаре почти нет.`,
      ],
    },
    {
      title: "Карта и мод",
      lines: [
        mapHist.length
          ? `${mapKey}: ${mapWins}W / ${mapHist.length} (${mapRate}%)`
          : `${mapKey}: у ${stackName} нет сыгранных на этой карте.`,
        modHist.length
          ? `Мод ${mod}: ${modWins}W / ${modHist.length} (${modRate}%)`
          : `Мод ${mod}: мало статистики.`,
      ],
    },
  ];

  if (mode === "roster") {
    sections.push({
      title: "С учётом «Буду на КВ»",
      lines: rosterLines.length
        ? rosterLines
        : ["Нет отметок — прогноз близок к базовому."],
    });
  } else {
    sections.push({
      title: "Без учёта игроков",
      lines: [
        "Считаем только историю состава, карту, мод и силу соперника.",
        "Отметки «буду» в этом режиме не влияют.",
      ],
    });
  }

  const summaryBits: string[] = [];
  if (winPct >= 60) {
    summaryBits.push(
      `Модель склоняется к победе ${stackName} (${winPct}%) против ${slot.opp}.`
    );
  } else if (winPct <= 40) {
    summaryBits.push(
      `Матч выглядит сложным для ${stackName}: ${winPct}% на победу против ${slot.opp}.`
    );
  } else {
    summaryBits.push(
      `Ровный прогноз: ~${winPct}% на победу ${stackName} против ${slot.opp}.`
    );
  }
  if (mode === "roster" && ready.length) {
    summaryBits.push(`В расчёте ${ready.length} отметившихся.`);
  }
  if (avgMargin != null) {
    summaryBits.push(
      avgMargin >= 30
        ? "Недавние игры часто с крупной тикет-маржой."
        : avgMargin <= -30
          ? "Недавно часто уходили в минус по тикетам."
          : "Тикет-маржа последних игр умеренная."
    );
  }

  const detail: CwForecastDetail = {
    mode,
    matchId,
    stack: stackName,
    opp: slot.opp,
    map: slot.map,
    size: slot.size,
    ready,
    winPct,
    drawPct,
    losePct,
    confidence,
    summary: summaryBits.join(" "),
    factors,
    sections,
    learningNote:
      "Прогноз пишется в лог обучения. После закрытия встречи сверим факт и подкрутим веса (игроки · карта · мод · H2H).",
  };

  // Prefer calendar forecast factors merge if we found preview — keep ours as primary
  if (hit?.forecast?.factors?.length && mode === "baseline") {
    // already built richer factors
  }

  void appendForecastLog({
    at: new Date().toISOString(),
    matchId,
    mode,
    winPct,
    stack: stackName,
    opp: slot.opp,
    map: slot.map,
    readyCount: ready.length,
  });

  return detail;
}
