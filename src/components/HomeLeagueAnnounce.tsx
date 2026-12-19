"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { HomeLeagueCard } from "@/lib/factionLeagueNames";

export function HomeLeagueAnnounce({ initial }: { initial: HomeLeagueCard | null }) {
  const [card, setCard] = useState(initial);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    setCard(initial);
  }, [initial]);

  useEffect(() => {
    let cancelled = false;
    async function pull() {
      try {
        const res = await fetch("/api/league-home", { cache: "no-store" });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as { card?: HomeLeagueCard | null };
        if (!cancelled) setCard(data.card || null);
      } catch {
        /* keep SSR */
      }
    }
    void pull();
    const id = window.setInterval(pull, 45_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, []);

  if (!card) return null;

  async function mark(going: boolean) {
    if (!card || busy) return;
    setBusy(true);
    setErr("");
    try {
      const res = await fetch("/api/league-ready", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ matchId: card.id, going }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        card?: HomeLeagueCard;
        error?: string;
      };
      if (!res.ok || !data.card) {
        setErr(data.error || "Не удалось отметить явку");
        return;
      }
      setCard(data.card);
    } catch {
      setErr("Сеть недоступна");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="home-cw-slot home-league-slot">
      <section className="home-cw-card home-league-card" aria-label="Ближайший матч лиги фракций">
        <p className="home-cw-kicker">Лига фракций</p>
        <div className="home-cw-open">
          <span className="home-cw-date">{card.dayLabel}</span>
          <span className="home-cw-time">{card.timeLabel} МСК</span>
          <span className="home-cw-opp">
            <b style={{ color: card.homeColor }}>{card.homeName}</b>
            {" vs "}
            <b style={{ color: card.awayColor }}>{card.awayName}</b>
          </span>
          <span className="home-cw-map">
            {card.serverLabel} · {card.mapLabel}
          </span>
        </div>
        <button type="button" className="home-cw-roster" onClick={() => setOpen(true)}>
          Кто будет · {card.homeGoing + card.awayGoing}
        </button>
        {card.canRsvp ? (
          <div className="home-league-rsvp">
            <button
              type="button"
              className={`home-cw-go${card.going === true ? " is-on" : ""}`}
              disabled={busy}
              onClick={() => void mark(true)}
            >
              {card.going === true ? "Буду" : "Буду на матче"}
            </button>
            <button
              type="button"
              className={`home-cw-go home-league-no${card.going === false ? " is-on" : ""}`}
              disabled={busy}
              onClick={() => void mark(false)}
            >
              Не буду
            </button>
          </div>
        ) : null}
        {err ? <p className="home-cw-err">{err}</p> : null}
      </section>
      {open
        ? createPortal(
            <div className="home-cw-modal" role="presentation" onClick={() => setOpen(false)}>
              <div
                className="home-cw-modal-card"
                role="dialog"
                aria-modal="true"
                aria-label="Явка на матч лиги"
                onClick={(e) => e.stopPropagation()}
              >
                <header>
                  <span>Лига · ближайший матч</span>
                  <button type="button" onClick={() => setOpen(false)}>
                    закрыть
                  </button>
                </header>
                <p className="home-cw-modal-when">
                  {card.dayLabel} · {card.timeLabel} МСК · {card.homeName} vs {card.awayName}
                </p>
                <ul className="home-cw-facts">
                  <li>
                    <span>Сервер</span>
                    <b>{card.serverLabel}</b>
                  </li>
                  <li>
                    <span>Карта</span>
                    <b>{card.mapLabel}</b>
                  </li>
                  <li>
                    <span>Формат</span>
                    <b>
                      {card.mapReady
                        ? "по большей стороне за 24 часа"
                        : "карта выберется за 24 часа"}
                    </b>
                  </li>
                </ul>
                <p className="home-cw-ready-title">
                  {card.homeName} · {card.homeGoing}
                </p>
                {card.homeReady.length ? (
                  <ol className="home-cw-ready-list">
                    {card.homeReady.map((nick) => (
                      <li key={`h-${nick}`}>{nick}</li>
                    ))}
                  </ol>
                ) : (
                  <p className="home-cw-ready-empty">Пока никто не отметился</p>
                )}
                <p className="home-cw-ready-title">
                  {card.awayName} · {card.awayGoing}
                </p>
                {card.awayReady.length ? (
                  <ol className="home-cw-ready-list">
                    {card.awayReady.map((nick) => (
                      <li key={`a-${nick}`}>{nick}</li>
                    ))}
                  </ol>
                ) : (
                  <p className="home-cw-ready-empty">Пока никто не отметился</p>
                )}
              </div>
            </div>,
            document.body
          )
        : null}
    </div>
  );
}
