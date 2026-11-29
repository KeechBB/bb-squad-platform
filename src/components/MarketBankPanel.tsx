"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

type Currency = "BBC" | "BD";

type RateRule = {
  id: string;
  title: string;
  currency: Currency;
  amount: number;
  days: number;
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
  trainingGarnish?: boolean;
  canTrainingGarnish?: boolean;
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
  title?: string | null;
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
  const [selectedRuleId, setSelectedRuleId] = useState<string | null>(null);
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

  const selectedRule = useMemo(
    () => rates.find((r) => r.id === selectedRuleId) || null,
    [rates, selectedRuleId],
  );
  const amount = selectedRule
    ? selectedRule.amount
    : Math.trunc(Number(String(amountStr).replace(/\s/g, "")) || 0);
  const days = selectedRule
    ? selectedRule.days
    : Math.trunc(Number(String(daysStr).replace(/\s/g, "")) || 0);
  const activeCurrency = selectedRule ? selectedRule.currency : currency;

  const liveQuote = useMemo(() => {
    if (amount < 1 || days < 1) return null;
    const rule =
      selectedRule ||
      rates.find(
        (r) =>
          r.currency === activeCurrency &&
          r.amount === amount &&
          r.days === days,
      ) ||
      null;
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
      title: rule?.title || null,
      schedule,
    };
  }, [amount, days, activeCurrency, rates, selectedRule]);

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
                    : e === "no_miss"
                      ? "Нужен хотя бы 1 пропуск платежа"
                      : e === "staff_seat"
                        ? "Глава и зам на счётчик не ставятся"
                        : e === "currency"
                          ? "Счётчик только для кредитов в $"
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
          onClick={() => {
            setSelectedRuleId(rates[0]?.id || null);
            if (rates[0]) {
              setCurrency(rates[0].currency);
              setAmountStr(String(rates[0].amount));
              setDaysStr(String(rates[0].days));
            }
            setModal(true);
          }}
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

          <h3>Кредитные пакеты (название → сумма / дни / %)</h3>
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Название</th>
                  <th>Валюта</th>
                  <th>Сумма</th>
                  <th>Дней</th>
                  <th>%</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {editRates.map((r, i) => (
                  <tr key={r.id || i}>
                    <td>
                      <input
                        value={r.title}
                        placeholder="Название"
                        onChange={(e) => {
                          const next = [...editRates];
                          next[i] = { ...r, title: e.target.value };
                          setEditRates(next);
                        }}
                      />
                    </td>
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
                        value={r.amount}
                        onChange={(e) => {
                          const next = [...editRates];
                          next[i] = {
                            ...r,
                            amount: Number(e.target.value) || 0,
                          };
                          setEditRates(next);
                        }}
                      />
                    </td>
                    <td>
                      <input
                        value={r.days}
                        onChange={(e) => {
                          const next = [...editRates];
                          next[i] = {
                            ...r,
                            days: Number(e.target.value) || 1,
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
                    title: "Новый пакет",
                    currency: "BBC",
                    amount: 50_000,
                    days: 14,
                    percent: 5,
                  },
                ])
              }
            >
              + пакет
            </button>
            <button
              type="button"
              className="btn primary"
              disabled={busy}
              onClick={() => void post({ action: "saveRates", rules: editRates })}
            >
              Сохранить пакеты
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
                  {c.trainingGarnish
                    ? " · на счётчике: ЗП с тренировок → в долг"
                    : ""}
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
              {isBanker ? <th></th> : null}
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
                    {c.trainingGarnish ? (
                      <div className="muted">на счётчике · ЗП → долг</div>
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
                  {isBanker ? (
                    <td>
                      {c.trainingGarnish ? (
                        <button
                          type="button"
                          className="btn"
                          disabled={busy}
                          title="Снять со счётчика"
                          onClick={() =>
                            void post({
                              action: "garnish",
                              id: c.id,
                              enabled: false,
                            })
                          }
                        >
                          снять
                        </button>
                      ) : c.canTrainingGarnish ? (
                        <button
                          type="button"
                          className="btn primary"
                          disabled={busy}
                          title="ЗП с тренировок → в погашение долга"
                          onClick={() =>
                            void post({
                              action: "garnish",
                              id: c.id,
                              enabled: true,
                            })
                          }
                        >
                          на счётчик
                        </button>
                      ) : null}
                    </td>
                  ) : null}
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={isBanker ? 8 : 7} className="muted">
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
            <p className="muted" style={{ marginTop: 0 }}>
              Выбери пакет по названию — сумма, срок и % подставятся сами.
            </p>
            <div className="market-bank-packs" role="list">
              {rates.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  role="listitem"
                  className={`market-bank-pack${
                    selectedRuleId === r.id ? " is-on" : ""
                  }`}
                  onClick={() => {
                    setSelectedRuleId(r.id);
                    setCurrency(r.currency);
                    setAmountStr(String(r.amount));
                    setDaysStr(String(r.days));
                  }}
                >
                  <strong>{r.title}</strong>
                  <span>
                    {money(r.amount)} {curMark(r.currency)}
                  </span>
                  <span>
                    {r.days} дн. · {r.percent}%
                  </span>
                </button>
              ))}
            </div>
            {!rates.length ? (
              <p className="muted">Банкир ещё не выставил пакеты.</p>
            ) : null}
            {quote && selectedRuleId ? (
              <div className="market-bank-quote">
                <p>
                  Пакет:{" "}
                  <strong>
                    {selectedRule?.title || "—"}
                  </strong>
                </p>
                <p>
                  Ставка: <strong>{quote.ratePct}%</strong>
                </p>
                <p>
                  К возврату: <strong>{money(quote.totalDue)}</strong>{" "}
                  {curMark(activeCurrency)}
                </p>
                <p>
                  Ежедневно в 01:00 МСК:{" "}
                  <strong>
                    {money(quote.dailyPayment)} {curMark(activeCurrency)}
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
                            {money(s.amount)} {curMark(activeCurrency)}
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
            ) : (
              <p className="muted">Выбери пакет выше.</p>
            )}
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
                disabled={busy || !quote || !selectedRuleId}
                onClick={async () => {
                  const ok = await post({
                    action: "apply",
                    currency: activeCurrency,
                    amount,
                    days,
                    ruleId: selectedRuleId,
                  });
                  if (ok) {
                    setModal(false);
                    setSelectedRuleId(null);
                  }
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
