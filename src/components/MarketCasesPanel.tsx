"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { primeCaseAudio, watchCaseReel } from "@/lib/caseSpinAudio";
import {
  CASE_ALLIN_JACKPOT_PCT,
  CASE_ALLIN_MIN_BBC,
  CASE_ALLIN_MIN_BD,
  CASE_BOOST_KIND_PRICE,
  CASE_JACKPOT_CHANCE_PCT,
  CASE_RED_IMMORTAL_ADD,
  CASE_RED_RARE_ADD,
  CASE_SPIN_MS,
  caseAllowsAllIn,
  type CaseBoostKind,
} from "@/lib/marketCaseBoost";
import {
  PATCH_RARITY_LABEL,
  patchRarity,
  patchRarityClass,
  patchRarityLabel,
  type PatchRarity,
} from "@/lib/patchRarity";

type LootKind = "patch" | "bg" | "empty" | "currency" | "font";

type LootEntry = {
  key: string;
  kind: LootKind;
  itemId: string | null;
  title: string;
  image: string | null;
  cssClass?: string | null;
  price: number;
  sellPrice?: number;
  sellCurrency?: "BBC" | "BD" | null;
  amount?: number;
  chancePct: number;
  rarity?: PatchRarity | null;
};

/** 0.002% не должен схлопнуться в «0%» через toFixed(2). */
function formatChancePct(n: number): string {
  const v = Number(n) || 0;
  const raw =
    Math.abs(v) > 0 && Math.abs(v) < 0.01
      ? v.toFixed(3)
      : v.toFixed(2);
  return `${raw.replace(/\.?0+$/, "").replace(".", ",")}%`;
}

function FontLootSample({
  cssClass,
  size = "md",
}: {
  cssClass?: string | null;
  size?: "sm" | "md" | "xl";
}) {
  return (
    <span
      className={`public-rating-nick-label market-case-font-sample is-${size}${
        cssClass ? ` ${cssClass}` : ""
      }`}
    >
      Keech
    </span>
  );
}

/** Мелочь валюты (100/200/500 BBC · 500/1000/2000 $) — нейтральный стальной фон. */
const CASE_JACKPOT_BBC_ID = "cash-bbc-200000";
const CASE_JACKPOT_BD_ID = "cash-bd-1000000";

const CASE_FILLER_CASH_IDS = new Set([
  "cash-bbc-100",
  "cash-bbc-200",
  "cash-bbc-500",
  "cash-bd-500",
  "cash-bd-1000",
  "cash-bd-2000",
  "cash-bd-3000",
]);

function isFillerCashLoot(e: Pick<LootEntry, "kind" | "itemId">): boolean {
  return Boolean(
    e.kind === "currency" && e.itemId && CASE_FILLER_CASH_IDS.has(e.itemId)
  );
}

type JackpotPools = { BBC: number; BD: number };

function jackpotLiveTitle(e: Pick<LootEntry, "itemId" | "title">, pools: JackpotPools | null): string {
  if (!pools) return e.title;
  if (e.itemId === CASE_JACKPOT_BBC_ID) {
    return `${pools.BBC.toLocaleString("ru-RU")} BBC`;
  }
  if (e.itemId === CASE_JACKPOT_BD_ID) {
    return `${pools.BD.toLocaleString("ru-RU")} $`;
  }
  return e.title;
}

function entryRarity(
  e: Pick<LootEntry, "kind" | "itemId" | "rarity">
): PatchRarity | null {
  if (e.kind !== "patch") return null;
  if (e.rarity) return e.rarity;
  return patchRarity(e.itemId);
}

function lootRarityLabel(
  e: Pick<LootEntry, "kind" | "itemId" | "rarity">
): string | null {
  const r = entryRarity(e);
  if (!r) return null;
  return PATCH_RARITY_LABEL[r] || patchRarityLabel(e.itemId);
}

function lootCellClass(
  e: Pick<LootEntry, "kind" | "itemId" | "rarity">
): string {
  const r = entryRarity(e);
  const rarity = r ? `is-${r}` : e.kind === "patch" ? patchRarityClass(e.itemId) : "";
  const extras = [
    rarity,
    isFillerCashLoot(e) ? "is-filler-cash" : "",
  ]
    .filter(Boolean)
    .join(" ");
  return `kind-${e.kind}${extras ? ` ${extras}` : ""}`;
}

function isImmortalLoot(
  e: Pick<LootEntry, "kind" | "itemId" | "rarity">
): boolean {
  return entryRarity(e) === "immortal";
}

/** Ширина ячейки ленты — держать в синхроне с CSS `.market-case-roule-cell`. */
const ROULE_CELL_PX = 128;
const ROULE_GAP_PX = 12;
const ROULE_STEP_PX = ROULE_CELL_PX + ROULE_GAP_PX;

const SPIN_EASES = [
  "cubic-bezier(0.05, 0.55, 0.08, 1)",
  "cubic-bezier(0.08, 0.42, 0.1, 1)",
  "cubic-bezier(0.03, 0.62, 0.12, 1)",
  "cubic-bezier(0.12, 0.48, 0.05, 1)",
  "cubic-bezier(0.06, 0.7, 0.08, 0.98)",
  "cubic-bezier(0.15, 0.35, 0.05, 1)",
] as const;

type ReelMotion = {
  ms: number;
  ease: string;
  /** Старт позже (мс) — x2 ленты не одновременно. */
  delayMs: number;
  /** true → визуально справа налево (зеркало окна). */
  reverse: boolean;
};

function rollSpinMs(): number {
  // Не короче серверного lock (CASE_SPIN_MS − 1.5s); чуть длиннее базы — ок.
  const min = CASE_SPIN_MS - 300;
  const max = CASE_SPIN_MS + 3200;
  return Math.round(min + Math.random() * (max - min));
}

function pickSpinEase(): string {
  return SPIN_EASES[Math.floor(Math.random() * SPIN_EASES.length)];
}

