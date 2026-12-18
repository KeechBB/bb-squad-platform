"use client";

import { useEffect, useState } from "react";

type FruitKey = "PB1" | "PB2";

type FruitStatus = {
  ok: boolean;
  key?: FruitKey;
  map: string;
  mode: string | null;
  players: number;
  maxPlayers: number;
  queue: number;
  fillPct: number;
  roundMin: number | null;
  roundSec: number | null;
  matchState: string | null;
  live: boolean;
  error: string | null;
  roster: string[];
};

const EMPTY: FruitStatus = {
  ok: false,
  map: "…",
  mode: null,
  players: 0,
  maxPlayers: 100,
  queue: 0,
  fillPct: 0,
  roundMin: null,
  roundSec: null,
  matchState: null,
  live: false,
  error: null,
  roster: [],
};

const TABS: { key: FruitKey; num: "1" | "2"; label: string }[] = [
  { key: "PB1", num: "1", label: "Фруктовый сад #1" },
  { key: "PB2", num: "2", label: "Фруктовый сад #2" },
];

function formatRound(status: FruitStatus): string {
  if (status.matchState && status.matchState !== "InProgress") {
    if (status.matchState === "WaitingPostMatch") return "конец раунда";
    if (status.matchState === "WaitingToStart") return "старт…";
    if (status.matchState === "LeavingMap") return "смена карты";
    return "пауза";
  }
  if (status.roundMin == null) return "—";
  const m = status.roundMin;
  if (m < 1) return "<1 мин";
  return `${m} мин`;
}

function Ring({
  fillPct,
  queue,
  players,
  maxPlayers,
}: {
  fillPct: number;
  queue: number;
  players: number;
  maxPlayers: number;
}) {
  const r = 42;
  const c = 2 * Math.PI * r;
  const onlineDash = (Math.max(0, Math.min(100, fillPct)) / 100) * c;
  const queuePct = Math.max(0, Math.min(40, queue)); // visual cap
  const queueDash = (queuePct / 100) * c;

  return (
    <div className="home-fruit-ring" aria-hidden="true">
      <svg viewBox="0 0 108 108" width="108" height="108">
        <circle className="home-fruit-ring-track" cx="54" cy="54" r={r} />
        <circle
          className="home-fruit-ring-fill"
          cx="54"
          cy="54"
          r={r}
          strokeDasharray={`${onlineDash} ${c - onlineDash}`}
          transform="rotate(-90 54 54)"
        />
        {queue > 0 ? (
          <circle
            className="home-fruit-ring-queue"
            cx="54"
            cy="54"
            r={r}
            strokeDasharray={`${queueDash} ${c - queueDash}`}
            strokeDashoffset={-onlineDash}
            transform="rotate(-90 54 54)"
          />
        ) : null}
      </svg>
      <div className="home-fruit-ring-core">
        <strong>{players}</strong>
        <span>из {maxPlayers}</span>
      </div>
    </div>
  );
}

export function HomeFruitGardenOnline({
  initial,
}: {
  initial?: Partial<Record<FruitKey, FruitStatus>>;
}) {
  const [tab, setTab] = useState<FruitKey>("PB1");
  const [status, setStatus] = useState<FruitStatus>(initial?.PB1 || EMPTY);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const load = async () => {
      try {
        const res = await fetch(
          `/api/public/fruit-garden?key=${encodeURIComponent(tab)}`,
          { cache: "no-store" }
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as FruitStatus;
        if (!alive) return;
        setStatus({
          ok: Boolean(data.ok),
          key: data.key === "PB2" ? "PB2" : "PB1",
          map: String(data.map || "—"),
          mode: data.mode ? String(data.mode) : null,
          players: Math.max(0, Number(data.players) || 0),
          maxPlayers: Math.max(1, Number(data.maxPlayers) || 100),
          queue: Math.max(0, Number(data.queue) || 0),
          fillPct: Math.max(0, Math.min(100, Number(data.fillPct) || 0)),
          roundMin:
            data.roundMin == null || !Number.isFinite(Number(data.roundMin))
              ? null
              : Math.max(0, Math.floor(Number(data.roundMin))),
          roundSec:
            data.roundSec == null || !Number.isFinite(Number(data.roundSec))
              ? null
              : Math.max(0, Math.floor(Number(data.roundSec))),
          matchState: data.matchState ? String(data.matchState) : null,
          live: Boolean(data.live),
          error: data.error ? String(data.error) : null,
          roster: Array.isArray(data.roster)
            ? data.roster.map((n) => String(n || "").trim()).filter(Boolean)
            : [],
        });
      } catch {
        if (!alive) return;
        setStatus((prev) => ({
          ...prev,
          ok: false,
          live: false,
          error: prev.error || "нет связи",
        }));
      } finally {
        if (!alive) return;
        timer = setTimeout(load, 10_000);
      }
    };

    setStatus(initial?.[tab] || EMPTY);
    void load();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [tab, initial]);

  const mapLabel = status.mode
    ? `${status.map} · ${status.mode}`
    : status.map;
  const activeTab = TABS.find((t) => t.key === tab) || TABS[0];

  return (
    <section
      className="home-fruit-online"
      aria-label="Онлайн Фруктового сада"
    >
      <div className="home-fruit-online-garland" aria-hidden="true">
        {Array.from({ length: 9 }, (_, i) => (
          <span
            key={i}
            className={`home-fruit-online-bulb is-c${(i % 5) + 1}`}
            style={{ animationDelay: `${(i % 6) * 0.18}s` }}
          />
        ))}
      </div>

      <header className="home-fruit-online-head">
        <div className="home-fruit-online-kicker-row">
          <p className="home-fruit-online-kicker">
            <i className={status.live ? "is-live" : ""} />
            Фруктовый сад
          </p>
          <div
            className="home-fruit-tabs"
            role="tablist"
            aria-label="Сервер Фруктового сада"
          >
            {TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={tab === t.key}
                aria-label={t.label}
                title={t.label}
                className={`home-fruit-tab is-n${t.num}${
                  tab === t.key ? " is-on" : ""
                }`}
                onClick={() => setTab(t.key)}
              >
                {t.num}
              </button>
            ))}
          </div>
        </div>
        <h2>Онлайн сервера · #{activeTab.num}</h2>
      </header>

      <div className="home-fruit-online-body">
        <Ring
          fillPct={status.fillPct}
          queue={status.queue}
          players={status.players}
          maxPlayers={status.maxPlayers}
        />

        <div className="home-fruit-online-stats">
          <div className="home-fruit-stat is-online">
            <span>На сервере</span>
            <strong>
              {status.players}
              <em>/{status.maxPlayers}</em>
            </strong>
          </div>
          <div className="home-fruit-stat is-queue">
            <span>В очереди</span>
            <strong>{status.queue}</strong>
          </div>
          <div className="home-fruit-stat is-round">
            <span>Раунд</span>
            <strong>{formatRound(status)}</strong>
          </div>
          <div className="home-fruit-stat is-map">
            <span>Карта</span>
            <strong title={mapLabel}>{mapLabel}</strong>
          </div>
        </div>
      </div>

      {status.roster.length ? (
        <ul className="home-fruit-roster" aria-label="Кто на сервере">
          {status.roster.map((name, i) => (
            <li key={`${name}-${i}`}>{name}</li>
          ))}
        </ul>
      ) : null}

      <div className="home-fruit-online-legend" aria-hidden="true">
        <span className="is-fill">занято</span>
        <span className="is-queue">очередь</span>
      </div>
    </section>
  );
}
