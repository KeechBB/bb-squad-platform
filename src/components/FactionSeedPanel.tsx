"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { BdAmount } from "@/components/BdMark";

type FactionMeta = {
  id: string;
  name: string;
  slug: string;
  logoUrl: string | null;
  color: string;
};

type SeedRow = {
  place: number;
  userId: string;
  nick: string;
  factionId: string;
  factionName: string;
  factionSlug: string;
  factionLogoUrl: string | null;
  factionColor: string;
  earnedBd: number;
  minutes: number;
  hours: number;
};

type SortKey = "place" | "nick" | "faction" | "earnedBd" | "hours";
type SortDir = "asc" | "desc";

function cmpStr(a: string, b: string) {
  return String(a || "").localeCompare(String(b || ""), "ru", {
    sensitivity: "base",
  });
}

function fmtH(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0.0";
  if (n < 10) return n.toFixed(1);
  return n.toFixed(0);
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

function FactionLogo({
  url,
  name,
  color,
  size = 18,
}: {
  url: string | null;
  name: string;
  color: string;
  size?: number;
}) {
  return (
    <span
      className="faction-balances-logo"
      style={{
        width: size,
        height: size,
        boxShadow: `0 0 0 2px ${color}55`,
      }}
      title={name}
    >
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt="" width={size} height={size} />
      ) : (
        <span
          className="faction-balances-logo-fallback"
          style={{ background: color }}
        />
      )}
    </span>
  );
}