function clampSpinMs(ms: number): number {
  const min = CASE_SPIN_MS - 300;
  const max = CASE_SPIN_MS + 3200;
  return Math.max(min, Math.min(max, Math.round(ms)));
}

function rollReelMotions(count: 1 | 2): [ReelMotion, ReelMotion] {
  // Обе ленты справа → налево, старт сразу (без delay).
  // x2: длительности разные — кто остановится раньше, каждый раз случайно.
  let aMs = rollSpinMs();
  let bMs = rollSpinMs();
  if (count === 2) {
    const gap = 1200 + Math.round(Math.random() * 2000);
    if (Math.abs(aMs - bMs) < gap) {
      if (Math.random() < 0.5) {
        // верхняя раньше
        aMs = clampSpinMs(Math.min(aMs, bMs));
        bMs = clampSpinMs(aMs + gap);
      } else {
        // нижняя раньше
        bMs = clampSpinMs(Math.min(aMs, bMs));
        aMs = clampSpinMs(bMs + gap);
      }
    }
  }
  const a: ReelMotion = {
    ms: aMs,
    ease: pickSpinEase(),
    delayMs: 0,
    reverse: false,
  };
  const b: ReelMotion = {
    ms: bMs,
    ease: pickSpinEase(),
    delayMs: 0,
    reverse: false,
  };
  return [a, b];
}

function aimReelEnd(
  track: HTMLDivElement | null,
  landAt: number
): number {
  // parent = .market-case-roulette-flip или .market-case-roulette-window
  const viewport = track?.parentElement?.clientWidth || 640;
  const center = viewport / 2;
  // Стрелка почти по центру ячейки — не до края (иначе кажется, что выпало соседнее).
  const maxJitterPx = 8;
  const jitter = Math.random() * (maxJitterPx * 2) - maxJitterPx;
  const target =
    landAt * ROULE_STEP_PX + ROULE_CELL_PX / 2 - center + jitter;
  return -Math.max(0, target);
}

type CaseCard = {
  id: string;
  name: string;
  blurb: string;
  currency: "BBC" | "BD";
  currencyLabel: string;
  price: number;
  /** Цена без скидки базы. */
  priceBase?: number;
  caseDiscountPct?: number;
  image: string;
  loot: LootEntry[];
  nothingChancePct: number;
  comingSoon?: boolean;
};

type Props = {
  onBalances?: (opts: {
    currency: "BBC" | "BD";
    balance: number;
    paidFrom?: "treasury" | "personal" | "bbc" | "infinite";
  }) => void;
  onRefreshCatalog?: () => void;
};

type Phase = "idle" | "opening" | "spinning" | "revealed";

type OpenLogRow = {
  id: string;
  n: number;
  at: string;
  caseId: string;
  caseName: string;
  currency: "BBC" | "BD";
  spent: number;
  dropTitle: string;
  dropKind: LootKind;
  dropImage: string | null;
  dropItemId: string | null;
  /** Текущая цена продажи дропа на площадке. */
  dropSell: number;
  dropSellCurrency: "BBC" | "BD" | null;
  sold?: boolean;
  selling?: boolean;
};

