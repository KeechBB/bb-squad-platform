"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  dailyInterestApprox,
  depositRateBasisLabel,
  totalTermInterest,
} from "@/lib/bankDepositInterest";
import { MarketBbClanStub } from "@/components/MarketBbClanStub";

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
  createdAt?: string;
};

type LedgerKind = "credit" | "deposit";
type LedgerRow = {
  id: string;
  kind: LedgerKind;
  nick: string;
  currency: string;
  amount: number;
  ratePct: number;
  days: number;
  status: string;
  detail: string;
  createdAt: string;
  sortAmount: number;
  credit?: CreditRow;
  deposit?: DepositRow;
};

type ModalKind = "credit" | "deposit" | null;
type HelpKind = "credit" | "deposit" | null;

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

function presetTitle(key: string) {
  if (key === "week") return "Неделя";
  if (key === "month") return "Месяц";
  if (key === "season") return "Сезон";
  return key;
}

const CREDIT_MULTI_SUM_LIMIT = 1_000_000;
const CREDIT_HISTORY_AMOUNT = 5_000_000;
const CREDIT_HISTORY_MIN_DAYS = 30;
const CREDIT_ABS_MAX = 10_000_000;

const CREDIT_HELP = {
  plus: [
    "Быстрые BBC или $ без ожидания зарплаты",
    "Готовые пакеты: сумма, срок и % уже зафиксированы",
    "Своя сумма — банкир пришлёт оффер с процентом",
    "BBC на личный; $ у главы/зама — выбор: личный или казна",
    "Глава/зам, личный кредит $: нет на личном → платёж с казны",
    "Можно вернуть всё досрочно одной кнопкой",
  ],
  minus: [
    "Ежедневный платёж в 01:00 МСК (тело + % за весь срок)",
    "Два кредита сразу — только если сумма всех < 1 млн; от 1 млн — только один",
    "Свыше 5 млн — нужна история: любой кредит ≥30 дней без просрочек",
    "Пропуски с казны → аукцион MEMBER фракции",
    "Пропуск $ у бойца → банкир может поставить «на счётчик» (ЗП → долг)",
    "% считается за весь срок, не «в день»",
  ],
};

const CREDIT_RULE_MODALS: Record<
  "multi_large" | "multi_max" | "need_history",
  { title: string; body: string }
> = {
  multi_large: {
    title: "Два кредита и лимит 1 млн",
    body:
      "Нельзя держать два кредита, если сумма больше 1 млн. Два кредита сразу — только когда вместе они меньше 1 млн. Кредит от 1 млн — только один открытый.",
  },
  multi_max: {
    title: "Уже два кредита",
    body:
      "Одновременно можно иметь максимум два кредита, и только если их сумма меньше 1 млн. Сначала погаси или дождись решения по текущим.",
  },
  need_history: {
    title: "Нужна кредитная история",
    body:
      "Сумму больше 5 млн можно взять только после кредитной истории в банке: попользуйся любым кредитом больше 30 дней без просрочек. Потом лимит откроется.",
  },
};

