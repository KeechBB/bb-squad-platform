"use client";

import { useCallback, useEffect, useState } from "react";
import {
  MarketPriceEditor,
  moneyLabel,
} from "@/components/MarketPriceEditor";
import {
  MarketBdBuyModal,
  type BdBuyDraft,
  type FactionMarketMember,
} from "@/components/MarketBdBuyModal";
import { MarketBdTransferModal } from "@/components/MarketBdTransferModal";
import { MarketBdGiftModal } from "@/components/MarketBdGiftModal";
import { MarketCurrencyExchangeModal } from "@/components/MarketCurrencyExchangeModal";
import { MarketCasesPanel } from "@/components/MarketCasesPanel";
import { MarketBankPanel } from "@/components/MarketBankPanel";
import { MarketMyPaymentsModal } from "@/components/MarketMyPaymentsModal";
import { MarketBbClanStub } from "@/components/MarketBbClanStub";
import {
  CASES_TRAINING_LOCK_MSG,
  isCasesClosedForTraining,
} from "@/lib/marketCasesHours";

type Tab = "patches" | "bg" | "font" | "cases" | "bank";
type MainTab = Tab;

const MARKET_TAB_KEY = "bb-market-tab";

function isMainTab(v: string | null | undefined): v is MainTab {
  return (
    v === "patches" ||
    v === "bg" ||
    v === "font" ||
    v === "cases" ||
    v === "bank"
  );
}

function readStoredMarketTab(): MainTab {
  if (typeof window === "undefined") return "patches";
  try {
    const q = new URLSearchParams(window.location.search).get("tab");
    if (isMainTab(q)) return q;
  } catch {
    /* ignore */
  }
  try {
    const v = window.localStorage.getItem(MARKET_TAB_KEY);
    if (isMainTab(v)) return v;
  } catch {
    /* ignore */
  }
  return "patches";
}

function writeStoredMarketTab(id: MainTab) {
  try {
    window.localStorage.setItem(MARKET_TAB_KEY, id);
  } catch {
    /* ignore */
  }
}

type PatchCard = {
  id: string;
  title: string;
  source: string;
  image: string;
  buy: number;
  sell: number;
  buyBase?: number;
  sellBase?: number;
  mine: number;
  total: number;
  owned: boolean;
  deal?: "discount" | "markup" | "sellboost" | null;
  currency?: "BBC" | "BD";
  /** Кейсовые легендарки: только продажа. */
  buyDisabled?: boolean;
  baseBuyDiscountPct?: number;
  baseSellPremiumPct?: number;
};

type BgCard = PatchCard;

type FontCard = {
  id: string;
  title: string;
  source: string;
  cssClass: string;
  sample: string;
  buy: number;
  sell: number;
  buyBase?: number;
  sellBase?: number;
  mine: number;
  total: number;
  owned: boolean;
  deal?: "discount" | "markup" | "sellboost" | null;
  currency?: "BBC" | "BD";
  baseBuyDiscountPct?: number;
  baseSellPremiumPct?: number;
};

type Props = {
  loggedIn: boolean;
  /** Для исключения из блокa кейсов на тренировку (iKEppA и др.). */
  steamId?: string | null;
  /** ClanMember [BB] — доступ к вкладкам Кейсы / Банк. */
  bbClanExtras?: boolean;
};

const MAIN_TABS: { id: MainTab; label: string }[] = [
  { id: "patches", label: "Нашивки" },
  { id: "bg", label: "Фон" },
  { id: "font", label: "Шрифт" },
  { id: "cases", label: "Кейсы" },
  { id: "bank", label: "Банк" },
];

function MarketBaseBoosts(props: {
  buyPct?: number;
  sellPct?: number;
}) {
  const buy = Math.max(0, Math.trunc(props.buyPct || 0));
  const sell = Math.max(0, Math.trunc(props.sellPct || 0));
  if (buy < 1 && sell < 1) return null;
  return (
    <div className="market-base-boosts" aria-label="Бусты базы фракции">
      {buy > 0 ? (
        <span className="market-base-chip is-buy">база −{buy}%</span>
      ) : null}
      {sell > 0 ? (
        <span className="market-base-chip is-sell">база +{sell}%</span>
      ) : null}
    </div>
  );
}

