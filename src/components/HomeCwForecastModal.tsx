"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { CwForecastDetail, ForecastMode } from "@/lib/cwForecastDetail";
import { confidenceLabel } from "@/lib/kvForecastUi";

type Props = {
  matchId: string;
  stackLabel: string;
  onClose: () => void;
};

export function HomeCwForecastModal({ matchId, stackLabel, onClose }: Props) {
  const [mode, setMode] = useState<ForecastMode>("baseline");
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [data, setData] = useState<CwForecastDetail | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setErr("");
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

  return createPortal(
    <div className="home-cw-modal home-cw-forecast-modal" role="presentation" onClick={onClose}>
      <div
        className="home-cw-modal-card home-cw-forecast-card"
        role="dialog"
        aria-modal="true"
        aria-label={`Прогноз КВ ${stackLabel}`}
        onClick={(e) => e.stopPropagation()}
      >
        <header>
          <span>Прогноз · {stackLabel}</span>
          <button type="button" onClick={onClose}>
            закрыть
          </button>
        </header>

        <div className="home-cw-forecast-modes" role="tablist" aria-label="Режим прогноза">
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
            С игроками «буду»
          </button>
        </div>

        {loading ? (
          <p className="home-cw-forecast-muted">Считаю прогноз…</p>
        ) : err ? (
          <p className="home-cw-err">{err}</p>
        ) : data ? (
          <>
            <div className="home-cw-forecast-hero">
              <div className="home-cw-forecast-pct">
                <b>{data.winPct}%</b>
                <span>победа</span>
              </div>
              <div className="home-cw-forecast-bar" aria-hidden>
                <i style={{ width: `${data.winPct}%` }} className="is-win" />
                <i style={{ width: `${data.drawPct}%` }} className="is-draw" />
                <i style={{ width: `${data.losePct}%` }} className="is-lose" />
              </div>
              <p className="home-cw-forecast-split">
                W {data.winPct}% · D {data.drawPct}% · L {data.losePct}% ·{" "}
                {confidenceLabel(data.confidence)}
              </p>
              <p className="home-cw-forecast-summary">{data.summary}</p>
            </div>

            <ul className="home-cw-forecast-factors">
              {data.factors.map((f) => (
                <li key={f.label} className={`is-${f.tone}`}>
                  <span>{f.label}</span>
                  <b>{f.value}</b>
                </li>
              ))}
            </ul>

            <div className="home-cw-forecast-sections">
              {data.sections.map((sec) => (
                <section key={sec.title}>
                  <h3>{sec.title}</h3>
                  <ul>
                    {sec.lines.map((line, i) => (
                      <li key={`${sec.title}-${i}`}>{line}</li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>

            <p className="home-cw-forecast-learn">{data.learningNote}</p>
          </>
        ) : null}
      </div>
    </div>,
    document.body
  );
}
