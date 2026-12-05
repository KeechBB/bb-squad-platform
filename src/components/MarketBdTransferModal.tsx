"use client";

import { useEffect, useMemo, useState } from "react";
import {
  BD_TRANSFER_FEE_CROSS_PCT,
  BD_TRANSFER_FEE_SAME_PCT,
  BD_TRANSFER_FEE_TREASURY_PCT,
  bdTransferFeeAmount,
  bdTransferFeePct,
  type BdTransferTarget,
} from "@/lib/bdTransferFees";

export const BD_TRANSFER_TREASURY = "__treasury__";

function seatLabel(seat: BdTransferTarget["seat"]): string {
  if (seat === "LEADER") return "глава";
  if (seat === "DEPUTY") return "зам";
  return "игрок";
}

type Props = {
  myUserId: string | null;
  personalBdBalance: number | null;
  /** Глава/зам: можно вносить личные $ в казну. */
  canDepositTreasury?: boolean;
  factionName?: string | null;
  busy: boolean;
  onClose: () => void;
  onTransfer: (opts: {
    toUserId?: string;
    toTreasury?: boolean;
    amount: number;
  }) => Promise<void>;
};

export function MarketBdTransferModal({
  myUserId,
  personalBdBalance,
  canDepositTreasury = false,
  factionName = null,
  busy,
  onClose,
  onTransfer,
}: Props) {
  const [targets, setTargets] = useState<BdTransferTarget[]>([]);
  const [myFactionId, setMyFactionId] = useState<string | null>(null);
  const [sameFeePct, setSameFeePct] = useState(BD_TRANSFER_FEE_SAME_PCT);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [toUserId, setToUserId] = useState(
    canDepositTreasury ? BD_TRANSFER_TREASURY : ""
  );
  const [amountStr, setAmountStr] = useState("1000");
  const [localErr, setLocalErr] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setLoadErr(null);
      try {
        const res = await fetch("/api/bb-coins/transfer-bd", {
          cache: "no-store",
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          if (!cancelled) {
            setLoadErr(data.message || "Не удалось загрузить игроков");
            setTargets([]);
          }
          return;
        }
        const list = Array.isArray(data.targets)
          ? (data.targets as BdTransferTarget[])
          : [];
        if (!cancelled) {
          setMyFactionId(
            typeof data.myFactionId === "string" ? data.myFactionId : null
          );
          const fee = Number(data.transferSameFeePct);
          setSameFeePct(
            Number.isFinite(fee)
              ? Math.max(0, Math.min(BD_TRANSFER_FEE_SAME_PCT, fee))
              : BD_TRANSFER_FEE_SAME_PCT
          );
          setTargets(list.filter((t) => t.userId !== myUserId));
        }
      } catch {
        if (!cancelled) setLoadErr("Сеть недоступна");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [myUserId]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return targets;
    return targets.filter((t) => {
      const nick = (t.nick || "").toLowerCase();
      const fac = (t.factionName || "").toLowerCase();
      return nick.includes(q) || fac.includes(q);
    });
  }, [targets, query]);

  const selected = targets.find((t) => t.userId === toUserId) || null;
  const toTreasury = toUserId === BD_TRANSFER_TREASURY;
  const amount = Math.trunc(Number(String(amountStr).replace(/\s/g, "")) || 0);
  const sameFaction = Boolean(
    selected && myFactionId && selected.factionId === myFactionId
  );
  const feePct = toTreasury
    ? BD_TRANSFER_FEE_TREASURY_PCT
    : selected
      ? sameFaction
        ? sameFeePct
        : bdTransferFeePct(false)
      : 0;
  const feeBd = bdTransferFeeAmount(amount, feePct);
  const totalDebit = amount + feeBd;
  const hasTargets = canDepositTreasury || targets.length > 0;

  async function submit() {
    setLocalErr(null);
    if (!toUserId) {
      setLocalErr("Выбери получателя");
      return;
    }
    if (amount < 1) {
      setLocalErr("Сумма должна быть больше 0");
      return;
    }
    if (typeof personalBdBalance === "number" && totalDebit > personalBdBalance) {
      setLocalErr(
        `Не хватает: нужно ${totalDebit.toLocaleString("ru-RU")} $ (сумма + комиссия)`
      );
      return;
    }
    if (toTreasury) {
      await onTransfer({ toTreasury: true, amount });
      return;
    }
    await onTransfer({ toUserId, amount });
  }

  return (
    <div className="market-wip-modal" role="presentation" onClick={onClose}>
      <div
        className="market-wip-dialog market-bd-buy-dialog market-bd-transfer-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="market-bd-transfer-title"
        onClick={(e) => e.stopPropagation()}
      >
        <p id="market-bd-transfer-title" className="market-wip-title">
          Перевод Черничных долларов
        </p>
        <p className="market-bd-buy-text">
          С личного баланса — любому игроку во фракциях
          {canDepositTreasury ? " или в казну (глава / зам)" : ""}.
          <br />
          Комиссия в банк:{" "}
          <strong>{BD_TRANSFER_FEE_SAME_PCT}%</strong> между игроками своей
          фракции · <strong>{BD_TRANSFER_FEE_CROSS_PCT}%</strong> в чужую ·{" "}
          <strong>{BD_TRANSFER_FEE_TREASURY_PCT}%</strong> взнос в казну.
          <br />
          У тебя:{" "}
          <strong>
            {personalBdBalance == null
              ? "—"
              : `${personalBdBalance.toLocaleString("ru-RU")} $`}
          </strong>
        </p>

        {loading ? (
          <p className="market-bd-buy-text">Загрузка игроков…</p>
        ) : loadErr ? (
          <p className="market-err">{loadErr}</p>
        ) : !hasTargets ? (
          <p className="market-bd-buy-text">Пока некому переводить.</p>
        ) : (
          <>
            <label className="market-bd-gift-label">
              Поиск по нику
              <input
                type="search"
                value={query}
                disabled={busy}
                placeholder="Ник или фракция…"
                onChange={(e) => setQuery(e.target.value)}
                autoComplete="off"
              />
            </label>
            <label className="market-bd-gift-label">
              Получатель
              <select
                value={toUserId}
                onChange={(e) => setToUserId(e.target.value)}
                disabled={busy}
                size={Math.min(10, Math.max(4, filtered.length + (canDepositTreasury ? 1 : 0)))}
                className="market-bd-transfer-select"
              >
                {canDepositTreasury ? (
                  <option value={BD_TRANSFER_TREASURY}>
                    Казна фракции
                    {factionName ? ` · ${factionName}` : ""} ·{" "}
                    {BD_TRANSFER_FEE_TREASURY_PCT}%
                  </option>
                ) : null}
                {!toTreasury && !selected && !canDepositTreasury ? (
                  <option value="">— выбери игрока —</option>
                ) : null}
                {filtered.map((m) => {
                  const same = Boolean(
                    myFactionId && m.factionId === myFactionId
                  );
                  const pct = same ? sameFeePct : BD_TRANSFER_FEE_CROSS_PCT;
                  return (
                    <option key={m.userId} value={m.userId}>
                      {m.nick} · {m.factionName} · {seatLabel(m.seat)} · {pct}%
                    </option>
                  );
                })}
              </select>
            </label>
            {query.trim() && filtered.length === 0 ? (
              <p className="market-bd-buy-text">Никого не найдено по «{query.trim()}».</p>
            ) : null}
            <label className="market-bd-gift-label">
              Сумма получателю ($)
              <input
                type="number"
                min={1}
                step={1}
                value={amountStr}
                disabled={busy}
                onChange={(e) => setAmountStr(e.target.value)}
              />
            </label>
            {(toTreasury || selected) && amount > 0 ? (
              <p className="market-bd-transfer-fee">
                {toTreasury
                  ? "Взнос в казну"
                  : sameFaction
                    ? "Своя фракция"
                    : "Чужая фракция"}{" "}
                · комиссия {feePct}% ={" "}
                <strong>{feeBd.toLocaleString("ru-RU")} $</strong> → банк
                <br />
                С тебя:{" "}
                <strong>{totalDebit.toLocaleString("ru-RU")} $</strong> (
                {amount.toLocaleString("ru-RU")} + {feeBd.toLocaleString("ru-RU")}
                )
              </p>
            ) : null}
          </>
        )}

        {localErr ? <p className="market-err">{localErr}</p> : null}

        <div className="market-bd-buy-actions">
          <button
            type="button"
            className="btn"
            disabled={busy || loading || !hasTargets || (!toTreasury && !selected)}
            onClick={() => void submit()}
          >
            {busy ? "…" : toTreasury ? "В казну" : "Перевести"}
          </button>
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Отмена
          </button>
        </div>
      </div>
    </div>
  );
}
