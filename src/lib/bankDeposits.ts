/**
 * Вклады банка: пресеты Неделя / Месяц / Сезон.
 * % на пресеты — только Pymba. Ставка на открытом вкладе не меняется.
 * Неделя: % за срок. Месяц/Сезон: % в месяц (30 дн.). Выплата % — ежедневно.
 * Досрочно: тело → вкладчику; уже выплаченные дневные % остаются.
 */
import { prisma } from "@/lib/prisma";
import { creditBbCoins, debitBbCoins } from "@/lib/bbCoins";
import {
  creditPersonalBd,
  debitPersonalBd,
  creditFactionBd,
  debitFactionBd,
} from "@/lib/marketFactionPay";
import { personLabel, writeActionLog } from "@/lib/actionLog";
import { BD_MARK } from "@/lib/blueberryDollar";
import { invalidateFxSupplyCache } from "@/lib/fxRate";
import {
  ensureBankPool,
  isNamedBankerSteam,
  type BankCurrency,
} from "@/lib/bank";
import {
  accruedInterest,
  depositRateBasisLabel,
  totalTermInterest,
} from "@/lib/bankDepositInterest";

export {
  accruedInterest,
  dailyInterestApprox,
  depositRateBasis,
  depositRateBasisLabel,
  totalTermInterest,
} from "@/lib/bankDepositInterest";

export const DEPOSIT_PRESET_DEFS = [
  {
    key: "week",
    title: "Неделя",
    days: 7,
    minAmount: 1_000,
    maxAmount: 5_000_000,
    percentBbc: 4,
    percentBd: 4,
  },
  {
    key: "month",
    title: "Месяц",
    days: 30,
    minAmount: 1_000,
    maxAmount: 5_000_000,
    percentBbc: 8,
    percentBd: 8,
  },
  {
    key: "season",
    title: "Сезон",
    days: 90,
    minAmount: 1_000,
    maxAmount: 5_000_000,
    percentBbc: 12,
    percentBd: 12,
  },
] as const;

export type DepositPresetKey = (typeof DEPOSIT_PRESET_DEFS)[number]["key"];

export type BankDepositPresetDto = {
  key: DepositPresetKey;
  title: string;
  days: number;
  minAmount: number;
  maxAmount: number;
  percentBbc: number;
  percentBd: number;
};

function todayYmdMsk(d = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Moscow",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

function addMskDays(from: Date, days: number): Date {
  const ymd = todayYmdMsk(from);
  const noon = new Date(`${ymd}T12:00:00+03:00`);
  return new Date(noon.getTime() + days * 24 * 3600 * 1000);
}

function isPresetKey(v: string): v is DepositPresetKey {
  return DEPOSIT_PRESET_DEFS.some((p) => p.key === v);
}

async function factionSeat(userId: string) {
  return prisma.factionMember.findUnique({
    where: { userId },
    select: { factionId: true, seat: true, faction: { select: { name: true } } },
  });
}

async function creditBank(currency: BankCurrency, amount: number) {
  await ensureBankPool();
  const n = Math.trunc(amount);
  if (n < 1) return;
  if (currency === "BBC") {
    await prisma.bankPool.update({
      where: { id: "global" },
      data: { bbCoins: { increment: n } },
    });
  } else {
    await prisma.bankPool.update({
      where: { id: "global" },
      data: { blueberryBalance: { increment: n } },
    });
  }
  invalidateFxSupplyCache();
}

async function debitBank(currency: BankCurrency, amount: number) {
  await ensureBankPool();
  const n = Math.trunc(amount);
  if (n < 1) return { ok: false as const, error: "amount" };
  try {
    await prisma.$transaction(async (tx) => {
      const p = await tx.bankPool.findUnique({ where: { id: "global" } });
      if (!p) throw new Error("pool");
      if (currency === "BBC") {
        if (p.bbCoins < n) throw new Error("insufficient");
        await tx.bankPool.update({
          where: { id: "global" },
          data: { bbCoins: p.bbCoins - n },
        });
      } else {
        if (p.blueberryBalance < n) throw new Error("insufficient");
        await tx.bankPool.update({
          where: { id: "global" },
          data: { blueberryBalance: p.blueberryBalance - n },
        });
      }
    });
    invalidateFxSupplyCache();
    return { ok: true as const };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "insufficient") return { ok: false as const, error: "bank_low" };
    return { ok: false as const, error: "bank" };
  }
}

