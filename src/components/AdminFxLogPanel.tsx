"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

type Entry = {
  id: string;
  at: string;
  nick: string;
  steamId: string;
  direction: "bbc_to_bd" | "bd_to_bbc";
  rate: number;
  spentBbc: number;
  gotBd: number;
  spentBd: number;
  gotBbc: number;
  fromLabel: string;
  toLabel: string;
  taxAmount: number;
  taxCurrency: "BBC" | "BD" | null;
};

type MonthOpt = { value: string; label: string };
type Gradation = "day" | "range" | "month";

function todayMskYmd(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Moscow",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("ru-RU", {
    timeZone: "Europe/Moscow",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(d);
}

export function AdminFxLogPanel() {
  const today = useMemo(() => todayMskYmd(), []);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [months, setMonths] = useState<MonthOpt[]>([]);
  const [q, setQ] = useState("");
  const [qApplied, setQApplied] = useState("");
  const [direction, setDirection] = useState("");
  const [gradation, setGradation] = useState<Gradation>("day");
  const [day, setDay] = useState(today);
  const [rangeFrom, setRangeFrom] = useState(today);
  const [rangeTo, setRangeTo] = useState(today);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const params = new URLSearchParams();
      if (qApplied) params.set("q", qApplied);
      if (direction) params.set("direction", direction);
      if (gradation === "day") {
        params.set("from", day || today);
      } else if (gradation === "range") {
        const a = rangeFrom || today;
        const b = rangeTo || today;
        params.set("from", a <= b ? a : b);
        params.set("to", a <= b ? b : a);
      } else {
        params.set("month", month || today.slice(0, 7));
      }
      params.set("limit", "1000");
      const res = await fetch(`/api/admin/fx-log?${params}`, {
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || "Ошибка загрузки");
      setEntries(Array.isArray(json.entries) ? json.entries : []);
      if (Array.isArray(json.months) && json.months.length) {
        setMonths(json.months);
        if (
          gradation === "month" &&
          !json.months.some((m: MonthOpt) => m.value === month)
        ) {
          setMonth(json.months[0].value);
        }
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Ошибка");
    } finally {
      setLoading(false);
    }
  }, [
    qApplied,
    direction,
    gradation,
    day,
    rangeFrom,
    rangeTo,
    month,
    today,
  ]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="card admin-tier-log-panel">
      <div className="admin-updates-head">
        <div>
          <h2 className="admin-updates-title">Лог обмена валюты</h2>
          <p className="muted admin-updates-lead">
            Кто менял BBC ↔ B$, когда, сколько отдал и сколько получил, по какому
            курсу (МСК). Градация: сутки / интервал / месяц.
          </p>
        </div>
        <button
          type="button"
          className="btn"
          onClick={() => void load()}
          disabled={loading}
        >
          Обновить
        </button>
      </div>

      <div className="admin-tier-log-filter" style={{ gap: 8, flexWrap: "wrap" }}>
        <div role="group" aria-label="Градация" style={{ display: "flex", gap: 4 }}>
          {(
            [
              ["day", "Сутки"],
              ["range", "Интервал"],
              ["month", "Месяц"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`btn${gradation === id ? " primary" : ""}`}
              onClick={() => setGradation(id)}
              disabled={loading}
            >
              {label}
            </button>
          ))}
        </div>

        {gradation === "day" ? (
          <label className="admin-tier-log-field" style={{ margin: 0 }}>
            <span className="muted" style={{ marginRight: 6 }}>
              День
            </span>
            <input
              type="date"
              value={day}
              max={today}
              onChange={(e) => setDay(e.target.value || today)}
            />
          </label>
        ) : null}

        {gradation === "range" ? (
          <>
            <label className="admin-tier-log-field" style={{ margin: 0 }}>
              <span className="muted" style={{ marginRight: 6 }}>
                С
              </span>
              <input
                type="date"
                value={rangeFrom}
                max={today}
                onChange={(e) => setRangeFrom(e.target.value || today)}
              />
            </label>
            <label className="admin-tier-log-field" style={{ margin: 0 }}>
              <span className="muted" style={{ marginRight: 6 }}>
                По
              </span>
              <input
                type="date"
                value={rangeTo}
                max={today}
                onChange={(e) => setRangeTo(e.target.value || today)}
              />
            </label>
          </>
        ) : null}

        {gradation === "month" ? (
          <label className="admin-tier-log-field" style={{ margin: 0 }}>
            <span className="muted" style={{ marginRight: 6 }}>
              Месяц
            </span>
            <select
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              aria-label="Месяц"
            >
              {(months.length
                ? months
                : [{ value: today.slice(0, 7), label: today.slice(0, 7) }]
              ).map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Поиск по нику"
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              setQApplied(q.trim());
            }
          }}
        />
        <select
          value={direction}
          onChange={(e) => setDirection(e.target.value)}
          aria-label="Направление обмена"
        >
          <option value="">Все обмены</option>
          <option value="bbc_to_bd">BBC → B$</option>
          <option value="bd_to_bbc">B$ → BBC</option>
        </select>
        <button
          type="button"
          className="btn"
          onClick={() => setQApplied(q.trim())}
          disabled={loading}
        >
          Найти
        </button>
      </div>

      {err ? <p className="error">{err}</p> : null}
      {loading && !entries.length ? <p className="muted">Загрузка…</p> : null}
      {!loading && !entries.length && !err ? (
        <p className="muted">Нет обменов за выбранный период.</p>
      ) : null}

      {entries.length ? (
        <div className="admin-table-wrap" style={{ marginTop: 14 }}>
          <table className="admin-table admin-tier-log-table">
            <thead>
              <tr>
                <th>Время</th>
                <th>Ник</th>
                <th>Направление</th>
                <th>Отдал</th>
                <th>Получил</th>
                <th>Налог</th>
                <th>Курс</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.id}>
                  <td className="admin-tier-log-date">{formatDate(e.at)}</td>
                  <td>
                    <strong>{e.nick}</strong>
                    {e.steamId ? (
                      <div className="muted" style={{ fontSize: "0.85em" }}>
                        {e.steamId}
                      </div>
                    ) : null}
                  </td>
                  <td>
                    {e.direction === "bbc_to_bd" ? (
                      <span className="admin-tier-pill admin-tier-pill-4">
                        BBC → B$
                      </span>
                    ) : (
                      <span className="admin-tier-pill admin-tier-pill-1">
                        B$ → BBC
                      </span>
                    )}
                  </td>
                  <td className="mono">
                    <strong>{e.fromLabel}</strong>
                  </td>
                  <td className="mono">
                    <strong>{e.toLabel}</strong>
                  </td>
                  <td className="mono muted">
                    {e.taxAmount > 0 && e.taxCurrency
                      ? `${e.taxAmount.toLocaleString("ru-RU")} ${
                          e.taxCurrency === "BD" ? "B$" : "BBC"
                        }`
                      : "—"}
                  </td>
                  <td className="mono muted">
                    {e.rate
                      ? `${e.rate.toLocaleString("ru-RU")} BBC / B$`
                      : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
