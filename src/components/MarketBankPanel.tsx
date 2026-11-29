"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

type Currency = "BBC" | "BD";

type RateRule = {
  id: string;
  currency: Currency;
  minAmount: number;
  maxAmount: number | null;
  minDays: number;
  maxDays: number;
  percent: number;
};

type CreditRow = {
  id: string;
  nick?: string;
  userId: string;
  currency: string;
  amount: number;
  days: number;
  ratePct: number;
  dailyPayment: number;
  totalDue: number;
  remaining: number;
  missedStreak: number;
  missedTotal: number;
  status: string;
  rejectComment: string | null;
  payFrom: string;
  seat: string | null;
  createdAt: string;
  nextDueAt: string | null;
};

type Quote = {
  ratePct: number;
  dailyPayment: number;
  totalDue: number;
  individual?: boolean;
  schedule: Array<{ day: number; amount: number }>;
};

function money(n: number) {
  return n.toLocaleString("ru-RU");
}

function statusRu(s: string) {
  if (s === "pending") return "заявка";
  if (s === "rejected") return "отклонена";
  if (s === "active") return "идёт";
  if (s === "paid") return "погашен";
  if (s === "defaulted") return "дефолт";
  return s;
}

function curMark(c: string) {
  return c === "BD" ? "$" : "BBC";
}