async function upsertDepositPresetRows(): Promise<void> {
  await ensureBankPool();
  for (const def of DEPOSIT_PRESET_DEFS) {
    await prisma.bankDepositPreset.upsert({
      where: { key: def.key },
      create: {
        key: def.key,
        title: def.title,
        days: def.days,
        minAmount: def.minAmount,
        maxAmount: def.maxAmount,
        percentBbc: def.percentBbc,
        percentBd: def.percentBd,
      },
      update: {
        title: def.title,
        days: def.days,
        // % не затираем — их правит Pymba
      },
    });
  }
}

async function readDepositPresets(): Promise<BankDepositPresetDto[]> {
  const rows = await prisma.bankDepositPreset.findMany();
  const byKey = new Map(rows.map((r) => [r.key, r]));
  return DEPOSIT_PRESET_DEFS.map((def) => {
    const r = byKey.get(def.key);
    return {
      key: def.key,
      title: r?.title || def.title,
      days: r?.days || def.days,
      minAmount: Math.max(1, r?.minAmount ?? def.minAmount),
      maxAmount: Math.max(
        Math.max(1, r?.minAmount ?? def.minAmount),
        r?.maxAmount ?? def.maxAmount
      ),
      percentBbc: Math.max(0, Number(r?.percentBbc ?? def.percentBbc) || 0),
      percentBd: Math.max(0, Number(r?.percentBd ?? def.percentBd) || 0),
    };
  });
}

export async function ensureDepositPresets(): Promise<BankDepositPresetDto[]> {
  await upsertDepositPresetRows();
  return readDepositPresets();
}

export async function listDepositPresets(): Promise<BankDepositPresetDto[]> {
  await upsertDepositPresetRows();
  return readDepositPresets();
}

/** % пресетов — только именной банкир Pymba (не Keech). */
export async function saveDepositPresetRates(
  steamId: string,
  updates: Array<{
    key: string;
    percentBbc?: number;
    percentBd?: number;
    minAmount?: number;
    maxAmount?: number;
  }>,
) {
  if (!(await isNamedBankerSteam(steamId))) {
    return { ok: false as const, error: "forbidden" };
  }
  await ensureDepositPresets();
  for (const u of updates) {
    if (!isPresetKey(u.key)) continue;
    const percentBbc =
      u.percentBbc == null
        ? undefined
        : Math.max(0, Math.min(200, Number(u.percentBbc) || 0));
    const percentBd =
      u.percentBd == null
        ? undefined
        : Math.max(0, Math.min(200, Number(u.percentBd) || 0));
    const minAmount =
      u.minAmount == null
        ? undefined
        : Math.max(1, Math.trunc(Number(u.minAmount) || 1));
    const maxAmount =
      u.maxAmount == null
        ? undefined
        : Math.max(1, Math.trunc(Number(u.maxAmount) || 1));
    await prisma.bankDepositPreset.update({
      where: { key: u.key },
      data: {
        ...(percentBbc != null ? { percentBbc } : {}),
        ...(percentBd != null ? { percentBd } : {}),
        ...(minAmount != null ? { minAmount } : {}),
        ...(maxAmount != null
          ? {
              maxAmount: Math.max(maxAmount, minAmount ?? 1),
            }
          : {}),
      },
    });
  }
  return { ok: true as const, presets: await listDepositPresets() };
}

function elapsedDepositDays(startedAt: Date, now = new Date()): number {
  const a = new Date(`${todayYmdMsk(startedAt)}T12:00:00+03:00`).getTime();
  const b = new Date(`${todayYmdMsk(now)}T12:00:00+03:00`).getTime();
  return Math.max(0, Math.floor((b - a) / (24 * 3600 * 1000)));
}

