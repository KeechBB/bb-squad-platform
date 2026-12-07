"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { FactionBaseModuleKey } from "@/lib/factionBase";

type ModuleCard = {
  key: FactionBaseModuleKey;
  name: string;
  blurb: string;
  maxLevel: number;
  level: number;
  currentEffect: string;
  nextEffect: string | null;
  nextCost: number | null;
  invested: number;
  remainingToMax: number;
};

type Summary = {
  levelsSum: number;
  levelsMax: number;
  buildPct: number;
  investedTotal: number;
  remainingTotal: number;
  activeBays: number;
  emptyBays: number;
  grindBonusPct: number;
  transferFeePct: number;
  caseDiscountPct: number;
  vaultDaily: number;
  vaultMonthly: number;
  raceGraceHours: number;
  marketBuyDiscountPct: number;
  marketSellPremiumPct: number;
  cheapestNext: { key: string; name: string; cost: number | null; toLevel: number } | null;
  affordableCount: number;
};

type Payload = {
  faction: {
    id: string;
    name: string;
    slug: string;
    logoUrl: string;
    treasury: number;
  };
  modules: ModuleCard[];
  summary: Summary;
  mark: string;
};

function money(n: number | null | undefined) {
  const v = Number(n);
  return (Number.isFinite(v) ? v : 0).toLocaleString("ru-RU");
}

function levelBar(level: number, max: number) {
  const m = Math.max(0, Math.round(max) || 0);
  const filled = Math.max(0, Math.min(m, Math.round(level) || 0));
  return "#".repeat(filled) + "-".repeat(Math.max(0, m - filled));
}

function bayGlyph(level: number) {
  if (level <= 0) return ".";
  if (level <= 2) return "+";
  if (level <= 4) return "++";
  return "+++";
}

function normalizeModules(raw: unknown): ModuleCard[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((row) => {
    const m = (row || {}) as Partial<ModuleCard>;
    const level = Math.max(0, Math.round(Number(m.level) || 0));
    const maxLevel = Math.max(1, Math.round(Number(m.maxLevel) || 1));
    return {
      key: (m.key || "farm") as FactionBaseModuleKey,
      name: String(m.name || m.key || "Отсек"),
      blurb: String(m.blurb || ""),
      maxLevel,
      level,
      currentEffect: String(m.currentEffect || (level > 0 ? "—" : "Отсек пуст")),
      nextEffect: m.nextEffect == null ? null : String(m.nextEffect),
      nextCost: m.nextCost == null ? null : Number(m.nextCost) || 0,
      invested: Math.max(0, Number(m.invested) || 0),
      remainingToMax: Math.max(0, Number(m.remainingToMax) || 0),
    };
  });
}

function buildSummary(modules: ModuleCard[], treasury: number, incoming?: Partial<Summary> | null): Summary {
  const levelsSum = modules.reduce((s, m) => s + m.level, 0);
  const levelsMax = modules.reduce((s, m) => s + m.maxLevel, 0);
  const investedTotal = modules.reduce((s, m) => s + m.invested, 0);
  const remainingTotal = modules.reduce((s, m) => s + m.remainingToMax, 0);
  const farmL = modules.find((m) => m.key === "farm")?.level || 0;
  const wireL = modules.find((m) => m.key === "wire")?.level || 0;
  const stashL = modules.find((m) => m.key === "stash")?.level || 0;
  const vaultL = modules.find((m) => m.key === "vault")?.level || 0;
  const hqL = modules.find((m) => m.key === "hq")?.level || 0;
  const buyL = modules.find((m) => m.key === "buy")?.level || 0;
  const sellL = modules.find((m) => m.key === "sell")?.level || 0;
  const nextUpgrades = modules
    .filter((m) => m.nextCost != null)
    .slice()
    .sort((a, b) => (a.nextCost || 0) - (b.nextCost || 0));
  const cheapest = nextUpgrades[0] || null;
  const base: Summary = {
    levelsSum,
    levelsMax,
    buildPct: levelsMax > 0 ? Math.round((100 * levelsSum) / levelsMax) : 0,
    investedTotal,
    remainingTotal,
    activeBays: modules.filter((m) => m.level > 0).length,
    emptyBays: modules.filter((m) => m.level <= 0).length,
    grindBonusPct: farmL * 5,
    transferFeePct: Math.max(0, 5 - wireL),
    caseDiscountPct: stashL * 5,
    vaultDaily: vaultL * 50_000,
    vaultMonthly: vaultL * 50_000 * 30,
    raceGraceHours: hqL * 8,
    marketBuyDiscountPct: buyL * 2,
    marketSellPremiumPct: sellL * 2,
    cheapestNext: cheapest
      ? { key: cheapest.key, name: cheapest.name, cost: cheapest.nextCost, toLevel: cheapest.level + 1 }
      : null,
    affordableCount: nextUpgrades.filter((m) => (m.nextCost || 0) <= treasury).length,
  };
  if (!incoming) return base;
  return { ...base, ...incoming, cheapestNext: incoming.cheapestNext ?? base.cheapestNext };
}