export function MarketBankPanel() {
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [pool, setPool] = useState({ bbc: 0, bd: 0 });
  const [isBanker, setIsBanker] = useState(false);
  const [rates, setRates] = useState<RateRule[]>([]);
  const [mine, setMine] = useState<CreditRow[]>([]);
  const [pending, setPending] = useState<CreditRow[]>([]);
  const [borrowers, setBorrowers] = useState<CreditRow[]>([]);
  const [history, setHistory] = useState<CreditRow[]>([]);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [modal, setModal] = useState(false);
  const [currency, setCurrency] = useState<Currency>("BBC");
  const [amountStr, setAmountStr] = useState("10000");
  const [daysStr, setDaysStr] = useState("14");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [rejectId, setRejectId] = useState<string | null>(null);
  const [rejectComment, setRejectComment] = useState("");
  const [reason, setReason] = useState<string | null>(null);
  const [xferDir, setXferDir] = useState<"to_bank" | "from_bank">("to_bank");
  const [xferCur, setXferCur] = useState<Currency>("BBC");
  const [xferAmt, setXferAmt] = useState("");
  const [editRates, setEditRates] = useState<RateRule[]>([]);

  const load = useCallback(async (p = page) => {
    setErr(null);
    try {
      const res = await fetch(`/api/bb-coins/bank?page=${p}`, {
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setErr("Не удалось загрузить банк");
        return;
      }
      setPool(data.pool || { bbc: 0, bd: 0 });
      setIsBanker(Boolean(data.isBanker));
      setRates(Array.isArray(data.rates) ? data.rates : []);
      setEditRates(Array.isArray(data.rates) ? data.rates : []);
      setMine(Array.isArray(data.mine) ? data.mine : []);
      setPending(Array.isArray(data.pending) ? data.pending : []);
      setBorrowers(Array.isArray(data.borrowers) ? data.borrowers : []);
      setHistory(Array.isArray(data.history) ? data.history : []);
      setPages(Number(data.pages) || 1);
      setPage(Number(data.page) || 1);
    } catch {
      setErr("Сеть недоступна");
    } finally {
      setLoading(false);
    }
  }, [page]);

  useEffect(() => {
    void load(page);
  }, [load, page]);

  const amount = Math.trunc(Number(String(amountStr).replace(/\s/g, "")) || 0);
  const days = Math.trunc(Number(String(daysStr).replace(/\s/g, "")) || 0);

  const liveQuote = useMemo(() => {
    if (amount < 1 || days < 1) return null;
    const rule = rates.find((r) => {
      if (r.currency !== currency) return false;
      if (amount < r.minAmount) return false;
      if (r.maxAmount != null && amount > r.maxAmount) return false;
      if (days < r.minDays || days > r.maxDays) return false;
      return true;
    });
    const pct = rule ? rule.percent : 0;
    const totalDue = Math.max(amount, Math.ceil((amount * (100 + pct)) / 100));
    const dailyPayment = Math.max(1, Math.ceil(totalDue / days));
    const schedule: Array<{ day: number; amount: number }> = [];
    let left = totalDue;
    for (let d = 1; d <= Math.min(days, 60); d++) {
      const pay = d === days ? left : Math.min(dailyPayment, left);
      schedule.push({ day: d, amount: pay });
      left -= pay;
    }
    return {
      ratePct: pct,
      dailyPayment,
      totalDue,
      individual: !rule,
      schedule,
    };
  }, [amount, days, currency, rates]);

  useEffect(() => {
    setQuote(liveQuote);
  }, [liveQuote]);

  async function post(body: Record<string, unknown>) {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch("/api/bb-coins/bank", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        const e = String(data.error || "");
        setErr(
          e === "pending"
            ? "У тебя уже есть заявка на рассмотрении"
            : e === "bank_low"
              ? "В кассе банка не хватает средств"
              : e === "insufficient"
                ? "Не хватает средств"
                : e === "comment"
                  ? "Нужен комментарий отказа"
                  : e === "forbidden"
                    ? "Только банкир"
                    : "Операция не выполнена",
        );
        return false;
      }
      await load(page);
      return true;
    } catch {
      setErr("Сеть недоступна");
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="market-bank" aria-label="Банк">
      <header className="market-bank-head">
        <div>
          <p className="market-cases-kicker">КАССА · КРЕДИТЫ</p>
          <h2>Банк</h2>
          <p className="muted">
            Банкир — Pymba. Заявка на кредит → одобрение или отказ. Платежи
            списываются каждый день в 01:00 МСК.
          </p>
        </div>
        <div className="market-bank-vault">
          <span>
            Касса BBC: <strong>{money(pool.bbc)}</strong>
          </span>
          <span>
            Касса $: <strong>{money(pool.bd)}</strong>
          </span>
        </div>
      </header>

      {err ? <p className="market-err">{err}</p> : null}
      {loading ? <p className="muted">Загрузка банка…</p> : null}

      <div className="market-bank-actions">
        <button
          type="button"
          className="btn primary"
          onClick={() => setModal(true)}
          disabled={busy}
        >
          Взять кредит
        </button>
      </div>

      {isBanker ? (
        <div className="market-bank-banker">
          <h3>Касса банкира</h3>
          <div className="market-bank-xfer">
            <select
              value={xferDir}
              onChange={(e) =>
                setXferDir(e.target.value as "to_bank" | "from_bank")
              }
            >
              <option value="to_bank">Себе → банк</option>
              <option value="from_bank">Банк → себе</option>
            </select>
            <select
              value={xferCur}
              onChange={(e) => setXferCur(e.target.value as Currency)}
            >
              <option value="BBC">BBC</option>
              <option value="BD">$</option>
            </select>
            <input
              value={xferAmt}
              onChange={(e) => setXferAmt(e.target.value)}
              placeholder="сумма"
              inputMode="numeric"
            />
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() =>
                void post({
                  action: "transfer",
                  direction: xferDir,
                  currency: xferCur,
                  amount: Number(xferAmt),
                })
              }
            >
              Перевести
            </button>
          </div>

          <h3>Ставки (% от суммы за весь срок)</h3>
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Валюта</th>
                  <th>От</th>
                  <th>До</th>
                  <th>Дней от</th>
                  <th>Дней до</th>
                  <th>%</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {editRates.map((r, i) => (
                  <tr key={r.id || i}>
                    <td>
                      <select
                        value={r.currency}
                        onChange={(e) => {
                          const next = [...editRates];
                          next[i] = {
                            ...r,
                            currency: e.target.value as Currency,
                          };
                          setEditRates(next);
                        }}
                      >
                        <option value="BBC">BBC</option>
                        <option value="BD">$</option>
                      </select>
                    </td>
                    <td>
                      <input
                        value={r.minAmount}
                        onChange={(e) => {
                          const next = [...editRates];
                          next[i] = {
                            ...r,
                            minAmount: Number(e.target.value) || 0,
                          };
                          setEditRates(next);
                        }}
                      />
                    </td>
                    <td>
                      <input
                        value={r.maxAmount ?? ""}
                        placeholder="∞"
                        onChange={(e) => {
                          const next = [...editRates];
                          const v = e.target.value.trim();
                          next[i] = {
                            ...r,
                            maxAmount: v === "" ? null : Number(v) || null,
                          };
                          setEditRates(next);
                        }}
                      />
                    </td>
                    <td>
                      <input
                        value={r.minDays}
                        onChange={(e) => {
                          const next = [...editRates];
                          next[i] = {
                            ...r,
                            minDays: Number(e.target.value) || 1,
                          };
                          setEditRates(next);
                        }}
                      />
                    </td>
                    <td>
                      <input
                        value={r.maxDays}
                        onChange={(e) => {
                          const next = [...editRates];
                          next[i] = {
                            ...r,
                            maxDays: Number(e.target.value) || 1,
                          };
                          setEditRates(next);
                        }}
                      />
                    </td>
                    <td>
                      <input
                        value={r.percent}
                        onChange={(e) => {
                          const next = [...editRates];
                          next[i] = {
                            ...r,
                            percent: Number(e.target.value) || 0,
                          };
                          setEditRates(next);
                        }}
                      />
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn"
                        onClick={() =>
                          setEditRates(editRates.filter((_, j) => j !== i))
                        }
                      >
                        ×
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="market-bank-actions">
            <button
              type="button"
              className="btn"
              onClick={() =>
                setEditRates([
                  ...editRates,
                  {
                    id: `new-${Date.now()}`,
                    currency: "BBC",
                    minAmount: 1,
                    maxAmount: null,
                    minDays: 1,
                    maxDays: 30,
                    percent: 5,
                  },
                ])
              }
            >
              + интервал
            </button>
            <button
              type="button"
              className="btn primary"
              disabled={busy}
              onClick={() => void post({ action: "saveRates", rules: editRates })}
            >
              Сохранить ставки
            </button>
          </div>

          <h3>Заявки на рассмотрении</h3>
          {!pending.length ? (
            <p className="muted">Пусто.</p>
          ) : (
            <ul className="market-bank-pending">
              {pending.map((c) => (
                <li key={c.id}>
                  <strong>{c.nick}</strong> · {money(c.amount)}{" "}
                  {curMark(c.currency)} на {c.days} дн. · {c.ratePct}% · платёж{" "}
                  {money(c.dailyPayment)}
                  {c.payFrom === "treasury" ? " · казна фракции" : ""}
                  <div className="market-bank-actions">
                    <button
                      type="button"
                      className="btn primary"
                      disabled={busy}
                      onClick={() =>
                        void post({
                          action: "decide",
                          id: c.id,
                          approve: true,
                        })
                      }
                    >
                      Одобрить
                    </button>
                    <button
                      type="button"
                      className="btn"
                      disabled={busy}
                      onClick={() => {
                        setRejectId(c.id);
                        setRejectComment("");
                      }}
                    >
                      Отклонить
                    </button>
                  </div>
                  {rejectId === c.id ? (
                    <div className="market-bank-reject">
                      <textarea
                        value={rejectComment}
                        onChange={(e) => setRejectComment(e.target.value)}
                        placeholder="Причина отказа"
                        rows={3}
                      />
                      <button
                        type="button"
                        className="btn primary"
                        disabled={busy || !rejectComment.trim()}
                        onClick={async () => {
                          const ok = await post({
                            action: "decide",
                            id: c.id,
                            approve: false,
                            comment: rejectComment,
                          });
                          if (ok) setRejectId(null);
                        }}
                      >
                        Отправить отказ
                      </button>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}

      {mine.filter((c) => c.status === "active").length ? (
        <div>
          <h3>Твой кредит</h3>
          {mine
            .filter((c) => c.status === "active")
            .map((c) => (
              <div key={c.id} className="market-bank-mine">
                <p>
                  {money(c.amount)} {curMark(c.currency)} на {c.days} дн. ·
                  остаток {money(c.remaining)} · пропусков подряд{" "}
                  <strong>{c.missedStreak}</strong> (всего {c.missedTotal})
                </p>
                <p className="muted">
                  Ежедневно {money(c.dailyPayment)} {curMark(c.currency)} в 01:00
                  МСК
                  {c.payFrom === "treasury" ? " · с казны фракции" : ""}
                </p>
                <button
                  type="button"
                  className="btn primary"
                  disabled={busy}
                  onClick={() => void post({ action: "repay", id: c.id })}
                >
                  Вернуть всё ({money(c.remaining)} {curMark(c.currency)})
                </button>
              </div>
            ))}
        </div>
      ) : null}

      <h3>Кто взял кредит</h3>
      <div className="admin-table-wrap">
        <table className="admin-table">
          <thead>
            <tr>
              <th>Игрок</th>
              <th>Сумма</th>
              <th>Срок</th>
              <th>%</th>
              <th>Платёж / день</th>
              <th>Остаток</th>
              <th>Пропуски</th>
            </tr>
          </thead>
          <tbody>
            {borrowers.length ? (
              borrowers.map((c) => (
                <tr key={c.id}>
                  <td>
                    <strong>{c.nick}</strong>
                    {c.payFrom === "treasury" ? (
                      <div className="muted">казна · {c.seat}</div>
                    ) : null}
                  </td>
                  <td className="mono">
                    {money(c.amount)} {curMark(c.currency)}
                  </td>
                  <td>{c.days} дн.</td>
                  <td>{c.ratePct}%</td>
                  <td className="mono">{money(c.dailyPayment)}</td>
                  <td className="mono">{money(c.remaining)}</td>
                  <td>
                    {c.missedStreak} подряд / {c.missedTotal}
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={7} className="muted">
                  Активных кредитов нет.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <h3>История заявок</h3>
      <div className="admin-table-wrap">
        <table className="admin-table">
          <thead>
            <tr>
              <th>Когда</th>
              <th>Игрок</th>
              <th>Сумма</th>
              <th>Срок</th>
              <th>Статус</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {history.length ? (
              history.map((c) => (
                <tr key={c.id}>
                  <td className="muted">
                    {new Date(c.createdAt).toLocaleString("ru-RU", {
                      timeZone: "Europe/Moscow",
                    })}
                  </td>
                  <td>{c.nick}</td>
                  <td>
                    {money(c.amount)} {curMark(c.currency)}
                  </td>
                  <td>{c.days} дн.</td>
                  <td>{statusRu(c.status)}</td>
                  <td>
                    {c.status === "rejected" && c.rejectComment ? (
                      <button
                        type="button"
                        className="btn"
                        onClick={() => setReason(c.rejectComment)}
                      >
                        Причина отказа
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={6} className="muted">
                  Пока пусто.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {pages > 1 ? (
        <div className="market-bank-pager">
          <button
            type="button"
            className="btn"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            Назад
          </button>
          <span>
            {page} / {pages}
          </span>
          <button
            type="button"
            className="btn"
            disabled={page >= pages}
            onClick={() => setPage((p) => p + 1)}
          >
            Дальше
          </button>
        </div>
      ) : null}

      {reason ? (
        <div className="market-wip-modal" onClick={() => setReason(null)}>
          <div
            className="market-wip-dialog"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="market-wip-title">Причина отказа</p>
            <p className="market-bd-buy-text">{reason}</p>
            <button type="button" className="btn" onClick={() => setReason(null)}>
              Закрыть
            </button>
          </div>
        </div>
      ) : null}

      {modal ? (
        <div className="market-wip-modal" onClick={() => setModal(false)}>
          <div
            className="market-wip-dialog market-bank-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="market-wip-title">Заявка на кредит</p>
            <div className="market-fx-dirs">
              <button
                type="button"
                className={currency === "BBC" ? "is-on" : ""}
                onClick={() => setCurrency("BBC")}
              >
                BBC
              </button>
              <button
                type="button"
                className={currency === "BD" ? "is-on" : ""}
                onClick={() => setCurrency("BD")}
              >
                Черничный $
              </button>
            </div>
            <label className="market-fx-amount">
              <span>Сумма</span>
              <input
                value={amountStr}
                onChange={(e) => setAmountStr(e.target.value)}
                inputMode="numeric"
              />
            </label>
            <label className="market-fx-amount">
              <span>На сколько дней</span>
              <input
                value={daysStr}
                onChange={(e) => setDaysStr(e.target.value)}
                inputMode="numeric"
              />
            </label>
            {quote ? (
              <div className="market-bank-quote">
                <p>
                  Ставка: <strong>{quote.ratePct}%</strong>
                  {quote.individual ? " (индивидуально, банкир уточнит)" : ""}
                </p>
                <p>
                  К возврату: <strong>{money(quote.totalDue)}</strong>{" "}
                  {curMark(currency)}
                </p>
                <p>
                  Ежедневно в 01:00 МСК:{" "}
                  <strong>
                    {money(quote.dailyPayment)} {curMark(currency)}
                  </strong>
                </p>
                <div className="admin-table-wrap">
                  <table className="admin-table">
                    <thead>
                      <tr>
                        <th>День</th>
                        <th>Платёж</th>
                      </tr>
                    </thead>
                    <tbody>
                      {quote.schedule.map((s) => (
                        <tr key={s.day}>
                          <td>{s.day}</td>
                          <td>
                            {money(s.amount)} {curMark(currency)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {days > 60 ? (
                  <p className="muted">Показаны первые 60 дней графика.</p>
                ) : null}
              </div>
            ) : null}
            <div className="market-bd-buy-actions">
              <button
                type="button"
                className="btn"
                onClick={() => setModal(false)}
                disabled={busy}
              >
                Закрыть
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={busy || !quote}
                onClick={async () => {
                  const ok = await post({
                    action: "apply",
                    currency,
                    amount,
                    days,
                  });
                  if (ok) setModal(false);
                }}
              >
                Подать заявку
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