export function serializeDeposit(row: {
  id: string;
  userId: string;
  factionId: string | null;
  payFrom: string;
  seat: string | null;
  currency: string;
  presetKey: string;
  principal: number;
  accrued: number;
  ratePct: number;
  days: number;
  status: string;
  startedAt: Date;
  maturesAt: Date;
  closedAt: Date | null;
  createdAt: Date;
  nick?: string;
}) {
  const elapsed = elapsedDepositDays(row.startedAt);
  const liveAccrued =
    row.status === "active"
      ? accruedInterest({
          principal: row.principal,
          ratePct: row.ratePct,
          days: row.days,
          elapsedDays: elapsed,
          presetKey: row.presetKey,
        })
      : row.accrued;
  const termInterest = totalTermInterest({
    principal: row.principal,
    ratePct: row.ratePct,
    days: row.days,
    presetKey: row.presetKey,
  });
  return {
    id: row.id,
    userId: row.userId,
    nick: row.nick || null,
    factionId: row.factionId,
    payFrom: row.payFrom,
    seat: row.seat,
    currency: row.currency,
    presetKey: row.presetKey,
    principal: row.principal,
    /** Выплачено игроку (daily) / для закрытых — финальный %. */
    accrued: row.status === "active" ? Math.max(row.accrued, 0) : row.accrued,
    /** Сколько % должно быть заработано к сегодня (для UI). */
    earned: liveAccrued,
    termInterest,
    rateBasis: depositRateBasisLabel(row.presetKey),
    ratePct: row.ratePct,
    days: row.days,
    status: row.status,
    startedAt: row.startedAt.toISOString(),
    maturesAt: row.maturesAt.toISOString(),
    closedAt: row.closedAt?.toISOString() || null,
    createdAt: row.createdAt.toISOString(),
    elapsedDays: Math.min(row.days, elapsed),
    canEarlyClose: row.status === "active",
  };
}

