"use client";

import { useCallback, useEffect, useState } from "react";

type FilterOpt = { id: string; label: string };

type Row = {
  id: string;
  atLabel: string;
  ymd: string;
  currency: "BBC" | "BD";
  delta: number;
  balanceAfter: number | null;
  categoryLabel: string;
  note: string;
  direction: "in" | "out";
};

type Props = {
  open: boolean;
  onClose: () => void;
};

function money(n: number) {
  return Math.trunc(n).toLocaleString("ru-RU");
}

export function MarketMyPaymentsModal({ open, onClose }: Props) {
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [filters, setFilters] = useState<FilterOpt[]>([
    { id: "all", label: "Все" },
  ]);
  const [filter, setFilter] = useState("all");
  const [currency, setCurrency] = useState<"all" | "BBC" | "BD">("all");
  const [fromYmd, setFromYmd] = useState("");
  const [toYmd, setToYmd] = useState("");
  const [page, setPage] = useState(1);
  const [pageCount, setPageCount] = useState(1);
  const [total, setTotal] = useState(0);
  const [truncated, setTruncated] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);
  const [summary, setSummary] = useState({
    inBbc: 0,
    outBbc: 0,
    inBd: 0,
    outBd: 0,
  });

  const load = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const qs = new URLSearchParams({
        filter,
        currency,
        page: String(page),
      });
      if (fromYmd) qs.set("from", fromYmd);
      if (toYmd) qs.set("to", toYmd);
      const res = await fetch(`/api/bb-coins/my-payments?${qs}`, {
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setErr("Не удалось загрузить историю");
        return;
      }
      setFilters(Array.isArray(data.filters) ? data.filters : filters);
      setRows(Array.isArray(data.rows) ? data.rows : []);
      setPageCount(Math.max(1, Number(data.pageCount) || 1));
      setTotal(Number(data.total) || 0);
      setTruncated(Boolean(data.truncated));
      if (data.summary) {
        setSummary({
          inBbc: Number(data.summary.inBbc) || 0,
          outBbc: Number(data.summary.outBbc) || 0,
          inBd: Number(data.summary.inBd) || 0,
          outBd: Number(data.summary.outBd) || 0,
        });
      }
      if (data.page && data.page !== page) setPage(Number(data.page));
    } catch {
      setErr("Сеть недоступна");
    } finally {
      setLoading(false);
    }
  }, [filter, currency, fromYmd, toYmd, page]);

  useEffect(() => {
    if (!open) return;
    void load();
  }, [open, load]);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="profile-match-modal market-my-pay-modal"
      role="presentation"
      onClick={onClose}
    >
      <div className="profile-match-modal-backdrop" />
      <div
        className="profile-match-modal-panel market-my-pay-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="market-my-pay-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="profile-match-modal-head">
          <div>
            <h3 id="market-my-pay-title">История моих платежей</h3>
            <p className="profile-match-modal-sub muted">
              Личный счёт BBC и $ · приходы и расходы · фильтры и календарь
            </p>
          </div>
          <button
            type="button"
            className="profile-match-modal-close"
            onClick={onClose}
          >
            ×
          </button>
        </header>

        <div className="profile-match-modal-body market-my-pay-body">
          <div className="market-my-pay-summary" aria-label="Сводка">
            <span className="is-in">
              BBC +{money(summary.inBbc)}
            </span>
            <span className="is-out">
              BBC −{money(summary.outBbc)}
            </span>
            <span className="is-in">
              $ +{money(summary.inBd)}
            </span>
            <span className="is-out">
              $ −{money(summary.outBd)}
            </span>
          </div>

          <div className="market-my-pay-tools">
            <label>
              С
              <input
                type="date"
                value={fromYmd}
                onChange={(e) => {
                  setPage(1);
                  setFromYmd(e.target.value);
                }}
              />
            </label>
            <label>
              По
              <input
                type="date"
                value={toYmd}
                onChange={(e) => {
                  setPage(1);
                  setToYmd(e.target.value);
                }}
              />
            </label>
            <label>
              Валюта
              <select
                value={currency}
                onChange={(e) => {
                  setPage(1);
                  setCurrency(e.target.value as "all" | "BBC" | "BD");
                }}
              >
                <option value="all">Обе</option>
                <option value="BBC">BBC</option>
                <option value="BD">$</option>
              </select>
            </label>
            <button
              type="button"
              className="btn"
              disabled={loading}
              onClick={() => {
                setFromYmd("");
                setToYmd("");
                setFilter("all");
                setCurrency("all");
                setPage(1);
              }}
            >
              Сбросить
            </button>
          </div>

          <div className="market-my-pay-filters" role="tablist">
            {filters.map((f) => (
              <button
                key={f.id}
                type="button"
                role="tab"
                className={filter === f.id ? "is-on" : ""}
                aria-selected={filter === f.id}
                onClick={() => {
                  setPage(1);
                  setFilter(f.id);
                }}
              >
                {f.label}
              </button>
            ))}
          </div>

          {loading ? <p className="muted">Загрузка…</p> : null}
          {err ? <p className="market-err">{err}</p> : null}

          {!loading && rows.length === 0 ? (
            <p className="muted">Записей нет за выбранный период/фильтр.</p>
          ) : null}

          {rows.length > 0 ? (
            <div className="market-my-pay-table-wrap">
              <table className="market-my-pay-table">
                <thead>
                  <tr>
                    <th>Когда</th>
                    <th>Тип</th>
                    <th>Валюта</th>
                    <th>Сумма</th>
                    <th>Баланс</th>
                    <th>За что</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <td>{r.atLabel}</td>
                      <td>{r.categoryLabel}</td>
                      <td>{r.currency === "BD" ? "$" : "BBC"}</td>
                      <td
                        className={
                          r.direction === "in"
                            ? "market-my-pay-in"
                            : "market-my-pay-out"
                        }
                      >
                        {r.delta >= 0 ? "+" : "−"}
                        {money(Math.abs(r.delta))}
                      </td>
                      <td>
                        {r.balanceAfter == null
                          ? "—"
                          : money(r.balanceAfter)}
                      </td>
                      <td className="is-wrap">{r.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          <div className="market-my-pay-pager">
            <button
              type="button"
              className="btn"
              disabled={loading || page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              Назад
            </button>
            <span className="muted">
              {page} / {pageCount}
              {total ? ` · ${total} записей` : ""}
              {truncated ? " · показаны последние 250" : ""}
            </span>
            <button
              type="button"
              className="btn"
              disabled={loading || page >= pageCount}
              onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
            >
              Дальше
            </button>
            <button type="button" className="btn primary" onClick={onClose}>
              Закрыть
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