type Props = {
  slug?: string;
  apiPath?: string;
  backHref?: string;
  canUpgrade?: boolean;
};

export function FactionBaseLab({
  slug = "bezdna",
  apiPath = "/api/base",
  backHref = "/",
  canUpgrade = true,
}: Props) {
  const [data, setData] = useState<Payload | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [sort, setSort] = useState<"order" | "cost" | "invested" | "level">("order");
  const [upgradeAllowed, setUpgradeAllowed] = useState(canUpgrade);

  const load = useCallback(async () => {
    setErr("");
    try {
      const res = await fetch(apiPath, { cache: "no-store" });
      if (res.status === 404 || res.status === 403) {
        setErr("Нет доступа");
        setData(null);
        return;
      }
      const json = (await res.json()) as Partial<Payload> & {
        error?: string;
        canUpgrade?: boolean;
      };
      if (!res.ok) {
        setErr(json.error || "Не удалось загрузить базу");
        setData(null);
        return;
      }
      if (!json.faction) {
        setErr("Плохой ответ API");
        setData(null);
        return;
      }
      if (typeof json.canUpgrade === "boolean") {
        setUpgradeAllowed(json.canUpgrade);
      }
      const modules = normalizeModules(json.modules);
      const treasury = Number(json.faction.treasury) || 0;
      const summary = buildSummary(modules, treasury, json.summary || null);
      setData({
        faction: {
          id: String(json.faction.id || ""),
          name: String(json.faction.name || slug),
          slug: String(json.faction.slug || slug),
          logoUrl: String(json.faction.logoUrl || "/faction-base/bezdna-logo.png"),
          treasury,
        },
        modules,
        summary,
        mark: String(json.mark || "B$"),
      });
    } catch (e) {
      console.error("FactionBaseLab load", e);
      setErr("Сеть недоступна");
      setData(null);
    }
  }, [apiPath, slug]);

  useEffect(() => {
    void load();
  }, [load]);

  const active = useMemo(
    () => data?.modules.find((m) => m.key === activeKey) || null,
    [data, activeKey],
  );

  const sorted = useMemo(() => {
    if (!data) return [];
    const rows = data.modules.slice();
    if (sort === "cost") {
      rows.sort((a, b) => (a.nextCost ?? 1e15) - (b.nextCost ?? 1e15));
    } else if (sort === "invested") {
      rows.sort((a, b) => b.invested - a.invested);
    } else if (sort === "level") {
      rows.sort((a, b) => b.level - a.level || a.name.localeCompare(b.name, "ru"));
    }
    return rows;
  }, [data, sort]);

  const upgradeQueue = useMemo(() => {
    if (!data) return [];
    return data.modules
      .filter((m) => m.nextCost != null)
      .slice()
      .sort((a, b) => (a.nextCost || 0) - (b.nextCost || 0));
  }, [data]);

  async function upgrade(key: string) {
    if (!upgradeAllowed) {
      setErr("Апгрейды базы — только главе и заму");
      return;
    }
    setBusy(true);
    setErr("");
    try {
      const res = await fetch(apiPath, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ op: "upgrade", key }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        const map: Record<string, string> = {
          treasury_low: "В казне не хватает B$",
          max_level: "Уже максимальный уровень",
          forbidden: "Апгрейды базы — только главе и заму",
        };
        setErr(map[json.error || ""] || json.error || "Апгрейд не прошёл");
        return;
      }
      await load();
    } catch {
      setErr("Сеть недоступна");
    } finally {
      setBusy(false);
    }
  }

  if (!data && !err) {
    return <div className="fb-page muted">Загрузка базы…</div>;
  }
  if (!data) {
    return <div className="fb-page muted">{err || "Нет доступа"}</div>;
  }

  const s = data.summary;
  const mark = data.mark;
  const treasury = data.faction.treasury;

  return (
    <div className="fb-page fb-page-report">
      <header className="fb-top">
        <div className="fb-brand">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={data.faction.logoUrl} alt="" width={56} height={56} className="fb-logo" />
          <div>
            <p className="fb-eyebrow">Штабной доклад · казарма · без 3D</p>
            <h1 className="fb-title">База · {data.faction.name}</h1>
          </div>
        </div>
        <div className="fb-top-actions">
          <div className="fb-treasury">
            Казна{" "}
            <strong>
              {money(treasury)} {mark}
            </strong>
          </div>
          <div className="fb-progress">
            Застройка {s.buildPct}% · {s.levelsSum}/{s.levelsMax}
          </div>
          <Link href={backHref} className="fb-btn fb-btn-ghost">
            К фракции
          </Link>
        </div>
      </header>

      {err ? <p className="fb-err">{err}</p> : null}
      {!upgradeAllowed ? (
        <p className="fb-muted" style={{ margin: "0 0 12px" }}>
          Просмотр открыт всем участникам · апгрейды тратят казну — только глава
          и зам.
        </p>
      ) : null}

      <section className="fb-kpis" aria-label="Сводка">
        <div className="fb-kpi">
          <span>Вложено в базу</span>
          <strong>
            {money(s.investedTotal)} {mark}
          </strong>
        </div>
        <div className="fb-kpi">
          <span>До полного макса</span>
          <strong>
            {money(s.remainingTotal)} {mark}
          </strong>
        </div>
        <div className="fb-kpi">
          <span>Отсеки</span>
          <strong>
            {s.activeBays} живых / {s.emptyBays} пустых
          </strong>
        </div>
        <div className="fb-kpi">
          <span>Доступно апгрейдов</span>
          <strong>
            {s.affordableCount} из {upgradeQueue.length}
          </strong>
        </div>
        <div className="fb-kpi">
          <span>Пассив кассы / сутки</span>
          <strong>
            {money(s.vaultDaily)} {mark}
          </strong>
        </div>
        <div className="fb-kpi">
          <span>Пассив / 30 суток</span>
          <strong>
            {money(s.vaultMonthly)} {mark}
          </strong>
        </div>
      </section>

      <section className="fb-panel" aria-label="Схема казармы">
        <h2 className="fb-h2">Схема казармы</h2>
        <p className="fb-muted">Клик по отсеку — детали и апгрейд. Точка = пусто до L1.</p>
        <div className="fb-schematic">
          {data.modules.map((m) => {
            const can = m.nextCost != null && treasury >= m.nextCost;
            return (
              <button
                key={m.key}
                type="button"
                className={`fb-bay${activeKey === m.key ? " is-active" : ""}${m.level <= 0 ? " is-empty" : ""}`}
                onClick={() => setActiveKey(m.key)}
              >
                <span className="fb-bay-glyph">{bayGlyph(m.level)}</span>
                <strong>{m.name}</strong>
                <span className="fb-bay-lv">
                  L{m.level}/{m.maxLevel}
                </span>
                <code className="fb-bay-bar">{levelBar(m.level, Math.min(m.maxLevel, 10))}</code>
                <em>{m.level > 0 ? m.currentEffect : "пусто"}</em>
                <span className={`fb-bay-flag${can ? " ok" : ""}`}>
                  {m.nextCost == null
                    ? "макс"
                    : can
                      ? `ап ${money(m.nextCost)}`
                      : `нужно ${money(m.nextCost)}`}
                </span>
              </button>
            );
          })}
        </div>
        <pre className="fb-ascii" aria-hidden>
          {data.modules.map((m) => `${m.name.slice(0, 8).padEnd(9)}L${m.level}/${m.maxLevel}`).join(" | ")}
        </pre>
      </section>

      <section className="fb-panel" aria-label="Суммарные эффекты">
        <h2 className="fb-h2">Суммарный эффект базы</h2>
        <table className="fb-table">
          <thead>
            <tr>
              <th>Параметр</th>
              <th>Сейчас</th>
              <th>Источник</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Буст гринда TR</td>
              <td>
                <strong>+{s.grindBonusPct}%</strong>
              </td>
              <td>Спальня</td>
            </tr>
            <tr>
              <td>Комиссия переводов</td>
              <td>
                <strong>{s.transferFeePct}%</strong>
              </td>
              <td>Узел связи (база 20%)</td>
            </tr>
            <tr>
              <td>Скидка кейсов</td>
              <td>
                <strong>−{s.caseDiscountPct}%</strong>
              </td>
              <td>Оружейка</td>
            </tr>
            <tr>
              <td>Пассив кассы</td>
              <td>
                <strong>
                  {money(s.vaultDaily)} {mark}/сутки
                </strong>
              </td>
              <td>
                ≈ {money(s.vaultMonthly)} {mark}/мес
              </td>
            </tr>
            <tr>
              <td>Grace гонки</td>
              <td>
                <strong>+{s.raceGraceHours} ч</strong>
              </td>
              <td>Штаб</td>
            </tr>
            <tr>
              <td>ТП покупка</td>
              <td>
                <strong>−{s.marketBuyDiscountPct}%</strong>
              </td>
              <td>Приёмка</td>
            </tr>
            <tr>
              <td>ТП продажа</td>
              <td>
                <strong>+{s.marketSellPremiumPct}%</strong>
              </td>
              <td>Отгрузка</td>
            </tr>
          </tbody>
        </table>
        {s.cheapestNext ? (
          <p className="fb-note">
            Самый дешёвый следующий шаг: <strong>{s.cheapestNext.name}</strong> → L
            {s.cheapestNext.toLevel} за{" "}
            <strong>
              {money(s.cheapestNext.cost)} {mark}
            </strong>
            {treasury >= (s.cheapestNext.cost || 0) ? " · казны хватает" : " · казны не хватает"}.
          </p>
        ) : (
          <p className="fb-note">Все отсеки на максимуме.</p>
        )}
      </section>

      <section className="fb-panel" aria-label="Очередь апгрейдов">
        <h2 className="fb-h2">Очередь апгрейдов (дешевле → дороже)</h2>
        {upgradeQueue.length === 0 ? (
          <p className="fb-muted">Очередь пуста.</p>
        ) : (
          <table className="fb-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Отсек</th>
                <th>Шаг</th>
                <th>Цена</th>
                <th>% казны</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {upgradeQueue.map((m, i) => {
                const cost = m.nextCost || 0;
                const pct = treasury > 0 ? Math.round((100 * cost) / treasury) : 999;
                const ok = treasury >= cost;
                return (
                  <tr key={m.key} className={ok ? undefined : "is-dim"}>
                    <td>{i + 1}</td>
                    <td>{m.name}</td>
                    <td>
                      L{m.level} → L{m.level + 1}
                    </td>
                    <td>
                      {money(cost)} {mark}
                    </td>
                    <td>{pct > 900 ? "∞" : `${pct}%`}</td>
                    <td>
                      <button
                        type="button"
                        className="fb-btn fb-btn-primary fb-btn-sm"
                        disabled={busy || !ok || !upgradeAllowed}
                        onClick={() => void upgrade(m.key)}
                      >
                        Ап
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      <section className="fb-panel" aria-label="Отсеки подробно">
        <div className="fb-panel-head">
          <h2 className="fb-h2">Отсеки · цифры</h2>
          <div className="fb-sort">
            <button type="button" className={sort === "order" ? "is-on" : ""} onClick={() => setSort("order")}>
              схема
            </button>
            <button type="button" className={sort === "cost" ? "is-on" : ""} onClick={() => setSort("cost")}>
              цена
            </button>
            <button type="button" className={sort === "invested" ? "is-on" : ""} onClick={() => setSort("invested")}>
              вложено
            </button>
            <button type="button" className={sort === "level" ? "is-on" : ""} onClick={() => setSort("level")}>
              уровень
            </button>
          </div>
        </div>
        <div className="fb-cards">
          {sorted.map((m) => {
            const ok = m.nextCost != null && treasury >= m.nextCost;
            const share = s.investedTotal > 0 ? Math.round((100 * m.invested) / s.investedTotal) : 0;
            return (
              <article key={m.key} className={`fb-card${m.level <= 0 ? " is-empty" : ""}`}>
                <header>
                  <h3>{m.name}</h3>
                  <span>
                    L{m.level}/{m.maxLevel}
                  </span>
                </header>
                <p className="fb-card-blurb">{m.blurb}</p>
                <dl className="fb-dl">
                  <div>
                    <dt>Сейчас</dt>
                    <dd>{m.currentEffect}</dd>
                  </div>
                  <div>
                    <dt>След.</dt>
                    <dd>{m.nextEffect || "—"}</dd>
                  </div>
                  <div>
                    <dt>Вложено</dt>
                    <dd>
                      {money(m.invested)} {mark} · {share}% базы
                    </dd>
                  </div>
                  <div>
                    <dt>До макса</dt>
                    <dd>
                      {money(m.remainingToMax)} {mark}
                    </dd>
                  </div>
                  <div>
                    <dt>Прогресс</dt>
                    <dd>
                      <code>{levelBar(m.level, Math.min(m.maxLevel, 10))}</code>
                    </dd>
                  </div>
                </dl>
                <footer className="fb-card-actions">
                  {m.nextCost != null ? (
                    <button
                      type="button"
                      className="fb-btn fb-btn-primary"
                      disabled={busy || !ok || !upgradeAllowed}
                      onClick={() => void upgrade(m.key)}
                      title={
                        upgradeAllowed
                          ? undefined
                          : "Апгрейды — главе и заму"
                      }
                    >
                      L{m.level + 1} · {money(m.nextCost)} {mark}
                    </button>
                  ) : (
                    <span className="fb-muted">Максимум</span>
                  )}
                  <button type="button" className="fb-btn fb-btn-ghost" onClick={() => setActiveKey(m.key)}>
                    Детали
                  </button>
                </footer>
              </article>
            );
          })}
        </div>
      </section>

      <section className="fb-panel" aria-label="Диаграмма уровней">
        <h2 className="fb-h2">Уровни отсеков</h2>
        <div className="fb-bars">
          {data.modules.map((m) => {
            const pct = m.maxLevel > 0 ? Math.round((100 * m.level) / m.maxLevel) : 0;
            return (
              <div key={m.key} className="fb-bar-row">
                <span className="fb-bar-label">{m.name}</span>
                <div className="fb-bar-track">
                  <div className="fb-bar-fill" style={{ width: `${pct}%` }} />
                </div>
                <span className="fb-bar-val">
                  {m.level}/{m.maxLevel} · {pct}%
                </span>
              </div>
            );
          })}
        </div>
      </section>

      {active ? (
        <div
          className="fb-modal"
          role="dialog"
          aria-modal="true"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !busy) setActiveKey(null);
          }}
        >
          <div className="fb-modal-card">
            <header className="fb-modal-head">
              <h2>
                {active.name} · L{active.level}/{active.maxLevel}
              </h2>
              <button type="button" className="fb-btn fb-btn-ghost" onClick={() => setActiveKey(null)}>
                Закрыть
              </button>
            </header>
            <p className="fb-modal-line">
              <span>Сейчас:</span> {active.currentEffect}
            </p>
            {active.nextEffect ? (
              <p className="fb-modal-line">
                <span>После аппа:</span> {active.nextEffect}
              </p>
            ) : null}
            <p className="fb-modal-line">
              <span>Вложено:</span> {money(active.invested)} {mark}
            </p>
            <p className="fb-modal-line">
              <span>До макса:</span> {money(active.remainingToMax)} {mark}
            </p>
            {active.nextCost != null ? (
              <p className="fb-modal-cost">
                След. шаг:{" "}
                <strong>
                  {money(active.nextCost)} {mark}
                </strong>
                {treasury < active.nextCost
                  ? ` · не хватает ${money(active.nextCost - treasury)}`
                  : " · казны хватает"}
              </p>
            ) : (
              <p className="fb-modal-cost">Максимальный уровень</p>
            )}
            <div className="fb-modal-actions">
              {active.nextCost != null ? (
                <button
                  type="button"
                  className="fb-btn fb-btn-primary"
                  disabled={
                    busy || treasury < active.nextCost || !upgradeAllowed
                  }
                  onClick={() => void upgrade(active.key)}
                >
                  Улучшить за {money(active.nextCost)} {mark}
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
