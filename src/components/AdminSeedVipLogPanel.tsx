"use client";

import { useCallback, useEffect, useState } from "react";

type Entry = {
  id: string;
  at: string;
  nick: string;
  steamId: string;
  factionName: string | null;
  factionSlug: string | null;
  tier: number;
  thresholdBd: number;
  serverScope: string;
  serverLabel: string;
  startsAt: string;
  endsAt: string;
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

export function AdminSeedVipLogPanel() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [q, setQ] = useState("");
  const [qApplied, setQApplied] = useState("");
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const params = new URLSearchParams();
      if (qApplied) params.set("q", qApplied);
      params.set("limit", "500");
      const res = await fetch(`/api/admin/seed-vip-log?${params}`, {
        cache: "no-store",
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        entries?: Entry[];
      };
      if (!res.ok || !json.ok) {
        throw new Error(json.error || "Ошибка загрузки");
      }
      setEntries(Array.isArray(json.entries) ? json.entries : []);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Ошибка");
    } finally {
      setLoading(false);
    }
  }, [qApplied]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="card admin-tier-log-panel">
      <div className="admin-updates-head">
        <div>
          <h2 className="admin-updates-title">Лог VIP за SEED</h2>
          <p className="muted admin-updates-lead">
            Покупки QueuePriority за порог SEED (100 000 / 200 000…). Видят
            Keech, зам и HR. Клановые бессрочные VIP сюда не попадают.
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
          placeholder="Ник или Steam ID"
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              setQApplied(q.trim());
            }
          }}
        />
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
        <p className="muted">Пока никто не купил VIP за SEED.</p>
      ) : null}

      {entries.length ? (
        <div className="admin-table-wrap" style={{ marginTop: 14 }}>
          <table className="admin-table admin-tier-log-table">
            <thead>
              <tr>
                <th>Когда</th>
                <th>Ник</th>
                <th>Фракция</th>
                <th>Порог</th>
                <th>Сервер</th>
                <th>Срок VIP</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.id}>
                  <td className="admin-tier-log-date">{formatDate(e.at)}</td>
                  <td>
                    <strong>{e.nick}</strong>
                    <div className="muted" style={{ fontSize: "0.85em" }}>
                      {e.steamId}
                    </div>
                  </td>
                  <td>{e.factionName || <span className="muted">—</span>}</td>
                  <td className="mono">
                    tier {e.tier}
                    <div className="muted" style={{ fontSize: "0.85em" }}>
                      {e.thresholdBd.toLocaleString("ru-RU")} B$
                    </div>
                  </td>
                  <td>
                    <strong>{e.serverLabel}</strong>
                  </td>
                  <td className="muted" style={{ fontSize: "0.9em" }}>
                    {formatDate(e.startsAt)}
                    <br />→ {formatDate(e.endsAt)}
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
