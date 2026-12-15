"use client";

import { useCallback, useEffect, useState, type CSSProperties } from "react";

type Entry = {
  id: string;
  invId: number;
  at: string;
  nick: string;
  steamId: string;
  planLabel: string;
  termLabel: string;
  rubles: number;
  status: string;
  statusLabel: string;
  provider: string | null;
  providerPaymentId: string | null;
  sourceLabel: string;
  consentAt: string | null;
  paidAt: string | null;
  failedAt: string | null;
  cancelledAt: string | null;
  note: string | null;
  grantId: string | null;
};

function formatDate(iso: string | null): string {
  if (!iso) return "—";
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

function formatRub(n: number): string {
  return `${n.toLocaleString("ru-RU")} ₽`;
}

function statusStyle(status: string): CSSProperties {
  switch (status) {
    case "PAID":
      return { color: "#86efac", fontWeight: 700 };
    case "PENDING":
      return { color: "#fde68a", fontWeight: 700 };
    case "FAILED":
    case "EXPIRED":
      return { color: "#fca5a5", fontWeight: 700 };
    default:
      return { color: "#94a3b8", fontWeight: 600 };
  }
}

const STATUS_FILTERS: { id: string; label: string }[] = [
  { id: "", label: "Все" },
  { id: "PENDING", label: "Ожидает" },
  { id: "PAID", label: "Оплачено" },
  { id: "FAILED", label: "Не прошло" },
  { id: "CANCELLED", label: "Отменено" },
  { id: "EXPIRED", label: "Просрочено" },
];

export function AdminVipPurchaseLogPanel() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [byStatus, setByStatus] = useState<Record<string, number>>({});
  const [q, setQ] = useState("");
  const [qApplied, setQApplied] = useState("");
  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const params = new URLSearchParams();
      if (qApplied) params.set("q", qApplied);
      if (status) params.set("status", status);
      params.set("limit", "500");
      const res = await fetch(`/api/admin/vip-purchase-log?${params}`, {
        cache: "no-store",
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        entries?: Entry[];
        byStatus?: Record<string, number>;
      };
      if (!res.ok || !json.ok) {
        throw new Error(json.error || "Ошибка загрузки");
      }
      setEntries(Array.isArray(json.entries) ? json.entries : []);
      setByStatus(json.byStatus || {});
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Ошибка");
    } finally {
      setLoading(false);
    }
  }, [qApplied, status]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="card admin-tier-log-panel">
      <div className="admin-updates-head">
        <div>
          <h2 className="admin-updates-title">Покупки VIP</h2>
          <p className="muted admin-updates-lead">
            Детальный лог VIP за ₽: кто, когда, тариф, сумма, статус оплаты
            (Robokassa). Keech / Зам / HR. Не путать с VIP за SEED и ручными
            випками паблика.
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

      <div
        className="muted"
        style={{ display: "flex", flexWrap: "wrap", gap: 12, marginBottom: 10 }}
      >
        <span>Всего в базе: {Object.values(byStatus).reduce((a, b) => a + b, 0)}</span>
        {STATUS_FILTERS.filter((s) => s.id).map((s) => (
          <span key={s.id}>
            {s.label}: {byStatus[s.id] || 0}
          </span>
        ))}
      </div>

      <div className="admin-tier-log-filter" style={{ gap: 8, flexWrap: "wrap" }}>
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Ник, Steam ID или заметка"
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              setQApplied(q.trim());
            }
          }}
        />
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          aria-label="Статус оплаты"
        >
          {STATUS_FILTERS.map((s) => (
            <option key={s.id || "all"} value={s.id}>
              {s.label}
            </option>
          ))}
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
        <p className="muted">
          Пока нет заказов VIP за ₽. Как только игрок нажмёт оплату на /vip —
          строка появится здесь (даже до подключения Robokassa — статус
          «Ожидает»).
        </p>
      ) : null}

      {entries.length ? (
        <div className="admin-table-wrap" style={{ marginTop: 14 }}>
          <table className="admin-table admin-tier-log-table">
            <thead>
              <tr>
                <th>Когда</th>
                <th>Игрок</th>
                <th>Тариф</th>
                <th>Сумма</th>
                <th>Статус</th>
                <th>Где / платёж</th>
                <th>Детали</th>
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
                  <td>
                    <strong>{e.planLabel}</strong>
                    <div className="muted" style={{ fontSize: "0.85em" }}>
                      {e.termLabel}
                    </div>
                  </td>
                  <td className="mono">{formatRub(e.rubles)}</td>
                  <td>
                    <span style={statusStyle(e.status)}>{e.statusLabel}</span>
                    {e.paidAt ? (
                      <div className="muted" style={{ fontSize: "0.8em" }}>
                        оплата {formatDate(e.paidAt)}
                      </div>
                    ) : null}
                    {e.failedAt ? (
                      <div className="muted" style={{ fontSize: "0.8em" }}>
                        отказ {formatDate(e.failedAt)}
                      </div>
                    ) : null}
                  </td>
                  <td>
                    <div>{e.sourceLabel}</div>
                    <div className="muted" style={{ fontSize: "0.85em" }}>
                      {e.provider || "—"} · Inv #{e.invId}
                      {e.providerPaymentId
                        ? ` · ${e.providerPaymentId}`
                        : ""}
                    </div>
                  </td>
                  <td>
                    {e.note ? (
                      <span style={{ fontSize: "0.9em" }}>{e.note}</span>
                    ) : (
                      <span className="muted">—</span>
                    )}
                    {e.grantId ? (
                      <div className="muted" style={{ fontSize: "0.8em" }}>
                        grant {e.grantId}
                      </div>
                    ) : null}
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