export function FactionSeedPanel({ slug }: { slug: string }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [factions, setFactions] = useState<FactionMeta[]>([]);
  const [rows, setRows] = useState<SeedRow[]>([]);
  const [payBd, setPayBd] = useState(400);
  const [intervalMin, setIntervalMin] = useState(10);
  const [valueRatio, setValueRatio] = useState(0.5);
  const [seedLive, setSeedLive] = useState<string[]>([]);
  const [updatedAt, setUpdatedAt] = useState("");
  const [nickFilter, setNickFilter] = useState("");
  const [factionFilter, setFactionFilter] = useState("all");
  const [sort, setSort] = useState<{ key: SortKey; dir: SortDir }>({
    key: "earnedBd",
    dir: "desc",
  });

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/factions/${encodeURIComponent(slug)}/seed-rating`,
        { cache: "no-store" },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.error || `HTTP ${res.status}`);
      }
      setFactions(Array.isArray(json.factions) ? json.factions : []);
      setRows(Array.isArray(json.rows) ? json.rows : []);
      setPayBd(Number(json.payBd) || 400);
      setIntervalMin(Number(json.intervalMin) || 10);
      setValueRatio(Number(json.valueRatio) || 0.5);
      setSeedLive(Array.isArray(json.seedLive) ? json.seedLive : []);
      setUpdatedAt(String(json.updatedAt || ""));
    } catch (e) {
      setError(e instanceof Error ? e.message : "ошибка загрузки");
      setRows([]);
      setFactions([]);
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    void load();
  }, [load]);

  // Рейтинг обновляется с выплатами (~каждую минуту на сервере).
  useEffect(() => {
    const t = window.setInterval(() => {
      void load();
    }, 30_000);
    return () => window.clearInterval(t);
  }, [load]);

  function toggleSort(key: SortKey) {
    setSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === "asc" ? "desc" : "asc" }
        : {
            key,
            dir: key === "nick" || key === "faction" ? "asc" : "desc",
          },
    );
  }

  const factionRows = useMemo(() => {
    if (factionFilter === "all") return rows;
    return rows.filter((r) => r.factionId === factionFilter);
  }, [rows, factionFilter]);

  const factionSummary = useMemo(() => {
    const n = factionRows.length;
    const fac =
      factionFilter === "all"
        ? null
        : factions.find((f) => f.id === factionFilter) || null;
    const label = fac?.name || "Все фракции";
    const color = fac?.color || "#a78bfa";
    if (!n) {
      return {
        label,
        color,
        members: 0,
        sumEarned: 0,
        sumHours: 0,
      };
    }
    const sumEarned = factionRows.reduce((s, r) => s + r.earnedBd, 0);
    const sumHours = factionRows.reduce((s, r) => s + r.hours, 0);
    return {
      label,
      color,
      members: n,
      sumEarned,
      sumHours,
    };
  }, [factionRows, factionFilter, factions]);

  const filtered = useMemo(() => {
    const q = nickFilter.trim().toLowerCase();
    let list = factionRows;
    if (q) {
      list = list.filter((r) => r.nick.toLowerCase().includes(q));
    }
    const dir = sort.dir === "asc" ? 1 : -1;
    return [...list].sort((a, b) => {
      switch (sort.key) {
        case "place":
          return dir * (a.place - b.place) || cmpStr(a.nick, b.nick);
        case "nick":
          return dir * cmpStr(a.nick, b.nick);
        case "faction":
          return (
            dir * cmpStr(a.factionName, b.factionName) ||
            cmpStr(a.nick, b.nick)
          );
        case "earnedBd":
          return dir * (a.earnedBd - b.earnedBd) || cmpStr(a.nick, b.nick);
        case "hours":
          return dir * (a.hours - b.hours) || cmpStr(a.nick, b.nick);
        default:
          return 0;
      }
    });
  }, [factionRows, nickFilter, sort]);

  const liveLabel =
    seedLive.length > 0
      ? `Сейчас Seed: ${seedLive.join(", ")}`
      : "Сейчас Seed ни на одном паблике";

  const updatedLabel = updatedAt
    ? new Date(updatedAt).toLocaleTimeString("ru-RU", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      })
    : "";

  return (
    <div className="faction-online-panel">
      <div className="faction-online-head">
        <h3 className="xfer-title">✦ SEED рейтинг</h3>
        <p className="muted faction-online-sub">
          +{payBd.toLocaleString("ru-RU")} B$ каждые {intervalMin} мин на Seed
          (PB1/PB2) · в стоимость игрока идёт{" "}
          {Math.round(valueRatio * 100)}% заработка · место по деньгам ·{" "}
          {liveLabel}
          {updatedLabel ? ` · обновлено ${updatedLabel}` : ""}
        </p>
      </div>

      {loading && !rows.length ? <p className="muted">Загрузка…</p> : null}
      {error ? <p className="xfer-error">{error}</p> : null}

      {!error && (rows.length > 0 || !loading) ? (
        <>
          <div className="faction-balances-filters">
            <div className="xfer-nick-filter">
              <label className="xfer-nick-filter-label" htmlFor="seed-nick">
                Поиск
              </label>
              <input
                id="seed-nick"
                className="xfer-nick-filter-input"
                type="search"
                value={nickFilter}
                onChange={(e) => setNickFilter(e.target.value)}
                placeholder="Ник…"
                autoComplete="off"
                spellCheck={false}
              />
            </div>
            <div className="xfer-nick-filter">
              <label
                className="xfer-nick-filter-label"
                htmlFor="seed-faction"
              >
                Фракция
              </label>
              <select
                id="seed-faction"
                className="xfer-nick-filter-input faction-balances-faction-select"
                value={factionFilter}
                onChange={(e) => setFactionFilter(e.target.value)}
              >
                <option value="all">Все фракции</option>
                {factions.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>
            <button type="button" className="btn" onClick={() => void load()}>
              Обновить
            </button>
          </div>

          <div className="faction-online-chips-row">
            <div
              className="faction-balances-faction-chips"
              role="group"
              aria-label="Быстрый фильтр фракции"
            >
              <button
                type="button"
                className={`faction-balances-chip${
                  factionFilter === "all" ? " is-on" : ""
                }`}
                onClick={() => setFactionFilter("all")}
              >
                Все
              </button>
              {factions.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className={`faction-balances-chip${
                    factionFilter === f.id ? " is-on" : ""
                  }`}
                  style={{ ["--fb-accent" as string]: f.color }}
                  onClick={() => setFactionFilter(f.id)}
                >
                  <FactionLogo
                    url={f.logoUrl}
                    name={f.name}
                    color={f.color}
                    size={18}
                  />
                  {f.name}
                </button>
              ))}
            </div>

            <aside
              className="faction-online-summary"
              style={{ ["--fb-accent" as string]: factionSummary.color }}
              aria-live="polite"
            >
              <div className="faction-online-summary-title">
                <strong style={{ color: factionSummary.color }}>
                  {factionSummary.label}
                </strong>
                <span className="muted">
                  {factionSummary.members} сидеров
                </span>
              </div>
              <div className="faction-online-summary-grid">
                <div className="faction-online-summary-item">
                  <span className="muted">Сумма SEED</span>
                  <strong>
                    <BdAmount n={factionSummary.sumEarned} />
                  </strong>
                </div>
                <div className="faction-online-summary-item">
                  <span className="muted">Часы SEED</span>
                  <strong>{fmtH(factionSummary.sumHours)} ч</strong>
                </div>
              </div>
            </aside>
          </div>

          <p className="muted faction-online-count">
            Показано: <strong>{filtered.length}</strong> / {rows.length}
          </p>

          <div className="xfer-table-wrap">
            <table className="xfer-table faction-online-table">
              <thead>
                <tr>
                  <SortTh
                    label="Место"
                    active={sort.key === "place"}
                    dir={sort.dir}
                    onClick={() => toggleSort("place")}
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
                    label="B$ с SEED"
                    active={sort.key === "earnedBd"}
                    dir={sort.dir}
                    onClick={() => toggleSort("earnedBd")}
                  />
                  <SortTh
                    label="Часы SEED"
                    active={sort.key === "hours"}
                    dir={sort.dir}
                    onClick={() => toggleSort("hours")}
                  />
                </tr>
              </thead>
              <tbody>
                {filtered.map((r) => (
                  <tr key={r.userId}>
                    <td className="faction-online-num">
                      <strong>{r.place}</strong>
                    </td>
                    <td>
                      <strong>{r.nick}</strong>
                    </td>
                    <td>
                      <span className="faction-balances-player-fac">
                        <FactionLogo
                          url={r.factionLogoUrl}
                          name={r.factionName}
                          color={r.factionColor}
                          size={18}
                        />
                        <span style={{ color: r.factionColor }}>
                          {r.factionName}
                        </span>
                      </span>
                    </td>
                    <td>
                      <BdAmount n={r.earnedBd} />
                    </td>
                    <td>{fmtH(r.hours)}</td>
                  </tr>
                ))}
                {!filtered.length ? (
                  <tr>
                    <td colSpan={5} className="muted">
                      Пока никто не заработал на SEED.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </div>
  );
}
