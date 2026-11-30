"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import type { CwForecastDetail, ForecastMode } from "@/lib/cwForecastDetail";
import { confidenceLabel } from "@/lib/kvForecastUi";

type Props = {
  matchId: string;
  stackLabel: string;
  onClose: () => void;
};

function Gauge({
  win,
  draw,
  lose,
}: {
  win: number;
  draw: number;
  lose: number;
}) {
  const r = 78;
  const c = 2 * Math.PI * r;
  const w = (win / 100) * c;
  const d = (draw / 100) * c;
  const l = (lose / 100) * c;
  return (
    <svg
      className="cwf-gauge"
      viewBox="0 0 200 200"
      role="img"
      aria-label={`Победа ${win} процентов`}
    >
      <defs>
        <filter id="cwf-glow" x="-40%" y="-40%" width="180%" height="180%">
          <feGaussianBlur stdDeviation="3.5" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        <linearGradient id="cwf-win" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#86efac" />
          <stop offset="100%" stopColor="#22c55e" />
        </linearGradient>
        <linearGradient id="cwf-lose" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#fda4af" />
          <stop offset="100%" stopColor="#e11d48" />
        </linearGradient>
      </defs>
      <circle className="cwf-gauge-track" cx="100" cy="100" r={r} />
      <circle
        className="cwf-gauge-seg is-win"
        cx="100"
        cy="100"
        r={r}
        strokeDasharray={`${w} ${c - w}`}
        strokeDashoffset={c * 0.25}
        filter="url(#cwf-glow)"
      />
      <circle
        className="cwf-gauge-seg is-draw"
        cx="100"
        cy="100"
        r={r}
        strokeDasharray={`${d} ${c - d}`}
        strokeDashoffset={c * 0.25 - w}
      />
      <circle
        className="cwf-gauge-seg is-lose"
        cx="100"
        cy="100"
        r={r}
        strokeDasharray={`${l} ${c - l}`}
        strokeDashoffset={c * 0.25 - w - d}
        filter="url(#cwf-glow)"
      />
      <text className="cwf-gauge-num" x="100" y="96" textAnchor="middle">
        {win}%
      </text>
      <text className="cwf-gauge-lbl" x="100" y="118" textAnchor="middle">
        ПОБЕДА
      </text>
    </svg>
  );
}

function factorPower(tone: string, value: string): number {
  const m = value.match(/(\d+)\s*%/);
  if (m) return Math.min(100, Number(m[1]));
  const w = value.match(/(\d+)\s*W\s*\/\s*(\d+)/i);
  if (w) {
    const a = Number(w[1]);
    const b = Number(w[2]) || 1;
    return Math.round((100 * a) / b);
  }
  if (tone === "good") return 72;
  if (tone === "bad") return 28;
  return 48;
}