export function MarketCasesPanel({ onBalances, onRefreshCatalog }: Props) {
  const [cases, setCases] = useState<CaseCard[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [active, setActive] = useState<CaseCard | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [strip, setStrip] = useState<LootEntry[]>([]);
  const [strip2, setStrip2] = useState<LootEntry[]>([]);
  const [landIndex, setLandIndex] = useState(52);
  const [landIndex2, setLandIndex2] = useState(52);
  const [result, setResult] = useState<LootEntry | null>(null);
  const [result2, setResult2] = useState<LootEntry | null>(null);
  const [spinX, setSpinX] = useState(0);
  const [spinX2, setSpinX2] = useState(0);
  const [spinLive, setSpinLive] = useState(false);
  const [reelMotions, setReelMotions] = useState<[ReelMotion, ReelMotion]>(() =>
    rollReelMotions(1)
  );
  const [spinCount, setSpinCount] = useState<1 | 2>(1);
  const [openLog, setOpenLog] = useState<OpenLogRow[]>([]);
  const [inspect, setInspect] = useState<LootEntry | null>(null);
  const [jackpots, setJackpots] = useState<JackpotPools | null>(null);
  const [walletBbc, setWalletBbc] = useState<number | null>(null);
  const [walletBd, setWalletBd] = useState<number | null>(null);
  const [allInBankerBlocked, setAllInBankerBlocked] = useState(false);
  const [sellBusyId, setSellBusyId] = useState<string | null>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const trackRef2 = useRef<HTMLDivElement>(null);
  const logListRef = useRef<HTMLDivElement>(null);
  const spinSoundStop = useRef<(() => void) | null>(null);
  const pendingBatchRef = useRef<string | null>(null);
  const confirmedBatchRef = useRef<string | null>(null);

  const load = useCallback(async () => {
    setErr(null);
    try {
      const res = await fetch("/api/bb-coins/cases", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setErr("Не удалось загрузить кейсы");
        return;
      }
      if (data.wip || !data.access) {
        setErr("wip");
        return;
      }
      setCases(Array.isArray(data.cases) ? data.cases : []);
      if (data.jackpots && typeof data.jackpots.BBC === "number") {
        setJackpots({
          BBC: Number(data.jackpots.BBC) || 0,
          BD: Number(data.jackpots.BD) || 0,
        });
      }
      if (data.balances) {
        if (typeof data.balances.BBC === "number") setWalletBbc(data.balances.BBC);
        if (typeof data.balances.BD === "number") setWalletBd(data.balances.BD);
      }
      setAllInBankerBlocked(Boolean(data.allInBankerBlocked));
    } catch {
      setErr("Сеть недоступна");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    let stop = false;
    const tick = async () => {
      if (document.hidden) return;
      try {
        const res = await fetch("/api/bb-coins/case-jackpot", { cache: "no-store" });
        const data = await res.json();
        if (stop || !data.ok || !data.jackpots) return;
        setJackpots({
          BBC: Number(data.jackpots.BBC) || 0,
          BD: Number(data.jackpots.BD) || 0,
        });
      } catch {
        /* следующий тик */
      }
    };
    void tick();
    const timer = window.setInterval(tick, 10000);
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => () => spinSoundStop.current?.(), []);

  const unitLabel = (c: CaseCard, amount: number) =>
    c.currency === "BD"
      ? `${amount.toLocaleString("ru-RU")} $`
      : `${amount.toLocaleString("ru-RU")} BBC`;

  const priceLabel = (c: CaseCard) => {
    const base = c.priceBase ?? c.price;
    if (base > c.price && (c.caseDiscountPct || 0) > 0) {
      return `${unitLabel(c, base)} → ${unitLabel(c, c.price)} (−${c.caseDiscountPct}%)`;
    }
    return unitLabel(c, c.price);
  };

  const moneyLabel = (c: CaseCard, amount: number) => unitLabel(c, amount);

  const applyCaseDisc = (c: CaseCard, raw: number) => {
    const d = Math.max(0, Math.min(90, Math.trunc(c.caseDiscountPct || 0)));
    if (raw < 1 || d < 1) return raw;
    return Math.max(1, Math.floor((raw * (100 - d)) / 100));
  };

  const kindUnit = (c: CaseCard, kind: CaseBoostKind) => {
    void kind;
    let raw = CASE_BOOST_KIND_PRICE.red["bbc-urozhay"];
    if (c.id === "faction-sad" || c.id === "faction-sad-v2") {
      raw = CASE_BOOST_KIND_PRICE.red[c.id];
    } else if (c.id === "bbc-ny2027") {
      raw = CASE_BOOST_KIND_PRICE.red["bbc-ny2027"];
    }
    return applyCaseDisc(c, raw);
  };

  function closeDetail() {
    if (phase === "opening" || phase === "spinning") return;
    setActive(null);
    setPhase("idle");
    setStrip([]);
    setStrip2([]);
    setResult(null);
    setResult2(null);
    setSpinX(0);
    setSpinX2(0);
    setSpinLive(false);
    setMsg(null);
    setInspect(null);
  }

  function walletFor(c: CaseCard): number | null {
    return c.currency === "BD" ? walletBd : walletBbc;
  }

  async function openCase(c: CaseCard, boostKind?: CaseBoostKind) {
    if (busy) return;
    if (boostKind === "allin") {
      if (allInBankerBlocked) {
        setErr("Банкир не может жать ALL IN");
        return;
      }
      if (
        typeof walletBbc !== "number" ||
        typeof walletBd !== "number" ||
        walletBbc < CASE_ALLIN_MIN_BBC ||
        walletBd < CASE_ALLIN_MIN_BD
      ) {
        setErr(
          `ALL IN от ${CASE_ALLIN_MIN_BBC.toLocaleString("ru-RU")} BBC и ${CASE_ALLIN_MIN_BD.toLocaleString("ru-RU")} $ на личном балансе`
        );
        return;
      }
    }
    const openCount: 1 | 2 = boostKind === "allin" ? 1 : spinCount;
    if (boostKind === "allin") setSpinCount(1);
    primeCaseAudio();
    spinSoundStop.current?.();
    spinSoundStop.current = null;
    setBusy(true);
    setErr(null);
    setMsg(null);
    setSpinX(0);
    setSpinX2(0);
    setSpinLive(false);
    setStrip([]);
    setStrip2([]);
    setPhase("opening");
    setResult(null);
    setResult2(null);
    let batchId: string | null = null;
    try {
      await new Promise((r) => setTimeout(r, 700));
      const res = await fetch("/api/bb-coins/cases", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ caseId: c.id, boostKind, count: openCount }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        const map: Record<string, string> = {
          insufficient: "Не хватает BBC / $",
          insufficient_allin: `ALL IN от ${CASE_ALLIN_MIN_BBC.toLocaleString("ru-RU")} BBC и ${CASE_ALLIN_MIN_BD.toLocaleString("ru-RU")} $ на личном балансе`,
          insufficient_personal:
            "Не хватает на личном балансе $ (кейс не берёт казну)",
          allin_case: "ALL IN только в Новогоднем кейсе",
          allin_banker: "Банкир не может жать ALL IN",
          training_lock: "Хорош крутить, иди на тренировку!",
          no_faction: "Нужна фракция для кейса за $",
          forbidden_seat:
            "Нет доступа к казне (для кейсов не нужна — плати личным $)",
          wip: "Кейсы пока в разработке",
          coming_soon: "Кейс в разработке",
          spin_in_progress:
            "Досмотри прокрут до конца — новый запуск заблокирован, оплата не вернётся",
        };
        setErr(map[data.error] || "Не удалось открыть кейс");
        setPhase("idle");
        return;
      }
      batchId = typeof data.batchId === "string" ? data.batchId : null;
      pendingBatchRef.current = batchId;
      confirmedBatchRef.current = null;
      if (data.jackpots && typeof data.jackpots.BBC === "number") {
        setJackpots({
          BBC: Number(data.jackpots.BBC) || 0,
          BD: Number(data.jackpots.BD) || 0,
        });
      }
      if (typeof data.balance === "number" && data.currency) {
        if (data.currency === "BBC") setWalletBbc(data.balance);
        else setWalletBd(data.balance);
        onBalances?.({
          currency: data.currency,
          balance: data.balance,
          paidFrom: data.paidFrom,
        });
      }
      if (typeof data.balanceBd === "number") {
        setWalletBd(data.balanceBd);
        onBalances?.({
          currency: "BD",
          balance: data.balanceBd,
          paidFrom: "personal",
        });
      }
      type SpinPayload = {
        result: LootEntry;
        strip: LootEntry[];
        landIndex: number;
        spent?: number;
      };
      const spins: SpinPayload[] =
        Array.isArray(data.spins) && data.spins.length
          ? (data.spins as SpinPayload[])
          : [
              {
                result: data.result as LootEntry,
                strip: (data.strip || []) as LootEntry[],
                landIndex: typeof data.landIndex === "number" ? data.landIndex : 52,
                spent: typeof data.spent === "number" ? data.spent : undefined,
              },
            ];
      const first = spins[0];
      const second = spins[1] || null;
      const land = typeof first.landIndex === "number" ? first.landIndex : 52;
      const land2 = second && typeof second.landIndex === "number" ? second.landIndex : 52;
      setStrip(first.strip || []);
      setLandIndex(land);
      setResult(first.result);
      setStrip2(second?.strip || []);
      setLandIndex2(land2);
      setResult2(second?.result || null);

      const motions = rollReelMotions(second ? 2 : 1);
      setReelMotions(motions);
      setSpinLive(false);
      setSpinX(0);
      setSpinX2(0);
      setPhase("spinning");

      // Обе ленты справа→налево; у каждой своя длительность и delay старта.
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      const end1 = aimReelEnd(trackRef.current, land);
      const end2 = second ? aimReelEnd(trackRef2.current, land2) : 0;
      setSpinLive(true);
      setSpinX(end1);
      if (second) setSpinX2(end2);

      const wonList = spins.map((spin) => spin.result);
      const fanfare = wonList.some((won) => isImmortalLoot(won))
        ? "immortal"
        : wonList.some(
              (won) =>
                won.kind === "currency" &&
                won.itemId &&
                !CASE_FILLER_CASH_IDS.has(won.itemId)
            )
          ? "jackpot"
          : null;
      const spinWaitMs = Math.max(
        motions[0].ms + motions[0].delayMs,
        second ? motions[1].ms + motions[1].delayMs : motions[0].ms
      );
      const track = trackRef.current;
      if (track) spinSoundStop.current = watchCaseReel(track, spinWaitMs, fanfare);

      await new Promise((r) => setTimeout(r, spinWaitMs));

      if (batchId) {
        const confirmRes = await fetch("/api/bb-coins/cases", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "confirm", batchId }),
        });
        const confirmData = await confirmRes.json();
        if (!confirmRes.ok || !confirmData.ok) {
          if (confirmData.error === "too_early") {
            await new Promise((r) => setTimeout(r, 1600));
            const retry = await fetch("/api/bb-coins/cases", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ action: "confirm", batchId }),
            });
            const retryData = await retry.json();
            if (!retry.ok || !retryData.ok) {
              setErr(
                "Не удалось зафиксировать дроп — подожди и обнови: лут дойдёт, оплата не вернётся"
              );
              pendingBatchRef.current = null;
              setPhase("idle");
              return;
            }
            if (retryData.jackpots && typeof retryData.jackpots.BBC === "number") {
              setJackpots({
                BBC: Number(retryData.jackpots.BBC) || 0,
                BD: Number(retryData.jackpots.BD) || 0,
              });
            }
            if (typeof retryData.balance === "number" && retryData.currency) {
              onBalances?.({
                currency: retryData.currency,
                balance: retryData.balance,
                paidFrom: retryData.paidFrom,
              });
            }
          } else {
            setErr(
              "Не удалось зафиксировать дроп — подожди и обнови: лут дойдёт, оплата не вернётся"
            );
            pendingBatchRef.current = null;
            setPhase("idle");
            return;
          }
        } else {
          if (confirmData.jackpots && typeof confirmData.jackpots.BBC === "number") {
            setJackpots({
              BBC: Number(confirmData.jackpots.BBC) || 0,
              BD: Number(confirmData.jackpots.BD) || 0,
            });
          }
          if (typeof confirmData.balance === "number" && confirmData.currency) {
            onBalances?.({
              currency: confirmData.currency,
              balance: confirmData.balance,
              paidFrom: confirmData.paidFrom,
            });
          }
        }
        confirmedBatchRef.current = batchId;
        pendingBatchRef.current = null;
      }

      setPhase("revealed");
      const unitFallback =
        boostKind === "red" ? kindUnit(c, "red") : c.price;
      setOpenLog((prev) => {
        const rows = spins.map((spin, index) => {
          const won = spin.result;
          const sell =
            won.kind === "empty" ? 0 : Math.max(0, Number(won.sellPrice) || 0);
          const sellCur =
            won.kind === "empty"
              ? null
              : won.sellCurrency === "BD" || won.sellCurrency === "BBC"
                ? won.sellCurrency
                : c.currency;
          const row: OpenLogRow = {
            id: `${Date.now()}-${prev.length + index + 1}`,
            n: prev.length + index + 1,
            at: new Date().toLocaleTimeString("ru-RU", {
              hour: "2-digit",
              minute: "2-digit",
              second: "2-digit",
            }),
            caseId: c.id,
            caseName: c.name,
            currency: c.currency,
            spent: typeof spin.spent === "number" ? spin.spent : unitFallback,
            dropTitle: won.kind === "empty" ? "Пусто" : won.title,
            dropKind: won.kind,
            dropImage: won.image,
            dropItemId: won.itemId || null,
            dropSell: sell,
            dropSellCurrency: sellCur,
          };
          return row;
        });
        return [...rows].reverse().concat(prev);
      });
      onRefreshCatalog?.();
    } catch {
      // Сеть mid-spin: pending на сервере остаётся, оплата не возвращается, новый спин locked.
      pendingBatchRef.current = null;
      setErr("Сеть недоступна — прокрут уже оплачен; новый запуск после досмотра");
      setPhase("idle");
    } finally {
      setBusy(false);
    }
  }

  function canSellLogRow(row: OpenLogRow): boolean {
    if (row.sold) return false;
    if (!row.dropItemId || row.dropSell <= 0) return false;
    return (
      row.dropKind === "patch" ||
      row.dropKind === "bg" ||
      row.dropKind === "font"
    );
  }

  async function sellLogDrop(row: OpenLogRow) {
    if (!canSellLogRow(row) || !row.dropItemId) return;
    if (sellBusyId || busy || phase === "opening" || phase === "spinning") {
      return;
    }
    setSellBusyId(row.id);
    setErr(null);
    setMsg(null);
    try {
      const endpoint =
        row.dropKind === "bg"
          ? "/api/bb-coins/bgs"
          : row.dropKind === "font"
            ? "/api/bb-coins/fonts"
            : "/api/bb-coins/patches";
      const body =
        row.dropKind === "bg"
          ? { action: "sell", bgId: row.dropItemId }
          : row.dropKind === "font"
            ? { action: "sell", styleId: row.dropItemId }
            : { action: "sell", patchId: row.dropItemId };
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setErr(
          data.error === "not_owned"
            ? "Уже продано или нет в инвентаре"
            : "Не удалось продать"
        );
        return;
      }
      setOpenLog((prev) =>
        prev.map((r) => (r.id === row.id ? { ...r, sold: true } : r))
      );
      const cur = data.currency === "BD" ? "BD" : "BBC";
      const mark = cur === "BD" ? "$" : "BBC";
      setMsg(
        `Продано «${row.dropTitle}» → +${row.dropSell.toLocaleString("ru-RU")} ${mark}`
      );
      if (typeof data.balance === "number") {
        onBalances?.({
          currency: cur,
          balance: data.balance,
          paidFrom: cur === "BD" ? "personal" : "bbc",
        });
      }
      onRefreshCatalog?.();
    } catch {
      setErr("Сеть недоступна");
    } finally {
      setSellBusyId(null);
    }
  }

  useEffect(() => {
    logListRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  }, [openLog.length]);

  const lootSorted = useMemo(() => {
    if (!active) return [];
    return [...active.loot].sort((a, b) => b.chancePct - a.chancePct);
  }, [active]);

  const allInReady =
    !allInBankerBlocked &&
    Boolean(active && caseAllowsAllIn(active.id)) &&
    typeof walletBbc === "number" &&
    typeof walletBd === "number" &&
    walletBbc >= CASE_ALLIN_MIN_BBC &&
    walletBd >= CASE_ALLIN_MIN_BD;

  const logStats = useMemo(() => {
    const attempts = openLog.length;
    let spentBbc = 0;
    let spentBd = 0;
    let dropSellBbc = 0;
    let dropSellBd = 0;
    let wins = 0;
    let empties = 0;
    for (const row of openLog) {
      if (row.currency === "BBC") spentBbc += row.spent;
      else spentBd += row.spent;
      if (row.dropKind === "empty") empties += 1;
      else {
        wins += 1;
        if (row.sold) continue;
        if (row.dropSellCurrency === "BBC") dropSellBbc += row.dropSell;
        else if (row.dropSellCurrency === "BD") dropSellBd += row.dropSell;
      }
    }
    return {
      attempts,
      spentBbc,
      spentBd,
      dropSellBbc,
      dropSellBd,
      wins,
      empties,
    };
  }, [openLog]);

  if (err === "wip") {
    return (
      <section className="market-cases market-cases-wip" aria-label="Кейсы">
        <div className="market-cases-wip-dialog" role="status">
          <p className="market-cases-kicker">Фруктовый сад</p>
          <h2>Кейсы</h2>
          <p className="market-note">В разработке</p>
        </div>
      </section>
    );
  }

  return (
    <section className="market-cases" aria-label="Магазин кейсов">
      <div className="market-cases-hero">
        <div className="market-cases-hero-copy">
          <p className="market-cases-kicker">Фруктовый сад · дроп</p>
          <h2>Кейсы Сада</h2>
          <p>
            Два ящика — фракционный за Черничный доллар и общий за BBC. Шансы
            видны до открытия. Вместо пустоты — мелкая валюта кейса.
          </p>
        </div>
      </div>

      {err ? <p className="market-err">{err}</p> : null}
      {msg && !active ? <p className="market-ok">{msg}</p> : null}

      <ul className="market-cases-grid">
        {cases.map((c) => (
          <li key={c.id}>
            <button
              type="button"
              className={`market-case-card currency-${c.currency.toLowerCase()}${
                c.id === "faction-sad-v2" ? " is-snow" : ""
              }${c.comingSoon ? " is-coming-soon" : ""}${
                c.id === "bbc-ny2027" ? " is-ny" : ""
              }`}
              onClick={() => {
                setActive(c);
                setPhase("idle");
                setStrip([]);
                setStrip2([]);
                setResult(null);
                setResult2(null);
                setMsg(null);
                setSpinX(0);
                setSpinX2(0);
                setSpinLive(false);
                setErr(null);
              }}
            >
              <span className="market-case-badge">
                {c.comingSoon
                  ? "СКОРО"
                  : c.currency === "BD"
                    ? "КАЗНА $"
                    : "BBC"}
              </span>
              {!c.comingSoon && (c.caseDiscountPct || 0) > 0 ? (
                <span className="market-case-base-disc">
                  БАЗА −{c.caseDiscountPct}%
                </span>
              ) : null}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={c.image} alt="" className="market-case-art" />
              <span className="market-case-name">{c.name}</span>
              <span className="market-case-blurb">{c.blurb}</span>
              {c.comingSoon ? (
                <>
                  <span className="market-case-price">В разработке</span>
                  <span className="market-case-jackpot-live is-muted">
                    Джекпот скоро
                  </span>
                  <span className="market-case-hint">открытие позже</span>
                </>
              ) : (
                <>
                  <span className="market-case-price">{priceLabel(c)}</span>
                  <span className="market-case-jackpot-live">
                    {c.id === "bbc-ny2027"
                      ? jackpots
                        ? `Джекпот ${jackpots.BBC.toLocaleString("ru-RU")} BBC · ${jackpots.BD.toLocaleString("ru-RU")} $`
                        : "Джекпот …"
                      : jackpots
                        ? c.currency === "BD"
                          ? `Джекпот ${jackpots.BD.toLocaleString("ru-RU")} $`
                          : `Джекпот ${jackpots.BBC.toLocaleString("ru-RU")} BBC`
                        : "Джекпот …"}
                  </span>
                  <span className="market-case-hint">
                    {c.currency === "BD"
                      ? "мелочь 500–2000 $"
                      : "мелочь 100–500 BBC"}
                  </span>
                </>
              )}
            </button>
          </li>
        ))}
      </ul>

      {active ? (
        <div
          className="market-case-modal"
          role="presentation"
          onClick={closeDetail}
        >
          <div
            className={`market-case-dialog phase-${phase}${spinCount === 2 ? " is-x2" : ""}`}
            role="dialog"
            aria-modal="true"
            aria-labelledby="market-case-title"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="market-case-close"
              onClick={closeDetail}
              disabled={phase === "opening" || phase === "spinning"}
            >
              ×
            </button>

            <aside className="market-case-log" aria-label="Лог открытий">
              <div className="market-case-log-head">
                <h4>Лог сессии</h4>
                <button
                  type="button"
                  className="market-case-log-clear"
                  disabled={!openLog.length || busy}
                  onClick={() => setOpenLog([])}
                >
                  Очистить
                </button>
              </div>
              {msg ? <p className="market-case-log-toast is-ok">{msg}</p> : null}
              {err && err !== "wip" ? (
                <p className="market-case-log-toast is-err">{err}</p>
              ) : null}
              <div className="market-case-log-stats">
                <div>
                  <span className="muted">Попыток</span>
                  <strong>{logStats.attempts}</strong>
                </div>
                <div>
                  <span className="muted">Дроп / пусто</span>
                  <strong>
                    {logStats.wins} / {logStats.empties}
                  </strong>
                </div>
                <div>
                  <span className="muted">Потрачено BBC</span>
                  <strong>{logStats.spentBbc.toLocaleString("ru-RU")}</strong>
                </div>
                <div>
                  <span className="muted">Потрачено $</span>
                  <strong>{logStats.spentBd.toLocaleString("ru-RU")}</strong>
                </div>
                <div>
                  <span className="muted">Дроп → продажа BBC</span>
                  <strong className="is-gain">
                    {logStats.dropSellBbc.toLocaleString("ru-RU")}
                  </strong>
                </div>
                <div>
                  <span className="muted">Дроп → продажа $</span>
                  <strong className="is-gain">
                    {logStats.dropSellBd.toLocaleString("ru-RU")}
                  </strong>
                </div>
              </div>
              <div className="market-case-log-list" ref={logListRef}>
                {openLog.length === 0 ? (
                  <p className="market-case-log-empty muted">
                    Пока пусто — открой кейс, сюда ляжет каждая попытка.
                  </p>
                ) : (
                  openLog.map((row) => (
                    <article
                      key={row.id}
                      className={`market-case-log-row kind-${row.dropKind}${
                        row.sold ? " is-sold" : ""
                      }`}
                    >
                      <div className="market-case-log-body">
                        <header>
                          <span className="market-case-log-n">#{row.n}</span>
                          <time>{row.at}</time>
                        </header>
                        <p className="market-case-log-case">{row.caseName}</p>
                        <p className="market-case-log-spent">
                          −{row.spent.toLocaleString("ru-RU")}{" "}
                          {row.currency === "BD" ? "$" : "BBC"}
                        </p>
                        <div className="market-case-log-drop">
                          {row.dropImage ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={row.dropImage} alt="" />
                          ) : (
                            <span className="market-case-empty-glyph">∅</span>
                          )}
                          <span>
                            {row.dropKind === "empty"
                              ? "Пусто"
                              : row.dropTitle}
                          </span>
                        </div>
                        {row.dropKind !== "empty" && row.dropSell > 0 ? (
                          <p className="market-case-log-sell">
                            {row.sold
                              ? "продано"
                              : row.dropKind === "currency"
                                ? "номинал"
                                : "продажа ≈"}{" "}
                            {row.dropSell.toLocaleString("ru-RU")}{" "}
                            {row.dropSellCurrency === "BD" ? "$" : "BBC"}
                          </p>
                        ) : null}
                      </div>
                      {canSellLogRow(row) ? (
                        <button
                          type="button"
                          className="market-case-log-sell-btn"
                          disabled={
                            Boolean(sellBusyId) ||
                            busy ||
                            phase === "opening" ||
                            phase === "spinning"
                          }
                          onClick={() => void sellLogDrop(row)}
                        >
                          {sellBusyId === row.id ? "…" : "Продать"}
                        </button>
                      ) : row.sold ? (
                        <span className="market-case-log-sold-badge">✓</span>
                      ) : null}
                    </article>
                  ))
                )}
              </div>
            </aside>

            <div className="market-case-main">
              <div className={`market-case-stage ${phase !== "idle" ? "is-live" : ""}`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={active.image}
                  alt=""
                  className={`market-case-stage-art ${
                    phase === "opening" ? "is-opening" : ""
                  } ${
                    phase === "spinning" || phase === "revealed" ? "is-open" : ""
                  }`}
                />
                {phase === "opening" ? (
                  <p className="market-case-stage-label">Открываем ящик…</p>
                ) : null}
              </div>

              <header className="market-case-dialog-head">
                <p className="market-cases-kicker">
                  {active.currency === "BD" ? "Черничный доллар" : "BB Coins"}
                </p>
                <h3 id="market-case-title">{active.name}</h3>
                {active.comingSoon ? (
                  <p className="market-case-dialog-price">В разработке</p>
                ) : (
                  <>
                    <p className="market-case-dialog-price">
                      Стоимость: <strong>{priceLabel(active)}</strong>
                    </p>
                    <p className="market-case-jackpot-live">
                      Джекпот{" "}
                      <strong>
                        {jackpots
                          ? active.id === "bbc-ny2027"
                            ? `${jackpots.BBC.toLocaleString("ru-RU")} BBC · ${jackpots.BD.toLocaleString("ru-RU")} $`
                            : active.currency === "BD"
                              ? `${jackpots.BD.toLocaleString("ru-RU")} $`
                              : `${jackpots.BBC.toLocaleString("ru-RU")} BBC`
                          : "…"}
                      </strong>
                    </p>
                  </>
                )}
              </header>

              {active.comingSoon ? (
                <div className="market-case-coming-soon" role="status">
                  <p className="market-cases-kicker">Новый год 2027</p>
                  <h4>Кейс в разработке</h4>
                  <p className="market-note">
                    «{active.name}» скоро откроется. Нашивки уже готовятся —
                    пока открытие недоступно.
                  </p>
                  <button
                    type="button"
                    className="btn"
                    onClick={closeDetail}
                  >
                    Понятно
                  </button>
                </div>
              ) : null}

              {!active.comingSoon ? (
              <>
              {(
                [
                  {
                    cells: strip,
                    land: landIndex,
                    x: spinX,
                    ref: trackRef,
                    motion: reelMotions[0],
                  },
                  ...(spinCount === 2
                    ? [
                        {
                          cells: strip2,
                          land: landIndex2,
                          x: spinX2,
                          ref: trackRef2,
                          motion: reelMotions[1],
                        },
                      ]
                    : []),
                ] as const
              ).map((reel, reelIndex) => (
              <div
                key={reelIndex}
                className={`market-case-roulette${
                  reel.motion.reverse ? " is-reverse" : ""
                }`}
                aria-label={reelIndex === 0 ? "Прокрутка кейса" : "Вторая прокрутка"}
              >
                <div className="market-case-roulette-pointer" />
                <div className="market-case-roulette-window">
                  {reel.cells.length > 0 ? (
                    <div
                      className={
                        reel.motion.reverse
                          ? "market-case-roulette-flip"
                          : "market-case-roulette-flip is-forward"
                      }
                    >
                      <div
                        ref={reel.ref}
                        className="market-case-roulette-track"
                        style={{
                          transform: `translate3d(${reel.x}px,0,0)`,
                          transition:
                            phase === "spinning" && spinLive
                              ? `transform ${reel.motion.ms / 1000}s ${reel.motion.ease} ${
                                  reel.motion.delayMs / 1000
                                }s`
                              : "none",
                        }}
                      >
                        {reel.cells.map((cell, i) => (
                          <div
                            key={`${cell.key}-${reelIndex}-${i}`}
                            className={`market-case-roule-cell ${lootCellClass(cell)}${
                              phase === "revealed" && i === reel.land
                                ? " is-win"
                                : ""
                            }`}
                            title={
                              lootRarityLabel(cell)
                                ? `${lootRarityLabel(cell)} · ${cell.title}`
                                : cell.title
                            }
                          >
                            {cell.kind === "font" ? (
                              <FontLootSample cssClass={cell.cssClass} size="sm" />
                            ) : cell.image ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={cell.image} alt="" />
                            ) : (
                              <span className="market-case-empty-glyph">∅</span>
                            )}
                            {lootRarityLabel(cell) ? (
                              <span className="market-case-roule-rarity">
                                {lootRarityLabel(cell)}
                              </span>
                            ) : null}
                            <span>
                              {cell.kind === "empty" ? "Пусто" : cell.title}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="market-case-roulette-placeholder">
                      Лента появится при открытии
                    </div>
                  )}
                </div>
              </div>
              ))}

              <div className="market-case-results">
                {(spinCount === 2 ? [result, result2] : [result]).map((drop, dropIndex) => (
                  <div
                    key={dropIndex}
                    className={`market-case-result${
                      phase === "revealed" && drop
                        ? ` ${lootCellClass(drop)}`
                        : " is-placeholder"
                    }`}
                    role="status"
                  >
                    {phase === "revealed" && drop ? (
                      drop.kind === "empty" ? (
                        <p>Ничего не выпало</p>
                      ) : (
                        <>
                          {drop.kind === "font" ? (
                            <FontLootSample cssClass={drop.cssClass} size="md" />
                          ) : drop.image ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={drop.image} alt="" />
                          ) : null}
                          <div>
                            <strong>{drop.title}</strong>
                            <span>
                              {drop.kind === "currency"
                                ? "Зачислено на баланс"
                                : "Уже в инвентаре"}
                            </span>
                          </div>
                        </>
                      )
                    ) : (
                      <p className="muted">
                        {phase === "opening" || phase === "spinning"
                          ? "Крутим…"
                          : "Результат появится здесь"}
                      </p>
                    )}
                  </div>
                ))}
              </div>

              <div className="market-case-loot-head">
                <h4>Содержимое</h4>
                <p>Нажми на скин · посмотреть крупно</p>
              </div>
              <div className="market-case-loot-scroll">
                {lootSorted.map((e) => (
                  <button
                    key={e.key}
                    type="button"
                    className={`market-case-loot-cell ${lootCellClass(e)}`}
                    title={
                      e.kind === "empty"
                        ? "Пусто"
                        : [
                            lootRarityLabel(e),
                            `Смотреть: ${jackpotLiveTitle(e, jackpots)}`,
                          ]
                            .filter(Boolean)
                            .join(" · ")
                    }
                    onClick={() => setInspect(e)}
                  >
                    {e.kind === "font" ? (
                      <FontLootSample cssClass={e.cssClass} size="sm" />
                    ) : e.image ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={e.image} alt="" />
                    ) : (
                      <span className="market-case-empty-glyph">∅</span>
                    )}
                    {lootRarityLabel(e) ? (
                      <span className="market-case-loot-rarity" aria-hidden="true">
                        {lootRarityLabel(e)}
                      </span>
                    ) : null}
                    <span className="market-case-loot-title">
                      {e.kind === "empty" ? "Пусто" : jackpotLiveTitle(e, jackpots)}
                    </span>
                    <span className="market-case-loot-chance">
                      {formatChancePct(e.chancePct)}
                    </span>
                  </button>
                ))}
              </div>

              <div className="market-case-mult" role="group" aria-label="Сколько прокрутов">
                <button
                  type="button"
                  className={spinCount === 1 ? "is-on" : ""}
                  disabled={busy || phase === "spinning" || phase === "opening"}
                  onClick={() => setSpinCount(1)}
                >
                  х1
                </button>
                <button
                  type="button"
                  className={spinCount === 2 ? "is-on" : ""}
                  disabled={busy || phase === "spinning" || phase === "opening"}
                  onClick={() => setSpinCount(2)}
                >
                  х2
                </button>
              </div>
              <div className="market-case-actions">
                <button
                  type="button"
                  className="market-case-open-btn"
                  disabled={busy || phase === "spinning" || phase === "opening"}
                  onClick={() => void openCase(active)}
                >
                  <span className="market-case-btn-effect">
                    {phase === "revealed" ? "Открыть ещё" : "Открыть"}
                  </span>
                  <span className="market-case-btn-price">
                    {moneyLabel(active, active.price * spinCount)}
                  </span>
                </button>
                <button
                  type="button"
                  className="market-case-boost-btn is-red"
                  disabled={busy || phase === "spinning" || phase === "opening"}
                  title={`${spinCount === 2 ? "Два прокрута" : "Один прокрут"}. Rare +${CASE_RED_RARE_ADD}%, Immortal +${CASE_RED_IMMORTAL_ADD}%. Джекпот всегда ${String(CASE_JACKPOT_CHANCE_PCT).replace(".", ",")}%, без буста.`}
                  onClick={() => void openCase(active, "red")}
                >
                  <span className="market-case-btn-effect">+{CASE_RED_RARE_ADD}% Rare</span>
                  <span className="market-case-btn-effect">+{CASE_RED_IMMORTAL_ADD}% Immortal</span>
                  <span className="market-case-btn-effect">
                    JP {String(CASE_JACKPOT_CHANCE_PCT).replace(".", ",")}% фикс
                  </span>
                  <span className="market-case-btn-price">
                    {moneyLabel(active, kindUnit(active, "red") * spinCount)}
                  </span>
                </button>
                {caseAllowsAllIn(active.id) ? (
                  allInBankerBlocked ? (
                    <button
                      type="button"
                      className="market-case-boost-btn is-green"
                      disabled
                      title="Банкир не может жать ALL IN"
                    >
                      <span className="market-case-btn-effect">ALL IN</span>
                      <span className="market-case-btn-effect">
                        недоступно банкиру
                      </span>
                      <span className="market-case-btn-price">заглушка</span>
                    </button>
                  ) : (
                  <button
                    type="button"
                    className="market-case-boost-btn is-green"
                    disabled={
                      busy ||
                      phase === "spinning" ||
                      phase === "opening" ||
                      !allInReady
                    }
                    title={
                      allInReady
                        ? `ALL IN: весь BBC и весь личный $ с кошелька. Джекпот ${CASE_ALLIN_JACKPOT_PCT}%. Один прокрут.`
                        : `Нужно минимум ${CASE_ALLIN_MIN_BBC.toLocaleString("ru-RU")} BBC и ${CASE_ALLIN_MIN_BD.toLocaleString("ru-RU")} $ на личном балансе`
                    }
                    onClick={() => {
                      if (!allInReady) return;
                      void openCase(active, "allin");
                    }}
                  >
                    <span className="market-case-btn-effect">ALL IN</span>
                    <span className="market-case-btn-effect">
                      JP {CASE_ALLIN_JACKPOT_PCT}%
                    </span>
                    <span className="market-case-btn-price">
                      {allInReady
                        ? `${walletBbc!.toLocaleString("ru-RU")} BBC + ${walletBd!.toLocaleString("ru-RU")} $`
                        : `от ${CASE_ALLIN_MIN_BBC.toLocaleString("ru-RU")} BBC + ${CASE_ALLIN_MIN_BD.toLocaleString("ru-RU")} $`}
                    </span>
                  </button>
                  )
                ) : null}
              </div>
              </>
              ) : null}
            </div>
          </div>

          {inspect ? (
            <div
              className="market-case-inspect"
              role="dialog"
              aria-modal="true"
              aria-label={
                inspect.kind === "empty" ? "Пусто" : jackpotLiveTitle(inspect, jackpots)
              }
              onClick={(e) => {
                e.stopPropagation();
                setInspect(null);
              }}
            >
              <div
                className="market-case-inspect-card"
                onClick={(ev) => ev.stopPropagation()}
              >
                <button
                  type="button"
                  className="market-case-inspect-close"
                  aria-label="Закрыть"
                  onClick={() => setInspect(null)}
                >
                  ×
                </button>
                <div
                  className={`market-case-inspect-art ${lootCellClass(inspect)}`}
                >
                  {inspect.kind === "font" ? (
                    <FontLootSample cssClass={inspect.cssClass} size="xl" />
                  ) : inspect.image ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={inspect.image}
                      alt={inspect.title}
                      className={
                        inspect.kind === "patch"
                          ? "is-patch"
                          : inspect.kind === "bg"
                            ? "is-bg"
                            : inspect.kind === "currency"
                              ? "is-currency"
                              : undefined
                      }
                    />
                  ) : (
                    <span className="market-case-empty-glyph is-xl">∅</span>
                  )}
                </div>
                <h4>
                  {inspect.kind === "empty"
                    ? "Пусто"
                    : jackpotLiveTitle(inspect, jackpots)}
                </h4>
                {lootRarityLabel(inspect) ? (
                  <p className={`market-case-inspect-rarity ${lootCellClass(inspect)}`}>
                    {lootRarityLabel(inspect)}
                  </p>
                ) : null}
                <p className="market-case-inspect-meta">
                  {inspect.kind === "empty"
                    ? "Пустой исход"
                    : inspect.kind === "bg"
                      ? "Фон профиля"
                      : inspect.kind === "font"
                        ? "Шрифт ника"
                        : inspect.kind === "currency"
                          ? "Валюта"
                          : "Нашивка"}
                  {" · "}
                  шанс{" "}
                  {formatChancePct(inspect.chancePct)}
                  {inspect.kind !== "empty" &&
                  (inspect.sellPrice ?? 0) > 0 ? (
                    <>
                      {" · "}
                      {inspect.kind === "currency" ? "номинал" : "продажа ≈"}{" "}
                      {(inspect.sellPrice || 0).toLocaleString("ru-RU")}{" "}
                      {inspect.sellCurrency === "BD" ? "$" : "BBC"}
                    </>
                  ) : null}
                </p>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