const DEPOSIT_HELP = {
  plus: [
    "Три срока: Неделя / Месяц / Сезон",
    "Неделя: % за весь срок; Месяц и Сезон: % в месяц (не годовой)",
    "% капает на кошелёк каждый день около 01:00 МСК",
    "В конце срока возвращается тело (% уже выплачены по дням)",
    "Глава/зам для $ выбирают: личный кошелёк или казна",
  ],
  minus: [
    "Тело заморожено до конца срока",
    "Досрочно — тело назад; уже выплаченные дневные % остаются",
    "% платит касса банка — если пуста, тик ждёт завтра",
    "На уже открытом вкладе ставка не меняется, даже если банкир крутит пресет",
  ],
};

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
  const [depositLedger, setDepositLedger] = useState<DepositRow[]>([]);
  const [depPresetKey, setDepPresetKey] = useState<"week" | "month" | "season">(
    "week"
  );
  const [depCurrency, setDepCurrency] = useState<Currency>("BBC");
  const [depAmountStr, setDepAmountStr] = useState("10000");
  const [depPayFrom, setDepPayFrom] = useState<"personal" | "treasury">(
    "personal"
  );
  const [creditPayFrom, setCreditPayFrom] = useState<"personal" | "treasury">(
    "personal"
  );
  const [ledgerPage, setLedgerPage] = useState(1);
  const LEDGER_PAGE_SIZE = 10;
  const [modal, setModal] = useState<ModalKind>(null);
  const [help, setHelp] = useState<HelpKind>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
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
  const [ruleBlock, setRuleBlock] = useState<
    null | "multi_large" | "multi_max" | "need_history"
  >(null);
  const [creditPolicy, setCreditPolicy] = useState({
    multiSumLimit: CREDIT_MULTI_SUM_LIMIT,
    historyAmount: CREDIT_HISTORY_AMOUNT,
    historyMinDays: CREDIT_HISTORY_MIN_DAYS,
    absMax: CREDIT_ABS_MAX,
    hasHistory: false,
  });
  const [xferDir, setXferDir] = useState<"to_bank" | "from_bank">("to_bank");
  const [xferCur, setXferCur] = useState<Currency>("BBC");
  const [xferAmt, setXferAmt] = useState("");
  const [editRates, setEditRates] = useState<RateRule[]>([]);
  const [bbDenied, setBbDenied] = useState(false);
  const [deskOpen, setDeskOpen] = useState(false);
  const [deskTab, setDeskTab] = useState<
    "credits" | "deposits" | "cash" | "fees"
  >("credits");
  const [deskLoading, setDeskLoading] = useState(false);
  const [deskErr, setDeskErr] = useState<string | null>(null);
  const [desk, setDesk] = useState<{
    credits: Array<Record<string, unknown>>;
    deposits: Array<Record<string, unknown>>;
    fees?: Array<Record<string, unknown>>;
    feesTotal?: number;
    feesTotalBd?: number;
    feesTotalBbc?: number;
    cash: Array<Record<string, unknown>>;
    pool?: { bbc: number; bd: number };
  } | null>(null);

  const [nickQ, setNickQ] = useState("");
  const [kindFilter, setKindFilter] = useState<"all" | LedgerKind>("all");
  const [statusFilter, setStatusFilter] = useState<
    "all" | "active" | "pending" | "closed"
  >("all");
  const [sortKey, setSortKey] = useState<
    "date" | "amount" | "nick" | "status" | "kind"
  >("date");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  const load = useCallback(async () => {
    setErr(null);
    try {
      const res = await fetch(`/api/bb-coins/bank`, {
        cache: "no-store",
      });
      const data = await res.json();
      if (res.status === 403 || data.access === false || data.error === "bb_only") {
        setBbDenied(true);
        setLoading(false);
        return;
      }
      if (!res.ok || !data.ok) {
        setErr("Не удалось загрузить банк");
        return;
      }
      setBbDenied(false);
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
      setDepositLedger(
        Array.isArray(data.depositLedger) ? data.depositLedger : []
      );
      const pol = data.creditPolicy as
        | {
            multiSumLimit?: number;
            historyAmount?: number;
            historyMinDays?: number;
            absMax?: number;
            hasHistory?: boolean;
          }
        | undefined;
      setCreditPolicy({
        multiSumLimit: Number(pol?.multiSumLimit) || CREDIT_MULTI_SUM_LIMIT,
        historyAmount: Number(pol?.historyAmount) || CREDIT_HISTORY_AMOUNT,
        historyMinDays: Number(pol?.historyMinDays) || CREDIT_HISTORY_MIN_DAYS,
        absMax: Number(pol?.absMax) || CREDIT_ABS_MAX,
        hasHistory: Boolean(pol?.hasHistory),
      });
    } catch {
      setErr("Сеть недоступна");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const loadDesk = useCallback(async () => {
    setDeskLoading(true);
    setDeskErr(null);
    try {
      const res = await fetch(`/api/bb-coins/bank?view=desk`, {
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setDeskErr(
          data?.error === "forbidden"
            ? "Только для Keech и Pymba"
            : "Не удалось открыть пульт"
        );
        setDesk(null);
        return;
      }
      setDesk({
        credits: Array.isArray(data.credits) ? data.credits : [],
        deposits: Array.isArray(data.deposits) ? data.deposits : [],
        fees: Array.isArray(data.fees) ? data.fees : [],
        feesTotal: Number(data.feesTotal) || 0,
        feesTotalBd: Number(data.feesTotalBd ?? data.feesTotal) || 0,
        feesTotalBbc: Number(data.feesTotalBbc) || 0,
        cash: Array.isArray(data.cash) ? data.cash : [],
        pool: data.pool,
      });
    } catch {
      setDeskErr("Сеть недоступна");
      setDesk(null);
    } finally {
      setDeskLoading(false);
    }
  }, []);

  const openDesk = () => {
    setDeskOpen(true);
    setDeskTab("credits");
    void loadDesk();
  };

  const selectedRule = useMemo(
    () =>
      customMode
        ? null
        : rates.find((r) => r.id === selectedRuleId) || null,
    [rates, selectedRuleId, customMode]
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
          r.days === days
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
        if (
          e === "multi_large" ||
          e === "multi_max" ||
          e === "need_history"
        ) {
          setRuleBlock(e);
          return false;
        }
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
                                    ? "Сумма вне диапазона или выше лимита"
                                    : e === "treasury_low"
                                      ? "В казне фракции не хватает $"
                                      : e === "treasury_bbc"
                                        ? "Казна фракции только в $ — выбери $ или личный счёт"
                                        : e === "no_faction"
                                          ? "Нет фракции для казны"
                                      : e === "not_active"
                                        ? "Кредит или вклад уже закрыт"
                                        : e === "amount"
                                          ? "Укажи сумму погашения"
                                        : e === "currency"
                                          ? "Счётчик только для кредитов в $"
                                          : "Операция не выполнена"
        );
        return false;
      }
      await load();
      return true;
    } catch {
      setErr("Сеть недоступна");
      return false;
    } finally {
      setBusy(false);
    }
  }

  const isFactionStaff =
    factionSeat === "LEADER" || factionSeat === "DEPUTY";

  const openCreditModal = () => {
    setCustomMode(false);
    setSelectedRuleId(rates[0]?.id || null);
    if (rates[0]) {
      setCurrency(rates[0].currency);
      setAmountStr(String(rates[0].amount));
      setDaysStr(String(rates[0].days));
      setCreditPayFrom(
        rates[0].currency === "BD" && isFactionStaff ? "personal" : "personal"
      );
    } else {
      setAmountStr("50000");
      setDaysStr("14");
      setCreditPayFrom("personal");
    }
    setHelp(null);
    setModal("credit");
  };

  const openDepositModal = () => {
    setDepPresetKey(depositPresets[0]?.key || "week");
    setDepCurrency("BBC");
    setDepAmountStr("10000");
    setDepPayFrom("personal");
    setHelp(null);
    setModal("deposit");
  };

  const ledgerRows = useMemo(() => {
    const rows: LedgerRow[] = [];
    const creditSeen = new Set<string>();

    const pushCredit = (c: CreditRow) => {
      if (creditSeen.has(c.id)) return;
      creditSeen.add(c.id);
      rows.push({
        id: `c-${c.id}`,
        kind: "credit",
        nick: c.nick || "—",
        currency: c.currency,
        amount: c.amount,
        ratePct: c.ratePct,
        days: c.days,
        status: c.status,
        detail:
          c.status === "active"
            ? `остаток ${money(c.remaining)}`
            : c.customRequest
              ? "своя сумма"
              : `платёж ${money(c.dailyPayment)}/д`,
        createdAt: c.createdAt,
        sortAmount: c.amount,
        credit: c,
      });
    };

    for (const c of borrowers) pushCredit(c);
    for (const c of pending) pushCredit(c);
    for (const c of mine) pushCredit(c);
    for (const c of history) pushCredit(c);

    const depSeen = new Set<string>();
    const pushDep = (d: DepositRow, nickFallback?: string) => {
      if (depSeen.has(d.id)) return;
      depSeen.add(d.id);
      rows.push({
        id: `d-${d.id}`,
        kind: "deposit",
        nick: d.nick || nickFallback || "—",
        currency: d.currency,
        amount: d.principal,
        ratePct: d.ratePct,
        days: d.days,
        status: d.status,
        detail:
          d.status === "active"
            ? `+${money(d.accrued)} · ${d.elapsedDays}/${d.days} дн.`
            : presetTitle(d.presetKey),
        createdAt: d.createdAt || d.startedAt || d.maturesAt,
        sortAmount: d.principal,
        deposit: d,
      });
    };

    for (const d of activeDeposits) pushDep(d);
    for (const d of depositLedger) pushDep(d);
    for (const d of myDeposits) pushDep(d);

    return rows;
  }, [borrowers, pending, mine, history, activeDeposits, depositLedger, myDeposits]);

  const filteredLedger = useMemo(() => {
    const q = nickQ.trim().toLowerCase();
    let rows = ledgerRows.filter((r) => {
      if (kindFilter !== "all" && r.kind !== kindFilter) return false;
      if (statusFilter === "active" && r.status !== "active") return false;
      if (
        statusFilter === "pending" &&
        r.status !== "pending" &&
        r.status !== "offered"
      )
        return false;
      if (
        statusFilter === "closed" &&
        !["paid", "rejected", "matured", "closed_early", "defaulted"].includes(
          r.status
        )
      )
        return false;
      if (q && !r.nick.toLowerCase().includes(q)) return false;
      return true;
    });

    const dir = sortDir === "asc" ? 1 : -1;
    rows = [...rows].sort((a, b) => {
      if (sortKey === "amount") return (a.sortAmount - b.sortAmount) * dir;
      if (sortKey === "nick")
        return a.nick.localeCompare(b.nick, "ru") * dir;
      if (sortKey === "status")
        return statusRu(a.status).localeCompare(statusRu(b.status), "ru") * dir;
      if (sortKey === "kind")
        return a.kind.localeCompare(b.kind) * dir;
      const ta = new Date(a.createdAt).getTime() || 0;
      const tb = new Date(b.createdAt).getTime() || 0;
      return (ta - tb) * dir;
    });
    return rows;
  }, [ledgerRows, nickQ, kindFilter, statusFilter, sortKey, sortDir]);

  const ledgerPages = Math.max(
    1,
    Math.ceil(filteredLedger.length / LEDGER_PAGE_SIZE)
  );
  const safeLedgerPage = Math.min(ledgerPage, ledgerPages);
  const pagedLedger = useMemo(() => {
    const start = (safeLedgerPage - 1) * LEDGER_PAGE_SIZE;
    return filteredLedger.slice(start, start + LEDGER_PAGE_SIZE);
  }, [filteredLedger, safeLedgerPage, LEDGER_PAGE_SIZE]);

  useEffect(() => {
    setLedgerPage(1);
  }, [nickQ, kindFilter, statusFilter, sortKey, sortDir]);

  useEffect(() => {
    if (ledgerPage > ledgerPages) setLedgerPage(ledgerPages);
  }, [ledgerPage, ledgerPages]);

  const toggleSort = (key: typeof sortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir(key === "nick" || key === "status" || key === "kind" ? "asc" : "desc");
    }
  };

  const depPreset = depositPresets.find((p) => p.key === depPresetKey) || null;
  const depPct = depPreset
    ? depCurrency === "BD"
      ? depPreset.percentBd
      : depPreset.percentBbc
    : 0;
  const depAmountNum = Math.max(
    0,
    Math.trunc(Number(String(depAmountStr).replace(/\s/g, "")) || 0)
  );
  const depTermInterest =
    depPreset && depAmountNum > 0
      ? totalTermInterest({
          principal: depAmountNum,
          ratePct: depPct,
          days: depPreset.days,
          presetKey: depPreset.key,
        })
      : 0;
  const depDailyApprox =
    depPreset && depAmountNum > 0
      ? dailyInterestApprox({
          principal: depAmountNum,
          ratePct: depPct,
          days: depPreset.days,
          presetKey: depPreset.key,
        })
      : 0;

  const myActiveCredits = mine.filter((c) => c.status === "active");
  const myOffers = mine.filter((c) => c.status === "offered");
  const myPending = mine.filter((c) => c.status === "pending");
  const myActiveDeps = myDeposits.filter((d) => d.status === "active");

  if (bbDenied) {
    return <MarketBbClanStub title="Банк" />;
  }

  return (
    <section className="market-bank" aria-label="Банк">
      <header className="market-bank-head">
        <div className="market-bank-title-row">
          <h2>Банк</h2>
          {isBanker ? (
            <button
              type="button"
              className="market-bank-gear"
              aria-label="Настройки банкира"
              title="Настройки банкира"
              onClick={() => setSettingsOpen(true)}
            >
              ⚙
            </button>
          ) : null}
        </div>
        <div className="market-bank-vault" aria-label="Касса банка">
          <span>
            <em>BBC</em> <strong>{money(pool.bbc)}</strong>
          </span>
          <span>
            <em>$</em> <strong>{money(pool.bd)}</strong>
          </span>
        </div>
      </header>

      {err ? <p className="market-err">{err}</p> : null}
      {loading ? <p className="market-bank-loading">Загрузка…</p> : null}

      <ul
        className={`market-bank-hero-grid${isBanker ? " has-desk" : ""}`}
      >
        <li>
          <button
            type="button"
            className="market-case-card market-bank-hero-card is-deposit"
            onClick={openDepositModal}
            disabled={busy}
          >
            <span className="market-case-badge">Вклад</span>
            <img
              src="/market-bank/bank-card-deposits.jpg"
              alt=""
              className="market-case-art"
            />
            <span className="market-case-name">Вклады</span>
            <span className="market-bank-hero-cta">Открыть</span>
          </button>
        </li>
        <li>
          <button
            type="button"
            className="market-case-card market-bank-hero-card is-credit"
            onClick={openCreditModal}
            disabled={busy}
          >
            <span className="market-case-badge">Кредит</span>
            <img
              src="/market-bank/bank-card-credits.jpg"
              alt=""
              className="market-case-art"
            />
            <span className="market-case-name">Кредиты</span>
            <span className="market-bank-hero-cta">Взять</span>
          </button>
        </li>
        {isBanker ? (
          <li>
            <button
              type="button"
              className="market-case-card market-bank-hero-card is-desk"
              onClick={openDesk}
              disabled={busy}
            >
              <span className="market-case-badge">Пульт</span>
              <img
                src="/market-bank/bank-card-desk.jpg"
                alt=""
                className="market-case-art"
              />
              <span className="market-case-name">Касса · графики</span>
              <span className="market-bank-hero-cta">Открыть</span>
            </button>
          </li>
        ) : null}
      </ul>

      {(myOffers.length ||
        myPending.length ||
        myActiveCredits.length ||
        myActiveDeps.length ||
        (isBanker && pending.length)) ? (
        <div className="market-bank-mine-strip">
          {myOffers.map((c) => (
            <div key={c.id} className="market-bank-chip">
              <strong>Оффер</strong>
              <span>
                {money(c.amount)} {curMark(c.currency)} · {c.ratePct}%
              </span>
              <div className="market-bank-actions">
                <button
                  type="button"
                  className="btn primary"
                  disabled={busy}
                  onClick={() =>
                    void post({ action: "respondOffer", id: c.id, accept: true })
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
          {myPending.map((c) => (
            <div key={c.id} className="market-bank-chip">
              <strong>Заявка</strong>
              <span>
                {money(c.amount)} {curMark(c.currency)} · {c.days} дн.
                {c.customRequest ? " · ждёт %" : ` · ${c.ratePct}%`}
              </span>
            </div>
          ))}
          {myActiveCredits.map((c) => (
            <div key={c.id} className="market-bank-chip is-active">
              <strong>Кредит</strong>
              <span>
                остаток {money(c.remaining)} {curMark(c.currency)} ·{" "}
                {money(c.dailyPayment)}/д
              </span>
              <button
                type="button"
                className="btn primary"
                disabled={busy}
                onClick={() => {
                  const rem = Math.max(0, Math.round(Number(c.remaining) || 0));
                  const raw = window.prompt(
                    `Сколько вернуть? Остаток ${money(rem)} ${curMark(c.currency)}.\nПусто или вся сумма — закрыть кредит целиком.\nЕсли денег меньше остатка — спишется только то, что есть на счёте (без казны).`,
                    String(rem)
                  );
                  if (raw == null) return;
                  const trimmed = String(raw).trim();
                  const amt =
                    trimmed === ""
                      ? rem
                      : Math.trunc(
                          Number(String(trimmed).replace(/\s/g, "").replace(",", "."))
                        );
                  if (!Number.isFinite(amt) || amt < 1) {
                    setErr("Укажи сумму погашения");
                    return;
                  }
                  if (
                    amt >= rem &&
                    !window.confirm(
                      `Вернуть весь долг ${money(rem)} ${curMark(c.currency)}?`
                    )
                  ) {
                    return;
                  }
                  void post({
                    action: "repay",
                    id: c.id,
                    amount: Math.min(amt, rem),
                  });
                }}
              >
                Вернуть долг
              </button>
            </div>
          ))}
          {myActiveDeps.map((d) => (
            <div key={d.id} className="market-bank-chip is-deposit">
              <strong>{presetTitle(d.presetKey)}</strong>
              <span>
                {money(d.principal)} {curMark(d.currency)} · %выпл. +{money(d.accrued)} ·{" "}                {d.elapsedDays}/{d.days} дн.
              </span>
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => {
                  if (
                    !window.confirm(
                      `Досрочно? Вернётся тело ${money(d.principal)} ${curMark(d.currency)}. Уже выплаченные дневные % (${money(d.accrued)}) остаются.`
                    )
                  ) {
                    return;
                  }
                  void post({ action: "earlyCloseDeposit", id: d.id });
                }}
              >
                Забрать досрочно
              </button>
            </div>
          ))}
          {isBanker
            ? pending.map((c) => (
                <div key={`p-${c.id}`} className="market-bank-chip is-pending">
                  <strong>{c.nick}</strong>
                  <span>
                    {money(c.amount)} {curMark(c.currency)} · {c.days} дн.
                    {c.customRequest ? " · своя сумма" : ` · ${c.ratePct}%`}
                  </span>
                  {c.needsKeechApprove && !isKeech ? (
                    <span className="market-bank-keech-only">ждёт Keech</span>
                  ) : (
                    <div className="market-bank-actions">
                      {c.customRequest ? (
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
                            Оффер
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
                  )}
                  {rejectId === c.id ? (
                    <div className="market-bank-reject">
                      <textarea
                        value={rejectComment}
                        onChange={(e) => setRejectComment(e.target.value)}
                        placeholder="Причина отказа"
                        rows={2}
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
                </div>
              ))
            : null}
        </div>
      ) : null}

      <div className="market-bank-ledger">
        <div className="market-bank-ledger-tools">
          <input
            className="market-bank-search"
            value={nickQ}
            onChange={(e) => setNickQ(e.target.value)}
            placeholder="Поиск по нику"
            aria-label="Поиск по нику"
          />
          <select
            value={kindFilter}
            onChange={(e) =>
              setKindFilter(e.target.value as "all" | LedgerKind)
            }
            aria-label="Тип"
          >
            <option value="all">Все</option>
            <option value="credit">Кредиты</option>
            <option value="deposit">Вклады</option>
          </select>
          <select
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(
                e.target.value as "all" | "active" | "pending" | "closed"
              )
            }
            aria-label="Статус"
          >
            <option value="all">Любой статус</option>
            <option value="active">Текущие</option>
            <option value="pending">Заявки / офферы</option>
            <option value="closed">Закрытые</option>
          </select>
        </div>

        <div className="admin-table-wrap market-bank-table-wrap">
          <table className="admin-table market-bank-table">
            <thead>
              <tr>
                <th>
                  <button type="button" onClick={() => toggleSort("kind")}>
                    Тип
                  </button>
                </th>
                <th>
                  <button type="button" onClick={() => toggleSort("nick")}>
                    Ник
                  </button>
                </th>
                <th>
                  <button type="button" onClick={() => toggleSort("amount")}>
                    Сумма
                  </button>
                </th>
                <th>%</th>
                <th>Срок</th>
                <th>
                  <button type="button" onClick={() => toggleSort("status")}>
                    Статус
                  </button>
                </th>
                <th>Детали</th>
                <th>
                  <button type="button" onClick={() => toggleSort("date")}>
                    Когда
                  </button>
                </th>
                {isBanker ? <th></th> : null}
              </tr>
            </thead>
            <tbody>
              {pagedLedger.length ? (
                pagedLedger.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <span
                        className={`market-bank-kind ${
                          r.kind === "deposit" ? "is-dep" : "is-cred"
                        }`}
                      >
                        {r.kind === "deposit" ? "Вклад" : "Кредит"}
                      </span>
                    </td>
                    <td>
                      <strong>{r.nick}</strong>
                    </td>
                    <td className="mono">
                      {money(r.amount)} {curMark(r.currency)}
                    </td>
                    <td>{r.ratePct}%</td>
                    <td>{r.days} дн.</td>
                    <td>{statusRu(r.status)}</td>
                    <td>{r.detail}</td>
                    <td className="mono">
                      {r.createdAt
                        ? new Date(r.createdAt).toLocaleString("ru-RU", {
                            timeZone: "Europe/Moscow",
                            day: "2-digit",
                            month: "2-digit",
                            hour: "2-digit",
                            minute: "2-digit",
                          })
                        : "—"}
                    </td>
                    {isBanker ? (
                      <td>
                        {r.kind === "credit" && r.credit?.status === "active" ? (
                          r.credit.trainingGarnish ? (
                            <button
                              type="button"
                              className="btn"
                              disabled={busy}
                              onClick={() =>
                                void post({
                                  action: "garnish",
                                  id: r.credit!.id,
                                  enabled: false,
                                })
                              }
                            >
                              снять
                            </button>
                          ) : r.credit.canTrainingGarnish ? (
                            <button
                              type="button"
                              className="btn primary"
                              disabled={busy}
                              onClick={() =>
                                void post({
                                  action: "garnish",
                                  id: r.credit!.id,
                                  enabled: true,
                                })
                              }
                            >
                              на счётчик
                            </button>
                          ) : null
                        ) : r.kind === "credit" &&
                          r.credit?.status === "rejected" &&
                          r.credit.rejectComment ? (
                          <button
                            type="button"
                            className="btn"
                            onClick={() =>
                              setReason(r.credit!.rejectComment)
                            }
                          >
                            Причина
                          </button>
                        ) : null}
                      </td>
                    ) : null}
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={isBanker ? 9 : 8}>Нет записей</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="market-bank-pager">
          <button
            type="button"
            className="btn"
            disabled={safeLedgerPage <= 1}
            onClick={() => setLedgerPage((p) => Math.max(1, p - 1))}
          >
            Назад
          </button>
          <span>
            {safeLedgerPage} / {ledgerPages}
            <em className="market-bank-pager-meta">
              {" "}
              · {filteredLedger.length} записей · история закрытых 7 дн.
            </em>
          </span>
          <button
            type="button"
            className="btn"
            disabled={safeLedgerPage >= ledgerPages}
            onClick={() =>
              setLedgerPage((p) => Math.min(ledgerPages, p + 1))
            }
          >
            Дальше
          </button>
        </div>
      </div>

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

      {ruleBlock ? (
        <div
          className="market-wip-modal market-bank-rule-modal"
          onClick={() => setRuleBlock(null)}
        >
          <div
            className="market-wip-dialog market-bank-rule-dialog"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="bank-rule-title"
          >
            <p className="market-wip-title" id="bank-rule-title">
              {CREDIT_RULE_MODALS[ruleBlock].title}
            </p>
            <p className="market-bd-buy-text market-bank-rule-body">
              {CREDIT_RULE_MODALS[ruleBlock].body}
            </p>
            <button
              type="button"
              className="btn primary"
              onClick={() => setRuleBlock(null)}
            >
              Понятно
            </button>
          </div>
        </div>
      ) : null}

      {modal === "credit" ? (
        <div className="market-wip-modal" onClick={() => setModal(null)}>
          <div
            className="market-wip-dialog market-bank-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="market-bank-modal-head">
              <p className="market-wip-title">Кредит</p>
              <button
                type="button"
                className="market-bank-help-btn"
                aria-label="Плюсы и минусы кредита"
                title="Плюсы и минусы"
                onClick={() => setHelp(help === "credit" ? null : "credit")}
              >
                ?
              </button>
            </div>

            {help === "credit" ? (
              <div className="market-bank-help">
                <div className="market-bank-help-col is-plus">
                  <h4>+</h4>
                  <ul>
                    {CREDIT_HELP.plus.map((t) => (
                      <li key={t}>{t}</li>
                    ))}
                  </ul>
                </div>
                <div className="market-bank-help-col is-minus">
                  <h4>−</h4>
                  <ul>
                    {CREDIT_HELP.minus.map((t) => (
                      <li key={t}>{t}</li>
                    ))}
                  </ul>
                </div>
              </div>
            ) : null}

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
                    if (r.currency !== "BD") setCreditPayFrom("personal");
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
            <div className="market-bank-custom">
              <button
                type="button"
                className={`market-bank-pack${customMode ? " is-on" : ""}`}
                onClick={() => {
                  setCustomMode(true);
                  setSelectedRuleId(null);
                }}
              >
                <strong>Своя сумма</strong>
                <span>Банкир выставит %</span>
              </button>
              {customMode ? (
                <div className="market-bank-custom-row">
                  <label>
                    Валюта
                    <select
                      value={currency}
                      onChange={(e) => {
                        const next = e.target.value as Currency;
                        setCurrency(next);
                        if (next !== "BD") setCreditPayFrom("personal");
                      }}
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
            {isFactionStaff && activeCurrency === "BD" ? (
              <div className="market-bank-custom-row">
                <label>
                  Куда зачислить
                  <select
                    value={creditPayFrom}
                    onChange={(e) =>
                      setCreditPayFrom(
                        e.target.value === "treasury" ? "treasury" : "personal"
                      )
                    }
                  >
                    <option value="personal">Личный кошелёк</option>
                    <option value="treasury">Казна фракции</option>
                  </select>
                </label>
              </div>
            ) : null}
            {quote && (selectedRuleId || customMode) ? (
              <div className="market-bank-quote">
                <p>
                  {customMode ? "Запрос" : "Пакет"}:{" "}
                  <strong>
                    {customMode ? "своя сумма" : selectedRule?.title || "—"}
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
                      Ежедневно:{" "}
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
                <p>
                  Счёт:{" "}
                  <strong>
                    {activeCurrency === "BD" &&
                    isFactionStaff &&
                    creditPayFrom === "treasury"
                      ? "казна фракции"
                      : "личный"}
                  </strong>
                </p>
              </div>
            ) : null}
            <div className="market-bd-buy-actions">
              <button
                type="button"
                className="btn"
                onClick={() => setModal(null)}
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
                  const openMine = mine.filter((c) =>
                    ["pending", "offered", "active"].includes(c.status)
                  );
                  const existingSum = openMine.reduce(
                    (s, c) => s + Math.max(0, c.amount),
                    0
                  );
                  if (openMine.length >= 2) {
                    setRuleBlock("multi_max");
                    return;
                  }
                  if (openMine.length >= 1) {
                    const total = existingSum + amount;
                    if (
                      amount >= creditPolicy.multiSumLimit ||
                      existingSum >= creditPolicy.multiSumLimit ||
                      total >= creditPolicy.multiSumLimit
                    ) {
                      setRuleBlock("multi_large");
                      return;
                    }
                  }
                  if (
                    amount > creditPolicy.historyAmount &&
                    !creditPolicy.hasHistory
                  ) {
                    setRuleBlock("need_history");
                    return;
                  }
                  if (amount > creditPolicy.absMax) {
                    setErr(
                      `Максимум ${money(creditPolicy.absMax)} за один кредит`
                    );
                    return;
                  }
                  const ok = await post({
                    action: "apply",
                    currency: activeCurrency,
                    amount,
                    days,
                    ruleId: customMode ? null : selectedRuleId,
                    custom: customMode,
                    payFrom:
                      activeCurrency === "BD" && isFactionStaff
                        ? creditPayFrom
                        : "personal",
                  });
                  if (ok) {
                    setModal(null);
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

      {modal === "deposit" ? (
        <div className="market-wip-modal" onClick={() => setModal(null)}>
          <div
            className="market-wip-dialog market-bank-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="market-bank-modal-head">
              <p className="market-wip-title">Вклад</p>
              <button
                type="button"
                className="market-bank-help-btn"
                aria-label="Плюсы и минусы вклада"
                title="Плюсы и минусы"
                onClick={() => setHelp(help === "deposit" ? null : "deposit")}
              >
                ?
              </button>
            </div>

            {help === "deposit" ? (
              <div className="market-bank-help">
                <div className="market-bank-help-col is-plus">
                  <h4>+</h4>
                  <ul>
                    {DEPOSIT_HELP.plus.map((t) => (
                      <li key={t}>{t}</li>
                    ))}
                  </ul>
                </div>
                <div className="market-bank-help-col is-minus">
                  <h4>−</h4>
                  <ul>
                    {DEPOSIT_HELP.minus.map((t) => (
                      <li key={t}>{t}</li>
                    ))}
                  </ul>
                </div>
              </div>
            ) : null}

            <div className="market-bank-packs" role="list">
              {depositPresets.map((p) => {
                const pct = depCurrency === "BD" ? p.percentBd : p.percentBbc;
                const basis = depositRateBasisLabel(p.key);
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
                      {pct}% {basis} · {money(p.minAmount)}–{money(p.maxAmount)}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="market-bank-custom-row">
              <label>
                Валюта
                <select
                  value={depCurrency}
                  onChange={(e) => {
                    const next = e.target.value as Currency;
                    setDepCurrency(next);
                    if (next !== "BD") setDepPayFrom("personal");
                  }}
                >
                  <option value="BBC">BBC</option>
                  <option value="BD">$</option>
                </select>
              </label>
              <label>
                Сумма
                <input
                  value={depAmountStr}
                  onChange={(e) => setDepAmountStr(e.target.value)}
                  inputMode="numeric"
                />
              </label>
              {isFactionStaff && depCurrency === "BD" ? (
                <label>
                  Откуда
                  <select
                    value={depPayFrom}
                    onChange={(e) =>
                      setDepPayFrom(
                        e.target.value === "treasury" ? "treasury" : "personal"
                      )
                    }
                  >
                    <option value="personal">Личный кошелёк</option>
                    <option value="treasury">Казна фракции</option>
                  </select>
                </label>
              ) : null}
            </div>
            {depPreset ? (
              <div className="market-bank-quote">
                <p>
                  Пресет: <strong>{depPreset.title}</strong>
                </p>
                <p>
                  Срок: <strong>{depPreset.days} дн.</strong>
                </p>
                <p>
                  Ставка:{" "}
                  <strong>
                    {depPct}% {depositRateBasisLabel(depPreset.key)}
                  </strong>
                </p>
                {depAmountNum > 0 ? (
                  <>
                    <p>
                      % за срок: <strong>+{money(depTermInterest)}</strong>
                    </p>
                    <p>
                      ≈ в день: <strong>+{money(depDailyApprox)}</strong>
                    </p>
                  </>
                ) : null}
                <p>
                  Источник:{" "}
                  <strong>
                    {isFactionStaff &&
                    depCurrency === "BD" &&
                    depPayFrom === "treasury"
                      ? "казна фракции"
                      : "личный"}
                  </strong>
                </p>
              </div>
            ) : null}
            <div className="market-bd-buy-actions">
              <button
                type="button"
                className="btn"
                onClick={() => setModal(null)}
                disabled={busy}
              >
                Закрыть
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={busy || !depPreset}
                onClick={async () => {
                  const ok = await post({
                    action: "openDeposit",
                    presetKey: depPresetKey,
                    currency: depCurrency,
                    amount: Number(String(depAmountStr).replace(/\s/g, "")),
                    payFrom:
                      depCurrency === "BD" && isFactionStaff
                        ? depPayFrom
                        : "personal",
                  });
                  if (ok) setModal(null);
                }}
              >
                Открыть вклад
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {deskOpen && isBanker ? (
        <div
          className="profile-match-modal market-bank-desk-modal"
          role="presentation"
          onClick={() => setDeskOpen(false)}
        >
          <div className="profile-match-modal-backdrop" />
          <div
            className="profile-match-modal-panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="bank-desk-title"
            onClick={(e) => e.stopPropagation()}
          >
            <header className="profile-match-modal-head">
              <div>
                <h3 id="bank-desk-title">Пульт кассы</h3>
                <p className="profile-match-modal-sub muted">
                  Keech · Pymba · график кредитов, выплаты вкладов, лог кассы
                  {desk?.pool
                    ? ` · касса BBC ${money(Number(desk.pool.bbc) || 0)} / $ ${money(Number(desk.pool.bd) || 0)}`
                    : ""}
                </p>
              </div>
              <button
                type="button"
                className="profile-match-modal-close"
                onClick={() => setDeskOpen(false)}
              >
                ×
              </button>
            </header>
            <div className="profile-match-modal-body">
              <div className="market-bank-desk-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  className={deskTab === "credits" ? "is-on" : ""}
                  aria-selected={deskTab === "credits"}
                  onClick={() => setDeskTab("credits")}
                >
                  1 · Кредиты → банк
                </button>
                <button
                  type="button"
                  role="tab"
                  className={deskTab === "deposits" ? "is-on" : ""}
                  aria-selected={deskTab === "deposits"}
                  onClick={() => setDeskTab("deposits")}
                >
                  2 · Банк → вклады %
                </button>
                <button
                  type="button"
                  role="tab"
                  className={deskTab === "cash" ? "is-on" : ""}
                  aria-selected={deskTab === "cash"}
                  onClick={() => setDeskTab("cash")}
                >
                  3 · Лог кассы
                </button>
                <button
                  type="button"
                  role="tab"
                  className={deskTab === "fees" ? "is-on" : ""}
                  aria-selected={deskTab === "fees"}
                  onClick={() => setDeskTab("fees")}
                >
                  4 · Комиссии и налоги
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={deskLoading}
                  onClick={() => void loadDesk()}
                >
                  Обновить
                </button>
              </div>
              {deskLoading ? (
                <p className="market-bank-desk-empty">Загрузка…</p>
              ) : null}
              {deskErr ? <p className="market-err">{deskErr}</p> : null}
              {!deskLoading && desk && deskTab === "credits" ? (
                desk.credits.length === 0 ? (
                  <p className="market-bank-desk-empty">
                    Активных кредитов нет.
                  </p>
                ) : (
                  <div className="market-bank-desk-table-wrap">
                    <table className="market-bank-desk-table">
                      <thead>
                        <tr>
                          <th>Кто</th>
                          <th>Остаток</th>
                          <th>В день</th>
                          <th>След. платёж</th>
                          <th>Осталось пл.</th>
                          <th>Просрочки</th>
                          <th>Источник</th>
                          <th>%</th>
                        </tr>
                      </thead>
                      <tbody>
                        {desk.credits.map((c) => (
                          <tr key={String(c.id)}>
                            <td>{String(c.nick)}</td>
                            <td>
                              {money(Number(c.remaining) || 0)}{" "}
                              {String(c.mark || "")}
                            </td>
                            <td>
                              {money(Number(c.dailyPayment) || 0)}{" "}
                              {String(c.mark || "")}
                            </td>
                            <td>{String(c.nextDueLabel || "—")}</td>
                            <td>{String(c.paymentsLeft ?? "—")}</td>
                            <td>
                              {Number(c.missedStreak) || 0}/
                              {Number(c.missedTotal) || 0}
                              {c.trainingGarnish ? " · счётчик" : ""}
                            </td>
                            <td>
                              {c.payFrom === "treasury" ? "казна" : "личный"}
                            </td>
                            <td>{String(c.ratePct)}%</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )
              ) : null}
              {!deskLoading && desk && deskTab === "deposits" ? (
                desk.deposits.length === 0 ? (
                  <p className="market-bank-desk-empty">
                    Активных вкладов нет.
                  </p>
                ) : (
                  <div className="market-bank-desk-table-wrap">
                    <table className="market-bank-desk-table">
                      <thead>
                        <tr>
                          <th>Кому</th>
                          <th>Тело</th>
                          <th>Ставка</th>
                          <th>≈/день</th>
                          <th>Уже выпл.</th>
                          <th>Ещё %</th>
                          <th>Дни</th>
                          <th>Закрытие</th>
                          <th>Куда</th>
                        </tr>
                      </thead>
                      <tbody>
                        {desk.deposits.map((d) => (
                          <tr key={String(d.id)}>
                            <td>{String(d.nick)}</td>
                            <td>
                              {money(Number(d.principal) || 0)}{" "}
                              {String(d.mark || "")}
                            </td>
                            <td>
                              {String(d.ratePct)}% {String(d.rateBasis || "")}
                            </td>
                            <td>
                              {money(Number(d.dailyApprox) || 0)}{" "}
                              {String(d.mark || "")}
                            </td>
                            <td>
                              {money(Number(d.paid) || 0)}{" "}
                              {String(d.mark || "")}
                            </td>
                            <td>
                              {money(Number(d.remainingInterest) || 0)}{" "}
                              {String(d.mark || "")}
                            </td>
                            <td>
                              {String(d.elapsedDays)}/{String(d.days)} · ещё{" "}
                              {String(d.daysLeft)}
                            </td>
                            <td>{String(d.maturesLabel || "—")}</td>
                            <td>
                              {d.payFrom === "treasury" ? "казна" : "личный"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )
              ) : null}
              {!deskLoading && desk && deskTab === "cash" ? (
                desk.cash.length === 0 ? (
                  <p className="market-bank-desk-empty">Лог пока пуст.</p>
                ) : (
                  <div className="market-bank-desk-table-wrap">
                    <table className="market-bank-desk-table">
                      <thead>
                        <tr>
                          <th>Когда</th>
                          <th>Направление</th>
                          <th>Сумма</th>
                          <th>Кто</th>
                          <th>За что</th>
                        </tr>
                      </thead>
                      <tbody>
                        {desk.cash.map((r) => {
                          const dir = String(r.direction || "info");
                          const channel = String(r.channel || "");
                          const dirLabel =
                            dir === "in"
                              ? channel === "transfer_fee"
                                ? "→ касса · комиссия"
                                : channel === "fx_tax"
                                  ? "→ касса · налог FX"
                                  : "→ касса"
                              : dir === "out"
                                ? "касса →"
                                : "событие";
                          return (
                            <tr key={String(r.id)}>
                              <td>{String(r.atLabel || "")}</td>
                              <td
                                className={
                                  dir === "in"
                                    ? "market-bank-desk-dir-in"
                                    : dir === "out"
                                      ? "market-bank-desk-dir-out"
                                      : undefined
                                }
                              >
                                {dirLabel}
                              </td>
                              <td>
                                {r.amount != null
                                  ? `${money(Number(r.amount) || 0)} ${String(r.currency || "")}`
                                  : "—"}
                              </td>
                              <td>{String(r.who || "—")}</td>
                              <td className="is-wrap">{String(r.what || "")}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )
              ) : null}
              {!deskLoading && desk && deskTab === "fees" ? (
                <div className="market-bank-fees">
                  <div className="market-bank-fees-hero">
                    <img
                      src="/market/bank-desk-fees-hero.jpg"
                      alt=""
                      className="market-bank-fees-hero-img"
                    />
                    <div className="market-bank-fees-hero-veil" />
                    <div className="market-bank-fees-hero-copy">
                      <p className="market-bank-fees-kicker">Касса · доходы</p>
                      <h4>Комиссии и налог обмена</h4>
                      <p>
                        Переводы $: 20%/10%/10% (своя/чужая/казна) → касса.
                        Обмен валюты: налог 5% →
                        касса банка (BBC или $).
                      </p>
                      <div className="market-bank-fees-stats">
                        <div>
                          <span>Собрано $</span>
                          <strong>
                            +{money(Number(desk.feesTotalBd ?? desk.feesTotal) || 0)} $
                          </strong>
                        </div>
                        <div>
                          <span>Собрано BBC</span>
                          <strong>
                            +{money(Number(desk.feesTotalBbc) || 0)} BBC
                          </strong>
                        </div>
                        <div>
                          <span>Операций</span>
                          <strong>{desk.fees?.length || 0}</strong>
                        </div>
                      </div>
                    </div>
                  </div>
                  {!desk.fees || desk.fees.length === 0 ? (
                    <p className="market-bank-desk-empty">
                      Комиссий и налогов пока нет.
                    </p>
                  ) : (
                    <ul className="market-bank-fees-list">
                      {desk.fees.map((r) => {
                        const kind = String(r.kind || "transfer_fee");
                        const isFx = kind === "fx_tax";
                        const pct =
                          r.feePct != null && Number.isFinite(Number(r.feePct))
                            ? `${Number(r.feePct)}%`
                            : null;
                        const lane =
                          r.sameFaction === true
                            ? "своя"
                            : r.sameFaction === false
                              ? "чужая"
                              : null;
                        return (
                          <li key={String(r.id)} className="market-bank-fees-row">
                            <div className="market-bank-fees-row-main">
                              <div className="market-bank-fees-who">
                                <strong>{String(r.nick || "—")}</strong>
                                <span aria-hidden="true">→</span>
                                <em>{String(r.toNick || "—")}</em>
                                {r.toFactionName ? (
                                  <small>
                                    {String(r.toFactionName)}
                                    {lane ? ` · ${lane}` : ""}
                                  </small>
                                ) : null}
                              </div>
                              <time>{String(r.atLabel || "")}</time>
                            </div>
                            <div className="market-bank-fees-row-meta">
                              <span
                                className={`market-bank-fees-chip ${isFx ? "is-fx" : ""}`}
                              >
                                {isFx ? "налог обмена" : "комиссия перевода"}
                              </span>
                              {r.transferAmount != null ? (
                                <span className="market-bank-fees-chip">
                                  перевод {money(Number(r.transferAmount) || 0)} $
                                </span>
                              ) : null}
                              {pct ? (
                                <span className="market-bank-fees-chip is-pct">
                                  {pct}
                                </span>
                              ) : null}
                              <span className="market-bank-fees-gain">
                                +{money(Number(r.amount) || 0)}{" "}
                                {String(r.mark || "$")}
                              </span>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              ) : null}
              <div className="market-bd-buy-actions" style={{ marginTop: 12 }}>
                <button
                  type="button"
                  className="btn"
                  onClick={() => setDeskOpen(false)}
                >
                  Закрыть
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {settingsOpen && isBanker ? (
        <div
          className="market-wip-modal"
          onClick={() => setSettingsOpen(false)}
        >
          <div
            className="market-wip-dialog market-bank-modal market-bank-settings"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="market-wip-title">Настройки банкира</p>

            <h3>Касса</h3>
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

            <h3>Кредитные пакеты</h3>
            <div className="market-bank-edit-list">
              {editRates.map((r, i) => (
                <div key={r.id || i} className="market-bank-edit-card">
                  <label className="market-bank-edit-title">
                    Название
                    <input
                      value={r.title}
                      onChange={(e) => {
                        const next = [...editRates];
                        next[i] = { ...r, title: e.target.value };
                        setEditRates(next);
                      }}
                    />
                  </label>
                  <div className="market-bank-edit-grid">
                    <label>
                      Валюта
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
                    </label>
                    <label>
                      Сумма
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
                        inputMode="numeric"
                      />
                    </label>
                    <label>
                      Дней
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
                        inputMode="numeric"
                      />
                    </label>
                    <label>
                      %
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
                        inputMode="decimal"
                      />
                    </label>
                  </div>
                  <button
                    type="button"
                    className="btn market-bank-edit-del"
                    onClick={() =>
                      setEditRates(editRates.filter((_, j) => j !== i))
                    }
                  >
                    Удалить
                  </button>
                </div>
              ))}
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
                onClick={() =>
                  void post({ action: "saveRates", rules: editRates })
                }
              >
                Сохранить пакеты
              </button>
            </div>

            {isNamedBanker ? (
              <>
                <h3>Вклады · % пресетов</h3>
                <div className="market-bank-edit-list">
                  {editDepositPresets.map((p, i) => (
                    <div key={p.key} className="market-bank-edit-card">
                      <div className="market-bank-edit-preset-head">
                        <strong>{p.title}</strong>
                        <span>
                          {p.days} дн. · {depositRateBasisLabel(p.key)}
                        </span>
                      </div>
                      <div className="market-bank-edit-grid">
                        <label>
                          От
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
                            inputMode="numeric"
                          />
                        </label>
                        <label>
                          До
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
                            inputMode="numeric"
                          />
                        </label>
                        <label>
                          % BBC {depositRateBasisLabel(p.key)}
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
                            inputMode="decimal"
                          />
                        </label>
                        <label>
                          % $ {depositRateBasisLabel(p.key)}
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
                            inputMode="decimal"
                          />
                        </label>
                      </div>
                    </div>
                  ))}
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
              </>
            ) : null}

            <div className="market-bd-buy-actions">
              <button
                type="button"
                className="btn"
                onClick={() => setSettingsOpen(false)}
              >
                Закрыть
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
