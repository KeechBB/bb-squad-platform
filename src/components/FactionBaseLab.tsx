"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";

type ModuleCard = {
  key: string;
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
  return (
    <div className="fb-pips" aria-label={`Уровень ${level} из ${max}`}>
      {Array.from({ length: max }, (_, i) => (
        <span
          key={i}
          className={`fb-pip${i < level ? " is-on" : ""}${level >= max ? " is-max" : ""}`}
        />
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
    <div className="fb-page">
      <header className="fb-top">
        <div className="fb-brand">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={data.faction.logoUrl} alt="" width={56} height={56} className="fb-logo" />
          <div>
            <p className="fb-eyebrow">Скрытый полигон</p>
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

      <div className="fb-stage" role="application" aria-label="Схема базы">
        <div className="fb-stage-bg" aria-hidden />
        {data.modules.map((m) => {
          const lit = hoverKey === m.key || activeKey === m.key;
          const tier =
            m.level <= 0 ? "t0" : m.level >= m.maxLevel ? "tmax" : `t${Math.min(3, m.level)}`;
          return (
            <button
              key={m.key}
              type="button"
              className={`fb-mod fb-mod-${m.key} fb-mod-${tier}${lit ? " is-lit" : ""}`}
              style={{ left: `${m.x}%`, top: `${m.y}%` }}
              onMouseEnter={() => setHoverKey(m.key)}
              onMouseLeave={() => setHoverKey((k) => (k === m.key ? null : k))}
              onFocus={() => setHoverKey(m.key)}
              onBlur={() => setHoverKey((k) => (k === m.key ? null : k))}
              onClick={() => setActiveKey(m.key)}
            >
              <span className="fb-mod-name">{m.name}</span>
              <LevelPips level={m.level} max={Math.min(m.maxLevel, 10)} />
              <span className="fb-mod-lvl">
                {m.level}/{m.maxLevel}
              </span>
              {lit ? (
                <span className="fb-mod-tip">
                  {m.level > 0 ? m.currentEffect : m.blurb}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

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
            <div className="fb-modal-vis">
              <div className={`fb-vis-block fb-mod-${active.key} fb-mod-t${Math.min(3, Math.max(0, active.level))}`}>
                <span>Сейчас</span>
                <strong>L{active.level}</strong>
              </div>
              {active.nextCost != null ? (
                <div className={`fb-vis-block fb-mod-${active.key} fb-mod-t${Math.min(3, active.level + 1)} is-next`}>
                  <span>После</span>
                  <strong>L{active.level + 1}</strong>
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
              {data.modules.map((m) => (
                <li key={m.key}>
                  <button
                    type="button"
                    className="fb-shop-row"
                    onClick={() => {
                      setShopOpen(false);
                      setActiveKey(m.key);
                    }}
                  >
                    <span className={`fb-shop-ico fb-mod-${m.key} fb-mod-t${Math.min(3, m.level)}`} />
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
              ))}
            </ul>
            <p className="fb-shop-note">Списание с казны «{data.faction.name}». Кулдаун и боевые баффы — в следующем проходе.</p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
