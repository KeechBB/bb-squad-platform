/**
 * Пульт банкира (Keech + Pymba): график кредитов, выплаты по вкладам, лог кассы.
 */
import { prisma } from "@/lib/prisma";
import { BD_MARK } from "@/lib/blueberryDollar";
import { isBankerSteam, ensureBankPool } from "@/lib/bank";
import {
  accruedInterest,
  dailyInterestApprox,
  depositRateBasisLabel,
  totalTermInterest,
} from "@/lib/bankDepositInterest";

function todayYmdMsk(d = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Moscow",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

function elapsedDepositDays(startedAt: Date, now = new Date()): number {
  const a = new Date(`${todayYmdMsk(startedAt)}T12:00:00+03:00`).getTime();
  const b = new Date(`${todayYmdMsk(now)}T12:00:00+03:00`).getTime();
  return Math.max(0, Math.floor((b - a) / (24 * 3600 * 1000)));
}

function fmtMsk(d: Date | null | undefined): string | null {
  if (!d) return null;
  return new Intl.DateTimeFormat("ru-RU", {
    timeZone: "Europe/Moscow",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

function nickOf(u: {
  nick: string | null;
  steamName: string | null;
  name: string | null;
} | null): string {
  return (u?.nick || u?.steamName || u?.name || "—").trim() || "—";
}

const BBC_BANK_KINDS = [
  "bank_payment",
  "bank_deposit",
  "bank_deposit_return",
  "bank_deposit_interest",
  "bank_withdraw",
] as const;

export async function loadBankDesk(opts: {
  steamId: string;
  logLimit?: number;
}) {
  if (!(await isBankerSteam(opts.steamId))) {
    return { ok: false as const, error: "forbidden" as const };
  }

  const now = new Date();
  const logLimit = Math.min(300, Math.max(40, Math.trunc(opts.logLimit || 120)));
  try {
    const { migrateFxTaxPoolToBankOnce } = await import("@/lib/fxRate");
    await migrateFxTaxPoolToBankOnce();
  } catch {
    /* миграция налога не блокирует пульт */
  }
  const pool = await ensureBankPool();

  const [
    credits,
    deposits,
    actionLogs,
    bbcTx,
    factionBankLedger,
    feeTx,
    feeActs,
    fxActs,
  ] = await Promise.all([
      prisma.bankCredit.findMany({
        where: { status: "active" },
        orderBy: [{ nextDueAt: "asc" }, { createdAt: "asc" }],
        include: {
          user: { select: { nick: true, steamName: true, name: true } },
        },
      }),
      prisma.bankDeposit.findMany({
        where: { status: "active" },
        orderBy: [{ maturesAt: "asc" }, { createdAt: "asc" }],
        include: {
          user: { select: { nick: true, steamName: true, name: true } },
        },
      }),
      prisma.actionLog.findMany({
        where: { category: "bank" },
        orderBy: { createdAt: "desc" },
        take: logLimit,
        select: {
          id: true,
          createdAt: true,
          action: true,
          message: true,
          actorNick: true,
          targetNick: true,
          meta: true,
        },
      }),
      prisma.bbCoinTx.findMany({
        where: { kind: { in: [...BBC_BANK_KINDS] } },
        orderBy: { createdAt: "desc" },
        take: logLimit,
        include: {
          user: { select: { nick: true, steamName: true, name: true } },
        },
      }),
      prisma.factionLedgerEntry.findMany({
        where: {
          OR: [
            { sourceKey: { startsWith: "bank" } },
            { sourceKey: { startsWith: "bank-" } },
            { sourceKey: { startsWith: "bank_" } },
            { note: { contains: "вклад", mode: "insensitive" } },
            { note: { contains: "кредит", mode: "insensitive" } },
            { note: { contains: "банк", mode: "insensitive" } },
          ],
        },
        orderBy: { createdAt: "desc" },
        take: logLimit,
        include: {
          faction: { select: { name: true } },
        },
      }),
      // Комиссии за переводы $ → касса (новый журнал PersonalBdTx)
      prisma.personalBdTx.findMany({
        where: { kind: "transfer_fee", delta: { lt: 0 } },
        orderBy: { createdAt: "desc" },
        take: logLimit,
        include: {
          user: { select: { nick: true, steamName: true, name: true } },
        },
      }),
      // Полная история: ActionLog bd_transfer с feeBd (админ-лог переводов)
      prisma.actionLog.findMany({
        where: {
          category: "faction",
          action: "bd_transfer",
        },
        orderBy: { createdAt: "desc" },
        take: Math.min(500, logLimit * 4),
        select: {
          id: true,
          createdAt: true,
          message: true,
          actorNick: true,
          targetNick: true,
          meta: true,
        },
      }),
      // Налог обмена валюты (история + новые → касса)
      prisma.actionLog.findMany({
        where: {
          OR: [
            { category: "market", action: "fx_exchange" },
            { category: "bank", action: "fx_tax" },
          ],
        },
        orderBy: { createdAt: "desc" },
        take: Math.min(500, logLimit * 4),
        select: {
          id: true,
          createdAt: true,
          action: true,
          message: true,
          actorNick: true,
          meta: true,
        },
      }),
    ]);

  const creditRows = credits.map((c) => {
    const paid = Math.max(0, c.totalDue - c.remaining);
    const paymentsLeft =
      c.dailyPayment > 0 ? Math.ceil(c.remaining / c.dailyPayment) : 0;
    return {
      id: c.id,
      nick: nickOf(c.user),
      currency: c.currency,
      amount: c.amount,
      ratePct: c.ratePct,
      days: c.days,
      dailyPayment: c.dailyPayment,
      totalDue: c.totalDue,
      remaining: c.remaining,
      paid,
      paymentsLeft,
      nextDueAt: c.nextDueAt?.toISOString() || null,
      nextDueLabel: fmtMsk(c.nextDueAt),
      startedAt: c.startedAt?.toISOString() || null,
      startedLabel: fmtMsk(c.startedAt),
      missedStreak: c.missedStreak,
      missedTotal: c.missedTotal,
      payFrom: c.payFrom,
      trainingGarnish: c.trainingGarnish,
      mark: c.currency === "BD" ? BD_MARK : "BBC",
    };
  });

  const depositRows = deposits.map((d) => {
    const elapsed = elapsedDepositDays(d.startedAt, now);
    const termInterest = totalTermInterest({
      principal: d.principal,
      ratePct: d.ratePct,
      days: d.days,
      presetKey: d.presetKey,
    });
    const earned = accruedInterest({
      principal: d.principal,
      ratePct: d.ratePct,
      days: d.days,
      elapsedDays: elapsed,
      presetKey: d.presetKey,
    });
    const daily = dailyInterestApprox({
      principal: d.principal,
      ratePct: d.ratePct,
      days: d.days,
      presetKey: d.presetKey,
    });
    const paid = Math.max(0, d.accrued);
    const remainingInterest = Math.max(0, termInterest - paid);
    const daysLeft = Math.max(0, d.days - Math.min(d.days, elapsed));
    return {
      id: d.id,
      nick: nickOf(d.user),
      currency: d.currency,
      presetKey: d.presetKey,
      principal: d.principal,
      ratePct: d.ratePct,
      rateBasis: depositRateBasisLabel(d.presetKey),
      days: d.days,
      elapsedDays: Math.min(d.days, elapsed),
      daysLeft,
      termInterest,
      earned,
      paid,
      remainingInterest,
      dailyApprox: daily,
      nextPayoutLabel: "ежедневно ~01:00 МСК",
      maturesAt: d.maturesAt.toISOString(),
      maturesLabel: fmtMsk(d.maturesAt),
      startedAt: d.startedAt.toISOString(),
      startedLabel: fmtMsk(d.startedAt),
      payFrom: d.payFrom,
      mark: d.currency === "BD" ? BD_MARK : "BBC",
    };
  });

  type CashRow = {
    id: string;
    at: string;
    atLabel: string;
    channel: "action" | "bbc" | "faction_bd" | "transfer_fee" | "fx_tax";
    direction: "in" | "out" | "info";
    currency: "BBC" | "BD" | "—";
    amount: number | null;
    who: string;
    what: string;
  };

  const cash: CashRow[] = [];
  const feeRows: Array<{
    id: string;
    at: string;
    atLabel: string;
    kind: "transfer_fee" | "fx_tax";
    nick: string;
    toNick: string;
    amount: number;
    transferAmount: number | null;
    feePct: number | null;
    sameFaction: boolean | null;
    toFactionName: string | null;
    note: string;
    mark: string;
  }> = [];
  const feeSeen = new Set<string>();

  const pushFee = (row: (typeof feeRows)[number]) => {
    // Дедуп: одна комиссия может прийти и из PersonalBdTx, и из ActionLog.
    const key = `${row.kind}|${row.at.slice(0, 19)}|${row.nick}|${row.amount}|${row.mark}`;
    if (feeSeen.has(key)) return;
    feeSeen.add(key);
    feeRows.push(row);
  };

  for (const a of actionLogs) {
    const meta =
      a.meta && typeof a.meta === "object" && !Array.isArray(a.meta)
        ? (a.meta as Record<string, unknown>)
        : {};
    if (a.action === "fx_tax") {
      const taxAmount = Math.max(0, Math.trunc(Number(meta.taxAmount) || 0));
      const taxCurrency = meta.taxCurrency === "BBC" ? "BBC" : "BD";
      if (taxAmount > 0) {
        cash.push({
          id: `act:${a.id}`,
          at: a.createdAt.toISOString(),
          atLabel: fmtMsk(a.createdAt) || "",
          channel: "fx_tax",
          direction: "in",
          currency: taxCurrency,
          amount: taxAmount,
          who: a.actorNick || "—",
          what: a.message,
        });
        continue;
      }
    }
    cash.push({
      id: `act:${a.id}`,
      at: a.createdAt.toISOString(),
      atLabel: fmtMsk(a.createdAt) || "",
      channel: "action",
      direction: "info",
      currency: "—",
      amount: null,
      who: a.actorNick || a.targetNick || "—",
      what: a.message,
    });
  }

  for (const t of bbcTx) {
    // delta для игрока: минус = деньги ушли к банку (приход кассы)
    const toBank = t.delta < 0;
    cash.push({
      id: `bbc:${t.id}`,
      at: t.createdAt.toISOString(),
      atLabel: fmtMsk(t.createdAt) || "",
      channel: "bbc",
      direction: toBank ? "in" : "out",
      currency: "BBC",
      amount: Math.abs(t.delta),
      who: nickOf(t.user),
      what: t.note || t.kind,
    });
  }

  const factionUserIds = [
    ...new Set(
      factionBankLedger
        .map((e) => e.userId)
        .filter((id): id is string => Boolean(id))
    ),
  ];
  const factionUsers =
    factionUserIds.length > 0
      ? await prisma.user.findMany({
          where: { id: { in: factionUserIds } },
          select: {
            id: true,
            nick: true,
            steamName: true,
            name: true,
          },
        })
      : [];
  const factionUserById = new Map(factionUsers.map((u) => [u.id, u]));

  for (const e of factionBankLedger) {
    // amount + в казну фракции / − из казны. Платёж/вклад из казны → − казна ≈ приход банка.
    const u = e.userId ? factionUserById.get(e.userId) : null;
    cash.push({
      id: `fbd:${e.id}`,
      at: e.createdAt.toISOString(),
      atLabel: fmtMsk(e.createdAt) || "",
      channel: "faction_bd",
      direction: e.amount < 0 ? "in" : e.amount > 0 ? "out" : "info",
      currency: "BD",
      amount: Math.abs(e.amount),
      who: u ? `${nickOf(u)} · ${e.faction.name}` : e.faction.name,
      what: e.note || e.kind || e.sourceKey,
    });
  }

  for (const a of feeActs) {
    const meta =
      a.meta && typeof a.meta === "object" && !Array.isArray(a.meta)
        ? (a.meta as Record<string, unknown>)
        : {};
    const feeBd = Math.max(0, Math.trunc(Number(meta.feeBd) || 0));
    if (feeBd < 1) continue;
    const feePctRaw = Number(meta.feePct);
    const feePct = Number.isFinite(feePctRaw) ? feePctRaw : null;
    const transferAmount = Math.max(0, Math.trunc(Number(meta.amount) || 0));
    const sameFaction =
      typeof meta.sameFaction === "boolean" ? meta.sameFaction : null;
    const toFactionName =
      typeof meta.toFactionName === "string" ? meta.toFactionName : null;
    const who = a.actorNick || "—";
    const toNick = a.targetNick || "—";
    const what =
      a.message ||
      `Комиссия ${feePct != null ? `${feePct}% ` : ""}за перевод → банк`;
    pushFee({
      id: `actfee:${a.id}`,
      at: a.createdAt.toISOString(),
      atLabel: fmtMsk(a.createdAt) || "",
      kind: "transfer_fee",
      nick: who,
      toNick,
      amount: feeBd,
      transferAmount: transferAmount || null,
      feePct,
      sameFaction,
      toFactionName,
      note: what,
      mark: BD_MARK,
    });
    cash.push({
      id: `actfee:${a.id}`,
      at: a.createdAt.toISOString(),
      atLabel: fmtMsk(a.createdAt) || "",
      channel: "transfer_fee",
      direction: "in",
      currency: "BD",
      amount: feeBd,
      who,
      what: `Комиссия ${feeBd.toLocaleString("ru-RU")} $ · ${who} → ${toNick}`,
    });
  }

  for (const t of feeTx) {
    const amt = Math.abs(t.delta);
    const who = nickOf(t.user);
    const what = t.note || `Комиссия за перевод → банк`;
    pushFee({
      id: `pbd:${t.id}`,
      at: t.createdAt.toISOString(),
      atLabel: fmtMsk(t.createdAt) || "",
      kind: "transfer_fee",
      nick: who,
      toNick: "—",
      amount: amt,
      transferAmount: null,
      feePct: null,
      sameFaction: null,
      toFactionName: null,
      note: what,
      mark: BD_MARK,
    });
    cash.push({
      id: `fee:${t.id}`,
      at: t.createdAt.toISOString(),
      atLabel: fmtMsk(t.createdAt) || "",
      channel: "transfer_fee",
      direction: "in",
      currency: "BD",
      amount: amt,
      who,
      what,
    });
  }

  for (const a of fxActs) {
    const meta =
      a.meta && typeof a.meta === "object" && !Array.isArray(a.meta)
        ? (a.meta as Record<string, unknown>)
        : {};
    const taxAmount = Math.max(0, Math.trunc(Number(meta.taxAmount) || 0));
    if (taxAmount < 1) continue;
    const taxCurrency = meta.taxCurrency === "BBC" ? "BBC" : "BD";
    const mark = taxCurrency === "BBC" ? "BBC" : BD_MARK;
    const who = a.actorNick || "—";
    const dir =
      meta.direction === "bbc_to_bd"
        ? "BBC→$"
        : meta.direction === "bd_to_bbc"
          ? "$→BBC"
          : "обмен";
    const what =
      a.message || `Налог обмена ${taxAmount.toLocaleString("ru-RU")} ${mark} → банк`;
    pushFee({
      id: `fx:${a.id}`,
      at: a.createdAt.toISOString(),
      atLabel: fmtMsk(a.createdAt) || "",
      kind: "fx_tax",
      nick: who,
      toNick: "касса",
      amount: taxAmount,
      transferAmount: null,
      feePct: 5,
      sameFaction: null,
      toFactionName: dir,
      note: what,
      mark,
    });
    // Исторические fx_exchange — в лог кассы; новые fx_tax уже из actionLogs.
    if (a.action === "fx_exchange") {
      cash.push({
        id: `fxcash:${a.id}`,
        at: a.createdAt.toISOString(),
        atLabel: fmtMsk(a.createdAt) || "",
        channel: "fx_tax",
        direction: "in",
        currency: taxCurrency,
        amount: taxAmount,
        who,
        what: `Налог обмена ${taxAmount.toLocaleString("ru-RU")} ${mark} · ${dir}`,
      });
    }
  }

  cash.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  // Дедуп cash: transfer_fee / fx_tax могут дублироваться из разных источников
  const cashSeen = new Set<string>();
  const cashDedup = cash.filter((r) => {
    if (r.channel !== "transfer_fee" && r.channel !== "fx_tax") return true;
    const key = `${r.channel}|${r.at.slice(0, 19)}|${r.who}|${r.amount}|${r.currency}`;
    if (cashSeen.has(key)) return false;
    cashSeen.add(key);
    return true;
  });
  feeRows.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));

  const feesTotalBd = feeRows
    .filter((r) => r.mark === BD_MARK || r.mark === "$")
    .reduce((s, r) => s + r.amount, 0);
  const feesTotalBbc = feeRows
    .filter((r) => r.mark === "BBC")
    .reduce((s, r) => s + r.amount, 0);

  return {
    ok: true as const,
    pool: { bbc: pool.bbCoins, bd: pool.blueberryBalance },
    generatedAt: now.toISOString(),
    credits: creditRows,
    deposits: depositRows,
    fees: feeRows.slice(0, logLimit),
    feesTotal: feesTotalBd,
    feesTotalBd,
    feesTotalBbc,
    feesCount: feeRows.length,
    cash: cashDedup.slice(0, logLimit),
  };
}
