"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type { FactionBaseModuleKey } from "@/lib/factionBase";
import { FactionBaseScene } from "@/components/FactionBaseScene";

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

export function FactionBaseLab() {
  const [data, setData] = useState<Payload | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [hoverKey, setHoverKey] = useState<string | null>(null);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [shopOpen, setShopOpen] = useState(false);
  const sceneRef = useRef<HTMLDivElement | null>(null);
  const [tip, setTip] = useState<{ x: number; y: number } | null>(null);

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
  const hover = useMemo(
    () => data?.modules.find((m) => m.key === hoverKey) || null,
    [data, hoverKey],
  );

  const buildProgress = useMemo(() => {
    if (!data?.modules.length) return 0;
    let cur = 0;
    let max = 0;
    for (const m of data.modules) {
      cur += m.level;
      max += m.maxLevel;
    }
    return max > 0 ? Math.min(1, cur / max) : 0;
  }, [data]);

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
            <p className="fb-eyebrow">Казарма в разрезе · ЛКМ крутить · пусто до L1</p>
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
          <div className="fb-progress" title="Застроенность базы">
            База {Math.round(buildProgress * 100)}%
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

      <div className="fb-scene" ref={sceneRef} aria-label="Казарма в разрезе">
        <FactionBaseScene
          modules={data.modules.map((m) => ({
            key: m.key,
            level: m.level,
            maxLevel: m.maxLevel,
          }))}
          hoverKey={hoverKey}
          activeKey={activeKey}
          onHover={(key, clientX, clientY) => {
            setHoverKey(key);
            const el = sceneRef.current;
            if (!el || !key) {
              setTip(null);
              return;
            }
            const r = el.getBoundingClientRect();
            setTip({ x: clientX - r.left, y: clientY - r.top });
          }}
          onPick={(key) => setActiveKey(key)}
        />
        {hover && tip ? (
          <div className="fb-float-tip" style={{ left: tip.x, top: tip.y }}>
            <strong>{hover.name}</strong>
            <span>
              {hover.level}/{hover.maxLevel}
            </span>
            <em>{hover.level > 0 ? hover.currentEffect : hover.blurb}</em>
          </div>
        ) : null}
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
            <p className="fb-modal-line">
              <span>Сейчас:</span>{" "}
              {active.level > 0 ? active.currentEffect : "Пустой отсек · купи 1 уровень"}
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
          </div>
        </div>
      ) : null}
    </div>
  );
}
