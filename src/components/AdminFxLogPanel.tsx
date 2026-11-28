"use client";

import { useCallback, useEffect, useState } from "react";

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
};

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
  const [entries, setEntries] = useState<Entry[]>([]);
  const [q, setQ] = useState("");
  const [qApplied, setQApplied] = useState("");
  const [direction, setDirection] = useState("");
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const params = new URLSearchParams();
      if (qApplied) params.set("q", qApplied);
      if (direction) params.set("direction", direction);
      params.set("limit", "500");
      const res = await fetch(`/api/admin/fx-log?${params}`, {
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || "Ошибка загрузки");
      setEntries(Array.isArray(json.entries) ? json.entries : []);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Ошибка");
    } finally {
      setLoading(false);
    }
  }, [qApplied, direction]);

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
            курсу (МСК).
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
        <p className="muted">Пока никто не менял валюту.</p>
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
