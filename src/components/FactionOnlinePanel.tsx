"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

type FactionMeta = {
  id: string;
  name: string;
  slug: string;
  logoUrl: string | null;
  color: string;
};

type OnlineRow = {
  userId: string;
  nick: string;
  factionId: string;
  factionName: string;
  factionSlug: string;
  factionLogoUrl: string | null;
  factionColor: string;
  hours: number;
  trHours: number;
  pubHours: number;
  days: number;
  avgPerDay: number;
};

type SortKey =
  | "nick"
  | "faction"
  | "hours"
  | "trHours"
  | "pubHours"
  | "days"
  | "avgPerDay";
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

export function FactionOnlinePanel({ slug }: { slug: string }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [rangeLabel, setRangeLabel] = useState("");
  const [factions, setFactions] = useState<FactionMeta[]>([]);
  const [rows, setRows] = useState<OnlineRow[]>([]);
  const [nickFilter, setNickFilter] = useState("");
  const [factionFilter, setFactionFilter] = useState("all");
  const [sort, setSort] = useState<{ key: SortKey; dir: SortDir }>({
    key: "hours",
    dir: "asc",
  });

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/factions/${encodeURIComponent(slug)}/online-14d`,
        { cache: "no-store" },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.error || `HTTP ${res.status}`);
      }
      setRangeLabel(String(json.rangeLabel || ""));
      setFactions(Array.isArray(json.factions) ? json.factions : []);
      setRows(Array.isArray(json.rows) ? json.rows : []);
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

  function toggleSort(key: SortKey) {
    setSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === "asc" ? "desc" : "asc" }
        : {
            key,
            dir: key === "nick" || key === "faction" ? "asc" : "asc",
          },
    );
  }

  const filtered = useMemo(() => {
    const q = nickFilter.trim().toLowerCase();
    let list = rows;
    if (factionFilter !== "all") {
      list = list.filter((r) => r.factionId === factionFilter);
    }
    if (q) {
      list = list.filter((r) => r.nick.toLowerCase().includes(q));
    }
    const dir = sort.dir === "asc" ? 1 : -1;
    const sorted = [...list].sort((a, b) => {
      switch (sort.key) {
        case "nick":
          return dir * cmpStr(a.nick, b.nick);
        case "faction":
          return (
            dir * cmpStr(a.factionName, b.factionName) ||
            cmpStr(a.nick, b.nick)
          );
        case "hours":
          return dir * (a.hours - b.hours) || cmpStr(a.nick, b.nick);
        case "trHours":
          return dir * (a.trHours - b.trHours) || cmpStr(a.nick, b.nick);
        case "pubHours":
          return dir * (a.pubHours - b.pubHours) || cmpStr(a.nick, b.nick);
        case "days":
          return dir * (a.days - b.days) || cmpStr(a.nick, b.nick);
        case "avgPerDay":
          return dir * (a.avgPerDay - b.avgPerDay) || cmpStr(a.nick, b.nick);
        default:
          return 0;
      }
    });
    return sorted;
  }, [rows, nickFilter, factionFilter, sort]);

  return (
    <div className="faction-online-panel">
      <div className="faction-online-head">
        <h3 className="xfer-title">✦ Онлайн · 14 дней</h3>
        <p className="muted faction-online-sub">
          {rangeLabel ? `${rangeLabel} · ` : ""}
          все фракции · TR1–TR5 + PB1/PUB · часы = онлайн, дни МСК ≥1 мин
        </p>
      </div>

      {loading ? <p className="muted">Загрузка…</p> : null}
      {error ? <p className="xfer-error">{error}</p> : null}

      {!loading && !error ? (
        <>
          <div className="faction-balances-filters">
            <div className="xfer-nick-filter">
              <label className="xfer-nick-filter-label" htmlFor="online-nick">
                Поиск
              </label>
              <input
                id="online-nick"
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
                htmlFor="online-faction"
              >
                Фракция
              </label>
              <select
                id="online-faction"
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

          <p className="muted faction-online-count">
            Показано: <strong>{filtered.length}</strong> / {rows.length}
          </p>

          <div className="xfer-table-wrap">
            <table className="xfer-table faction-online-table">
              <thead>
                <tr>
                  <th className="faction-online-num">#</th>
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
                    label="Часы/14д"
                    active={sort.key === "hours"}
                    dir={sort.dir}
                    onClick={() => toggleSort("hours")}
                  />
                  <SortTh
                    label="TR"
                    active={sort.key === "trHours"}
                    dir={sort.dir}
                    onClick={() => toggleSort("trHours")}
                  />
                  <SortTh
                    label="Паб/PB1"
                    active={sort.key === "pubHours"}
                    dir={sort.dir}
                    onClick={() => toggleSort("pubHours")}
                  />
                  <SortTh
                    label="Дни"
                    active={sort.key === "days"}
                    dir={sort.dir}
                    onClick={() => toggleSort("days")}
                  />
                  <SortTh
                    label="Ср.ч/день"
                    active={sort.key === "avgPerDay"}
                    dir={sort.dir}
                    onClick={() => toggleSort("avgPerDay")}
                  />
                </tr>
              </thead>
              <tbody>
                {filtered.map((r, i) => (
                  <tr key={r.userId}>
                    <td className="faction-online-num muted">{i + 1}</td>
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
                    <td>{fmtH(r.hours)}</td>
                    <td className="faction-online-tr">{fmtH(r.trHours)}</td>
                    <td>{fmtH(r.pubHours)}</td>
                    <td>{r.days}</td>
                    <td>{fmtH(r.avgPerDay)}</td>
                  </tr>
                ))}
                {!filtered.length ? (
                  <tr>
                    <td colSpan={8} className="muted">
                      Никого по фильтру.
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
