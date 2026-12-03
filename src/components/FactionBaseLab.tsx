"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { baseArtTier, baseModuleArtUrl, baseTerrainUrl } from "@/lib/factionBaseArt";
import type { FactionBaseModuleKey } from "@/lib/factionBase";

type ModuleCard = {
  key: FactionBaseModuleKey;
  name: string;
  blurb: string;
  maxLevel: number;
  level: number;
  x: number;
  y: number;
  currentEffect: string;
  nextEffect: string | null;
  nextCost: number | null;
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
  mark: string;
  error?: string;
};

function money(n: number) {
  return n.toLocaleString("ru-RU");
}

function LevelPips({ level, max }: { level: number; max: number }) {
  const shown = Math.min(max, 10);
  return (
    <div className="fb-pips" aria-label={`Уровень ${level} из ${max}`}>
      {Array.from({ length: shown }, (_, i) => (
        <span key={i} className={`fb-pip${i < level ? " is-on" : ""}`} />
      ))}
    </div>
  );
}

export function FactionBaseLab() {
  const [data, setData] = useState<Payload | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [hoverKey, setHoverKey] = useState<string | null>(null);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [shopOpen, setShopOpen] = useState(false);

  const load = useCallback(async () => {
    setErr("");
    try {
      const res = await fetch("/api/base", { cache: "no-store" });
      if (res.status === 404) {
        setErr("Нет доступа");
        setData(null);
        return;
      }
      const json = (await res.json()) as Payload;
      if (!res.ok) {
        setErr(json.error || "Не удалось загрузить базу");
        setData(null);
        return;
      }
      setData(json);
    } catch {
      setErr("Сеть недоступна");
      setData(null);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const active = useMemo(
    () => data?.modules.find((m) => m.key === activeKey) || null,
    [data, activeKey],
  );

  const activeTier = useMemo(() => {
    if (!active) return null;
    const cur = baseArtTier(active.level, active.maxLevel);
    const next =
      active.nextCost != null
        ? baseArtTier(active.level + 1, active.maxLevel)
        : null;
    return { cur, next };
  }, [active]);

  async function upgrade(key: string) {
    setBusy(true);
    setErr("");
    try {
      const res = await fetch("/api/base", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ op: "upgrade", key }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        const map: Record<string, string> = {
          treasury_low: "В казне не хватает B$",
          max_level: "Уже максимальный уровень",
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

  return (
    <div className="fb-page fb-page-map">
      <header className="fb-top">
        <div className="fb-brand">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={data.faction.logoUrl} alt="" width={56} height={56} className="fb-logo" />
          <div>
            <p className="fb-eyebrow">Военная база · вид сверху</p>
            <h1 className="fb-title">База · {data.faction.name}</h1>
          </div>
        </div>
        <div className="fb-top-actions">
          <div className="fb-treasury">
            Казна{" "}
            <strong>
              {money(data.faction.treasury)} {data.mark}
            </strong>
          </div>
          <button
            type="button"
            className="fb-btn fb-btn-primary"
            onClick={() => setShopOpen(true)}
          >
            Улучшения
          </button>
          <Link href="/" className="fb-btn fb-btn-ghost">
            На главную
          </Link>
        </div>
      </header>

      {err ? <p className="fb-err">{err}</p> : null}

      <div className="fb-map" role="application" aria-label="Схема военной базы">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="fb-map-terrain" src={baseTerrainUrl()} alt="" />
        <div className="fb-map-vignette" aria-hidden />

        {data.modules.map((m) => {
          const tier = baseArtTier(m.level, m.maxLevel);
          const lit = hoverKey === m.key || activeKey === m.key;
          const art = baseModuleArtUrl(m.key, tier);
          return (
            <button
              key={m.key}
              type="button"
              className={`fb-slot${lit ? " is-lit" : ""}${m.level <= 0 ? " is-empty" : ""}`}
              style={{ left: `${m.x}%`, top: `${m.y}%` }}
              onMouseEnter={() => setHoverKey(m.key)}
              onMouseLeave={() => setHoverKey((k) => (k === m.key ? null : k))}
              onFocus={() => setHoverKey(m.key)}
              onBlur={() => setHoverKey((k) => (k === m.key ? null : k))}
              onClick={() => setActiveKey(m.key)}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="fb-slot-art" src={art} alt="" />
              <span className="fb-slot-plate">
                <span className="fb-slot-name">{m.name}</span>
                <span className="fb-slot-lvl">
                  {m.level}/{m.maxLevel}
                </span>
                <LevelPips level={m.level} max={m.maxLevel} />
              </span>
              {lit ? (
                <span className="fb-slot-tip">
                  {m.level > 0 ? m.currentEffect : `Площадка · ${m.blurb}`}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {active && activeTier ? (
        <div
          className="fb-modal"
          role="dialog"
          aria-modal="true"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !busy) setActiveKey(null);
          }}
        >
          <div className="fb-modal-card fb-modal-card-wide">
            <header className="fb-modal-head">
              <h2>
                {active.name}
                {active.nextCost != null
                  ? ` · уровень ${active.level} → ${active.level + 1}`
                  : ` · уровень ${active.level} (макс.)`}
              </h2>
              <button
                type="button"
                className="fb-btn fb-btn-ghost"
                onClick={() => setActiveKey(null)}
              >
                Закрыть
              </button>
            </header>
            <div className="fb-modal-vis fb-modal-vis-photos">
              <div className="fb-photo">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={baseModuleArtUrl(active.key, activeTier.cur)}
                  alt={`Сейчас L${active.level}`}
                />
                <span>Сейчас · L{active.level}</span>
              </div>
              {activeTier.next != null ? (
                <div className="fb-photo is-next">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={baseModuleArtUrl(active.key, activeTier.next)}
                    alt={`После L${active.level + 1}`}
                  />
                  <span>После · L{active.level + 1}</span>
                </div>
              ) : null}
            </div>
            <p className="fb-modal-line">
              <span>Сейчас:</span> {active.currentEffect}
            </p>
            {active.nextEffect ? (
              <p className="fb-modal-line">
                <span>Следующий:</span> {active.nextEffect}
              </p>
            ) : null}
            {active.nextCost != null ? (
              <p className="fb-modal-cost">
                Стоимость:{" "}
                <strong>
                  {money(active.nextCost)} {data.mark}
                </strong>
              </p>
            ) : (
              <p className="fb-modal-cost">Максимальный уровень</p>
            )}
            <div className="fb-modal-actions">
              {active.nextCost != null ? (
                <button
                  type="button"
                  className="fb-btn fb-btn-primary"
                  disabled={busy || data.faction.treasury < active.nextCost}
                  onClick={() => void upgrade(active.key)}
                >
                  Улучшить за {money(active.nextCost)} {data.mark}
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {shopOpen ? (
        <div
          className="fb-modal"
          role="dialog"
          aria-modal="true"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setShopOpen(false);
          }}
        >
          <div className="fb-modal-card fb-shop">
            <header className="fb-modal-head">
              <h2>Магазин базы</h2>
              <button
                type="button"
                className="fb-btn fb-btn-ghost"
                onClick={() => setShopOpen(false)}
              >
                Закрыть
              </button>
            </header>
            <ul className="fb-shop-list">
              {data.modules.map((m) => {
                const tier = baseArtTier(m.level, m.maxLevel);
                return (
                  <li key={m.key}>
                    <button
                      type="button"
                      className="fb-shop-row"
                      onClick={() => {
                        setShopOpen(false);
                        setActiveKey(m.key);
                      }}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        className="fb-shop-thumb"
                        src={baseModuleArtUrl(m.key, tier)}
                        alt=""
                      />
                      <span className="fb-shop-meta">
                        <strong>
                          {m.name} · {m.level}/{m.maxLevel}
                        </strong>
                        <em>{m.level > 0 ? m.currentEffect : m.blurb}</em>
                      </span>
                      <span className="fb-shop-cost">
                        {m.nextCost != null
                          ? `${money(m.nextCost)} ${data.mark}`
                          : "макс"}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      ) : null}
    </div>
  );
}
