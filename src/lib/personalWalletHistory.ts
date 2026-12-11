/**
 * История личного кошелька игрока (BBC + $) для модалки на площадке.
 */
import { prisma } from "@/lib/prisma";
import { BD_MARK } from "@/lib/blueberryDollar";
import { CONTRACT_PLAYER_CUT_RATIO } from "@/lib/factionHr";
import { formatMskYmd } from "@/lib/squadHits";

export const WALLET_FILTERS = [
  { id: "all", label: "Все" },
  { id: "transfers", label: "Переводы" },
  { id: "cases", label: "Кейсы" },
  { id: "salary", label: "Зарплата" },
  { id: "bank_payout", label: "Выплаты банка" },
  { id: "transfer_fee", label: "Комиссии за перевод" },
  { id: "bank_pay", label: "Выплаты банку" },
] as const;

export type WalletFilterId = (typeof WALLET_FILTERS)[number]["id"];

export type WalletCurrencyFilter = "all" | "BBC" | "BD";

export type WalletHistoryRow = {
  id: string;
  at: string;
  atLabel: string;
  ymd: string;
  currency: "BBC" | "BD";
  delta: number;
  balanceAfter: number | null;
  kind: string;
  category: WalletFilterId | "other";
  categoryLabel: string;
  note: string;
  direction: "in" | "out";
};

const PAGE_SIZE = 25;
const MAX_PAGES = 10;

