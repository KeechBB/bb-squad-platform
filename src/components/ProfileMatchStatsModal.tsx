"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { abbreviateFaction } from "@/lib/factionAbbrev";
import { RpHuntMatchBreakdown } from "@/components/RpHuntMatchBreakdown";
import { loadRpPlayer } from "@/lib/rpPlayerClientCache";
import type { RpPlayerMatch } from "@/lib/trainRp";
import type { CwMatchAnalytics } from "@/lib/cwMatchAnalytics";

export type MatchStatsOpen =
  | {
      kind: "cw";
      matchId: string;
      title: string;
      sub: string;
      playersUrl: string;
      meeting?: string;
      /** Хост слота (сторона A): BB / NKLV / … — для вкладок r1/r2/bbTotal */
      clan?: string;
      /** Тег соперника — для вкладок oppR1/oppR2 */
      opp?: string;
      r1Label: string;
      r2Label: string;
      r1Tickets?: string;
      r2Tickets?: string;
      highlightNick?: string;
      steamId?: string | null;
    }
  | {
      kind: "train";
      matchId: string;
      title: string;
      sub: string;
      playersUrl: string;
      factionA: string;
      ticketsA: number | null;
      factionB: string;
      ticketsB: number | null;
      winner?: string;
      duration?: string;
      highlightNick?: string;
      steamId?: string | null;
    }
  | {
      kind: "public";
      matchId: string;
      title: string;
      sub: string;
      dateLabel?: string;
      timeLabel?: string;
      factionA: string;
      ticketsA: number | null;
      factionB: string;
      ticketsB: number | null;
      highlightNick?: string;
      steamId?: string | null;
    };

type PlayerRow = {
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
  /** Номер отряда, который этот игрок открыл. Состав отряда в логе не пишется. */
  squad?: number;
  squadName?: string;
  squadSide?: string;
  steamId?: string;
  clanTag?: string;
};

type MvpBlock = {
  medic: string[];
  killer: string[];
  damage: string[];
  antiDeath: string[];
};

type BalanceSquad = {
  id?: string | number;
  name?: string | null;
  sl?: string | null;
  players?: number;
  hoursKnown?: number;
  hoursServer?: number;
  hoursSum?: number;
};

type BalanceSide = {
  faction?: string;
  players?: number;
  hoursKnown?: number;
  hoursServer?: number;
  hoursSum?: number;
  avgHours?: number | null;
  squads?: BalanceSquad[];
};

type TrainBalance = {
  note?: string;
  generatedAt?: string;
  teamA?: BalanceSide | null;
  teamB?: BalanceSide | null;
};

type LoadedPlayers = {
  total: PlayerRow[];
  bbTotal: PlayerRow[];
  r1: PlayerRow[];
  r2: PlayerRow[];
  oppTotal: PlayerRow[];
  oppR1: PlayerRow[];
  oppR2: PlayerRow[];
  teamA: PlayerRow[];
  teamB: PlayerRow[];
  details: {
    r1?: { tickets?: string; len?: string };
    r2?: { tickets?: string; len?: string };
  } | null;
  mvpByRound: {
    r1: MvpBlock;
    r2: MvpBlock;
    oppR1: MvpBlock;
    oppR2: MvpBlock;
  };
  training: boolean;
  hasOpp: boolean;
  /** Steam/server hours balance (тренировки с 05.12). */
  balance?: TrainBalance | null;
  /** Тег хоста из данных матча (календарь/players.clan) — NKLV, BB, … */
  hostTag?: string;
  /** Тег соперника из данных матча */
  oppTag?: string;
};

type SortKey =
  | "nick"
  | "res"
  | "nok"
  | "kills"
  | "vehicleKills"
  | "deaths"
  | "kd"
  | "dmg"
  | "pwrDelta";
type TabKey =
  | "total"
  | "bbTotal"
  | "r1"
  | "r2"
  | "oppTotal"
  | "oppR1"
  | "oppR2"
  | "teamA"
  | "teamB"
  | "balance"
  | "rpDetail"
  | "analytics";