export function HomeCwForecastModal({ matchId, stackLabel, onClose }: Props) {
  const [mode, setMode] = useState<ForecastMode>("baseline");
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [data, setData] = useState<CwForecastDetail | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const [openSec, setOpenSec] = useState<string | null>("Форма состава");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    document.body.classList.add("cwf-open");
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.classList.remove("cwf-open");
    };
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setErr("");
    setFocus(null);
    (async () => {
      try {
        const q = new URLSearchParams({ matchId, mode });
        const res = await fetch(`/api/cw-forecast?${q}`, {
          cache: "no-store",
          credentials: "same-origin",
        });
        const json = (await res.json()) as {
          ok?: boolean;
          forecast?: CwForecastDetail;
          error?: string;
        };
        if (cancelled) return;
        if (!res.ok || !json.forecast) {
          setErr(
            json.error === "not_home_preview"
              ? "Прогноз только для слота на главной."
              : json.error === "forbidden"
                ? "Нужен вход участника BlackBerry."
                : "Не удалось построить прогноз."
          );
          setData(null);
          return;
        }
        setData(json.forecast);
        const formSec = json.forecast.sections.find((s) =>
          /форма/i.test(s.title)
        );
        setOpenSec(formSec?.title || json.forecast.sections[0]?.title || null);
      } catch {
        if (!cancelled) setErr("Нет связи");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [matchId, mode]);

  const verdict = useMemo(() => {
    if (!data) return "even";
    if (data.winPct >= 60) return "win";
    if (data.winPct <= 40) return "lose";
    return "even";
  }, [data]);

  return createPortal(
    <div className="cwf-overlay" role="presentation" onClick={onClose}>
      <div
        className={`cwf-shell is-${verdict}`}
        role="dialog"
        aria-modal="true"
        aria-label={`Прогноз КВ ${stackLabel}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="cwf-scan" aria-hidden />
        <header className="cwf-head">
          <div className="cwf-head-left">
            <p className="cwf-kicker">MATCH FORECAST</p>
            <h2>
              Прогноз <span>· {stackLabel}</span>
            </h2>
          </div>
          <div className="cwf-modes" role="tablist" aria-label="Режим прогноза">
            <button
              type="button"
              role="tab"
              aria-selected={mode === "baseline"}
              className={mode === "baseline" ? "is-on" : ""}
              onClick={() => setMode("baseline")}
            >
              Без игроков
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "roster"}
              className={mode === "roster" ? "is-on" : ""}
              onClick={() => setMode("roster")}
            >
              С «буду»
            </button>
          </div>
          <button type="button" className="cwf-close" onClick={onClose}>
            ✕
          </button>
        </header>

        {loading ? (
          <div className="cwf-loading">
            <i />
            <span>Считаю модель…</span>
          </div>
        ) : err ? (
          <p className="cwf-err">{err}</p>
        ) : data ? (
          <div className="cwf-body">
            <aside className="cwf-left">
              <div className={`cwf-gauge-wrap is-${verdict}`}>
                <Gauge win={data.winPct} draw={data.drawPct} lose={data.losePct} />
                <div className="cwf-wdl">
                  <button
                    type="button"
                    className={`cwf-chip is-win${focus === "win" ? " is-hot" : ""}`}
                    onMouseEnter={() => setFocus("win")}
                    onMouseLeave={() => setFocus(null)}
                    onFocus={() => setFocus("win")}
                    onBlur={() => setFocus(null)}
                  >
                    <em>W</em>
                    <b>{data.winPct}%</b>
                  </button>
                  <button
                    type="button"
                    className={`cwf-chip is-draw${focus === "draw" ? " is-hot" : ""}`}
                    onMouseEnter={() => setFocus("draw")}
                    onMouseLeave={() => setFocus(null)}
                    onFocus={() => setFocus("draw")}
                    onBlur={() => setFocus(null)}
                  >
                    <em>D</em>
                    <b>{data.drawPct}%</b>
                  </button>
                  <button
                    type="button"
                    className={`cwf-chip is-lose${focus === "lose" ? " is-hot" : ""}`}
                    onMouseEnter={() => setFocus("lose")}
                    onMouseLeave={() => setFocus(null)}
                    onFocus={() => setFocus("lose")}
                    onBlur={() => setFocus(null)}
                  >
                    <em>L</em>
                    <b>{data.losePct}%</b>
                  </button>
                </div>
                <p className={`cwf-conf is-${data.confidence}`}>
                  {confidenceLabel(data.confidence)}
                </p>
              </div>

              <div className="cwf-matchup">
                <div>
                  <span>мы</span>
                  <b>{data.stack}</b>
                </div>
                <em>VS</em>
                <div>
                  <span>соперник</span>
                  <b>{data.opp}</b>
                </div>
              </div>
              <p className="cwf-meta">
                {data.map}
                {data.size ? ` · ${data.size}` : ""}
              </p>
              <p className="cwf-summary">{data.summary}</p>
            </aside>

            <div className="cwf-right">
              <h3 className="cwf-block-title">Факторы модели</h3>
              <ul className="cwf-factors">
                {data.factors.map((f) => {
                  const power = factorPower(f.tone, f.value);
                  const hot = focus === f.label;
                  return (
                    <li
                      key={f.label}
                      className={`is-${f.tone}${hot ? " is-hot" : ""}`}
                      onMouseEnter={() => setFocus(f.label)}
                      onMouseLeave={() => setFocus(null)}
                    >
                      <div className="cwf-factor-top">
                        <span>{f.label}</span>
                        <b>{f.value}</b>
                      </div>
                      <div className="cwf-factor-bar" aria-hidden>
                        <i style={{ width: `${power}%` }} />
                      </div>
                    </li>
                  );
                })}
              </ul>

              <h3 className="cwf-block-title">Разбор</h3>
              <div className="cwf-acc">
                {data.sections.map((sec) => {
                  const open = openSec === sec.title;
                  return (
                    <section
                      key={sec.title}
                      className={open ? "is-open" : ""}
                    >
                      <button
                        type="button"
                        className="cwf-acc-head"
                        aria-expanded={open}
                        onClick={() =>
                          setOpenSec(open ? null : sec.title)
                        }
                      >
                        <span>{sec.title}</span>
                        <em>{open ? "−" : "+"}</em>
                      </button>
                      {open ? (
                        <ul className="cwf-acc-body">
                          {sec.lines.map((line, i) => (
                            <li key={`${sec.title}-${i}`}>{line}</li>
                          ))}
                        </ul>
                      ) : null}
                    </section>
                  );
                })}
              </div>

              <p className="cwf-learn">{data.learningNote}</p>
            </div>
          </div>
        ) : null}
      </div>
    </div>,
    document.body
  );
}