function fmtMsk(d: Date): string {
  return new Intl.DateTimeFormat("ru-RU", {
    timeZone: "Europe/Moscow",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

function categorizeKind(kind: string): WalletFilterId | "other" {
  const k = String(kind || "").toLowerCase();
  if (
    k === "transfer_in" ||
    k === "transfer_out" ||
    k === "treasury_gift" ||
    k === "treasury_withdraw" ||
    k === "treasury_deposit" ||
    k === "officer_deposit_out"
  ) {
    return "transfers";
  }
  if (k === "transfer_fee") return "transfer_fee";
  if (
    k.includes("case_open") ||
    k === "case_drop" ||
    k === "case_open_refund"
  ) {
    return "cases";
  }
  if (
    k === "salary_in" ||
    k === "contract_cut" ||
    k === "auction_recruit_cut" ||
    k === "seed_pay"
  ) {
    return "salary";
  }
  if (
    k === "bank_deposit_return" ||
    k === "bank_deposit_interest" ||
    k === "bank_loan" ||
    k === "bank_withdraw"
  ) {
    return "bank_payout";
  }
  if (k === "bank_payment" || k === "bank_deposit") {
    return "bank_pay";
  }
  return "other";
}

function categoryLabel(cat: WalletFilterId | "other"): string {
  if (cat === "other") return "Прочее";
  return WALLET_FILTERS.find((f) => f.id === cat)?.label || cat;
}

function kindFallbackNote(kind: string, delta: number, currency: string): string {
  const mark = currency === "BD" ? BD_MARK : "BBC";
  const sign = delta >= 0 ? "+" : "";
  if (kind === "seed_pay") {
    return `SEED (${sign}${delta.toLocaleString("ru-RU")} ${mark})`;
  }
  return `${kind} (${sign}${delta.toLocaleString("ru-RU")} ${mark})`;
}

export async function loadPersonalWalletHistory(opts: {
  userId: string;
  filter?: string;
  currency?: string;
  fromYmd?: string | null;
  toYmd?: string | null;
  page?: number;
}): Promise<{
  ok: true;
  filters: typeof WALLET_FILTERS;
  page: number;
  pageSize: number;
  pageCount: number;
  total: number;
  truncated: boolean;
  summary: {
    inBbc: number;
    outBbc: number;
    inBd: number;
    outBd: number;
  };
  rows: WalletHistoryRow[];
}> {
  const filter = (WALLET_FILTERS.some((f) => f.id === opts.filter)
    ? opts.filter
    : "all") as WalletFilterId;
  const currency = (
    opts.currency === "BBC" || opts.currency === "BD" ? opts.currency : "all"
  ) as WalletCurrencyFilter;
  const fromYmd = opts.fromYmd && /^\d{4}-\d{2}-\d{2}$/.test(opts.fromYmd)
    ? opts.fromYmd
    : null;
  const toYmd = opts.toYmd && /^\d{4}-\d{2}-\d{2}$/.test(opts.toYmd)
    ? opts.toYmd
    : null;
  const page = Math.min(
    MAX_PAGES,
    Math.max(1, Math.trunc(Number(opts.page) || 1))
  );

  const createdAtFilter: { gte?: Date; lte?: Date } = {};
  if (fromYmd) {
    createdAtFilter.gte = new Date(`${fromYmd}T00:00:00+03:00`);
  }
  if (toYmd) {
    createdAtFilter.lte = new Date(`${toYmd}T23:59:59.999+03:00`);
  }
  const hasDate = Object.keys(createdAtFilter).length > 0;

  const [bbcRows, bdRows, salaryLedger, auctionLots] = await Promise.all([
    currency === "BD"
      ? Promise.resolve([])
      : prisma.bbCoinTx.findMany({
          where: {
            userId: opts.userId,
            ...(hasDate ? { createdAt: createdAtFilter } : {}),
          },
          orderBy: { createdAt: "desc" },
          take: 800,
        }),
    currency === "BBC"
      ? Promise.resolve([])
      : prisma.personalBdTx.findMany({
          where: {
            userId: opts.userId,
            ...(hasDate ? { createdAt: createdAtFilter } : {}),
          },
          orderBy: { createdAt: "desc" },
          take: 800,
        }),
    currency === "BBC"
      ? Promise.resolve([])
      : prisma.factionLedgerEntry.findMany({
          where: {
            userId: opts.userId,
            kind: { in: ["salary_out", "contract_fee"] },
            ...(hasDate ? { createdAt: createdAtFilter } : {}),
          },
          orderBy: { createdAt: "desc" },
          take: 400,
        }),
    currency === "BBC"
      ? Promise.resolve([])
      : prisma.factionAuctionLot.findMany({
          where: {
            userId: opts.userId,
            status: "SETTLED",
            recruitCutBd: { gt: 0 },
          },
          select: {
            id: true,
            recruitCutBd: true,
            endsAt: true,
            updatedAt: true,
            note: true,
          },
          take: 200,
        }),
  ]);

  const rows: WalletHistoryRow[] = [];

  for (const t of bbcRows) {
    const cat = categorizeKind(t.kind);
    rows.push({
      id: `bbc:${t.id}`,
      at: t.createdAt.toISOString(),
      atLabel: fmtMsk(t.createdAt),
      ymd: formatMskYmd(t.createdAt),
      currency: "BBC",
      delta: t.delta,
      balanceAfter: t.balanceAfter,
      kind: t.kind,
      category: cat,
      categoryLabel: categoryLabel(cat),
      note: t.note || kindFallbackNote(t.kind, t.delta, "BBC"),
      direction: t.delta >= 0 ? "in" : "out",
    });
  }

  for (const t of bdRows) {
    const cat = categorizeKind(t.kind);
    rows.push({
      id: `bd:${t.id}`,
      at: t.createdAt.toISOString(),
      atLabel: fmtMsk(t.createdAt),
      ymd: formatMskYmd(t.createdAt),
      currency: "BD",
      delta: t.delta,
      balanceAfter: t.balanceAfter,
      kind: t.kind,
      category: cat,
      categoryLabel: categoryLabel(cat),
      note: t.note || kindFallbackNote(t.kind, t.delta, "BD"),
      direction: t.delta >= 0 ? "in" : "out",
    });
  }

  // Историческая ЗП/контракт из казны фракции (до PersonalBdTx).
  for (const e of salaryLedger) {
    if (e.kind === "salary_out" && e.amount < 0) {
      const amt = Math.abs(e.amount);
      rows.push({
        id: `sal:${e.id}`,
        at: e.createdAt.toISOString(),
        atLabel: fmtMsk(e.createdAt),
        ymd: formatMskYmd(e.createdAt),
        currency: "BD",
        delta: amt,
        balanceAfter: null,
        kind: "salary_in",
        category: "salary",
        categoryLabel: "Зарплата",
        note: e.note || `Зарплата +${amt.toLocaleString("ru-RU")} ${BD_MARK}`,
        direction: "in",
      });
    } else if (e.kind === "contract_fee" && e.amount < 0) {
      const cut = Math.max(
        0,
        Math.floor(Math.abs(e.amount) * CONTRACT_PLAYER_CUT_RATIO)
      );
      if (cut < 1) continue;
      rows.push({
        id: `cut:${e.id}`,
        at: e.createdAt.toISOString(),
        atLabel: fmtMsk(e.createdAt),
        ymd: formatMskYmd(e.createdAt),
        currency: "BD",
        delta: cut,
        balanceAfter: null,
        kind: "contract_cut",
        category: "salary",
        categoryLabel: "Зарплата",
        note: e.note || `Доля с контракта +${cut.toLocaleString("ru-RU")} ${BD_MARK}`,
        direction: "in",
      });
    }
  }

  for (const lot of auctionLots) {
    const cut = Math.max(0, Math.round(lot.recruitCutBd || 0));
    if (!cut) continue;
    const at = lot.endsAt || lot.updatedAt;
    const ymd = formatMskYmd(at);
    if (fromYmd && ymd < fromYmd) continue;
    if (toYmd && ymd > toYmd) continue;
    rows.push({
      id: `auc:${lot.id}`,
      at: at.toISOString(),
      atLabel: fmtMsk(at),
      ymd,
      currency: "BD",
      delta: cut,
      balanceAfter: null,
      kind: "auction_recruit_cut",
      category: "salary",
      categoryLabel: "Зарплата",
      note: lot.note || `Доля с аукциона +${cut.toLocaleString("ru-RU")} ${BD_MARK}`,
      direction: "in",
    });
  }

  // Дедуп: если уже есть PersonalBdTx salary_in в тот же день с той же суммой — ок оставить оба редко; лучше dedupe by id only.

  rows.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));

  const filtered = rows.filter((r) => {
    if (filter === "all") return true;
    // В «Переводы» тоже показываем комиссии за перевод.
    if (filter === "transfers") {
      return r.category === "transfers" || r.category === "transfer_fee";
    }
    return r.category === filter;
  });

  const summary = {
    inBbc: 0,
    outBbc: 0,
    inBd: 0,
    outBd: 0,
  };
  for (const r of filtered) {
    if (r.currency === "BBC") {
      if (r.delta >= 0) summary.inBbc += r.delta;
      else summary.outBbc += -r.delta;
    } else if (r.delta >= 0) summary.inBd += r.delta;
    else summary.outBd += -r.delta;
  }

  const maxRows = PAGE_SIZE * MAX_PAGES;
  const truncated = filtered.length > maxRows;
  const capped = filtered.slice(0, maxRows);
  const pageCount = Math.max(1, Math.min(MAX_PAGES, Math.ceil(capped.length / PAGE_SIZE) || 1));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * PAGE_SIZE;
  const pageRows = capped.slice(start, start + PAGE_SIZE);

  return {
    ok: true,
    filters: WALLET_FILTERS,
    page: safePage,
    pageSize: PAGE_SIZE,
    pageCount,
    total: capped.length,
    truncated,
    summary,
    rows: pageRows,
  };
}
