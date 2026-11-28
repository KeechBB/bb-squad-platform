"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { BdAmount } from "@/components/BdMark";
import {
  forecastValueAtSeasonEnd,
  formatYmdRu,
  getCurrentSeason,
  listForecastSeasons,
  remainingDaysToYmd,
  tierLabelForValue,
  type SeasonDef,
} from "@/lib/factionSeasons";

const PAGE_SIZE = 50;

type ValueRow = {
  order: number;
  userId: string;
  nick: string;
  joinedAt: string;
  playerValue: number;
  base: number;
  grindBroughtBd: number;
  avgPerDay: number;
  daysInFaction: number;
  hasContract: boolean;
  inReserve?: boolean;
  onAuction?: boolean;
  onTransfer?: boolean;
  onMarket?: boolean;
  salaryPct: number;
  factionId?: string;
  factionName?: string;
  factionSlug?: string;
  factionColor?: string;
};

type FactionOpt = {
  id: string;
  name: string;
  slug: string;
  color: string;
};

type DayRow = { day: string; amount: number };

type DetailPayload = {
  userId: string;
  nick: string;
  base: number;
  grindBroughtBd: number;
  playerValue: number;
  factionName?: string;
  factionColor?: string;
  days: DayRow[];
};

type SortKey =
  | "order"
  | "nick"
  | "joined"
  | "value"
  | "forecast"
  | "avg"
  | "contract"
  | "reserve"
  | "salary"
  | "faction";
type SortDir = "asc" | "desc";

function fmtJoined(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

function fmtDay(ymd: string) {
  const [y, m, d] = ymd.split("-");
  if (!y || !m || !d) return ymd;
  return `${d}.${m}.${y}`;
}

function cmpStr(a: string, b: string) {
  return String(a || "").localeCompare(String(b || ""), "ru", {
    sensitivity: "base",
  });
}

function SortTh({
  label,
  active,
  dir,
  onClick,
}: {
  label: string;
  active: boolean;
  dir: SortDir;
  onClick: () => void;
}) {
  return (
    <th aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : "none"}>
      <button
        type="button"
        className={`xfer-sort${active ? " is-on" : ""}`}
        onClick={onClick}
      >
        {label}
        {active ? (dir === "asc" ? " ↑" : " ↓") : ""}
      </button>
    </th>
  );
}