export async function openBankDeposit(opts: {
  userId: string;
  steamId: string;
  presetKey: string;
  currency: BankCurrency;
  amount: number;
  /** Глава/зам + $: personal | treasury. BBC всегда personal. */
  payFrom?: "personal" | "treasury" | null;
}) {
  if (!isPresetKey(opts.presetKey)) {
    return { ok: false as const, error: "preset" };
  }
  const presets = await listDepositPresets();
  const preset = presets.find((p) => p.key === opts.presetKey);
  if (!preset) return { ok: false as const, error: "preset" };

  const amount = Math.trunc(Number(opts.amount) || 0);
  if (amount < preset.minAmount || amount > preset.maxAmount) {
    return { ok: false as const, error: "amount" };
  }
  const currency = opts.currency === "BD" ? "BD" : "BBC";
  const ratePct = currency === "BD" ? preset.percentBd : preset.percentBbc;

  const fac = await factionSeat(opts.userId);
  const staff = fac?.seat === "LEADER" || fac?.seat === "DEPUTY";
  const wantTreasury = opts.payFrom === "treasury";
  // Казна фракции только в $. BBC — всегда с личного.
  const payFrom =
    currency === "BD" && staff && wantTreasury && fac?.factionId
      ? "treasury"
      : "personal";
  if (opts.payFrom === "treasury" && payFrom !== "treasury") {
    return {
      ok: false as const,
      error: currency !== "BD" ? "treasury_bbc" : "no_faction",
    };
  }

  if (currency === "BBC") {
    const deb = await debitBbCoins({
      userId: opts.userId,
      amount,
      kind: "bank_deposit",
      ref: null,
      note: `Вклад банка «${preset.title}» (−${amount.toLocaleString("ru-RU")} BBC)`,
    });
    if (!deb.ok) {
      return {
        ok: false as const,
        error: deb.error === "insufficient" ? "insufficient" : "debit",
      };
    }
  } else if (payFrom === "treasury" && fac?.factionId) {
    const deb = await debitFactionBd({
      factionId: fac.factionId,
      amount,
      sourceKey: `bank-deposit:${opts.userId}:${Date.now()}`,
      note: `Вклад банка «${preset.title}» (−${amount.toLocaleString("ru-RU")} ${BD_MARK})`,
      userId: opts.userId,
      kind: "bank_deposit",
    });
    if (!deb.ok) {
      return {
        ok: false as const,
        error: deb.error === "insufficient" ? "treasury_low" : "debit",
      };
    }
  } else {
    const deb = await debitPersonalBd({
      userId: opts.userId,
      amount,
      kind: "bank_deposit",
      note: `Вклад банка «${preset.title}» (−${amount.toLocaleString("ru-RU")} $)`,
      ref: `bdep:${opts.userId}:${Date.now()}`,
    });
    if (!deb.ok) {
      return {
        ok: false as const,
        error: deb.error === "insufficient" ? "insufficient" : "debit",
      };
    }
  }

  await creditBank(currency, amount);
  const now = new Date();
  const maturesAt = addMskDays(now, preset.days);
  const row = await prisma.bankDeposit.create({
    data: {
      userId: opts.userId,
      factionId: fac?.factionId || null,
      payFrom,
      seat: fac?.seat || null,
      currency,
      presetKey: preset.key,
      principal: amount,
      accrued: 0,
      ratePct,
      days: preset.days,
      status: "active",
      startedAt: now,
      maturesAt,
      lastAccrueYmd: todayYmdMsk(now),
    },
  });

  const actor = await prisma.user.findUnique({
    where: { id: opts.userId },
    select: { nick: true, steamName: true, steamId: true },
  });
  await writeActionLog({
    category: "bank",
    action: "bank_deposit_open",
    message: `${personLabel(actor || { steamId: opts.steamId })} открыл вклад «${preset.title}»: ${amount.toLocaleString("ru-RU")} ${currency === "BD" ? BD_MARK : "BBC"} · ${ratePct}% · ${preset.days} дн.${payFrom === "treasury" ? " · казна" : ""}`,
    actorId: opts.userId,
    actorNick: personLabel(actor || { steamId: opts.steamId }),
    meta: {
      depositId: row.id,
      presetKey: preset.key,
      amount,
      ratePct,
      currency,
      payFrom,
    },
  });

  return { ok: true as const, deposit: serializeDeposit(row) };
}