function fmtSteamHours(v: unknown): string {
  if (v == null || Number.isNaN(Number(v))) return "—";
  const n = Number(v);
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k ч`;
  if (n >= 100) return `${Math.round(n)} ч`;
  return `${n.toFixed(1)} ч`;
}

function parseTrainBalance(raw: unknown): TrainBalance | null {
  if (!raw || typeof raw !== "object") return null;
  const bal = raw as TrainBalance;
  if (!bal.teamA || !bal.teamB) return null;
  return bal;
}

function flipTickets(t?: string | null): string {
  if (!t || t === "—") return "—";
  const parts = String(t).split(":");
  if (parts.length !== 2) return String(t);
  return `${parts[1].trim()}:${parts[0].trim()}`;
}

const MVP_LABEL: Record<keyof MvpBlock, string> = {
  medic: "MVP Medic",
  killer: "MVP Killer",
  damage: "MVP War-Score",
  antiDeath: "Anti-MVP Death",
};

const MVP_CLASS: Record<keyof MvpBlock, string> = {
  medic: "medic",
  killer: "killer",
  damage: "war",
  antiDeath: "anti",
};

const MVP_ICON: Record<keyof MvpBlock, string> = {
  medic: "/kv-static/assets/mvp/medic.svg",
  killer: "/kv-static/assets/mvp/killer.svg",
  damage: "/kv-static/assets/mvp/damage.svg",
  antiDeath: "/kv-static/assets/mvp/anti-death.svg",
};

function enrich(rows: unknown[]): PlayerRow[] {
  return (rows || []).map((raw) => {
    const p = (raw || {}) as Record<string, unknown>;
    const kills = Number(p.kills) || 0;
    const vehicleKills = Number(p.vehicleKills) || 0;
    const deaths = Number(p.deaths) || 0;
    return {
      nick: String(p.nick || "—"),
      res: Number(p.res) || 0,
      nok: Number(p.nok) || 0,
      kills,
      vehicleKills,
      deaths,
      dmg: Number(p.dmg) || 0,
      kd: deaths === 0 ? kills : Math.round((kills / deaths) * 100) / 100,
      team: p.team != null ? String(p.team) : undefined,
      squad: Number(p.squad) > 0 ? Number(p.squad) : undefined,
      squadName: p.squadName ? String(p.squadName) : undefined,
      squadSide: p.squadSide ? String(p.squadSide) : undefined,
      steamId: p.steamId ? String(p.steamId) : undefined,
      clanTag: p.clanTag ? String(p.clanTag) : undefined,
    };
  });
}

function sumRounds(r1: PlayerRow[], r2: PlayerRow[]): PlayerRow[] {
  const map = new Map<string, PlayerRow>();
  const add = (row: PlayerRow) => {
    if (!row.nick || row.nick === "—") return;
    const cur = map.get(row.nick) || {
      nick: row.nick,
      res: 0,
      nok: 0,
      kills: 0,
      vehicleKills: 0,
      deaths: 0,
      dmg: 0,
      kd: 0,
    };
    cur.res += row.res;
    cur.nok += row.nok;
    cur.kills += row.kills;
    cur.vehicleKills += row.vehicleKills;
    cur.deaths += row.deaths;
    cur.dmg += row.dmg;
    cur.kd =
      cur.deaths === 0
        ? cur.kills
        : Math.round((cur.kills / cur.deaths) * 100) / 100;
    map.set(row.nick, cur);
  };
  r1.forEach(add);
  r2.forEach(add);
  return Array.from(map.values());
}

function maxOf(rows: PlayerRow[], key: keyof PlayerRow) {
  return rows.reduce((m, p) => Math.max(m, Number(p[key]) || 0), 0);
}

function emptyMvp(): MvpBlock {
  return { medic: [], killer: [], damage: [], antiDeath: [] };
}

function pickMvps(rows: PlayerRow[]): MvpBlock {
  if (!rows.length) return emptyMvp();
  const pool = rows.filter(
    (p) => p.res + p.nok + p.kills + p.deaths > 0
  );
  if (!pool.length) return emptyMvp();
  const nickCmp = (a: PlayerRow, b: PlayerRow) =>
    a.nick.localeCompare(b.nick, "ru", { sensitivity: "base" });

  const pick = (
    key: "res" | "kills" | "dmg" | "deaths",
    tieBreak: (a: PlayerRow, b: PlayerRow) => number
  ) => {
    const top = maxOf(pool, key);
    if (top <= 0) return null;
    const tied = pool.filter((p) => p[key] === top).sort(tieBreak);
    return tied[0]?.nick || null;
  };

  return {
    medic: [
      pick("res", (a, b) => b.dmg - a.dmg || nickCmp(a, b)),
    ].filter(Boolean) as string[],
    killer: [
      pick("kills", (a, b) => b.nok - a.nok || nickCmp(a, b)),
    ].filter(Boolean) as string[],
    damage: [
      pick("dmg", (a, b) => b.kills - a.kills || nickCmp(a, b)),
    ].filter(Boolean) as string[],
    antiDeath: [
      pick(
        "deaths",
        (a, b) => a.kd - b.kd || a.dmg - b.dmg || nickCmp(a, b)
      ),
    ].filter(Boolean) as string[],
  };
}

function kvUrl(path: string) {
  if (path.startsWith("/api/")) return path;
  const clean = path.replace(/^\//, "");
  return `/kv-static/${clean}`;
}

type Props = {
  open: MatchStatsOpen | null;
  onClose: () => void;
};

export function ProfileMatchStatsModal({ open, onClose }: Props) {
  const [mounted, setMounted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<LoadedPlayers | null>(null);
  const [pwrDeltas, setPwrDeltas] = useState<Record<string, number>>({});
  const [tab, setTab] = useState<TabKey>("total");
  const [rpMatch, setRpMatch] = useState<RpPlayerMatch | null>(null);
  const [rpLoading, setRpLoading] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>("kills");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [analytics, setAnalytics] = useState<CwMatchAnalytics | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [analyticsErr, setAnalyticsErr] = useState("");

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    setTab("total");
    setRpMatch(null);
    setAnalytics(null);
    setAnalyticsErr("");
  }, [open?.matchId, open?.kind]);

  useEffect(() => {
    if (!open || open.kind !== "cw" || tab !== "analytics") return;
    let cancelled = false;
    setAnalyticsLoading(true);
    setAnalyticsErr("");
    const q = new URLSearchParams({
      matchId: open.matchId,
      playersUrl: open.playersUrl,
    });
    if (open.meeting) q.set("meeting", open.meeting);
    if (open.title) q.set("title", open.title);
    if (open.r1Tickets) q.set("r1Tickets", open.r1Tickets);
    if (open.r2Tickets) q.set("r2Tickets", open.r2Tickets);
    (async () => {
      try {
        const res = await fetch(`/api/cw-analytics?${q}`, {
          cache: "no-store",
          credentials: "same-origin",
        });
        const json = (await res.json()) as {
          ok?: boolean;
          analytics?: CwMatchAnalytics;
          error?: string;
        };
        if (cancelled) return;
        if (!res.ok || !json.analytics) {
          setAnalyticsErr("Не удалось собрать аналитику.");
          setAnalytics(null);
          return;
        }
        setAnalytics(json.analytics);
      } catch {
        if (!cancelled) setAnalyticsErr("Нет связи");
      } finally {
        if (!cancelled) setAnalyticsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, tab]);

  useEffect(() => {
    if (!open || open.kind !== "train" || tab !== "rpDetail") return;
    const nick = (open.highlightNick || "").trim();
    if (!nick) return;
    const steam = (open.steamId || "").trim();
    let cancelled = false;
    setRpLoading(true);
    setRpMatch(null);

    const lineCount = (m: RpPlayerMatch | null | undefined) =>
      (m?.kills?.length || 0) +
      (m?.deaths?.length || 0) +
      (m?.noks?.length || 0) +
      (m?.revives?.length || 0) +
      (m?.gotNoks?.length || 0);

    (async () => {
      // Канон для профиля: карточка из лога (combat-detail), не RP-лестница.
      // steamId обязателен для angel BB / ALPHA ·8062 / Алан — иначе разбор склеится.
      try {
        const q = new URLSearchParams({
          nick,
          matchId: open.matchId,
        });
        if (steam) q.set("steamId", steam);
        const res = await fetch(`/api/train/combat-detail?${q}`, {
          cache: "no-store",
          credentials: "same-origin",
        });
        if (res.ok) {
          const json = (await res.json()) as { match?: RpPlayerMatch | null };
          if (json.match && lineCount(json.match) > 0) {
            if (!cancelled) setRpMatch(json.match);
            return;
          }
        }
      } catch {
        /* fallback ниже */
      }
      if (cancelled) return;
      try {
        const player = await loadRpPlayer("train", nick);
        if (cancelled) return;
        const hit =
          player?.matches?.find((m) => m.id === open.matchId) || null;
        setRpMatch(hit && lineCount(hit) > 0 ? hit : null);
      } catch {
        if (!cancelled) setRpMatch(null);
      }
    })().finally(() => {
      if (!cancelled) setRpLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [open, tab]);

  useEffect(() => {
    if (!open) {
      setData(null);
      setError(null);
      setLoading(false);
      setPwrDeltas({});
      return;
    }
    setTab("total");
    setSortKey("kills");
    setSortDir("desc");
    setLoading(true);
    setError(null);
    setData(null);
    setPwrDeltas({});

    let cancelled = false;

    const applyDeltas = (raw: Record<string, number> | undefined) => {
      const normalized: Record<string, number> = {};
      for (const [k, v] of Object.entries(raw || {})) {
        normalized[k.trim().toLowerCase()] = Number(v) || 0;
      }
      setPwrDeltas(normalized);
    };

    // Public PB1: JSON API (no playersUrl / kv-static file).
    if (open.kind === "public") {
      fetch(
        `/api/public/match-stats?id=${encodeURIComponent(open.matchId)}`,
        { cache: "no-store" }
      )
        .then(async (res) => {
          const json = await res.json();
          if (!res.ok || !json?.ok) {
            throw new Error(json?.error || "Нет статистики матча");
          }
          return json;
        })
        .then((json) => {
          if (cancelled) return;
          applyDeltas((json.deltas || {}) as Record<string, number>);
          const teamA = enrich(json.teamA || []);
          const teamB = enrich(json.teamB || []);
          const all = enrich(
            json.players?.length ? json.players : teamA.concat(teamB)
          );
          setData({
            total: all,
            bbTotal: [],
            r1: [],
            r2: [],
            oppTotal: [],
            oppR1: [],
            oppR2: [],
            teamA,
            teamB,
            details: null,
            mvpByRound: {
              r1: (json.mvp && (json.mvp.public || json.mvp.train)) || pickMvps(all),
              r2: emptyMvp(),
              oppR1: emptyMvp(),
              oppR2: emptyMvp(),
            },
            training: true,
            hasOpp: false,
            balance: parseTrainBalance(json.balance),
          });
          setLoading(false);
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          const msg =
            err instanceof Error && err.message.trim()
              ? err.message.trim()
              : "Не удалось загрузить статистику. Обнови страницу и открой катку ещё раз.";
          setError(msg);
          setLoading(false);
        });
      return () => {
        cancelled = true;
      };
    }

    const kind = open.kind === "train" ? "train" : "cw";
    Promise.all([
      fetch(kvUrl(open.playersUrl), { cache: "no-store" }).then(async (res) => {
        if (!res.ok) throw new Error("Нет файла статистики");
        return res.json();
      }),
      fetch(
        `/api/match-pwr-delta?kind=${kind}&matchId=${encodeURIComponent(open.matchId)}`,
        { cache: "no-store" }
      )
        .then(async (res) => (res.ok ? res.json() : { deltas: {} }))
        .catch(() => ({ deltas: {} })),
    ])
      .then(([json, deltaPayload]) => {
        if (cancelled) return;
        applyDeltas((deltaPayload?.deltas || {}) as Record<string, number>);

        if (open.kind === "train") {
          const teamA = enrich(json.teamA || []);
          const teamB = enrich(json.teamB || []);
          const all = enrich(
            json.players?.length ? json.players : teamA.concat(teamB)
          );
          setData({
            total: all,
            bbTotal: [],
            r1: [],
            r2: [],
            oppTotal: [],
            oppR1: [],
            oppR2: [],
            teamA,
            teamB,
            details: json.details || null,
            mvpByRound: {
              r1: (json.mvp && json.mvp.train) || pickMvps(all),
              r2: emptyMvp(),
              oppR1: emptyMvp(),
              oppR2: emptyMvp(),
            },
            training: true,
            hasOpp: false,
            balance: parseTrainBalance(json.balance),
          });
        } else {
          const r1 = enrich(json.r1 || []);
          const r2 = enrich(json.r2 || []);
          const oppR1 = enrich(json.oppR1 || []);
          const oppR2 = enrich(json.oppR2 || []);
          const bbTotal = enrich(
            json.total || json.players || sumRounds(r1, r2)
          );
          const oppTotal = enrich(json.oppTotal || sumRounds(oppR1, oppR2));
          const hasOpp = oppR1.length > 0 || oppR2.length > 0;
          // Итого = все игроки (хост + соперник)
          const total = hasOpp ? sumRounds(bbTotal, oppTotal) : bbTotal;
          // Теги только из данных катки: players.json → calendar open.clan/opp
          const hostRaw = String(
            json.clan || json.host || open.clan || ""
          ).trim();
          const hostTag =
            !hostRaw || /^(bb|blackberry)$/i.test(hostRaw) ? "BB" : hostRaw;
          const oppTag =
            String(json.opp || open.opp || "OPP").trim() || "OPP";
          if (
            !r1.length &&
            !r2.length &&
            !oppR1.length &&
            !oppR2.length &&
            String(open.playersUrl || "").includes("/api/tournaments/match/")
          ) {
            setError(
              String(json.note || "").trim() ||
                "Листа игроков по этой катке нет. Счёт встречи в шапке."
            );
            setLoading(false);
            return;
          }
          setData({
            total,
            bbTotal,
            r1,
            r2,
            oppTotal,
            oppR1,
            oppR2,
            teamA: [],
            teamB: [],
            details: json.details || null,
            mvpByRound: {
              r1: (json.mvp && json.mvp.r1) || pickMvps(r1),
              r2: (json.mvp && json.mvp.r2) || pickMvps(r2),
              oppR1: (json.mvp && json.mvp.oppR1) || pickMvps(oppR1),
              oppR2: (json.mvp && json.mvp.oppR2) || pickMvps(oppR2),
            },
            training: false,
            hasOpp,
            hostTag,
            oppTag,
          });
        }
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setError(
          "Не удалось загрузить статистику. Обнови страницу и открой катку ещё раз."
        );
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.body.classList.add("profile-match-modal-open");
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.classList.remove("profile-match-modal-open");
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  /** Если вкладка пустая (нет R2 и т.п.) — уводим на Итого, не на R1. */
  useEffect(() => {
    if (!data || data.training) return;
    if (tab === "analytics" || tab === "rpDetail" || tab === "balance") return;
    const len: Record<
      Exclude<TabKey, "analytics" | "rpDetail" | "balance">,
      number
    > = {
      total: data.total.length,
      bbTotal: data.bbTotal.length,
      r1: data.r1.length,
      r2: data.r2.length,
      oppTotal: data.oppTotal.length,
      oppR1: data.oppR1.length,
      oppR2: data.oppR2.length,
      teamA: data.teamA.length,
      teamB: data.teamB.length,
    };
    if ((len[tab] || 0) > 0) return;
    // Prefer totals — never silently map empty tab onto R1 (looks like «Итого = раунд 1»).
    if (data.total.length) setTab("total");
    else if (data.bbTotal.length) setTab("bbTotal");
    else if (data.r1.length) setTab("r1");
    else if (data.r2.length) setTab("r2");
    else setTab("total");
  }, [data, tab]);

  const rows = useMemo(() => {
    if (!data) return [];
    if (data.training) {
      if (tab === "teamA" || tab === "r1") return data.teamA;
      if (tab === "teamB" || tab === "r2") return data.teamB;
      return data.total;
    }
    if (tab === "bbTotal") return data.bbTotal;
    if (tab === "r1") return data.r1;
    if (tab === "r2") return data.r2;
    if (tab === "oppTotal") return data.oppTotal;
    if (tab === "oppR1") return data.oppR1;
    if (tab === "oppR2") return data.oppR2;
    return data.total;
  }, [data, tab]);

  const sorted = useMemo(() => {
    const dir = sortDir === "asc" ? 1 : -1;
    const deltaOf = (nick: string) =>
      pwrDeltas[nick.trim().toLowerCase()];
    return rows.slice().sort((a, b) => {
      if (sortKey === "nick") {
        return dir * a.nick.localeCompare(b.nick, "ru");
      }
      if (sortKey === "pwrDelta") {
        const av = deltaOf(a.nick);
        const bv = deltaOf(b.nick);
        const an = av == null ? Number.NEGATIVE_INFINITY : av;
        const bn = bv == null ? Number.NEGATIVE_INFINITY : bv;
        if (an !== bn) return dir * (an - bn);
        return a.nick.localeCompare(b.nick, "ru");
      }
      const av = Number(a[sortKey]) || 0;
      const bv = Number(b[sortKey]) || 0;
      if (av !== bv) return dir * (av - bv);
      return a.nick.localeCompare(b.nick, "ru");
    });
  }, [rows, sortKey, sortDir, pwrDeltas]);

  const showPwrDelta =
    tab === "total" &&
    (open?.kind === "train" || open?.kind === "public");
  const hideWarScore =
    open?.kind === "train" ||
    open?.kind === "public" ||
    !!data?.training;
  const showVehicles = open?.kind === "public";

  const records = useMemo(() => {
    return {
      res: maxOf(sorted, "res"),
      nok: maxOf(sorted, "nok"),
      kills: maxOf(sorted, "kills"),
      vehicleKills: maxOf(sorted, "vehicleKills"),
      deaths: maxOf(sorted, "deaths"),
      dmg: maxOf(sorted, "dmg"),
      kd: sorted.reduce((m, p) => Math.max(m, p.kd), 0),
    };
  }, [sorted]);

  const foot = useMemo(
    () =>
      sorted.reduce(
        (a, p) => ({
          res: a.res + p.res,
          nok: a.nok + p.nok,
          kills: a.kills + p.kills,
          vehicleKills: a.vehicleKills + p.vehicleKills,
          deaths: a.deaths + p.deaths,
          dmg: a.dmg + p.dmg,
        }),
        { res: 0, nok: 0, kills: 0, vehicleKills: 0, deaths: 0, dmg: 0 }
      ),
    [sorted]
  );

  const medalCounts = useCallback(
    (nick: string) => {
      const counts = { medic: 0, killer: 0, damage: 0, antiDeath: 0 };
      if (!data) return counts;
      const keys = data.training
        ? (["r1"] as const)
        : tab === "total" && data.hasOpp
          ? (["r1", "r2", "oppR1", "oppR2"] as const)
          : tab === "total" || tab === "bbTotal"
            ? (["r1", "r2"] as const)
            : tab === "oppTotal"
              ? (["oppR1", "oppR2"] as const)
              : tab === "r1" || tab === "teamA"
                ? (["r1"] as const)
                : tab === "r2" || tab === "teamB"
                  ? (["r2"] as const)
                  : tab === "oppR1"
                    ? (["oppR1"] as const)
                    : tab === "oppR2"
                      ? (["oppR2"] as const)
                      : (["r1", "r2"] as const);
      for (const rk of keys) {
        const block = data.mvpByRound[rk];
        if (!block) continue;
        (Object.keys(counts) as (keyof typeof counts)[]).forEach((kind) => {
          if ((block[kind] || []).includes(nick)) counts[kind] += 1;
        });
      }
      return counts;
    },
    [data, tab]
  );

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(key);
      setSortDir(key === "nick" ? "asc" : "desc");
    }
  };

  const sortMark = (key: SortKey) => {
    if (sortKey !== key) return "";
    return sortDir === "asc" ? "▲" : "▼";
  };

  if (!open || !mounted) return null;

  const hasTabs = data
    ? data.training
      ? data.teamA.length > 0 || data.teamB.length > 0
      : data.r1.length > 0 || data.r2.length > 0 || data.hasOpp
    : false;

  /** Соперник/хост — из загруженных данных матча, иначе из open (календарь дня). */
  const oppTag =
    open.kind === "cw"
      ? String(data?.oppTag || open.opp || "").trim() ||
        (open.title.includes(" vs ")
          ? open.title.split(" vs ").pop()?.trim() || "OPP"
          : "OPP")
      : "OPP";
  const ourTag =
    open.kind === "cw"
      ? String(data?.hostTag || "").trim() ||
        (() => {
          const c = String(open.clan || "").trim();
          if (!c || /^(bb|blackberry)$/i.test(c)) return "BB";
          return c;
        })()
      : "BB";
  const showSidePrefix = Boolean(data?.hasOpp);

  const sideTabs =
    open.kind === "train" || open.kind === "public"
      ? {
          a: abbreviateFaction(open.factionA),
          b: abbreviateFaction(open.factionB),
          ta: open.ticketsA ?? "—",
          tb: open.ticketsB ?? "—",
        }
      : null;

  const tabs: { key: TabKey; label: string; group?: "bb" | "opp" }[] =
    data?.training
      ? [
          ...(data.balance?.teamA && data.balance?.teamB
            ? [{ key: "balance" as const, label: "Баланс" }]
            : []),
          { key: "total", label: "Все" },
          {
            key: "teamA",
            label: `${sideTabs?.a || "A"} · ${sideTabs?.ta ?? "—"}`,
          },
          {
            key: "teamB",
            label: `${sideTabs?.b || "B"} · ${sideTabs?.tb ?? "—"}`,
          },
        ]
      : open.kind === "cw"
        ? [
            {
              key: "total" as const,
              label: showSidePrefix ? "Итого · все" : "Итого",
              group: "bb" as const,
            },
            ...(data?.hasOpp
              ? [
                  {
                    key: "bbTotal" as const,
                    label: `${ourTag} · Итого`,
                    group: "bb" as const,
                  },
                ]
              : []),
            ...((data?.r1.length || 0) > 0
              ? [
                  {
                    key: "r1" as const,
                    label: showSidePrefix
                      ? `${ourTag} · ${open.r1Label}`
                      : open.r1Label,
                    group: "bb" as const,
                  },
                ]
              : []),
            ...((data?.r2.length || 0) > 0
              ? [
                  {
                    key: "r2" as const,
                    label: showSidePrefix
                      ? `${ourTag} · ${open.r2Label}`
                      : open.r2Label,
                    group: "bb" as const,
                  },
                ]
              : []),
            ...(data?.hasOpp
              ? [
                  {
                    key: "oppTotal" as const,
                    label: `${oppTag} · Итого`,
                    group: "opp" as const,
                  },
                  ...((data?.oppR1.length || 0) > 0
                    ? [
                        {
                          key: "oppR1" as const,
                          label: `${oppTag} · Раунд 1 · ${flipTickets(open.r1Tickets)}`,
                          group: "opp" as const,
                        },
                      ]
                    : []),
                  ...((data?.oppR2.length || 0) > 0
                    ? [
                        {
                          key: "oppR2" as const,
                          label: `${oppTag} · Раунд 2 · ${flipTickets(open.r2Tickets)}`,
                          group: "opp" as const,
                        },
                      ]
                    : []),
                ]
              : []),
          ]
        : [];

  const highlight = (open.highlightNick || "").trim().toLowerCase();
  const highlightSteam = (open.steamId || "").trim();
  const highlightIsAngel = (() => {
    const s = (open.highlightNick || "")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, "");
    return s === "angel";
  })();
  const rowIsHighlight = (scoreboardNick: string, rowSteam?: string) => {
    const steam = String(rowSteam || "").trim();
    // Два angel ([BB] / 〔 A 〕) — подсветка только своего Steam.
    if (highlightSteam && steam) return steam === highlightSteam;
    const a = scoreboardNick.trim().toLowerCase();
    if (!highlight) return false;
    if (a === highlight) return true;
    if (!highlightIsAngel) return false;
    return a.replace(/[^\p{L}\p{N}]+/gu, "") === "angel";
  };

  const modal = (
    <div className="profile-match-modal" role="presentation">
      <button
        type="button"
        className="profile-match-modal-backdrop"
        aria-label="Закрыть"
        onClick={onClose}
      />
      <div
        className="profile-match-modal-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="profile-match-modal-title"
      >
        <header className="profile-match-modal-head">
          <div>
            <h2 id="profile-match-modal-title">{open.title}</h2>
            <p className="profile-match-modal-sub muted">{open.sub}</p>
          </div>
          <button
            type="button"
            className="profile-match-modal-close"
            aria-label="Закрыть"
            onClick={onClose}
          >
            ×
          </button>
        </header>

        {hasTabs ||
        (open.kind === "train" && Boolean(highlight)) ||
        open.kind === "cw" ? (
          <div className="profile-match-modal-tabs">
            {tabs.map((t) => (
              <button
                key={t.key}
                type="button"
                aria-pressed={tab === t.key}
                className={`profile-match-tab${
                  t.group === "opp" ? " profile-match-tab-opp" : ""
                }${tab === t.key ? " is-active" : ""}`}
                onClick={(e) => {
                  setTab(t.key);
                  // иначе :focus остаётся на прошлой кнопке и выглядит как «две активные»
                  (e.currentTarget as HTMLButtonElement).blur();
                }}
              >
                {t.label}
              </button>
            ))}
            {open.kind === "train" && highlight ? (
              <button
                type="button"
                aria-pressed={tab === "rpDetail"}
                className={`profile-match-tab profile-match-tab-rp${
                  tab === "rpDetail" ? " is-active" : ""
                }`}
                onClick={(e) => {
                  setTab("rpDetail");
                  (e.currentTarget as HTMLButtonElement).blur();
                }}
              >
                Детальный разбор
              </button>
            ) : null}
            {open.kind === "cw" ? (
              <button
                type="button"
                aria-pressed={tab === "analytics"}
                className={`profile-match-tab profile-match-tab-analytics${
                  tab === "analytics" ? " is-active" : ""
                }`}
                onClick={(e) => {
                  setTab("analytics");
                  (e.currentTarget as HTMLButtonElement).blur();
                }}
              >
                Аналитика
              </button>
            ) : null}
          </div>
        ) : null}

        <div className="profile-match-modal-body">
          {tab === "analytics" && open.kind === "cw" ? (
            analyticsLoading ? (
              <p className="muted">Собираю послематчевую аналитику…</p>
            ) : analyticsErr ? (
              <p className="muted">{analyticsErr}</p>
            ) : analytics ? (
              <div className="cw-analytics">
                <p className="cw-analytics-sum">
                  Сумма тикетов{" "}
                  <b>
                    {analytics.ticketSum.ours}:{analytics.ticketSum.theirs}
                  </b>{" "}
                  · {analytics.ticketSum.meeting}
                </p>
                {analytics.rounds.length ? (
                  <ul className="cw-analytics-rounds">
                    {analytics.rounds.map((r) => (
                      <li key={r.key} className={r.delta < 0 ? "is-bad" : r.delta > 0 ? "is-good" : ""}>
                        <b>{r.key.toUpperCase()}</b> {r.tickets}
                        {r.lenMin != null ? ` · ${Math.round(r.lenMin)} мин` : ""}
                        <span>{r.note}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
                <ul className="cw-analytics-bullets">
                  {analytics.bullets.map((b, i) => (
                    <li key={i} className={`is-${b.tone}`}>
                      {b.text}
                    </li>
                  ))}
                </ul>
                {analytics.worse.length ? (
                  <section className="cw-analytics-swings">
                    <h3>Хуже обычного</h3>
                    <ul>
                      {analytics.worse.map((s) => (
                        <li key={s.nick}>
                          <b>{s.nick}</b> {s.kills} кил (ср. {s.avgKills}) · Δ
                          {s.delta} · KD {s.kd}
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : null}
                {analytics.better.length ? (
                  <section className="cw-analytics-swings is-good">
                    <h3>Лучше обычного</h3>
                    <ul>
                      {analytics.better.map((s) => (
                        <li key={s.nick}>
                          <b>{s.nick}</b> {s.kills} кил (ср. {s.avgKills}) · Δ+
                          {s.delta} · KD {s.kd}
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : null}
                <p className="cw-analytics-flag muted">{analytics.flagNote}</p>
              </div>
            ) : (
              <p className="muted">Нет данных.</p>
            )
          ) : tab === "balance" ? (
            (() => {
              const bal = data?.balance;
              const a = bal?.teamA;
              const b = bal?.teamB;
              if (!a || !b) {
                return (
                  <p className="muted">
                    Баланс часов для этой катки ещё не собран.
                  </p>
                );
              }
              const aShort = abbreviateFaction(
                a.faction ||
                  (open.kind === "train" || open.kind === "public"
                    ? open.factionA
                    : "A")
              );
              const bShort = abbreviateFaction(
                b.faction ||
                  (open.kind === "train" || open.kind === "public"
                    ? open.factionB
                    : "B")
              );
              const maxTeam = Math.max(a.hoursSum || 0, b.hoursSum || 0, 1);
              const delta = Math.abs((a.hoursSum || 0) - (b.hoursSum || 0));
              const lead =
                (a.hoursSum || 0) === (b.hoursSum || 0)
                  ? "равны"
                  : (a.hoursSum || 0) > (b.hoursSum || 0)
                    ? aShort
                    : bShort;
              const squadList = (
                side: BalanceSide,
                sideClass: "is-a" | "is-b"
              ) => {
                const ordered = (side.squads || [])
                  .filter(
                    (s) => String(s.id) !== "0" && (s.players || 0) > 0
                  )
                  .slice()
                  .sort(
                    (x, y) => (y.hoursSum || 0) - (x.hoursSum || 0)
                  );
                const maxSq = Math.max(
                  ...ordered.map((s) => s.hoursSum || 0),
                  1
                );
                if (!ordered.length) {
                  return (
                    <p className="train-balance-empty">
                      Отряды по логу не размечены.
                    </p>
                  );
                }
                return (
                  <div className="train-balance-sq">
                    {ordered.map((s) => {
                      const pct = Math.round(
                        ((s.hoursSum || 0) / maxSq) * 100
                      );
                      const name =
                        String(s.id) === "0"
                          ? "Без отряда"
                          : s.name || `Отряд ${s.id}`;
                      const unknown = Math.max(
                        0,
                        (s.players || 0) - (s.hoursKnown || 0)
                      );
                      const viaServer = Number(s.hoursServer) || 0;
                      return (
                        <div
                          key={`${sideClass}-${s.id}-${name}`}
                          className="train-balance-sq-row"
                        >
                          <div className="train-balance-sq-name">{name}</div>
                          <div className="train-balance-sq-hrs">
                            {fmtSteamHours(s.hoursSum)}
                          </div>
                          <div className="train-balance-sq-meta">
                            {s.sl ? `SL ${s.sl} · ` : ""}
                            {s.players || 0} игр. · известно {s.hoursKnown || 0}
                            {viaServer ? ` · с серверов ${viaServer}` : ""}
                            {unknown ? ` · нет данных ${unknown}` : ""}
                          </div>
                          <div
                            className={`train-balance-sq-bar ${sideClass}`}
                          >
                            <span style={{ width: `${pct}%` }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              };
              const card = (
                side: BalanceSide,
                sideClass: "is-a" | "is-b",
                short: string
              ) => {
                const unknown = Math.max(
                  0,
                  (side.players || 0) - (side.hoursKnown || 0)
                );
                const viaServer = Number(side.hoursServer) || 0;
                const pct = Math.round(
                  ((side.hoursSum || 0) / maxTeam) * 100
                );
                return (
                  <div className={`train-balance-card ${sideClass}`}>
                    <p className="train-balance-faction">
                      {short} · {side.faction || "—"}
                    </p>
                    <p className="train-balance-sum">
                      {fmtSteamHours(side.hoursSum)}
                    </p>
                    <p className="train-balance-meta">
                      {side.players || 0} игроков · известно{" "}
                      {side.hoursKnown || 0}
                      {viaServer ? ` · с серверов ${viaServer}` : ""}
                      {unknown ? ` · нет данных ${unknown}` : ""}
                      {side.avgHours != null
                        ? ` · ср. ${fmtSteamHours(side.avgHours)}`
                        : ""}
                    </p>
                    <div className="train-balance-bar">
                      <span style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              };
              return (
                <div className="train-balance">
                  <p className="train-balance-head">
                    Баланс · часы Squad в Steam
                  </p>
                  <p className="train-balance-note">
                    {bal?.note ||
                      "Lifetime Squad hours (Steam). Приватный профиль → часы на наших серверах."}
                    {bal?.generatedAt ? ` · ${bal.generatedAt}` : ""}
                  </p>
                  <div className="train-balance-teams">
                    {card(a, "is-a", aShort)}
                    {card(b, "is-b", bShort)}
                  </div>
                  <p className="train-balance-delta">
                    Δ <b>{fmtSteamHours(delta)}</b> · перевес у{" "}
                    <b>{lead}</b>
                  </p>
                  <div className="train-balance-section">
                    <h3>По отрядам</h3>
                    <div className="train-balance-cols">
                      <div>
                        <p
                          className="train-balance-faction"
                          style={{ marginBottom: 8 }}
                        >
                          {aShort}
                        </p>
                        {squadList(a, "is-a")}
                      </div>
                      <div>
                        <p
                          className="train-balance-faction"
                          style={{ marginBottom: 8 }}
                        >
                          {bShort}
                        </p>
                        {squadList(b, "is-b")}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()
          ) : tab === "rpDetail" ? (
            rpLoading ? (
              <p className="muted">Загружаю детальный разбор…</p>
            ) : rpMatch ? (
              <RpHuntMatchBreakdown
                match={rpMatch}
                onClose={onClose}
                embedded
                hideRp
              />
            ) : (
              <p className="muted">
                По этой катке нет построчного разбора.
              </p>
            )
          ) : loading ? (
            <p className="muted">Загрузка…</p>
          ) : error ? (
            <p className="muted">{error}</p>
          ) : !sorted.length ? (
            <p className="muted">Нет строк для этой вкладки.</p>
          ) : (
            <>
              <div className="profile-match-summary">
                {open.kind === "train" || open.kind === "public" ? (
                  <>
                    <div>
                      <span className="muted">Дата</span>
                      <strong>
                        {open.kind === "public" && open.dateLabel
                          ? open.dateLabel
                          : open.title.split(" · ")[0]}
                      </strong>
                    </div>
                    <div>
                      <span className="muted">{abbreviateFaction(open.factionA)}</span>
                      <strong>{open.ticketsA ?? "—"}</strong>
                    </div>
                    <div>
                      <span className="muted">{abbreviateFaction(open.factionB)}</span>
                      <strong>{open.ticketsB ?? "—"}</strong>
                    </div>
                    <div>
                      <span className="muted">Победитель</span>
                      <strong>
                        {open.kind === "train" && open.winner
                          ? abbreviateFaction(open.winner)
                          : "—"}
                      </strong>
                    </div>
                    <div>
                      <span className="muted">Время</span>
                      <strong>
                        {open.kind === "public"
                          ? open.timeLabel || "—"
                          : open.kind === "train"
                            ? open.duration || "—"
                            : "—"}
                      </strong>
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <span className="muted">Счёт встречи</span>
                      <strong>{open.meeting || "—"}</strong>
                    </div>
                    <div>
                      <span className="muted">
                        {tab.startsWith("opp")
                          ? `Тикеты (${oppTag}:${ourTag})`
                          : "Тикеты"}
                      </span>
                      <strong>
                        {tab === "r1"
                          ? open.r1Tickets || "—"
                          : tab === "r2"
                            ? open.r2Tickets || "—"
                            : tab === "oppR1"
                              ? flipTickets(open.r1Tickets)
                              : tab === "oppR2"
                                ? flipTickets(open.r2Tickets)
                                : tab === "oppTotal"
                                  ? `${flipTickets(open.r1Tickets)} · ${flipTickets(open.r2Tickets)}`
                                  : `${open.r1Tickets || "—"} · ${open.r2Tickets || "—"}`}
                      </strong>
                    </div>
                  </>
                )}
              </div>

              <div className="profile-match-players-scroll">
                <table className="profile-match-players-table">
                  <thead>
                    <tr>
                      <th className="ctr">№</th>
                      <th
                        className={`sortable${sortKey === "nick" ? " is-sorted" : ""}`}
                        onClick={() => toggleSort("nick")}
                      >
                        Ник
                        <span className="sort-ind">{sortMark("nick")}</span>
                      </th>
                      {(
                        (
                          [
                            ["res", "Ресы"],
                            ["nok", "Ноки"],
                            ["kills", "Килы"],
                            ...(showVehicles
                              ? ([["vehicleKills", "Тех"]] as [SortKey, string][])
                              : []),
                            ["deaths", "Смерти"],
                            ["kd", "KD"],
                            ["dmg", "Боевой счёт"],
                          ] as [SortKey, string][]
                        ).filter(([key]) => !(hideWarScore && key === "dmg"))
                      ).map(([key, label]) => (
                        <th
                          key={key}
                          className={`ctr sortable${sortKey === key ? " is-sorted" : ""}`}
                          onClick={() => toggleSort(key)}
                        >
                          {label}
                          <span className="sort-ind">{sortMark(key)}</span>
                        </th>
                      ))}
                      {showPwrDelta ? (
                        <th
                          className={`ctr sortable${sortKey === "pwrDelta" ? " is-sorted" : ""}`}
                          onClick={() => toggleSort("pwrDelta")}
                          title="Изменение RP после этой катки"
                        >
                          Δ RP
                          <span className="sort-ind">{sortMark("pwrDelta")}</span>
                        </th>
                      ) : null}
                    </tr>
                  </thead>
                  <tbody>
                    {sorted.map((p, i) => {
                      const medals = medalCounts(p.nick);
                      const isMe = rowIsHighlight(p.nick, p.steamId);
                      const delta = pwrDeltas[p.nick.trim().toLowerCase()];
                      const deltaCls =
                        delta == null
                          ? "pwr-delta zero"
                          : delta > 0
                            ? "pwr-delta plus"
                            : delta < 0
                              ? "pwr-delta minus"
                              : "pwr-delta zero";
                      const deltaRounded =
                        delta == null ? null : Math.round(Number(delta) || 0);
                      const deltaText =
                        deltaRounded == null
                          ? "—"
                          : deltaRounded > 0
                            ? `+${deltaRounded}`
                            : String(deltaRounded);
                      const squadN =
                        open.kind === "public" ? 0 : Number(p.squad) || 0;
                      const squadTitle = squadN
                        ? `${abbreviateFaction(p.squadSide || p.team || "")} · отряд ${squadN}${p.squadName ? ` · ${p.squadName}` : ""} · открыл отряд`
                        : "";
                      return (
                        <tr
                          key={`${p.nick}-${i}`}
                          className={isMe ? "is-me" : undefined}
                        >
                          <td className="ctr">{i + 1}</td>
                          <td>
                            <div className="profile-match-nick-cell">
                              <Link
                                href={`/players/${encodeURIComponent(p.nick)}`}
                              >
                                {p.nick}
                              </Link>
                              {squadN > 0 ? (
                                <span
                                  className={`squad-mark squad-mark-${squadN}`}
                                  title={squadTitle}
                                >
                                  {squadN}
                                </span>
                              ) : null}
                              <span className="mvp-row">
                                {(
                                  Object.keys(medals) as (keyof MvpBlock)[]
                                ).map((kind) => {
                                  if (hideWarScore && kind === "damage") return null;
                                  const n = medals[kind];
                                  if (!n) return null;
                                  const label =
                                    n > 1
                                      ? `×${n} ${MVP_LABEL[kind]}`
                                      : MVP_LABEL[kind];
                                  return (
                                    <span
                                      key={kind}
                                      className={`mvp-badge ${MVP_CLASS[kind]}`}
                                      title={label}
                                    >
                                      {/* eslint-disable-next-line @next/next/no-img-element */}
                                      <img
                                        src={MVP_ICON[kind]}
                                        alt=""
                                        width={14}
                                        height={14}
                                      />
                                      <span>{label}</span>
                                    </span>
                                  );
                                })}
                              </span>
                            </div>
                          </td>
                          <td
                            className={`ctr${records.res > 0 && p.res === records.res ? " record" : ""}`}
                          >
                            {p.res}
                          </td>
                          <td
                            className={`ctr${records.nok > 0 && p.nok === records.nok ? " record" : ""}`}
                          >
                            {p.nok}
                          </td>
                          <td
                            className={`ctr${records.kills > 0 && p.kills === records.kills ? " record" : ""}`}
                          >
                            {p.kills}
                          </td>
                          {showVehicles ? (
                            <td
                              className={`ctr${records.vehicleKills > 0 && p.vehicleKills === records.vehicleKills ? " record" : ""}`}
                              title="Уничтоженная техника"
                            >
                              {p.vehicleKills}
                            </td>
                          ) : null}
                          <td
                            className={`ctr${records.deaths > 0 && p.deaths === records.deaths ? " record anti" : ""}`}
                          >
                            {p.deaths}
                          </td>
                          <td
                            className={`ctr${records.kd > 0 && p.kd === records.kd ? " record" : ""}`}
                          >
                            {p.kd}
                          </td>
                          {!hideWarScore ? (
                            <td
                              className={`ctr${records.dmg > 0 && p.dmg === records.dmg ? " record" : ""}`}
                            >
                              {p.dmg}
                            </td>
                          ) : null}
                          {showPwrDelta ? (
                            <td className={`ctr ${deltaCls}`}>{deltaText}</td>
                          ) : null}
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td />
                      <td>Всего</td>
                      <td className="ctr">{foot.res}</td>
                      <td className="ctr">{foot.nok}</td>
                      <td className="ctr">{foot.kills}</td>
                      {showVehicles ? (
                        <td className="ctr">{foot.vehicleKills}</td>
                      ) : null}
                      <td className="ctr">{foot.deaths}</td>
                      <td className="ctr">
                        {foot.deaths
                          ? Math.round((foot.kills / foot.deaths) * 100) / 100
                          : foot.kills}
                      </td>
                      {!hideWarScore ? (
                        <td className="ctr">{foot.dmg}</td>
                      ) : null}
                      {showPwrDelta ? <td className="ctr">—</td> : null}
                    </tr>
                  </tfoot>
                </table>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );

  return createPortal(modal, document.body);
}
