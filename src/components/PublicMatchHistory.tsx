"use client";

import { useEffect, useRef, useState } from "react";
import type { TrainMatchHistoryRow } from "@/lib/homeTrainPwr";
import type { RpPlayer, RpPlayerMatch } from "@/lib/trainRp";
import { abbreviateFaction } from "@/lib/factionAbbrev";
import { shortMapName } from "@/lib/shortMapName";
import { RpHuntMatchBreakdown } from "@/components/RpHuntMatchBreakdown";
import { ListPager } from "@/components/ListPager";
import { useFitPageSize } from "@/hooks/useFitPageSize";
import { useProfileHistoryPage } from "@/hooks/useProfileHistoryPage";
import { publicServerChipClass } from "@/lib/squadServers";

type Props = {
  matchHistory?: TrainMatchHistoryRow[];
  historyTotal?: number;
  highlightNick?: string;
  steamId?: string | null;
  hideTitle?: boolean;
};

export function PublicMatchHistory({
  matchHistory = [],
  historyTotal,
  highlightNick,
  steamId,
  hideTitle = false,
}: Props) {
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [playerCache, setPlayerCache] = useState<RpPlayer | null>(null);
  const [openMatch, setOpenMatch] = useState<RpPlayerMatch | null>(null);
  const [page, setPage] = useState(1);
  const tableWrapRef = useRef<HTMLDivElement | null>(null);
  const pageSize = useFitPageSize(tableWrapRef);
  const remote = useProfileHistoryPage<TrainMatchHistoryRow>(
    highlightNick,
    "public",
    page,
    pageSize,
    { rows: matchHistory, total: historyTotal },
    steamId
  );
  const sliced = {
    page,
    pageCount: remote.pageCount,
    total: remote.total,
    rows: remote.rows,
  };

  useEffect(() => {
    setPage(1);
  }, [highlightNick, matchHistory.length]);

  async function openRow(matchId: string) {
    const nick = (highlightNick || "").trim();
    if (!nick || !matchId) return;
    setError(null);
    setLoadingId(matchId);
    try {
      let player = playerCache;
      if (!player) {
        const q = new URLSearchParams({ nick });
        if (steamId) q.set("steamId", steamId);
        const r = await fetch(`/api/public/rp-player?${q}`, {
          cache: "no-store",
        });
        if (!r.ok) {
          throw new Error(
            (await r.json().catch(() => ({}))).error || r.statusText
          );
        }
        const j = (await r.json()) as { player: RpPlayer | null };
        if (!j.player) {
          throw new Error(
            "Не удалось загрузить детальный RP (ledger). История на месте — открой катку позже."
          );
        }
        player = j.player;
        setPlayerCache(player);
      }
      const hit = (player.matches || []).find((m) => m.id === matchId);
      if (!hit || !Array.isArray(hit.kills)) {
        throw new Error("Нет детального разбора по этой катке");
      }
      setOpenMatch(hit);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка загрузки");
    } finally {
      setLoadingId(null);
    }
  }

  return (
    <section className="card profile-hist-card profile-train-hist-card profile-public-hist-card profile-hist-paged">
      {hideTitle ? null : (
        <h2 className="profile-hist-title">История матчей паблика</h2>
      )}
      {error ? (
        <p className="muted" style={{ margin: "6px 0 0", color: "#f87171" }}>
          {error}
        </p>
      ) : null}
      <div
        ref={tableWrapRef}
        className="admin-table-wrap profile-hist-table-wrap"
      >
      {remote.failed && matchHistory.length === 0 ? (
        <p className="muted" style={{ margin: "8px 0 0" }}>
          История паблика временно недоступна.
        </p>
      ) : pageSize > 0 && sliced.total === 0 && !remote.loading ? (
        <p className="muted" style={{ margin: "8px 0 0" }}>
          Пока нет каток паблика (PB1/PB2) с этим ником в рейтинге — история
          появится после матчей с give-up киллами.
        </p>
      ) : (
          <table className="admin-table training-sessions-table training-match-hist-table">
            <thead>
              <tr>
                <th>Дата</th>
                <th>Карта</th>
                <th>Сервер</th>
                <th>Счёт</th>
                <th className="num">Δ RP</th>
                <th>Результат</th>
                <th className="num">RP</th>
              </tr>
            </thead>
            <tbody>
              {remote.loading && sliced.rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="muted">
                    Загрузка истории паблика…
                  </td>
                </tr>
              ) : null}
              {sliced.rows.map((m) => {
                const delta = m.rpDelta;
                const deltaCls =
                  delta == null
                    ? "pwr-delta zero"
                    : delta > 0
                      ? "pwr-delta plus"
                      : delta < 0
                        ? "pwr-delta minus"
                        : "pwr-delta zero";
                const deltaText =
                  delta == null
                    ? "—"
                    : delta > 0
                      ? `+${delta}`
                      : String(delta);
                const hasScore = m.ticketsA != null && m.ticketsB != null;
                const abbrA = abbreviateFaction(m.factionA || "");
                const abbrB = abbreviateFaction(m.factionB || "");
                const shortA =
                  abbrA && abbrA !== "—" && abbrA.length <= 4 ? abbrA : "";
                const shortB =
                  abbrB && abbrB !== "—" && abbrB.length <= 4 ? abbrB : "";
                const scoreTitle = hasScore
                  ? `${m.factionA || "—"} ${m.ticketsA} : ${m.ticketsB} ${m.factionB || "—"}`
                  : "—";
                const resultCls =
                  m.won === true
                    ? "kv-pill win"
                    : m.won === false
                      ? "kv-pill lose"
                      : "kv-pill";
                const resultText =
                  m.won === true
                    ? "Победа"
                    : m.won === false
                      ? "Поражение"
                      : "—";
                const rpAfter = m.rpAfter;
                const busy = loadingId === m.matchId;
                return (
                  <tr
                    key={m.matchId}
                    className="profile-hist-row-click"
                    tabIndex={0}
                    onClick={() => openRow(m.matchId)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        openRow(m.matchId);
                      }
                    }}
                  >
                    <td>{m.dateLabel}</td>
                    <td title={m.map}>
                      <span className="training-match-map">{shortMapName(m.map)}</span>
                    </td>
                    <td>
                      <span className={publicServerChipClass(m.server || "PB1")}>
                        {m.server || "PB1"}
                      </span>
                    </td>
                    <td className="training-match-score" title={scoreTitle}>
                      {hasScore ? (
                        <span className="training-match-score-inner">
                          {shortA ? (
                            <span className="training-match-score-f">{shortA}</span>
                          ) : null}
                          <span className="training-match-score-n">
                            {m.ticketsA}&nbsp;:&nbsp;{m.ticketsB}
                          </span>
                          {shortB ? (
                            <span className="training-match-score-f">{shortB}</span>
                          ) : null}
                        </span>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className={`num ${deltaCls}`}>
                      {busy ? "…" : deltaText}
                    </td>
                    <td>
                      <span className={resultCls}>{resultText}</span>
                    </td>
                    <td
                      className="num"
                      title={
                        rpAfter != null
                          ? `${m.rankLabel} · ${rpAfter}`
                          : "RP ещё не считался"
                      }
                    >
                      {rpAfter != null ? (
                        <span className="profile-hist-pwr">
                          <span
                            className={`home-pwr-badge rank-${m.rankKey}`}
                          >
                            {m.rankLabel}
                          </span>
                          <span className="profile-hist-pwr-n">{rpAfter}</span>
                        </span>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
      )}
      </div>
      <div className="profile-hist-pager-slot">
        <ListPager
          page={sliced.page}
          pageCount={sliced.pageCount}
          total={sliced.total}
          pageSize={pageSize || 1}
          onChange={setPage}
          maxButtons={10}
          label="Страницы истории паблика"
          className="profile-hist-pager"
        />
      </div>
      {openMatch ? (
        <RpHuntMatchBreakdown
          match={openMatch}
          onClose={() => setOpenMatch(null)}
        />
      ) : null}
    </section>
  );
}
