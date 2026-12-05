"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

type HistoryPoint = {
  at: string;
  rate: number;
  bbcSupply: number;
  bdSupply: number;
};

type Props = {
  open: boolean;
  onClose: () => void;
  onExchanged: (opts: {
    bbcBalance: number;
    bdBalance: number;
    msg: string;
  }) => void;
};

function formatRate(n: number): string {
  return n.toLocaleString("ru-RU", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

const FX_HELP = {
  plus: [
    "Меняешь личные BBC ↔ $ в любой момент на площадке",
    "Живой курс в коридоре 40–160 — не улетает в космос от массы BBC",
    "Цель и сырой якорь масс видны под курсом — понятно, куда тянет рынок",
    "График с датой/курсом по наведению и фильтр интервала (календарь, 7д / 30д)",
    "Налог 5% идёт в кассу банка площадки",
  ],
  minus: [
    "Налог 5% всегда сверху или из суммы — учитывай в котировке",
    "За сутки курс сдвигается не больше ±8 — резкого «халявного» скачка не будет",
    "Сырой якорь масс может быть 500+, но обмен идёт по живому курсу в коридоре",
    "Крупный обмен чуть двигает курс против тебя на следующих сделках",
    "Это не рубль и не ЦБ — только внутренняя экономика BB",
  ],
};

function ymdMsk(d = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Moscow",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

function formatPointWhen(iso: string): string {
  try {
    return new Intl.DateTimeFormat("ru-RU", {
      timeZone: "Europe/Moscow",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function daysAgoYmd(days: number): string {
  const d = new Date();
  d.setTime(d.getTime() - days * 24 * 60 * 60 * 1000);
  return ymdMsk(d);
}

function FxRateChart({
  history,
  from,
  to,
  onFromChange,
  onToChange,
  onApplyRange,
  rangeBusy,
}: {
  history: HistoryPoint[];
  from: string;
  to: string;
  onFromChange: (v: string) => void;
  onToChange: (v: string) => void;
  onApplyRange: () => void;
  rangeBusy?: boolean;
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ w: 840, h: 300 });
  const [hover, setHover] = useState<{
    i: number;
    x: number;
    y: number;
  } | null>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const apply = () => {
      const r = el.getBoundingClientRect();
      setSize({
        w: Math.max(320, Math.floor(r.width)),
        h: Math.max(320, Math.min(420, Math.floor(r.width * 0.48))),
      });
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const w = size.w;
  const h = size.h;
  const pad = { t: 28, r: 16, b: 40, l: 52 };
  const pts = history.length
    ? history
    : [{ at: new Date().toISOString(), rate: 40, bbcSupply: 0, bdSupply: 0 }];
  const rates = pts.map((p) => p.rate);
  const minRaw = Math.min(...rates);
  const maxRaw = Math.max(...rates);
  // Запас сверху/снизу, чтобы линия и точка не прилипали к краю.
  const padR = Math.max(1.5, (maxRaw - minRaw) * 0.12, maxRaw * 0.02);
  const minR = minRaw - padR;
  const maxR = maxRaw + padR;
  const span = Math.max(0.01, maxR - minR);
  const innerW = w - pad.l - pad.r;
  const innerH = h - pad.t - pad.b;

  const coords = pts.map((p, i) => {
    const x =
      pad.l +
      (pts.length === 1 ? innerW / 2 : (i / (pts.length - 1)) * innerW);
    const y = pad.t + (1 - (p.rate - minR) / span) * innerH;
    return { x, y, ...p };
  });

  const line = coords
    .map((c, i) => `${i === 0 ? "M" : "L"}${c.x.toFixed(1)},${c.y.toFixed(1)}`)
    .join(" ");
  const area =
    line +
    ` L${coords[coords.length - 1].x.toFixed(1)},${(pad.t + innerH).toFixed(1)}` +
    ` L${coords[0].x.toFixed(1)},${(pad.t + innerH).toFixed(1)} Z`;

  const yTicks = [minR, minR + span / 2, maxR];
  const hoverPt = hover ? coords[hover.i] : null;

  function pickIndex(clientX: number) {
    const el = wrapRef.current;
    if (!el || coords.length === 0) return null;
    const rect = el.getBoundingClientRect();
    const x = ((clientX - rect.left) / Math.max(1, rect.width)) * w;
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < coords.length; i++) {
      const d = Math.abs(coords[i].x - x);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    return best;
  }

  return (
    <div className="market-fx-chart-block">
      <div className="market-fx-chart-toolbar">
        <span className="market-fx-chart-title">История курса · BBC за 1 $</span>
        <div className="market-fx-range" role="group" aria-label="Интервал графика">
          <label className="market-fx-range-field" title="С даты">
            <span className="market-fx-cal-ico" aria-hidden>
              с
            </span>
            <input
              type="date"
              value={from}
              max={to || ymdMsk()}
              onChange={(e) => onFromChange(e.target.value)}
              disabled={rangeBusy}
            />
          </label>
          <span className="muted">—</span>
          <label className="market-fx-range-field" title="По дату">
            <input
              type="date"
              value={to}
              min={from || undefined}
              max={ymdMsk()}
              onChange={(e) => onToChange(e.target.value)}
              disabled={rangeBusy}
            />
          </label>
          <button
            type="button"
            className="btn market-fx-range-apply"
            onClick={onApplyRange}
            disabled={rangeBusy || !from || !to}
          >
            {rangeBusy ? "…" : "Показать"}
          </button>
          <button
            type="button"
            className="btn market-fx-range-preset"
            onClick={() => {
              onFromChange(daysAgoYmd(7));
              onToChange(ymdMsk());
            }}
            disabled={rangeBusy}
          >
            7д
          </button>
          <button
            type="button"
            className="btn market-fx-range-preset"
            onClick={() => {
              onFromChange(daysAgoYmd(30));
              onToChange(ymdMsk());
            }}
            disabled={rangeBusy}
          >
            30д
          </button>
        </div>
      </div>

      <div
        ref={wrapRef}
        className="market-fx-chart-wrap"
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const i = pickIndex(e.clientX);
          if (i == null) return;
          setHover({ i, x: coords[i].x, y: coords[i].y });
        }}
        onTouchStart={(e) => {
          const t = e.touches[0];
          if (!t) return;
          const i = pickIndex(t.clientX);
          if (i == null) return;
          setHover({ i, x: coords[i].x, y: coords[i].y });
        }}
        onTouchMove={(e) => {
          const t = e.touches[0];
          if (!t) return;
          const i = pickIndex(t.clientX);
          if (i == null) return;
          setHover({ i, x: coords[i].x, y: coords[i].y });
        }}
      >
        <svg
          className="market-fx-chart"
          viewBox={`0 0 ${w} ${h}`}
          role="img"
          aria-label="Интерактивный график курса Черничного доллара к BBC"
        >
          <defs>
            <linearGradient id="fxFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="rgba(125, 211, 252, 0.35)" />
              <stop offset="100%" stopColor="rgba(125, 211, 252, 0)" />
            </linearGradient>
          </defs>
          {yTicks.map((t, i) => {
            const y = pad.t + (1 - (t - minR) / span) * innerH;
            return (
              <g key={i}>
                <line
                  x1={pad.l}
                  x2={w - pad.r}
                  y1={y}
                  y2={y}
                  stroke="rgba(148, 163, 184, 0.25)"
                  strokeWidth="1"
                />
                <text
                  x={pad.l - 6}
                  y={y + 3}
                  textAnchor="end"
                  fill="#94a3b8"
                  fontSize="11"
                >
                  {formatRate(t)}
                </text>
              </g>
            );
          })}
          <path d={area} fill="url(#fxFill)" />
          <path
            d={line}
            fill="none"
            stroke="#7dd3fc"
            strokeWidth="2.4"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          {coords.length ? (
            <circle
              cx={coords[coords.length - 1].x}
              cy={coords[coords.length - 1].y}
              r="4"
              fill="#e0f2fe"
              stroke="#38bdf8"
              strokeWidth="1.5"
            />
          ) : null}
          {hoverPt ? (
            <g>
              <line
                x1={hoverPt.x}
                x2={hoverPt.x}
                y1={pad.t}
                y2={pad.t + innerH}
                stroke="rgba(186, 230, 253, 0.55)"
                strokeWidth="1"
                strokeDasharray="4 4"
              />
              <circle
                cx={hoverPt.x}
                cy={hoverPt.y}
                r="5"
                fill="#38bdf8"
                stroke="#e0f2fe"
                strokeWidth="2"
              />
            </g>
          ) : null}
          <text x={pad.l} y={h - 10} fill="#64748b" fontSize="11">
            наведи / коснись точки · {pts.length} снимков
          </text>
        </svg>

        {hoverPt ? (
          <div
            className="market-fx-chart-tip"
            style={{
              left: `${Math.min(
                86,
                Math.max(8, (hoverPt.x / w) * 100)
              )}%`,
              top: `${Math.max(8, (hoverPt.y / h) * 100 - 18)}%`,
            }}
          >
            <strong>1 $ = {formatRate(hoverPt.rate)} BBC</strong>
            <span>{formatPointWhen(hoverPt.at)}</span>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function MarketCurrencyExchangeModal({
  open,
  onClose,
  onExchanged,
}: Props) {
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [rangeBusy, setRangeBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [rate, setRate] = useState(40);
  const [rawRate, setRawRate] = useState(40);
  const [targetRate, setTargetRate] = useState(40);
  const [rateFloor, setRateFloor] = useState(40);
  const [rateCeil, setRateCeil] = useState(160);
  const [baseRate, setBaseRate] = useState(20);
  const [taxRate, setTaxRate] = useState(0.05);
  const [bbcSupply, setBbcSupply] = useState(0);
  const [bdSupply, setBdSupply] = useState(0);
  const [bbcCash, setBbcCash] = useState(0);
  const [bdCash, setBdCash] = useState(0);
  const [bbcBank, setBbcBank] = useState(0);
  const [bdBank, setBdBank] = useState(0);
  const [bbcAssets, setBbcAssets] = useState(0);
  const [bdAssets, setBdAssets] = useState(0);
  const [bbcBalance, setBbcBalance] = useState(0);
  const [bdBalance, setBdBalance] = useState(0);
  const [showTaxPool, setShowTaxPool] = useState(false);
  const [taxBbc, setTaxBbc] = useState(0);
  const [taxBd, setTaxBd] = useState(0);
  const [history, setHistory] = useState<HistoryPoint[]>([]);
  const [rangeFrom, setRangeFrom] = useState(daysAgoYmd(14));
  const [rangeTo, setRangeTo] = useState(ymdMsk());
  const [direction, setDirection] = useState<"bbc_to_bd" | "bd_to_bbc">(
    "bbc_to_bd"
  );
  const [amountStr, setAmountStr] = useState("100");
  const [helpOpen, setHelpOpen] = useState(false);

  const applyPayload = useCallback((data: Record<string, unknown>) => {
    setRate(Number(data.rate) || 40);
    setRawRate(Number(data.rawRate) || Number(data.rate) || 40);
    setTargetRate(Number(data.targetRate) || Number(data.rate) || 40);
    setRateFloor(Number(data.rateFloor) || 40);
    setRateCeil(Number(data.rateCeil) || 160);
    setBaseRate(Number(data.baseRate) || 20);
    setTaxRate(Number(data.taxRate) || 0.05);
    setBbcSupply(Number(data.bbcSupply) || 0);
    setBdSupply(Number(data.bdSupply) || 0);
    setBbcCash(Number(data.bbcCash) || 0);
    setBdCash(Number(data.bdCash) || 0);
    setBbcBank(Number(data.bbcBank) || 0);
    setBdBank(Number(data.bdBank) || 0);
    setBbcAssets(Number(data.bbcAssets) || 0);
    setBdAssets(Number(data.bdAssets) || 0);
    setBbcBalance(Number(data.bbcBalance) || 0);
    setBdBalance(Number(data.bdBalance) || 0);
    setHistory(Array.isArray(data.history) ? (data.history as HistoryPoint[]) : []);
    const canSeeTax = Boolean(data.showTaxPool && data.taxPool);
    setShowTaxPool(canSeeTax);
    if (canSeeTax && data.taxPool && typeof data.taxPool === "object") {
      const pool = data.taxPool as { bbc?: number; bd?: number };
      setTaxBbc(Number(pool.bbc) || 0);
      setTaxBd(Number(pool.bd) || 0);
    }
  }, []);

  const load = useCallback(
    async (opts?: {
      silent?: boolean;
      from?: string;
      to?: string;
      rangeOnly?: boolean;
    }) => {
      const silent = Boolean(opts?.silent);
      const rangeOnly = Boolean(opts?.rangeOnly);
      if (rangeOnly) setRangeBusy(true);
      else if (!silent) {
        setLoading(true);
        setErr(null);
      }
      try {
        const from = opts?.from ?? rangeFrom;
        const to = opts?.to ?? rangeTo;
        const qs = new URLSearchParams();
        if (from) qs.set("from", from);
        if (to) qs.set("to", to);
        const res = await fetch(`/api/bb-coins/exchange?${qs.toString()}`, {
          cache: "no-store",
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          if (!silent) setErr("Не удалось загрузить курс");
          return;
        }
        applyPayload(data);
        if (silent) setErr(null);
      } catch {
        if (!silent) setErr("Сеть недоступна");
      } finally {
        if (rangeOnly) setRangeBusy(false);
        else if (!silent) setLoading(false);
      }
    },
    [applyPayload, rangeFrom, rangeTo]
  );

  useEffect(() => {
    if (!open) return;
    void load();
    const tick = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      void load({ silent: true });
    }, 4000);
    const onFocus = () => void load({ silent: true });
    const onVis = () => {
      if (document.visibilityState === "visible") void load({ silent: true });
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.clearInterval(tick);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [open, load]);

  const amount = Math.trunc(Number(String(amountStr).replace(/\s/g, "")) || 0);
  const taxPct = Math.round(taxRate * 100);

  const quote = useMemo(() => {
    if (amount < 1 || rate <= 0) return null;
    if (direction === "bbc_to_bd") {
      const cost = Math.ceil(amount * rate);
      const tax = Math.max(1, Math.ceil(cost * taxRate));
      const debit = cost + tax;
      return {
        fromLabel: `${debit.toLocaleString("ru-RU")} BBC`,
        toLabel: `${amount.toLocaleString("ru-RU")} $`,
        taxLabel: `налог ${taxPct}%: ${tax.toLocaleString("ru-RU")} BBC`,
        cost: debit,
        get: amount,
      };
    }
    const tax = Math.max(1, Math.ceil(amount * taxRate));
    const convertible = amount - tax;
    if (convertible < 1) return null;
    const get = Math.floor(convertible * rate);
    if (get < 1) return null;
    return {
      fromLabel: `${amount.toLocaleString("ru-RU")} $`,
      toLabel: `${get.toLocaleString("ru-RU")} BBC`,
      taxLabel: `налог ${taxPct}%: ${tax.toLocaleString("ru-RU")} $`,
      cost: amount,
      get,
    };
  }, [amount, rate, direction, taxRate, taxPct]);

  async function submit() {
    setErr(null);
    if (amount < 1) {
      setErr("Укажи сумму больше 0");
      return;
    }
    if (direction === "bbc_to_bd" && quote && quote.cost > bbcBalance) {
      setErr("Не хватает BBC (с учётом налога 5%)");
      return;
    }
    if (direction === "bd_to_bbc" && amount > bdBalance) {
      setErr("Не хватает Черничных долларов");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/bb-coins/exchange", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ direction, amount }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setErr(
          data.error === "insufficient"
            ? "Не хватает средств"
            : data.error === "amount"
              ? "Некорректная сумма"
              : "Обмен не выполнен"
        );
        return;
      }
      const taxBit =
        data.taxAmount && data.taxCurrency
          ? ` · налог ${(data.taxAmount || 0).toLocaleString("ru-RU")} ${
              data.taxCurrency === "BD" ? "$" : "BBC"
            }`
          : "";
      const msg =
        data.direction === "bbc_to_bd"
          ? `Обменял ${(data.spentBbc || 0).toLocaleString("ru-RU")} BBC → ${(data.gotBd || 0).toLocaleString("ru-RU")} $${taxBit}`
          : `Обменял ${(data.spentBd || 0).toLocaleString("ru-RU")} $ → ${(data.gotBbc || 0).toLocaleString("ru-RU")} BBC${taxBit}`;
      setBbcBalance(data.bbcBalance);
      setBdBalance(data.bdBalance);
      if (data.supply) {
        setRate(data.supply.rate);
        setRawRate(Number(data.supply.rawRate) || data.supply.rate);
        setTargetRate(Number(data.supply.targetRate) || data.supply.rate);
        setBbcSupply(data.supply.bbcSupply);
        setBdSupply(data.supply.bdSupply);
        setBbcCash(Number(data.supply.bbcCash) || 0);
        setBdCash(Number(data.supply.bdCash) || 0);
        setBbcBank(Number(data.supply.bbcBank) || 0);
        setBdBank(Number(data.supply.bdBank) || 0);
        setBbcAssets(Number(data.supply.bbcAssets) || 0);
        setBdAssets(Number(data.supply.bdAssets) || 0);
      }
      if (data.taxPool) {
        setShowTaxPool(true);
        setTaxBbc(Number(data.taxPool.bbc) || 0);
        setTaxBd(Number(data.taxPool.bd) || 0);
      }
      onExchanged({
        bbcBalance: data.bbcBalance,
        bdBalance: data.bdBalance,
        msg,
      });
      void load({ silent: true });
    } catch {
      setErr("Сеть недоступна");
    } finally {
      setBusy(false);
    }
  }

  if (!open) return null;

  return (
    <div className="market-wip-modal" role="presentation" onClick={onClose}>
      <div
        className="market-wip-dialog market-fx-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="market-fx-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="market-fx-modal-head">
          <p id="market-fx-title" className="market-wip-title">
            Обмен валюты
          </p>
          <button
            type="button"
            className="market-bank-help-btn"
            aria-label="Плюсы и минусы обмена валюты"
            title="Плюсы и минусы"
            onClick={() => setHelpOpen((v) => !v)}
          >
            ?
          </button>
        </div>

        {helpOpen ? (
          <div className="market-bank-help market-fx-help">
            <div className="market-bank-help-col is-plus">
              <h4>+</h4>
              <ul>
                {FX_HELP.plus.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </div>
            <div className="market-bank-help-col is-minus">
              <h4>−</h4>
              <ul>
                {FX_HELP.minus.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </div>
          </div>
        ) : null}

        {loading ? (
          <p className="market-bd-buy-text muted">Загрузка курса…</p>
        ) : (
          <>
            <div className="market-fx-rate-head">
              <div>
                <span className="muted">Курс сейчас · live</span>
                <strong className="market-fx-rate-now">
                  1 $ = {formatRate(rate)} BBC
                </strong>
              </div>
              <div className="market-fx-rate-meta muted">
                коридор {rateFloor}–{rateCeil} · цель {formatRate(targetRate)} ·
                сырой якорь масс {formatRate(rawRate)} (база {baseRate}) · налог{" "}
                {taxPct}% · масса BBC {bbcSupply.toLocaleString("ru-RU")} (кэш{" "}
                {bbcCash.toLocaleString("ru-RU")} + банк{" "}
                {bbcBank.toLocaleString("ru-RU")} + предметы{" "}
                {bbcAssets.toLocaleString("ru-RU")}) · масса ${" "}
                {bdSupply.toLocaleString("ru-RU")} (кэш{" "}
                {bdCash.toLocaleString("ru-RU")} + банк{" "}
                {bdBank.toLocaleString("ru-RU")} + предметы{" "}
                {bdAssets.toLocaleString("ru-RU")})
              </div>
            </div>

            <FxRateChart
              history={history}
              from={rangeFrom}
              to={rangeTo}
              onFromChange={setRangeFrom}
              onToChange={setRangeTo}
              rangeBusy={rangeBusy}
              onApplyRange={() => {
                void load({
                  rangeOnly: true,
                  from: rangeFrom,
                  to: rangeTo,
                });
              }}
            />

            <div className="market-fx-wallets">
              <span>
                Твой BBC: <strong>{bbcBalance.toLocaleString("ru-RU")}</strong>
              </span>
              <span>
                Твой $: <strong>{bdBalance.toLocaleString("ru-RU")}</strong>
              </span>
            </div>

            {showTaxPool ? (
              <div className="market-fx-tax-pool" aria-label="Счёт налога">
                <span className="muted">
                  Налог обмена → касса банка (накоплено)
                </span>
                <div className="market-fx-tax-pool-row">
                  <span>
                    BBC: <strong>{taxBbc.toLocaleString("ru-RU")}</strong>
                  </span>
                  <span>
                    $: <strong>{taxBd.toLocaleString("ru-RU")}</strong>
                  </span>
                </div>
              </div>
            ) : null}

            <div className="market-fx-dirs" role="group" aria-label="Направление">
              <button
                type="button"
                className={direction === "bbc_to_bd" ? "is-on" : ""}
                onClick={() => setDirection("bbc_to_bd")}
                disabled={busy}
              >
                BBC → $
              </button>
              <button
                type="button"
                className={direction === "bd_to_bbc" ? "is-on" : ""}
                onClick={() => setDirection("bd_to_bbc")}
                disabled={busy}
              >
                $ → BBC
              </button>
            </div>

            <label className="market-fx-amount">
              <span className="muted">
                {direction === "bbc_to_bd"
                  ? "Сколько $ купить"
                  : "Сколько $ продать"}
              </span>
              <input
                type="text"
                inputMode="numeric"
                value={amountStr}
                onChange={(e) => setAmountStr(e.target.value)}
                disabled={busy}
              />
            </label>

            {quote ? (
              <div className="market-fx-quote-block">
                <p className="market-bd-buy-text market-fx-quote">
                  {quote.fromLabel} → {quote.toLabel}
                </p>
                <p className="market-fx-tax-line muted">{quote.taxLabel}</p>
              </div>
            ) : null}
          </>
        )}

        {err ? <p className="market-fx-err">{err}</p> : null}

        <div className="market-bd-buy-actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Закрыть
          </button>
          <button
            type="button"
            className="btn primary"
            onClick={() => void submit()}
            disabled={busy || loading || !quote}
          >
            {busy ? "Обмен…" : "Обменять"}
          </button>
        </div>
      </div>
    </div>
  );
}