async function payoutFromBankToHolder(opts: {
  userId: string;
  factionId: string | null;
  payFrom: string;
  currency: BankCurrency;
  amount: number;
  note: string;
  bbcKind: string;
  bdSourceKey: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const amount = Math.trunc(opts.amount);
  if (amount < 1) return { ok: true };
  const bank = await debitBank(opts.currency, amount);
  if (!bank.ok) return { ok: false, error: bank.error };

  if (opts.currency === "BBC") {
    const cred = await creditBbCoins({
      userId: opts.userId,
      amount,
      kind: opts.bbcKind,
      ref: null,
      note: opts.note,
    });
    if (!cred.ok) {
      await creditBank(opts.currency, amount);
      return { ok: false, error: "credit" };
    }
    return { ok: true };
  }
  if (opts.payFrom === "treasury" && opts.factionId) {
    const kind = opts.bdSourceKey.startsWith("bank-deposit-interest:")
      ? "bank_deposit_interest"
      : "bank_deposit_return";
    const cred = await creditFactionBd({
      factionId: opts.factionId,
      amount,
      sourceKey: opts.bdSourceKey,
      note: opts.note,
      userId: opts.userId,
      kind,
    });
    if (!cred.ok) {
      await creditBank(opts.currency, amount);
      return { ok: false, error: "credit" };
    }
    return { ok: true };
  }
  const cred = await creditPersonalBd({
    userId: opts.userId,
    amount,
    kind: opts.bbcKind,
    note: opts.note,
    ref: opts.bdSourceKey,
  });
  if (!cred.ok) {
    await creditBank(opts.currency, amount);
    return { ok: false, error: "credit" };
  }
  return { ok: true };
}

async function payoutDepositPrincipal(opts: {
  userId: string;
  factionId: string | null;
  payFrom: string;
  currency: BankCurrency;
  amount: number;
  note: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  return payoutFromBankToHolder({
    ...opts,
    bbcKind: "bank_deposit_return",
    bdSourceKey: `bank-deposit-return:${opts.userId}:${Date.now()}`,
  });
}

async function payoutDepositInterest(opts: {
  userId: string;
  factionId: string | null;
  payFrom: string;
  currency: BankCurrency;
  amount: number;
  note: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  return payoutFromBankToHolder({
    ...opts,
    bbcKind: "bank_deposit_interest",
    bdSourceKey: `bank-deposit-interest:${opts.userId}:${Date.now()}`,
  });
}

/** Досрочно: тело обратно; уже выплаченные дневные % остаются у игрока. */
export async function earlyCloseBankDeposit(opts: {
  userId: string;
  depositId: string;
}) {
  const row = await prisma.bankDeposit.findUnique({
    where: { id: opts.depositId },
  });
  if (!row || row.userId !== opts.userId) {
    return { ok: false as const, error: "not_found" };
  }
  if (row.status !== "active") {
    return { ok: false as const, error: "not_active" };
  }

  const paidInterest = Math.max(0, row.accrued);
  const currency = row.currency === "BD" ? "BD" : "BBC";
  const mark = currency === "BD" ? BD_MARK : "BBC";
  const note = `Возврат вклада досрочно (+${row.principal.toLocaleString("ru-RU")} ${mark}) · выплаченные % ${paidInterest.toLocaleString("ru-RU")} ${mark} остаются`;

  const pay = await payoutDepositPrincipal({
    userId: row.userId,
    factionId: row.factionId,
    payFrom: row.payFrom,
    currency,
    amount: row.principal,
    note,
  });
  if (!pay.ok) return { ok: false as const, error: pay.error };

  const updated = await prisma.bankDeposit.update({
    where: { id: row.id },
    data: {
      status: "closed_early",
      accrued: paidInterest,
      closedAt: new Date(),
    },
  });

  const actor = await prisma.user.findUnique({
    where: { id: opts.userId },
    select: { nick: true, steamName: true, steamId: true },
  });
  await writeActionLog({
    category: "bank",
    action: "bank_deposit_early",
    message: `${personLabel(actor)} закрыл вклад досрочно: тело ${row.principal.toLocaleString("ru-RU")} ${mark}, уже выплачено % ${paidInterest.toLocaleString("ru-RU")} ${mark}`,
    actorId: opts.userId,
    actorNick: personLabel(actor),
    meta: {
      depositId: row.id,
      principal: row.principal,
      paidInterest,
      currency,
    },
  });

  return {
    ok: true as const,
    deposit: serializeDeposit(updated),
    returned: row.principal,
    penalty: 0,
    paidInterest,
  };
}

/**
 * Ежедневный тик: выплатить дельту % на кошелёк; по сроку — вернуть тело.
 * `accrued` = уже выплаченный игроку %.
 */
export async function settleDueBankDeposits(now = new Date()): Promise<{
  accruedUpdated: number;
  matured: number;
  interestPaid: number;
}> {
  const ymd = todayYmdMsk(now);
  const active = await prisma.bankDeposit.findMany({
    where: { status: "active" },
  });
  let accruedUpdated = 0;
  let matured = 0;
  let interestPaid = 0;

  for (const row of active) {
    const elapsed = elapsedDepositDays(row.startedAt, now);
    const due = now.getTime() >= row.maturesAt.getTime() || elapsed >= row.days;
    const targetAccrued = accruedInterest({
      principal: row.principal,
      ratePct: row.ratePct,
      days: row.days,
      elapsedDays: due ? row.days : elapsed,
      presetKey: row.presetKey,
    });
    const currency = row.currency === "BD" ? "BD" : "BBC";
    const mark = currency === "BD" ? BD_MARK : "BBC";
    const delta = Math.max(0, targetAccrued - row.accrued);

    let paid = row.accrued;
    if (delta > 0) {
      const note = `% по вкладу (+${delta.toLocaleString("ru-RU")} ${mark}) · день ${Math.min(elapsed, row.days)}/${row.days}`;
      const interestPay = await payoutDepositInterest({
        userId: row.userId,
        factionId: row.factionId,
        payFrom: row.payFrom,
        currency,
        amount: delta,
        note,
      });
      if (!interestPay.ok) {
        console.error("deposit daily interest failed", row.id, interestPay.error);
        // без % сегодня — попробуем завтра; тело по сроку тоже подождёт
        continue;
      }
      paid = row.accrued + delta;
      interestPaid += delta;
      await prisma.bankDeposit.update({
        where: { id: row.id },
        data: { accrued: paid, lastAccrueYmd: ymd },
      });
      accruedUpdated += 1;
    } else if (row.lastAccrueYmd !== ymd) {
      await prisma.bankDeposit.update({
        where: { id: row.id },
        data: { lastAccrueYmd: ymd },
      });
    }

    if (!due) continue;

    const principalPay = await payoutDepositPrincipal({
      userId: row.userId,
      factionId: row.factionId,
      payFrom: row.payFrom,
      currency,
      amount: row.principal,
      note: `Вклад закрыт по сроку · тело +${row.principal.toLocaleString("ru-RU")} ${mark} (% уже выплачивались ежедневно)`,
    });
    if (!principalPay.ok) {
      console.error("deposit mature principal failed", row.id, principalPay.error);
      continue;
    }
    await prisma.bankDeposit.update({
      where: { id: row.id },
      data: {
        status: "matured",
        accrued: paid,
        lastAccrueYmd: ymd,
        closedAt: now,
      },
    });
    matured += 1;
  }

  return { accruedUpdated, matured, interestPaid };
}

const DEPOSIT_HISTORY_KEEP_DAYS = 7;

export async function purgeStaleDepositHistory(cutoff: Date) {
  const res = await prisma.bankDeposit.deleteMany({
    where: {
      status: { in: ["matured", "closed_early"] },
      OR: [
        { closedAt: { lt: cutoff } },
        { closedAt: null, updatedAt: { lt: cutoff } },
      ],
    },
  });
  return res.count;
}

export async function listUserDeposits(userId: string) {
  const cutoff = new Date(
    Date.now() - DEPOSIT_HISTORY_KEEP_DAYS * 24 * 3600 * 1000
  );
  const rows = await prisma.bankDeposit.findMany({
    where: {
      userId,
      OR: [
        { status: "active" },
        {
          status: { in: ["matured", "closed_early"] },
          OR: [
            { closedAt: { gte: cutoff } },
            { closedAt: null, updatedAt: { gte: cutoff } },
          ],
        },
      ],
    },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  return rows.map((r) => serializeDeposit(r));
}

export async function listActiveDepositsForBanker() {
  const rows = await prisma.bankDeposit.findMany({
    where: { status: "active" },
    orderBy: { maturesAt: "asc" },
    take: 100,
    include: {
      user: { select: { nick: true, steamName: true, steamId: true } },
    },
  });
  return rows.map((r) =>
    serializeDeposit({
      ...r,
      nick: personLabel(r.user),
    })
  );
}

/** Лента вкладов (активные + закрытые ≤7 дн.) с ником — для общей таблицы банка. */
export async function listDepositLedger(opts?: { take?: number }) {
  const take = Math.min(300, Math.max(20, Math.trunc(opts?.take || 120)));
  const cutoff = new Date(
    Date.now() - DEPOSIT_HISTORY_KEEP_DAYS * 24 * 3600 * 1000
  );
  const rows = await prisma.bankDeposit.findMany({
    where: {
      OR: [
        { status: "active" },
        {
          status: { in: ["matured", "closed_early"] },
          OR: [
            { closedAt: { gte: cutoff } },
            { closedAt: null, updatedAt: { gte: cutoff } },
          ],
        },
      ],
    },
    orderBy: { createdAt: "desc" },
    take,
    include: {
      user: { select: { nick: true, steamName: true, steamId: true } },
    },
  });
  return rows.map((r) =>
    serializeDeposit({
      ...r,
      nick: personLabel(r.user),
    })
  );
}
