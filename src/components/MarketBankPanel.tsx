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
  customRequest?: boolean;
  needsKeechApprove?: boolean;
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

type DepositPreset = {
  key: "week" | "month" | "season";
  title: string;
  days: number;
  minAmount: number;
  maxAmount: number;
  percentBbc: number;
  percentBd: number;
};

type DepositRow = {
  id: string;
  nick?: string | null;
  currency: string;
  presetKey: string;
  principal: number;
  accrued: number;
  ratePct: number;
  days: number;
  status: string;
  payFrom: string;
  startedAt: string;
  maturesAt: string;
  elapsedDays: number;
  canEarlyClose?: boolean;
};

function money(n: number) {
  return n.toLocaleString("ru-RU");
}

function statusRu(s: string) {
  if (s === "pending") return "заявка";
  if (s === "offered") return "оффер";
  if (s === "rejected") return "отклонена";
  if (s === "active") return "идёт";
  if (s === "paid") return "погашен";
  if (s === "defaulted") return "дефолт";
  if (s === "matured") return "закрыт по сроку";
  if (s === "closed_early") return "досрочно";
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
  const [isNamedBanker, setIsNamedBanker] = useState(false);
  const [isKeech, setIsKeech] = useState(false);
  const [factionSeat, setFactionSeat] = useState<string | null>(null);
  const [rates, setRates] = useState<RateRule[]>([]);
  const [mine, setMine] = useState<CreditRow[]>([]);
  const [pending, setPending] = useState<CreditRow[]>([]);
  const [borrowers, setBorrowers] = useState<CreditRow[]>([]);
  const [history, setHistory] = useState<CreditRow[]>([]);
  const [depositPresets, setDepositPresets] = useState<DepositPreset[]>([]);
  const [editDepositPresets, setEditDepositPresets] = useState<DepositPreset[]>(
    []
  );
  const [myDeposits, setMyDeposits] = useState<DepositRow[]>([]);
  const [activeDeposits, setActiveDeposits] = useState<DepositRow[]>([]);
  const [depPresetKey, setDepPresetKey] = useState<"week" | "month" | "season">(
    "week"
  );
  const [depCurrency, setDepCurrency] = useState<Currency>("BBC");
  const [depAmountStr, setDepAmountStr] = useState("10000");
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [modal, setModal] = useState(false);
  const [currency, setCurrency] = useState<Currency>("BBC");
  const [amountStr, setAmountStr] = useState("10000");
  const [daysStr, setDaysStr] = useState("14");
  const [selectedRuleId, setSelectedRuleId] = useState<string | null>(null);
  const [customMode, setCustomMode] = useState(false);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [rejectId, setRejectId] = useState<string | null>(null);
  const [rejectComment, setRejectComment] = useState("");
  const [offerPctById, setOfferPctById] = useState<Record<string, string>>({});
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
      setIsNamedBanker(Boolean(data.isNamedBanker));
      setIsKeech(Boolean(data.isKeech));
      setFactionSeat(
        typeof data.factionSeat === "string" ? data.factionSeat : null
      );
      setRates(Array.isArray(data.rates) ? data.rates : []);
      setEditRates(Array.isArray(data.rates) ? data.rates : []);
      setMine(Array.isArray(data.mine) ? data.mine : []);
      setPending(Array.isArray(data.pending) ? data.pending : []);
      setBorrowers(Array.isArray(data.borrowers) ? data.borrowers : []);
      setHistory(Array.isArray(data.history) ? data.history : []);
      const presets = Array.isArray(data.depositPresets)
        ? (data.depositPresets as DepositPreset[])
        : [];
      setDepositPresets(presets);
      setEditDepositPresets(presets);
      setMyDeposits(Array.isArray(data.myDeposits) ? data.myDeposits : []);
      setActiveDeposits(
        Array.isArray(data.activeDeposits) ? data.activeDeposits : []
      );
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
    () =>
      customMode
        ? null
        : rates.find((r) => r.id === selectedRuleId) || null,
    [rates, selectedRuleId, customMode],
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
    if (customMode) {
      return {
        ratePct: 0,
        dailyPayment: Math.max(1, Math.ceil(amount / days)),
        totalDue: amount,
        individual: true,
        title: "Своя сумма",
        schedule: [] as Array<{ day: number; amount: number }>,
      };
    }
    const rule =
      selectedRule ||
      rates.find(
        (r) =>
          r.currency === activeCurrency &&
          r.amount === amount &&
          r.days === days,
      ) ||
      null;
    if (!rule) return null;
    const pct = rule.percent;
    const totalDue = Math.max(amount, Math.ceil((amount * (100 + pct)) / 100));
    const dailyPayment = Math.max(1, Math.ceil(totalDue / days));
    return {
      ratePct: pct,
      dailyPayment,
      totalDue,
      individual: false,
      title: rule.title,
      schedule: [] as Array<{ day: number; amount: number }>,
    };
  }, [amount, days, activeCurrency, rates, selectedRule, customMode]);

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
            ? "У тебя уже есть заявка или оффер на рассмотрении"
            : e === "bank_low"
              ? "В кассе банка не хватает средств"
              : e === "insufficient"
                ? "Не хватает средств"
                : e === "comment"
                  ? "Нужен комментарий отказа"
                  : e === "forbidden"
                    ? "Только банкир"
                    : e === "keech_only"
                      ? "Кредит Pymba одобряет только Keech"
                      : e === "need_offer"
                        ? "По своей сумме сначала выставь % и отправь оффер"
                        : e === "rate"
                          ? "Процент от 0 до 200"
                          : e === "rule"
                            ? "Выбери пакет или свою сумму"
                            : e === "no_miss"
                              ? "Нужен хотя бы 1 пропуск платежа"
                              : e === "staff_seat"
                                ? "Глава и зам на счётчик не ставятся"
                                : e === "preset"
                                  ? "Выбери пресет вклада"
                                  : e === "amount"
                                    ? "Сумма вне диапазона пресета"
                                    : e === "treasury_low"
                                      ? "В казне фракции не хватает $"
                                      : e === "not_active"
                                        ? "Вклад уже закрыт"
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
          <p className="market-cases-kicker">КАССА · КРЕДИТЫ · ВКЛАДЫ</p>
          <h2>Банк</h2>
          <p className="muted">
            Банкир — Pymba. Кредиты и вклады (Неделя / Месяц / Сезон). % на
            пресеты вкладов ставит только Pymba; на уже открытых вкладах и
            кредитах % не меняется. Досрочно — штраф = весь накопленный %.
            Платежи и начисления в 01:00 МСК.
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
            setCustomMode(false);
            setSelectedRuleId(rates[0]?.id || null);
            if (rates[0]) {
              setCurrency(rates[0].currency);
              setAmountStr(String(rates[0].amount));
              setDaysStr(String(rates[0].days));
            } else {
              setAmountStr("50000");
              setDaysStr("14");
            }
            setModal(true);
          }}
          disabled={busy}
        >
          Взять кредит
        </button>
      </div>

      <div className="market-bank-deposits">
        <h3>Вклады</h3>
        <p className="muted">
          Сумма своя в диапазоне пресета. Глава/зам кладут $ с казны фракции,
          остальные и BBC — с личного. До срока вернуть можно только со
          штрафом (весь накопленный %).
        </p>
        <div className="market-bank-packs" role="list">
          {depositPresets.map((p) => {
            const pct = depCurrency === "BD" ? p.percentBd : p.percentBbc;
            return (
              <button
                key={p.key}
                type="button"
                role="listitem"
                className={`market-bank-pack${
                  depPresetKey === p.key ? " is-on" : ""
                }`}
                onClick={() => setDepPresetKey(p.key)}
              >
                <strong>{p.title}</strong>
                <span>{p.days} дн.</span>
                <span>
                  {pct}% · от {money(p.minAmount)} до {money(p.maxAmount)}
                </span>
              </button>
            );
          })}
        </div>
        <div className="market-bank-xfer">
          <select
            value={depCurrency}
            onChange={(e) => setDepCurrency(e.target.value as Currency)}
          >
            <option value="BBC">BBC</option>
            <option value="BD">$</option>
          </select>
          <input
            value={depAmountStr}
            onChange={(e) => setDepAmountStr(e.target.value)}
            placeholder="сумма"
            inputMode="numeric"
          />
          <button
            type="button"
            className="btn primary"
            disabled={busy}
            onClick={() =>
              void post({
                action: "openDeposit",
                presetKey: depPresetKey,
                currency: depCurrency,
                amount: Number(String(depAmountStr).replace(/\s/g, "")),
              })
            }
          >
            Открыть вклад
            {factionSeat === "LEADER" || factionSeat === "DEPUTY"
              ? depCurrency === "BD"
                ? " · казна"
                : " · личный"
              : ""}
          </button>
        </div>

        <h4>Мои вклады</h4>
        {!myDeposits.length ? (
          <p className="muted">Пока нет.</p>
        ) : (
          <ul className="market-bank-mine">
            {myDeposits.map((d) => (
              <li key={d.id}>
                <strong>
                  {d.presetKey === "week"
                    ? "Неделя"
                    : d.presetKey === "month"
                      ? "Месяц"
                      : "Сезон"}
                </strong>{" "}
                · {money(d.principal)} {curMark(d.currency)} · {d.ratePct}% ·{" "}
                {d.elapsedDays}/{d.days} дн. · накопл.{" "}
                {money(d.accrued)} {curMark(d.currency)} · {statusRu(d.status)}
                {d.payFrom === "treasury" ? " · казна" : ""}
                {d.status === "active" ? (
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    onClick={() => {
                      if (
                        !window.confirm(
                          `Досрочно закрыть вклад? Штраф = весь накопленный % (${money(d.accrued)} ${curMark(d.currency)}). На баланс вернётся тело ${money(d.principal)} ${curMark(d.currency)}.`
                        )
                      ) {
                        return;
                      }
                      void post({ action: "earlyCloseDeposit", id: d.id });
                    }}
                  >
                    Забрать досрочно
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>

      {isNamedBanker ? (
        <div className="market-bank-banker">
          <h3>Вклады · % пресетов (только Pymba)</h3>
          <p className="muted">
            Меняешь % и диапазон сумм для новых вкладов. Уже открытые вклады не
            трогаются.
          </p>
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Пресет</th>
                  <th>Дней</th>
                  <th>От</th>
                  <th>До</th>
                  <th>% BBC</th>
                  <th>% $</th>
                </tr>
              </thead>
              <tbody>
                {editDepositPresets.map((p, i) => (
                  <tr key={p.key}>
                    <td>{p.title}</td>
                    <td>{p.days}</td>
                    <td>
                      <input
                        value={p.minAmount}
                        onChange={(e) => {
                          const next = [...editDepositPresets];
                          next[i] = {
                            ...p,
                            minAmount: Number(e.target.value) || 0,
                          };
                          setEditDepositPresets(next);
                        }}
                      />
                    </td>
                    <td>
                      <input
                        value={p.maxAmount}
                        onChange={(e) => {
                          const next = [...editDepositPresets];
                          next[i] = {
                            ...p,
                            maxAmount: Number(e.target.value) || 0,
                          };
                          setEditDepositPresets(next);
                        }}
                      />
                    </td>
                    <td>
                      <input
                        value={p.percentBbc}
                        onChange={(e) => {
                          const next = [...editDepositPresets];
                          next[i] = {
                            ...p,
                            percentBbc: Number(e.target.value) || 0,
                          };
                          setEditDepositPresets(next);
                        }}
                      />
                    </td>
                    <td>
                      <input
                        value={p.percentBd}
                        onChange={(e) => {
                          const next = [...editDepositPresets];
                          next[i] = {
                            ...p,
                            percentBd: Number(e.target.value) || 0,
                          };
                          setEditDepositPresets(next);
                        }}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="market-bank-actions">
            <button
              type="button"
              className="btn primary"
              disabled={busy}
              onClick={() =>
                void post({
                  action: "saveDepositPresets",
                  presets: editDepositPresets,
                })
              }
            >
              Сохранить % вкладов
            </button>
          </div>
          {activeDeposits.length ? (
            <>
              <h4>Активные вклады игроков</h4>
              <ul className="market-bank-pending">
                {activeDeposits.map((d) => (
                  <li key={d.id}>
                    <strong>{d.nick || "—"}</strong> · {money(d.principal)}{" "}
                    {curMark(d.currency)} · {d.ratePct}% · {d.elapsedDays}/
                    {d.days} дн. · +{money(d.accrued)}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </div>
      ) : null}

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
                  {curMark(c.currency)} на {c.days} дн.
                  {c.customRequest ? (
                    <> · <em>своя сумма</em> · ждёт %</>
                  ) : (
                    <>
                      {" "}
                      · {c.ratePct}% · платёж {money(c.dailyPayment)}
                    </>
                  )}
                  {c.payFrom === "treasury" ? " · казна фракции" : ""}
                  {c.needsKeechApprove && !isKeech ? (
                    <p className="market-bank-keech-only muted" role="status">
                      Одобрить кредит Pymba может только Keech
                    </p>
                  ) : null}
                  <div className="market-bank-actions">
                    {c.needsKeechApprove && !isKeech ? (
                      <button
                        type="button"
                        className="btn primary"
                        disabled
                        title="Одобрить кредит Pymba может только Keech"
                      >
                        Одобрить · ждёт Keech
                      </button>
                    ) : c.customRequest ? (
                      <>
                        <input
                          className="market-bank-offer-pct"
                          value={offerPctById[c.id] ?? ""}
                          onChange={(e) =>
                            setOfferPctById((prev) => ({
                              ...prev,
                              [c.id]: e.target.value,
                            }))
                          }
                          placeholder="%"
                          inputMode="decimal"
                          aria-label="Процент оффера"
                        />
                        <button
                          type="button"
                          className="btn primary"
                          disabled={
                            busy ||
                            !String(offerPctById[c.id] ?? "").trim() ||
                            Number(offerPctById[c.id]) < 0
                          }
                          onClick={() =>
                            void post({
                              action: "propose",
                              id: c.id,
                              ratePct: Number(offerPctById[c.id]),
                            })
                          }
                        >
                          Отправить оффер
                        </button>
                      </>
                    ) : (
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
                    )}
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

      {mine.filter((c) => c.status === "offered").length ? (
        <div>
          <h3>Предложение банкира</h3>
          {mine
            .filter((c) => c.status === "offered")
            .map((c) => (
              <div key={c.id} className="market-bank-mine">
                <p>
                  {money(c.amount)} {curMark(c.currency)} на {c.days} дн. ·{" "}
                  <strong>{c.ratePct}%</strong> · к возврату{" "}
                  {money(c.totalDue)} · ежедневно {money(c.dailyPayment)}
                </p>
                <p className="muted">
                  Прими оффер — деньги зачислятся. Отказ закрывает заявку.
                </p>
                <div className="market-bank-actions">
                  <button
                    type="button"
                    className="btn primary"
                    disabled={busy}
                    onClick={() =>
                      void post({
                        action: "respondOffer",
                        id: c.id,
                        accept: true,
                      })
                    }
                  >
                    Принять
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    onClick={() =>
                      void post({
                        action: "respondOffer",
                        id: c.id,
                        accept: false,
                      })
                    }
                  >
                    Отказаться
                  </button>
                </div>
              </div>
            ))}
        </div>
      ) : null}

      {mine.filter((c) => c.status === "pending").length ? (
        <div>
          <h3>Твоя заявка</h3>
          {mine
            .filter((c) => c.status === "pending")
            .map((c) => (
              <div key={c.id} className="market-bank-mine">
                <p>
                  {money(c.amount)} {curMark(c.currency)} на {c.days} дн.
                  {c.customRequest
                    ? " · своя сумма — банкир выставит %"
                    : ` · ${c.ratePct}%`}
                </p>
                <p className="muted">Ожидает решения банкира.</p>
              </div>
            ))}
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
              Пакет — сумма/срок/% сразу. Своя сумма — банкир пришлёт оффер с %.
            </p>
            <div className="market-bank-packs" role="list">
              {rates.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  role="listitem"
                  className={`market-bank-pack${
                    !customMode && selectedRuleId === r.id ? " is-on" : ""
                  }`}
                  onClick={() => {
                    setCustomMode(false);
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
              <p className="muted">Банкир ещё не выставил пакеты — можно свою сумму.</p>
            ) : null}
            <div className="market-bank-custom">
              <button
                type="button"
                className={`market-bank-pack${customMode ? " is-on" : ""}`}
                onClick={() => {
                  setCustomMode(true);
                  setSelectedRuleId(null);
                }}
              >
                <strong>Запросить свою сумму</strong>
                <span>Сумма и дни — банкир выставит %</span>
              </button>
              {customMode ? (
                <div className="market-bank-custom-row">
                  <label>
                    Валюта
                    <select
                      value={currency}
                      onChange={(e) =>
                        setCurrency(e.target.value as Currency)
                      }
                    >
                      <option value="BBC">BBC</option>
                      <option value="BD">$</option>
                    </select>
                  </label>
                  <label>
                    Сумма
                    <input
                      value={amountStr}
                      onChange={(e) => setAmountStr(e.target.value)}
                      inputMode="numeric"
                    />
                  </label>
                  <label>
                    Дней
                    <input
                      value={daysStr}
                      onChange={(e) => setDaysStr(e.target.value)}
                      inputMode="numeric"
                    />
                  </label>
                </div>
              ) : null}
            </div>
            {quote && (selectedRuleId || customMode) ? (
              <div className="market-bank-quote">
                <p>
                  {customMode ? "Запрос" : "Пакет"}:{" "}
                  <strong>
                    {customMode
                      ? "своя сумма"
                      : selectedRule?.title || "—"}
                  </strong>
                </p>
                <p>
                  Ставка:{" "}
                  <strong>
                    {customMode ? "выставит банкир" : `${quote.ratePct}%`}
                  </strong>
                </p>
                {!customMode ? (
                  <>
                    <p>
                      К возврату: <strong>{money(quote.totalDue)}</strong>{" "}
                      {curMark(activeCurrency)}
                    </p>
                    <p>
                      Ежедневно 01:00 МСК:{" "}
                      <strong>
                        {money(quote.dailyPayment)} {curMark(activeCurrency)}
                      </strong>
                    </p>
                  </>
                ) : (
                  <p>
                    Сумма / срок:{" "}
                    <strong>
                      {money(amount)} {curMark(activeCurrency)} · {days} дн.
                    </strong>
                  </p>
                )}
              </div>
            ) : (
              <p className="muted">Выбери пакет или свою сумму.</p>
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
                disabled={
                  busy ||
                  !quote ||
                  (!selectedRuleId && !customMode) ||
                  amount < 1 ||
                  days < 1
                }
                onClick={async () => {
                  const ok = await post({
                    action: "apply",
                    currency: activeCurrency,
                    amount,
                    days,
                    ruleId: customMode ? null : selectedRuleId,
                    custom: customMode,
                  });
                  if (ok) {
                    setModal(false);
                    setSelectedRuleId(null);
                    setCustomMode(false);
                  }
                }}
              >
                {customMode ? "Отправить банкиру" : "Подать заявку"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