export function MarketplaceClient({
  loggedIn,
  steamId = null,
  bbClanExtras = false,
}: Props) {
  const [tab, setTab] = useState<Tab>("patches");
  const [casesTrainingLock, setCasesTrainingLock] = useState(false);
  const [balance, setBalance] = useState<number | null>(null);
  const [infiniteWallet, setInfiniteWallet] = useState(false);
  const [factionBalance, setFactionBalance] = useState<number | null>(null);
  const [personalBdBalance, setPersonalBdBalance] = useState<number | null>(
    null
  );
  const [factionName, setFactionName] = useState<string | null>(null);
  const [canSpendBd, setCanSpendBd] = useState(false);
  const [bdTransferOpen, setBdTransferOpen] = useState(false);
  const [bdGiftOpen, setBdGiftOpen] = useState(false);
  const [myPaymentsOpen, setMyPaymentsOpen] = useState(false);
  const [exchangeOpen, setExchangeOpen] = useState(false);
  const [factionMembers, setFactionMembers] = useState<FactionMarketMember[]>(
    []
  );
  const [myUserId, setMyUserId] = useState<string | null>(null);
  const [canEditPrices, setCanEditPrices] = useState(false);
  const [patches, setPatches] = useState<PatchCard[]>([]);
  const [bgs, setBgs] = useState<BgCard[]>([]);
  const [fonts, setFonts] = useState<FontCard[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [bdBuyDraft, setBdBuyDraft] = useState<BdBuyDraft | null>(null);
  const [giftToUserId, setGiftToUserId] = useState("");
  const [bdPayMode, setBdPayMode] = useState<"personal" | "treasury_gift">(
    "personal"
  );

  const load = useCallback(async () => {
    if (!loggedIn) return;
    setErr(null);
    try {
      const res = await fetch("/api/bb-coins", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setErr(
          data.error === "profile"
            ? "Сначала заполни анкету профиля"
            : "Не удалось загрузить площадку"
        );
        return;
      }
      setBalance(data.balance);
      setInfiniteWallet(Boolean(data.infiniteWallet));
      setFactionBalance(
        typeof data.factionBalance === "number" ? data.factionBalance : null
      );
      setPersonalBdBalance(
        typeof data.personalBdBalance === "number"
          ? data.personalBdBalance
          : null
      );
      setFactionName(
        typeof data.factionName === "string" ? data.factionName : null
      );
      setCanSpendBd(Boolean(data.canSpendBd));
      const members = Array.isArray(data.factionMembers)
        ? (data.factionMembers as FactionMarketMember[])
        : [];
      setFactionMembers(members);
      const me = typeof data.myUserId === "string" ? data.myUserId : null;
      setMyUserId(me);
      setGiftToUserId((prev) => {
        const others = members.filter((m) => m.userId !== me);
        if (prev && others.some((m) => m.userId === prev)) return prev;
        return others[0]?.userId || "";
      });
      setCanEditPrices(Boolean(data.canEditPrices));
      setPatches(data.patches || []);
      setBgs(data.bgs || []);
      setFonts(data.fonts || []);
      if (data.grantedNow > 0) {
        setMsg(`Зачислено ${data.grantedNow} BB Coins за прогнозы турнира.`);
      }
    } catch {
      setErr("Сеть недоступна");
    }
  }, [loggedIn]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const next = readStoredMarketTab();
    if (next === "cases" && isCasesClosedForTraining(new Date(), steamId)) {
      setTab("patches");
      writeStoredMarketTab("patches");
      setCasesTrainingLock(true);
      try {
        const url = new URL(window.location.href);
        url.searchParams.delete("tab");
        window.history.replaceState({}, "", url.pathname + url.search + url.hash);
      } catch {
        /* ignore */
      }
      return;
    }
    setTab(next);
  }, [steamId]);

  function selectMainTab(id: MainTab) {
    if (id === "cases" && isCasesClosedForTraining(new Date(), steamId)) {
      setCasesTrainingLock(true);
      return;
    }
    setTab(id);
    writeStoredMarketTab(id);
    try {
      const url = new URL(window.location.href);
      if (id === "patches") url.searchParams.delete("tab");
      else url.searchParams.set("tab", id);
      window.history.replaceState({}, "", url.pathname + url.search + url.hash);
    } catch {
      /* ignore */
    }
  }

  const dealErr: Record<string, string> = {
    insufficient: "Не хватает BBC / $ в казне",
    insufficient_personal: "Не хватает на личном балансе $",
    not_owned: "Нечего продавать — нет копий в инвентаре",
    no_faction: "Нужна фракция для покупок за $",
    forbidden_seat: "Подарок из казны делает только глава / зам",
    gift_required: "Выбери, кому подарить предмет",
    gift_not_member: "Получатель должен быть из вашей фракции",
  };

  function openBdBuy(draft: BdBuyDraft) {
    setErr(null);
    setMsg(null);
    setBdPayMode("personal");
    const others = factionMembers.filter((m) => m.userId !== myUserId);
    if (!giftToUserId || !others.some((m) => m.userId === giftToUserId)) {
      setGiftToUserId(others[0]?.userId || "");
    }
    setBdBuyDraft(draft);
  }

  async function runBuy(opts: {
    catalog: "patch" | "bg" | "font";
    itemId: string;
    giftToUserId?: string;
  }) {
    const key =
      opts.catalog === "patch"
        ? `buy:${opts.itemId}`
        : opts.catalog === "bg"
          ? `buy:bg:${opts.itemId}`
          : `buy:font:${opts.itemId}`;
    setBusy(key);
    setErr(null);
    setMsg(null);
    try {
      const url =
        opts.catalog === "patch"
          ? "/api/bb-coins/patches"
          : opts.catalog === "bg"
            ? "/api/bb-coins/bgs"
            : "/api/bb-coins/fonts";
      const body =
        opts.catalog === "patch"
          ? { action: "buy", patchId: opts.itemId, giftToUserId: opts.giftToUserId }
          : opts.catalog === "bg"
            ? { action: "buy", bgId: opts.itemId, giftToUserId: opts.giftToUserId }
            : {
                action: "buy",
                styleId: opts.itemId,
                giftToUserId: opts.giftToUserId,
              };
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setErr(dealErr[data.error] || "Не удалось выполнить сделку");
        return;
      }
      if (data.currency === "BD") {
        if (typeof data.balance === "number") {
          if (data.paidFrom === "personal") setPersonalBdBalance(data.balance);
          else setFactionBalance(data.balance);
        }
      } else if (typeof data.balance === "number") {
        setBalance(data.balance);
      }
      const gifted = data.giftedToUserId
        ? factionMembers.find((m) => m.userId === data.giftedToUserId)?.nick
        : null;
      setMsg(
        gifted
          ? `Куплено и подарено: ${gifted}`
          : `Куплено (+1). У тебя: ${data.mine ?? "…"}`
      );
      setBdBuyDraft(null);
      await load();
    } catch {
      setErr("Сеть недоступна");
    } finally {
      setBusy(null);
    }
  }

  async function confirmBdBuy() {
    if (!bdBuyDraft) return;
    await runBuy({
      catalog: bdBuyDraft.catalog,
      itemId: bdBuyDraft.itemId,
      giftToUserId:
        canSpendBd && bdPayMode === "treasury_gift" ? giftToUserId : undefined,
    });
  }

  function requestBuy(
    catalog: "patch" | "bg" | "font",
    card: { id: string; title: string; buy: number; currency?: "BBC" | "BD" }
  ) {
    if (card.currency === "BD") {
      openBdBuy({
        catalog,
        itemId: card.id,
        title: card.title,
        buy: card.buy,
        currency: "BD",
      });
      return;
    }
    void runBuy({ catalog, itemId: card.id });
  }

  function sellPreview(cards: { mine: number; sell: number; currency?: "BBC" | "BD" }[]) {
    let copies = 0;
    let bbc = 0;
    let bd = 0;
    for (const c of cards) {
      if (c.mine < 1) continue;
      copies += c.mine;
      if (c.currency === "BD") bd += c.sell * c.mine;
      else bbc += c.sell * c.mine;
    }
    return { copies, bbc, bd };
  }

  function confirmSellAllLabel(
    kind: "нашивки" | "фоны" | "шрифты",
    cards: { mine: number; sell: number; currency?: "BBC" | "BD" }[]
  ) {
    const p = sellPreview(cards);
    if (p.copies < 1) return null;
    const parts: string[] = [];
    if (p.bbc > 0) parts.push(`${p.bbc.toLocaleString("ru-RU")} BBC`);
    if (p.bd > 0) parts.push(`${p.bd.toLocaleString("ru-RU")} $`);
    return `Продать все ${kind} (${p.copies} шт.)?\nПолучишь ≈ ${parts.join(" + ") || "0"}.\n$ идут на личный баланс.`;
  }

  async function applySellAllResult(data: {
    sold?: number;
    bbc?: number;
    bd?: number;
    balanceBbc?: number;
    balanceBd?: number;
  }) {
    if (typeof data.balanceBbc === "number") setBalance(data.balanceBbc);
    if (typeof data.balanceBd === "number") setPersonalBdBalance(data.balanceBd);
    const parts: string[] = [];
    if ((data.bbc || 0) > 0) parts.push(`+${Number(data.bbc).toLocaleString("ru-RU")} BBC`);
    if ((data.bd || 0) > 0) parts.push(`+${Number(data.bd).toLocaleString("ru-RU")} $`);
    setMsg(
      `Продано всё (−${data.sold ?? "…"}). ${parts.join(" · ") || "Готово."}`
    );
    await load();
  }

  async function sellAllCurrentTab() {
    if (tab !== "patches" && tab !== "bg" && tab !== "font") return;
    const cards = tab === "patches" ? patches : tab === "bg" ? bgs : fonts;
    const kind =
      tab === "patches" ? "нашивки" : tab === "bg" ? "фоны" : "шрифты";
    const label = confirmSellAllLabel(kind, cards);
    if (!label) {
      setErr("Нечего продавать на этой вкладке");
      return;
    }
    if (!confirm(label)) return;
    const endpoint =
      tab === "patches"
        ? "/api/bb-coins/patches"
        : tab === "bg"
          ? "/api/bb-coins/bgs"
          : "/api/bb-coins/fonts";
    setBusy("sell-all");
    setErr(null);
    setMsg(null);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "sell_all" }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        const e = dealErr[data.error] || "Не удалось продать всё";
        setErr(e);
        alert(e);
        return;
      }
      await applySellAllResult(data);
    } catch {
      setErr("Сеть недоступна");
      alert("Сеть недоступна");
    } finally {
      setBusy(null);
    }
  }

  async function patchAction(
    patchId: string,
    action: "buy" | "sell",
    qty?: number
  ) {
    if (action === "buy") {
      const card = patches.find((p) => p.id === patchId);
      if (!card) return;
      requestBuy("patch", card);
      return;
    }
    const card = patches.find((p) => p.id === patchId);
    const sellQty = Math.max(1, Math.trunc(qty ?? 1));
    if (sellQty > 1 && card) {
      const total = card.sell * sellQty;
      const cur = moneyLabel(card.currency);
      if (
        !confirm(
          `Продать все копии «${card.title}» (×${sellQty}) за ${total.toLocaleString("ru-RU")} ${cur}?`
        )
      ) {
        return;
      }
    }
    setBusy(`sell:${patchId}`);
    setErr(null);
    setMsg(null);
    try {
      const res = await fetch("/api/bb-coins/patches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, patchId, qty: sellQty }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        const e = dealErr[data.error] || "Не удалось выполнить сделку";
        setErr(e);
        alert(e);
        return;
      }
      const n = Number(data.sold) || sellQty;
      if (data.currency === "BD") {
        if (typeof data.balance === "number") setPersonalBdBalance(data.balance);
        setMsg(
          `Продано (−${n}). $ на личный баланс. У тебя: ${data.mine ?? "…"}`
        );
      } else {
        if (typeof data.balance === "number") setBalance(data.balance);
        setMsg(`Продано (−${n}). У тебя: ${data.mine ?? "…"}`);
      }
      await load();
    } catch {
      setErr("Сеть недоступна");
      alert("Сеть недоступна");
    } finally {
      setBusy(null);
    }
  }

  async function bgAction(bgId: string, action: "buy" | "sell", qty?: number) {
    if (action === "buy") {
      const card = bgs.find((p) => p.id === bgId);
      if (!card) return;
      requestBuy("bg", card);
      return;
    }
    const card = bgs.find((p) => p.id === bgId);
    const sellQty = Math.max(1, Math.trunc(qty ?? 1));
    if (sellQty > 1 && card) {
      const total = card.sell * sellQty;
      const cur = moneyLabel(card.currency);
      if (
        !confirm(
          `Продать все копии «${card.title}» (×${sellQty}) за ${total.toLocaleString("ru-RU")} ${cur}?`
        )
      ) {
        return;
      }
    }
    setBusy(`sell:bg:${bgId}`);
    setErr(null);
    setMsg(null);
    try {
      const res = await fetch("/api/bb-coins/bgs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, bgId, qty: sellQty }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        const e = dealErr[data.error] || "Не удалось выполнить сделку";
        setErr(e);
        alert(e);
        return;
      }
      const n = Number(data.sold) || sellQty;
      if (data.currency === "BD") {
        if (typeof data.balance === "number") setPersonalBdBalance(data.balance);
        setMsg(
          `Фон продан (−${n}). $ на личный баланс. У тебя: ${data.mine ?? "…"}`
        );
      } else {
        if (typeof data.balance === "number") setBalance(data.balance);
        setMsg(`Фон продан (−${n}). У тебя: ${data.mine ?? "…"}`);
      }
      await load();
    } catch {
      setErr("Сеть недоступна");
      alert("Сеть недоступна");
    } finally {
      setBusy(null);
    }
  }

  async function fontAction(
    styleId: string,
    action: "buy" | "sell",
    qty?: number
  ) {
    if (action === "buy") {
      const card = fonts.find((p) => p.id === styleId);
      if (!card) return;
      requestBuy("font", card);
      return;
    }
    const card = fonts.find((p) => p.id === styleId);
    const sellQty = Math.max(1, Math.trunc(qty ?? 1));
    if (sellQty > 1 && card) {
      const total = card.sell * sellQty;
      const cur = moneyLabel(card.currency);
      if (
        !confirm(
          `Продать все копии «${card.title}» (×${sellQty}) за ${total.toLocaleString("ru-RU")} ${cur}?`
        )
      ) {
        return;
      }
    }
    setBusy(`sell:font:${styleId}`);
    setErr(null);
    setMsg(null);
    try {
      const res = await fetch("/api/bb-coins/fonts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, styleId, qty: sellQty }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        const e = dealErr[data.error] || "Не удалось выполнить сделку";
        setErr(e);
        alert(e);
        return;
      }
      const n = Number(data.sold) || sellQty;
      if (data.currency === "BD") {
        if (typeof data.balance === "number") setPersonalBdBalance(data.balance);
        setMsg(
          `Шрифт продан (−${n}). $ на личный баланс. У тебя: ${data.mine ?? "…"}`
        );
      } else {
        if (typeof data.balance === "number") setBalance(data.balance);
        setMsg(`Шрифт продан (−${n}). У тебя: ${data.mine ?? "…"}`);
      }
      await load();
    } catch {
      setErr("Сеть недоступна");
      alert("Сеть недоступна");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className={`market-page${tab === "cases" ? " market-page--cases" : ""}`}>
      <header className="market-head">
        <p className="market-kicker">Торговая площадка</p>
        <h1>Магазин BlackBerry</h1>
      </header>

      {!loggedIn ? (
        <>
          <p className="market-note">Войди через Steam, чтобы торговать.</p>
          <nav className="market-tabs" aria-label="Разделы площадки">
            {MAIN_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`${t.id === "cases" ? "market-tab-cases" : ""}${
                  t.id === "bank" ? " market-tab-bank" : ""
                }${tab === t.id ? " is-active" : ""}`}
                aria-selected={tab === t.id}
                onClick={() => selectMainTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </nav>
          {tab === "cases" || tab === "bank" ? (
            <MarketBbClanStub title={tab === "cases" ? "Кейсы" : "Банк"} />
          ) : (
            <p className="market-note">
              Нашивки, фон и шрифт откроются после входа.
            </p>
          )}
        </>
      ) : (
        <>
          <div className="market-topbar">
            <section className="market-balance" aria-live="polite">
              <span className="muted">Мой баланс BBC</span>
              <strong>
                {balance == null
                  ? "…"
                  : infiniteWallet
                    ? "∞ BBC"
                    : `${balance.toLocaleString("ru-RU")} BBC`}
              </strong>
            </section>
            <section
              className="market-balance market-balance--faction"
              aria-live="polite"
            >
              <span className="muted">
                Казна фракции
                {factionName ? ` · ${factionName}` : ""}
              </span>
              <strong>
                {infiniteWallet
                  ? "∞ $"
                  : factionBalance == null
                    ? "—"
                    : `${factionBalance.toLocaleString("ru-RU")} $`}
              </strong>
            </section>
            <section
              className="market-balance market-balance--personal-bd"
              aria-live="polite"
            >
              <span className="muted">Мой баланс Черничного доллара</span>
              <strong>
                {personalBdBalance == null
                  ? "…"
                  : `${personalBdBalance.toLocaleString("ru-RU")} $`}
              </strong>
            </section>
            <button
              type="button"
              className="market-exchange-btn"
              onClick={() => setExchangeOpen(true)}
            >
              Обмен валюты
            </button>
            <button
              type="button"
              className="market-transfer-bd-btn"
              onClick={() => setBdTransferOpen(true)}
            >
              Перевод $
            </button>
            {canSpendBd ? (
              <button
                type="button"
                className="market-transfer-bd-btn"
                onClick={() => setBdGiftOpen(true)}
              >
                Из казны $
              </button>
            ) : null}
          </div>

          <MarketCurrencyExchangeModal
            open={exchangeOpen}
            onClose={() => setExchangeOpen(false)}
            onExchanged={({ bbcBalance, bdBalance, msg }) => {
              setBalance(bbcBalance);
              setPersonalBdBalance(bdBalance);
              setMsg(msg);
              setExchangeOpen(false);
              void load();
            }}
          />

          {bdTransferOpen ? (
            <MarketBdTransferModal
              myUserId={myUserId}
              personalBdBalance={personalBdBalance}
              canDepositTreasury={canSpendBd}
              factionName={factionName}
              busy={busy === "transfer-bd"}
              onClose={() => setBdTransferOpen(false)}
              onTransfer={async ({ toUserId, toTreasury, amount }) => {
                setBusy("transfer-bd");
                setErr(null);
                setMsg(null);
                try {
                  const res = await fetch("/api/bb-coins/transfer-bd", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(
                      toTreasury
                        ? { toTreasury: true, amount }
                        : { toUserId, amount }
                    ),
                  });
                  const data = await res.json();
                  if (!res.ok || !data.ok) {
                    setErr(data.message || "Не удалось перевести");
                    return;
                  }
                  if (typeof data.personalBdBalance === "number") {
                    setPersonalBdBalance(data.personalBdBalance);
                  }
                  if (typeof data.factionBalance === "number") {
                    setFactionBalance(data.factionBalance);
                  }
                  if (data.toTreasury) {
                    setMsg(
                      `В казну внесено ${Number(data.amount || amount).toLocaleString("ru-RU")} $`
                    );
                  } else {
                    const nick =
                      typeof data.toNick === "string" && data.toNick
                        ? data.toNick
                        : "игроку";
                    const fee =
                      typeof data.feeBd === "number" && data.feeBd > 0
                        ? ` · комиссия ${Number(data.feePct || 0)}% = ${Number(data.feeBd).toLocaleString("ru-RU")} $ → банк`
                        : "";
                    setMsg(
                      `Переведено ${Number(data.amount || amount).toLocaleString("ru-RU")} $ → ${nick}${fee}`
                    );
                  }
                  setBdTransferOpen(false);
                  await load();
                } catch {
                  setErr("Сеть недоступна");
                } finally {
                  setBusy(null);
                }
              }}
            />
          ) : null}

          {bdGiftOpen && canSpendBd ? (
            <MarketBdGiftModal
              members={factionMembers}
              myUserId={myUserId}
              factionName={factionName}
              factionBalance={factionBalance}
              infiniteWallet={infiniteWallet}
              busy={busy === "gift-bd"}
              onClose={() => setBdGiftOpen(false)}
              onGift={async ({ toUserId, amount }) => {
                setBusy("gift-bd");
                setErr(null);
                setMsg(null);
                try {
                  const res = await fetch("/api/bb-coins/gift-bd", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ toUserId, amount }),
                  });
                  const data = await res.json();
                  if (!res.ok || !data.ok) {
                    setErr(data.message || "Не удалось списать из казны");
                    return;
                  }
                  if (typeof data.factionBalance === "number") {
                    setFactionBalance(data.factionBalance);
                  }
                  if (typeof data.personalBdBalance === "number") {
                    setPersonalBdBalance(data.personalBdBalance);
                  } else if (
                    toUserId === myUserId &&
                    typeof data.recipientPersonalBalance === "number"
                  ) {
                    setPersonalBdBalance(data.recipientPersonalBalance);
                  }
                  const toSelf = toUserId === myUserId;
                  const nick =
                    factionMembers.find((m) => m.userId === toUserId)?.nick ||
                    "игроку";
                  setMsg(
                    toSelf
                      ? `Выведено ${Number(data.amount || amount).toLocaleString("ru-RU")} $ из казны себе`
                      : `Из казны ${Number(data.amount || amount).toLocaleString("ru-RU")} $ → ${nick}`
                  );
                  setBdGiftOpen(false);
                  await load();
                } catch {
                  setErr("Сеть недоступна");
                } finally {
                  setBusy(null);
                }
              }}
            />
          ) : null}

          {bdBuyDraft ? (
            <MarketBdBuyModal
              draft={bdBuyDraft}
              canSpendBd={canSpendBd}
              members={factionMembers}
              myUserId={myUserId}
              payMode={bdPayMode}
              giftToUserId={giftToUserId}
              personalBdBalance={personalBdBalance}
              busy={Boolean(busy)}
              onPayModeChange={setBdPayMode}
              onGiftChange={setGiftToUserId}
              onClose={() => setBdBuyDraft(null)}
              onConfirm={() => void confirmBdBuy()}
            />
          ) : null}

          <nav className="market-tabs" aria-label="Разделы площадки">
            {MAIN_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`${t.id === "cases" ? "market-tab-cases" : ""}${
                  t.id === "bank" ? " market-tab-bank" : ""
                }${tab === t.id ? " is-active" : ""}`}
                aria-selected={tab === t.id}
                onClick={() => selectMainTab(t.id)}
              >
                {t.label}
              </button>
            ))}
            <button
              type="button"
              className="market-tab-my-pay"
              onClick={() => setMyPaymentsOpen(true)}
            >
              История моих платежей
            </button>
          </nav>

          <MarketMyPaymentsModal
            open={myPaymentsOpen}
            onClose={() => setMyPaymentsOpen(false)}
          />

          {msg ? <p className="market-ok">{msg}</p> : null}
          {err ? <p className="market-err">{err}</p> : null}

          {tab === "patches" || tab === "bg" || tab === "font" ? (
            <div className="market-sell-all-bar">
              <button
                type="button"
                className="market-sell-all-btn"
                disabled={
                  Boolean(busy) ||
                  (tab === "patches"
                    ? !patches.some((p) => p.mine > 0)
                    : tab === "bg"
                      ? !bgs.some((p) => p.mine > 0)
                      : !fonts.some((p) => p.mine > 0))
                }
                onClick={() => void sellAllCurrentTab()}
              >
                {busy === "sell-all" ? "Продаём…" : "Продать всё разом"}
              </button>
              <span className="muted market-sell-all-hint">
                Все свои копии на этой вкладке → на баланс (с подтверждением)
              </span>
            </div>
          ) : null}

          {tab === "patches" ? (
            <section className="market-shop" aria-label="Каталог нашивок">
              <ul className="market-patch-grid">
                {patches.map((p) => (
                  <li
                    key={p.id}
                    className={`market-patch-card${p.mine > 0 ? " is-owned" : ""}${
                      p.deal === "discount"
                        ? " has-discount"
                        : p.deal === "markup"
                          ? " has-markup"
                          : p.deal === "sellboost"
                            ? " has-sellboost"
                            : ""
                    }`}
                  >
                    {p.deal === "discount" ? (
                      <span className="market-deal-ribbon" aria-label="Скидка 20%">
                        СКИДКА −20%
                      </span>
                    ) : null}
                    {p.deal === "markup" ? (
                      <span
                        className="market-deal-ribbon market-deal-ribbon--up"
                        aria-label="Наценка 20%"
                      >
                        НАЦЕНКА +20%
                      </span>
                    ) : null}
                    {p.deal === "sellboost" ? (
                      <span
                        className="market-deal-ribbon market-deal-ribbon--sell"
                        aria-label="Продажа плюс 20%"
                      >
                        ПРОДАЖА +20%
                      </span>
                    ) : null}
                    <div className="market-patch-art">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={p.image} alt={p.title} />
                    </div>
                    <div className="market-patch-counts">
                      <span className="market-patch-mine" tabIndex={0}>
                        {p.mine}
                        <span className="market-patch-tip" role="tooltip">
                          У МЕНЯ
                        </span>
                      </span>
                      <span className="market-patch-total" tabIndex={0}>
                        {p.total}
                        <span className="market-patch-tip" role="tooltip">
                          всего у пользователей
                        </span>
                      </span>
                    </div>
                    <div className="market-patch-meta">
                      <div className="market-patch-meta-text">
                        <strong>{p.title}</strong>
                        <span className="muted">{p.source}</span>
                        {p.mine > 0 ? (
                          <span className="market-owned-tag">
                            у тебя ×{p.mine}
                          </span>
                        ) : null}
                      </div>
                      <MarketBaseBoosts
                        buyPct={p.baseBuyDiscountPct}
                        sellPct={p.baseSellPremiumPct}
                      />
                    </div>
                    <div className="market-patch-prices">
                      <button
                        type="button"
                        className={`market-price-buy${
                          p.buyDisabled ? " is-buy-disabled" : ""
                        }`}
                        disabled={Boolean(busy) || Boolean(p.buyDisabled)}
                        title={
                          p.buyDisabled
                            ? "Только из кейсов Сада — купить нельзя"
                            : undefined
                        }
                        onClick={() => {
                          if (p.buyDisabled) return;
                          void patchAction(p.id, "buy");
                        }}
                      >
                        <span className="muted">купить</span>
                        <strong>
                          {busy === `buy:${p.id}` ? (
                            "…"
                          ) : p.buyBase && p.buyBase !== p.buy ? (
                            <>
                              <span className="market-price-old">
                                {p.buyBase}
                              </span>{" "}
                              {p.buy} {moneyLabel(p.currency)}
                            </>
                          ) : (
                            `${p.buy} ${moneyLabel(p.currency)}`
                          )}
                        </strong>
                      </button>
                      <button
                        type="button"
                        className="market-price-sell"
                        disabled={Boolean(busy) || p.mine < 1}
                        onClick={() => void patchAction(p.id, "sell")}
                      >
                        <span className="muted">продать</span>
                        <strong
                          className={
                            p.deal === "sellboost" ||
                            (p.baseSellPremiumPct || 0) > 0
                              ? "is-sellboost"
                              : undefined
                          }
                        >
                          {busy === `sell:${p.id}` ? (
                            "…"
                          ) : p.sellBase && p.sellBase !== p.sell ? (
                            <>
                              <span className="market-price-old">
                                {p.sellBase}
                              </span>{" "}
                              {p.sell} {moneyLabel(p.currency)}
                            </>
                          ) : (
                            `${p.sell} ${moneyLabel(p.currency)}`
                          )}
                        </strong>
                      </button>
                    </div>
                    {p.mine > 1 ? (
                      <button
                        type="button"
                        className="market-sell-stack-btn"
                        disabled={Boolean(busy)}
                        onClick={() => void patchAction(p.id, "sell", p.mine)}
                      >
                        Продать все ×{p.mine}
                      </button>
                    ) : null}
                    {canEditPrices ? (
                      <MarketPriceEditor
                        catalog="patch"
                        itemId={p.id}
                        buy={p.buyBase ?? p.buy}
                        sell={p.sellBase ?? p.sell}
                        currency={p.currency || "BBC"}
                        onSaved={() => void load()}
                      />
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {tab === "bg" ? (
            <section className="market-shop" aria-label="Каталог фонов">
              <ul className="market-patch-grid market-bg-grid">
                {bgs.map((p) => (
                  <li
                    key={p.id}
                    className={`market-patch-card market-bg-card${
                      p.mine > 0 ? " is-owned" : ""
                    }${
                      p.deal === "discount"
                        ? " has-discount"
                        : p.deal === "markup"
                          ? " has-markup"
                          : p.deal === "sellboost"
                            ? " has-sellboost"
                            : ""
                    }`}
                  >
                    {p.deal === "discount" ? (
                      <span className="market-deal-ribbon" aria-label="Скидка 20%">
                        СКИДКА −20%
                      </span>
                    ) : null}
                    {p.deal === "markup" ? (
                      <span
                        className="market-deal-ribbon market-deal-ribbon--up"
                        aria-label="Наценка 20%"
                      >
                        НАЦЕНКА +20%
                      </span>
                    ) : null}
                    {p.deal === "sellboost" ? (
                      <span
                        className="market-deal-ribbon market-deal-ribbon--sell"
                        aria-label="Продажа плюс 20%"
                      >
                        ПРОДАЖА +20%
                      </span>
                    ) : null}
                    <div className="market-patch-art market-bg-art">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={p.image} alt={p.title} />
                    </div>
                    <div className="market-patch-counts">
                      <span className="market-patch-mine" tabIndex={0}>
                        {p.mine}
                        <span className="market-patch-tip" role="tooltip">
                          У МЕНЯ
                        </span>
                      </span>
                      <span className="market-patch-total" tabIndex={0}>
                        {p.total}
                        <span className="market-patch-tip" role="tooltip">
                          всего у пользователей
                        </span>
                      </span>
                    </div>
                    <div className="market-patch-meta">
                      <div className="market-patch-meta-text">
                        <strong>{p.title}</strong>
                        <span className="muted">{p.source}</span>
                        {p.mine > 0 ? (
                          <span className="market-owned-tag">
                            у тебя ×{p.mine}
                          </span>
                        ) : null}
                      </div>
                      <MarketBaseBoosts
                        buyPct={p.baseBuyDiscountPct}
                        sellPct={p.baseSellPremiumPct}
                      />
                    </div>
                    <div className="market-patch-prices">
                      <button
                        type="button"
                        className="market-price-buy"
                        disabled={Boolean(busy)}
                        onClick={() => void bgAction(p.id, "buy")}
                      >
                        <span className="muted">купить</span>
                        <strong>
                          {busy === `buy:bg:${p.id}` ? (
                            "…"
                          ) : p.buyBase && p.buyBase !== p.buy ? (
                            <>
                              <span className="market-price-old">
                                {p.buyBase}
                              </span>{" "}
                              {p.buy} {moneyLabel(p.currency)}
                            </>
                          ) : (
                            `${p.buy} ${moneyLabel(p.currency)}`
                          )}
                        </strong>
                      </button>
                      <button
                        type="button"
                        className="market-price-sell"
                        disabled={Boolean(busy) || p.mine < 1}
                        onClick={() => void bgAction(p.id, "sell")}
                      >
                        <span className="muted">продать</span>
                        <strong
                          className={
                            p.deal === "sellboost" ||
                            (p.baseSellPremiumPct || 0) > 0
                              ? "is-sellboost"
                              : undefined
                          }
                        >
                          {busy === `sell:bg:${p.id}` ? (
                            "…"
                          ) : p.sellBase && p.sellBase !== p.sell ? (
                            <>
                              <span className="market-price-old">
                                {p.sellBase}
                              </span>{" "}
                              {p.sell} {moneyLabel(p.currency)}
                            </>
                          ) : (
                            `${p.sell} ${moneyLabel(p.currency)}`
                          )}
                        </strong>
                      </button>
                    </div>
                    {p.mine > 1 ? (
                      <button
                        type="button"
                        className="market-sell-stack-btn"
                        disabled={Boolean(busy)}
                        onClick={() => void bgAction(p.id, "sell", p.mine)}
                      >
                        Продать все ×{p.mine}
                      </button>
                    ) : null}
                    {canEditPrices ? (
                      <MarketPriceEditor
                        catalog="bg"
                        itemId={p.id}
                        buy={p.buyBase ?? p.buy}
                        sell={p.sellBase ?? p.sell}
                        currency={p.currency || "BBC"}
                        onSaved={() => void load()}
                      />
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {tab === "font" ? (
            <section className="market-shop" aria-label="Каталог шрифтов">
              <ul className="market-patch-grid market-font-grid">
                {fonts.map((p) => (
                  <li
                    key={p.id}
                    className={`market-patch-card market-font-card${
                      p.mine > 0 ? " is-owned" : ""
                    }${
                      p.deal === "discount"
                        ? " has-discount"
                        : p.deal === "markup"
                          ? " has-markup"
                          : p.deal === "sellboost"
                            ? " has-sellboost"
                            : ""
                    }`}
                  >
                    {p.deal === "discount" ? (
                      <span className="market-deal-ribbon" aria-label="Скидка 20%">
                        СКИДКА −20%
                      </span>
                    ) : null}
                    {p.deal === "markup" ? (
                      <span
                        className="market-deal-ribbon market-deal-ribbon--up"
                        aria-label="Наценка 20%"
                      >
                        НАЦЕНКА +20%
                      </span>
                    ) : null}
                    {p.deal === "sellboost" ? (
                      <span
                        className="market-deal-ribbon market-deal-ribbon--sell"
                        aria-label="Продажа плюс 20%"
                      >
                        ПРОДАЖА +20%
                      </span>
                    ) : null}
                    <div className="market-patch-art market-font-art">
                      <span
                        className={`public-rating-nick-label market-font-sample${
                          p.cssClass ? ` ${p.cssClass}` : ""
                        }`}
                        data-text={p.sample || "Keech"}
                      >
                        {p.sample || "Keech"}
                      </span>
                    </div>
                    <div className="market-patch-counts">
                      <span className="market-patch-mine" tabIndex={0}>
                        {p.mine}
                        <span className="market-patch-tip" role="tooltip">
                          У МЕНЯ
                        </span>
                      </span>
                      <span className="market-patch-total" tabIndex={0}>
                        {p.total}
                        <span className="market-patch-tip" role="tooltip">
                          всего у пользователей
                        </span>
                      </span>
                    </div>
                    <div className="market-patch-meta">
                      <div className="market-patch-meta-text">
                        <strong>{p.title}</strong>
                        <span className="muted">{p.source}</span>
                        {p.mine > 0 ? (
                          <span className="market-owned-tag">
                            у тебя ×{p.mine}
                          </span>
                        ) : null}
                      </div>
                      <MarketBaseBoosts
                        buyPct={p.baseBuyDiscountPct}
                        sellPct={p.baseSellPremiumPct}
                      />
                    </div>
                    <div className="market-patch-prices">
                      <button
                        type="button"
                        className="market-price-buy"
                        disabled={Boolean(busy)}
                        onClick={() => void fontAction(p.id, "buy")}
                      >
                        <span className="muted">купить</span>
                        <strong>
                          {busy === `buy:font:${p.id}` ? (
                            "…"
                          ) : p.buyBase && p.buyBase !== p.buy ? (
                            <>
                              <span className="market-price-old">
                                {p.buyBase}
                              </span>{" "}
                              {p.buy} {moneyLabel(p.currency)}
                            </>
                          ) : (
                            `${p.buy} ${moneyLabel(p.currency)}`
                          )}
                        </strong>
                      </button>
                      <button
                        type="button"
                        className="market-price-sell"
                        disabled={Boolean(busy) || p.mine < 1}
                        onClick={() => void fontAction(p.id, "sell")}
                      >
                        <span className="muted">продать</span>
                        <strong
                          className={
                            p.deal === "sellboost" ||
                            (p.baseSellPremiumPct || 0) > 0
                              ? "is-sellboost"
                              : undefined
                          }
                        >
                          {busy === `sell:font:${p.id}` ? (
                            "…"
                          ) : p.sellBase && p.sellBase !== p.sell ? (
                            <>
                              <span className="market-price-old">
                                {p.sellBase}
                              </span>{" "}
                              {p.sell} {moneyLabel(p.currency)}
                            </>
                          ) : (
                            `${p.sell} ${moneyLabel(p.currency)}`
                          )}
                        </strong>
                      </button>
                    </div>
                    {p.mine > 1 ? (
                      <button
                        type="button"
                        className="market-sell-stack-btn"
                        disabled={Boolean(busy)}
                        onClick={() => void fontAction(p.id, "sell", p.mine)}
                      >
                        Продать все ×{p.mine}
                      </button>
                    ) : null}
                    {canEditPrices ? (
                      <MarketPriceEditor
                        catalog="font"
                        itemId={p.id}
                        buy={p.buyBase ?? p.buy}
                        sell={p.sellBase ?? p.sell}
                        currency={p.currency || "BBC"}
                        onSaved={() => void load()}
                      />
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {tab === "cases" ? (
            bbClanExtras ? (
              <MarketCasesPanel
                onBalances={({ currency, balance, paidFrom }) => {
                  if (currency === "BD") {
                    if (paidFrom === "personal") setPersonalBdBalance(balance);
                    else setFactionBalance(balance);
                  } else {
                    setBalance(balance);
                  }
                }}
                onRefreshCatalog={() => void load()}
              />
            ) : (
              <MarketBbClanStub title="Кейсы" />
            )
          ) : null}

          {tab === "bank" ? (
            bbClanExtras ? (
              <MarketBankPanel />
            ) : (
              <MarketBbClanStub title="Банк" />
            )
          ) : null}
        </>
      )}

      {casesTrainingLock ? (
        <div
          className="market-cases-lock-overlay"
          role="dialog"
          aria-modal="true"
          aria-label={CASES_TRAINING_LOCK_MSG}
          onClick={() => setCasesTrainingLock(false)}
        >
          <div
            className="market-cases-lock-dialog"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="market-cases-lock-text">{CASES_TRAINING_LOCK_MSG}</p>
            <p className="muted market-cases-lock-sub">
              Кейсы закрыты с 21:30 до 01:00 МСК
            </p>
            <button
              type="button"
              className="btn primary"
              onClick={() => setCasesTrainingLock(false)}
            >
              Понятно
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