export function FactionPlayerValuesPanel({ slug }: { slug: string }) {
  const [rows, setRows] = useState<ValueRow[]>([]);
  const [factions, setFactions] = useState<FactionOpt[]>([]);
  const [base, setBase] = useState(20_000);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(true);
  const [detail, setDetail] = useState<DetailPayload | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [nickFilter, setNickFilter] = useState("");
  const [factionFilter, setFactionFilter] = useState("");
  const forecastSeasons = useMemo(() => listForecastSeasons(), []);
  const [forecastSeasonId, setForecastSeasonId] = useState(() => {
    const cur = getCurrentSeason();
    const list = listForecastSeasons();
    return cur?.id || list[0]?.id || "S1";
  });
  const [page, setPage] = useState(0);
  const [sort, setSort] = useState<{ key: SortKey; dir: SortDir }>({
    key: "value",
    dir: "desc",
  });

  const forecastSeason: SeasonDef | null = useMemo(
    () => forecastSeasons.find((s) => s.id === forecastSeasonId) || null,
    [forecastSeasons, forecastSeasonId],
  );
  const forecastDaysLeft = forecastSeason
    ? remainingDaysToYmd(forecastSeason.endsOn)
    : 0;

  const load = useCallback(async () => {
    setLoading(true);
    setErr("");
    try {
      const res = await fetch(
        `/api/factions/${encodeURIComponent(slug)}/player-values?all=1`,
        { cache: "no-store" },
      );
      const json = (await res.json()) as {
        error?: string;
        base?: number;
        rows?: ValueRow[];
        factions?: FactionOpt[];
      };
      if (!res.ok) {
        setErr(json.error || "Не удалось загрузить");
        setRows([]);
        setFactions([]);
        return;
      }
      setBase(json.base ?? 20_000);
      setRows(json.rows || []);
      setFactions(json.factions || []);
    } catch {
      setErr("Сеть недоступна");
      setRows([]);
      setFactions([]);
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setPage(0);
  }, [nickFilter, factionFilter, sort, forecastSeasonId]);

  const nickKey = nickFilter.trim().toLowerCase();

  const sorted = useMemo(() => {
    let filtered = [...rows];
    if (factionFilter) {
      filtered = filtered.filter((r) => r.factionId === factionFilter);
    }
    if (nickKey) {
      filtered = filtered.filter((r) => r.nick.toLowerCase().includes(nickKey));
    }
    const endsOn = forecastSeason?.endsOn || "";
    const withForecast = filtered.map((r) => ({
      ...r,
      forecastValue: endsOn
        ? forecastValueAtSeasonEnd({
            playerValue: r.playerValue,
            avgPerDay: r.avgPerDay,
            seasonEndsOn: endsOn,
          })
        : r.playerValue,
    }));
    const dir = sort.dir === "asc" ? 1 : -1;
    withForecast.sort((a, b) => {
      let c = 0;
      if (sort.key === "nick") c = cmpStr(a.nick, b.nick);
      else if (sort.key === "faction")
        c = cmpStr(a.factionName || "", b.factionName || "");
      else if (sort.key === "joined")
        c = new Date(a.joinedAt).getTime() - new Date(b.joinedAt).getTime();
      else if (sort.key === "value") c = a.playerValue - b.playerValue;
      else if (sort.key === "forecast") c = a.forecastValue - b.forecastValue;
      else if (sort.key === "avg") c = a.avgPerDay - b.avgPerDay;
      else if (sort.key === "contract")
        c = Number(a.hasContract) - Number(b.hasContract);
      else if (sort.key === "reserve")
        c = Number(Boolean(a.inReserve)) - Number(Boolean(b.inReserve));
      else if (sort.key === "salary") c = a.salaryPct - b.salaryPct;
      else c = a.order - b.order;
      return c * dir || cmpStr(a.nick, b.nick) || cmpStr(a.userId, b.userId);
    });
    return withForecast;
  }, [rows, nickKey, factionFilter, sort, forecastSeason]);

  const pageCount = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const pageSafe = Math.min(page, pageCount - 1);
  const pageRows = sorted.slice(
    pageSafe * PAGE_SIZE,
    pageSafe * PAGE_SIZE + PAGE_SIZE,
  );

  function toggleSort(key: SortKey) {
    setSort((prev) => {
      if (prev.key === key) {
        return { key, dir: prev.dir === "asc" ? "desc" : "asc" };
      }
      const descDefault =
        key === "value" ||
        key === "forecast" ||
        key === "avg" ||
        key === "salary" ||
        key === "order";
      return { key, dir: descDefault ? "desc" : "asc" };
    });
  }

  async function openDetail(userId: string) {
    setDetailLoading(true);
    setErr("");
    try {
      const res = await fetch(
        `/api/factions/${encodeURIComponent(slug)}/player-values?all=1&userId=${encodeURIComponent(userId)}`,
        { cache: "no-store" },
      );
      const json = (await res.json()) as DetailPayload & { error?: string };
      if (!res.ok) {
        setErr(json.error || "Не удалось загрузить детали");
        return;
      }
      setDetail(json);
    } catch {
      setErr("Сеть недоступна");
    } finally {
      setDetailLoading(false);
    }
  }

  if (loading && !rows.length) {
    return <p className="muted">Загрузка стоимости игроков…</p>;
  }

  return (
    <div className="faction-values">
      <div className="faction-values-head">
        <h3 className="xfer-title">Стоимость игроков</h3>
        <p className="muted xfer-sub">
          Все фракции · формула: <strong>{base.toLocaleString("ru-RU")}</strong> +
          весь гринд игрока (карьера; казна фракции при переходе не едет с ним).
          Ср./день и прогноз — по дням с первого гринда, не с вступления в
          текущую фракцию. Кликни строку — заработок по дням. На аукционе /
          трансфере — строка голубым.
        </p>
      </div>
      {err ? <p className="xfer-err">{err}</p> : null}

      <div className="faction-values-filters">
        <div className="xfer-nick-filter">
          <label className="xfer-nick-filter-label" htmlFor="faction-values-nick">
            Ник
          </label>
          <input
            id="faction-values-nick"
            className="xfer-nick-filter-input"
            type="search"
            value={nickFilter}
            onChange={(e) => setNickFilter(e.target.value)}
            placeholder="Например Varyag…"
            autoComplete="off"
            spellCheck={false}
          />
        </div>
        <div className="xfer-nick-filter">
          <label
            className="xfer-nick-filter-label"
            htmlFor="faction-values-faction"
          >
            Фракция
          </label>
          <select
            id="faction-values-faction"
            className="xfer-nick-filter-input faction-values-faction-select"
            value={factionFilter}
            onChange={(e) => setFactionFilter(e.target.value)}
          >
            <option value="">Все фракции</option>
            {factions.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </div>
        <div className="xfer-nick-filter">
          <label
            className="xfer-nick-filter-label"
            htmlFor="faction-values-season"
          >
            Прогноз к концу
          </label>
          <select
            id="faction-values-season"
            className="xfer-nick-filter-input faction-values-season-select"
            value={forecastSeasonId}
            onChange={(e) => setForecastSeasonId(e.target.value)}
          >
            {forecastSeasons.map((s) => (
              <option key={s.id} value={s.id}>
                {s.titleRu} · {formatYmdRu(s.endsOn)}
              </option>
            ))}
          </select>
        </div>
        {nickFilter || factionFilter ? (
          <button
            type="button"
            className="xfer-nick-filter-clear"
            onClick={() => {
              setNickFilter("");
              setFactionFilter("");
            }}
          >
            Сброс
          </button>
        ) : null}
        <span className="muted faction-values-count">
          {sorted.length.toLocaleString("ru-RU")} игр.
        </span>
      </div>

      <div className="xfer-table-wrap">
        <table className="xfer-table faction-values-table">
          <thead>
            <tr>
              <SortTh
                label="#"
                active={sort.key === "order"}
                dir={sort.dir}
                onClick={() => toggleSort("order")}
              />
              <SortTh
                label="Ник"
                active={sort.key === "nick"}
                dir={sort.dir}
                onClick={() => toggleSort("nick")}
              />
              <SortTh
                label="Фракция"
                active={sort.key === "faction"}
                dir={sort.dir}
                onClick={() => toggleSort("faction")}
              />
              <SortTh
                label="Вступил"
                active={sort.key === "joined"}
                dir={sort.dir}
                onClick={() => toggleSort("joined")}
              />
              <SortTh
                label="Стоимость"
                active={sort.key === "value"}
                dir={sort.dir}
                onClick={() => toggleSort("value")}
              />
              <SortTh
                label={
                  forecastSeason
                    ? `Прогноз · ${forecastSeason.titleRu}`
                    : "Прогноз"
                }
                active={sort.key === "forecast"}
                dir={sort.dir}
                onClick={() => toggleSort("forecast")}
              />
              <SortTh
                label="Ср. / день"
                active={sort.key === "avg"}
                dir={sort.dir}
                onClick={() => toggleSort("avg")}
              />
              <SortTh
                label="Контракт"
                active={sort.key === "contract"}
                dir={sort.dir}
                onClick={() => toggleSort("contract")}
              />
              <SortTh
                label="Резерв"
                active={sort.key === "reserve"}
                dir={sort.dir}
                onClick={() => toggleSort("reserve")}
              />
              <SortTh
                label="ЗП %"
                active={sort.key === "salary"}
                dir={sort.dir}
                onClick={() => toggleSort("salary")}
              />
            </tr>
          </thead>
          <tbody>
            {pageRows.map((r, i) => {
              const forecastTier = tierLabelForValue(r.forecastValue);
              return (
              <tr
                key={`${r.factionId || "f"}-${r.userId}`}
                className={`xfer-row-click${r.onMarket ? " is-market" : ""}`}
                title={
                  r.onAuction
                    ? "На аукционе"
                    : r.onTransfer
                      ? "На трансфере"
                      : undefined
                }
                onClick={() => void openDetail(r.userId)}
              >
                <td className="faction-mgmt-roster-num">
                  {pageSafe * PAGE_SIZE + i + 1}
                </td>
                <td>
                  <strong className="xfer-nick">{r.nick}</strong>
                  {r.onAuction ? (
                    <span className="xfer-pill is-market-mark"> аукцион</span>
                  ) : null}
                  {r.onTransfer ? (
                    <span className="xfer-pill is-market-mark"> трансфер</span>
                  ) : null}
                </td>
                <td>
                  <strong style={{ color: r.factionColor || undefined }}>
                    {r.factionName || "—"}
                  </strong>
                </td>
                <td className="muted">{fmtJoined(r.joinedAt)}</td>
                <td>
                  <BdAmount n={r.playerValue} />
                </td>
                <td
                  className="faction-values-forecast"
                  title={
                    forecastSeason
                      ? `Сейчас ${r.playerValue.toLocaleString("ru-RU")} + ${r.avgPerDay.toLocaleString("ru-RU")}/день × ${forecastDaysLeft} дн. до ${formatYmdRu(forecastSeason.endsOn)}`
                      : undefined
                  }
                >
                  <BdAmount n={r.forecastValue} />
                  {forecastTier ? (
                    <span className="muted faction-values-forecast-tier">
                      {" "}
                      {forecastTier}
                    </span>
                  ) : null}
                </td>
                <td className="is-plus">
                  <BdAmount n={r.avgPerDay} />
                </td>
                <td>
                  {r.hasContract ? (
                    <span className="xfer-pill is-buy">да</span>
                  ) : (
                    <span className="muted">нет</span>
                  )}
                </td>
                <td>
                  {r.inReserve ? (
                    <span className="xfer-pill is-buy">да</span>
                  ) : (
                    <span className="muted">нет</span>
                  )}
                </td>
                <td>
                  {r.salaryPct > 0 ? (
                    <strong>{r.salaryPct}%</strong>
                  ) : (
                    <span className="muted">—</span>
                  )}
                </td>
              </tr>
              );
            })}
            {!pageRows.length ? (
              <tr>
                <td colSpan={10} className="muted">
                  {nickKey || factionFilter
                    ? "Нет игроков по фильтру."
                    : "Состав пуст."}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      {sorted.length > PAGE_SIZE ? (
        <div className="faction-values-pager">
          <button
            type="button"
            className="btn"
            disabled={pageSafe <= 0}
            onClick={() => setPage((p) => Math.max(0, p - 1))}
          >
            ← Назад
          </button>
          <span className="muted">
            {pageSafe * PAGE_SIZE + 1}–
            {Math.min(sorted.length, pageSafe * PAGE_SIZE + PAGE_SIZE)} /{" "}
            {sorted.length} · стр. {pageSafe + 1}/{pageCount}
          </span>
          <button
            type="button"
            className="btn"
            disabled={pageSafe >= pageCount - 1}
            onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}
          >
            Вперёд →
          </button>
        </div>
      ) : null}

      {detailLoading ? <p className="muted">Загрузка дней…</p> : null}

      {detail ? (
        <div
          className="profile-match-modal"
          role="presentation"
          onClick={() => setDetail(null)}
        >
          <div className="profile-match-modal-backdrop" />
          <div
            className="profile-match-modal-panel faction-values-detail"
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
          >
            <header className="profile-match-modal-head">
              <div>
                <h3>
                  <span className="xfer-nick">{detail.nick}</span>
                  {detail.factionName ? (
                    <>
                      {" · "}
                      <span style={{ color: detail.factionColor || undefined }}>
                        {detail.factionName}
                      </span>
                    </>
                  ) : null}
                </h3>
                <p className="profile-match-modal-sub muted">
                  Стоимость <BdAmount n={detail.playerValue} />
                  {" · "}
                  база {detail.base.toLocaleString("ru-RU")} + гринд{" "}
                  <BdAmount n={detail.grindBroughtBd} />
                </p>
              </div>
              <button
                type="button"
                className="profile-match-modal-close"
                onClick={() => setDetail(null)}
              >
                ×
              </button>
            </header>
            <div className="profile-match-modal-body">
              <div className="xfer-table-wrap">
                <table className="xfer-table">
                  <thead>
                    <tr>
                      <th>День (МСК)</th>
                      <th>Заработок</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.days.map((d) => (
                      <tr key={d.day}>
                        <td>{fmtDay(d.day)}</td>
                        <td className="is-plus">
                          <BdAmount n={d.amount} />
                        </td>
                      </tr>
                    ))}
                    {!detail.days.length ? (
                      <tr>
                        <td colSpan={2} className="muted">
                          Пока нет гринда по дням.
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
