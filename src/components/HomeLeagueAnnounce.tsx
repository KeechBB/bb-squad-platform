"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { HomeLeagueCard } from "@/lib/factionLeagueNames";

export function HomeLeagueAnnounce({ initial }: { initial: HomeLeagueCard[] }) {
  const [cards, setCards] = useState(initial);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [pickKey, setPickKey] = useState<string | null>(null);
  const [pickNote, setPickNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    setCards(initial);
  }, [initial]);

  useEffect(() => {
    let cancelled = false;
    async function pull() {
      try {
        const res = await fetch("/api/league-home", { cache: "no-store" });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as { cards?: HomeLeagueCard[] };
        if (!cancelled) setCards(Array.isArray(data.cards) ? data.cards : []);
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

  if (!cards.length) return null;

  const opened = cards.find((card) => card.id === openKey) || null;
  const picking = cards.find((card) => card.id === pickKey) || null;

  async function mark(
    card: HomeLeagueCard,
    going: boolean,
    sideFactionId?: string
  ) {
    if (busy) return;
    setBusy(card.id);
    setErr("");
    setPickNote("");
    try {
      const res = await fetch("/api/league-ready", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          matchId: card.id,
          going,
          sideFactionId: sideFactionId || undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        cards?: HomeLeagueCard[];
        error?: string;
      };
      if (!res.ok || !Array.isArray(data.cards)) {
        const message = data.error || "Не удалось отметить явку";
        if (pickKey === card.id) setPickNote(message);
        else setErr(message);
        return;
      }
      setCards(data.cards);
      setPickKey(null);
    } catch {
      if (pickKey === card.id) setPickNote("Сеть недоступна");
      else setErr("Сеть недоступна");
    } finally {
      setBusy(null);
    }
  }

  function onGoing(card: HomeLeagueCard) {
    if (card.legion) {
      setPickNote("");
      setPickKey(card.id);
      return;
    }
    void mark(card, true);
  }

  return (
    <div className="home-cw-slot home-league-slot">
      {cards.map((card) => (
        <section
          key={card.id}
          className="home-cw-card home-league-card"
          aria-label={`Ближайший матч ${card.homeName} против ${card.awayName}`}
        >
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
              {card.mapLabel ? `${card.serverLabel} · ${card.mapLabel}` : card.serverLabel}
            </span>
            {card.legion && card.going === true && card.pickName ? (
              <span className="home-cw-map">За {card.pickName}</span>
            ) : null}
          </div>
          <button
            type="button"
            className="home-cw-roster"
            onClick={() => setOpenKey(card.id)}
          >
            Кто будет · {card.homeGoing + card.awayGoing}
          </button>
          {card.canRsvp ? (
            <div className="home-league-rsvp">
              <button
                type="button"
                className={`home-cw-go${card.going === true ? " is-on" : ""}`}
                disabled={busy === card.id}
                onClick={() => onGoing(card)}
              >
                {card.going === true
                  ? card.legion && card.pickName
                    ? `Буду · ${card.pickName}`
                    : "Буду"
                  : "Буду на матче"}
              </button>
              <button
                type="button"
                className={`home-cw-go home-league-no${card.going === false ? " is-on" : ""}`}
                disabled={busy === card.id}
                onClick={() => void mark(card, false)}
              >
                Не буду
              </button>
            </div>
          ) : null}
        </section>
      ))}
      {err ? <p className="home-cw-err">{err}</p> : null}
      {opened
        ? createPortal(
            <div className="home-cw-modal" role="presentation" onClick={() => setOpenKey(null)}>
              <div
                className="home-cw-modal-card"
                role="dialog"
                aria-modal="true"
                aria-label={`Явка ${opened.homeName} против ${opened.awayName}`}
                onClick={(e) => e.stopPropagation()}
              >
                <header>
                  <span>Лига фракций</span>
                  <button type="button" onClick={() => setOpenKey(null)}>
                    закрыть
                  </button>
                </header>
                <p className="home-cw-modal-when">
                  {opened.dayLabel} · {opened.timeLabel} МСК · {opened.homeName} vs {opened.awayName}
                </p>
                <ul className="home-cw-facts">
                  <li>
                    <span>Сервер</span>
                    <b>{opened.serverLabel}</b>
                  </li>
                {opened.mapLabel ? (
                  <li>
                    <span>Карта</span>
                    <b>{opened.mapLabel}</b>
                  </li>
                ) : null}
                </ul>
                <p className="home-cw-ready-title">
                  {opened.homeName} · {opened.homeGoing}
                </p>
                {opened.homeReady.length ? (
                  <ol className="home-cw-ready-list">
                    {opened.homeReady.map((nick) => (
                      <li key={`h-${nick}`}>{nick}</li>
                    ))}
                  </ol>
                ) : (
                  <p className="home-cw-ready-empty">Пока никто не отметился</p>
                )}
                <p className="home-cw-ready-title">
                  {opened.awayName} · {opened.awayGoing}
                </p>
                {opened.awayReady.length ? (
                  <ol className="home-cw-ready-list">
                    {opened.awayReady.map((nick) => (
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
      {picking
        ? createPortal(
            <div
              className="home-cw-modal"
              role="presentation"
              onClick={() => setPickKey(null)}
            >
              <div
                className="home-cw-modal-card"
                role="dialog"
                aria-modal="true"
                aria-label="За какую фракцию будешь играть"
                onClick={(e) => e.stopPropagation()}
              >
                <header>
                  <span>Легион</span>
                  <button type="button" onClick={() => setPickKey(null)}>
                    закрыть
                  </button>
                </header>
                <p className="home-cw-modal-when">
                  {picking.dayLabel} · {picking.homeName} vs {picking.awayName}
                </p>
                <p className="home-league-pick">За какую фракцию будешь играть?</p>
                <div className="home-league-sides">
                  {picking.sides.map((side) => (
                    <button
                      key={side.id}
                      type="button"
                      className={`home-league-side${picking.pickFactionId === side.id ? " is-on" : ""}${side.locked ? " is-locked" : ""}`}
                      disabled={busy === picking.id}
                      onClick={() => {
                        if (side.locked) {
                          setPickNote(side.reason);
                          return;
                        }
                        void mark(picking, true, side.id);
                      }}
                    >
                      <b style={{ color: side.color }}>{side.name}</b>
                      {side.locked ? (
                        <span>{side.reason}</span>
                      ) : picking.pickFactionId === side.id ? (
                        <span>Сейчас выбрана эта сторона</span>
                      ) : (
                        <span>Выйти за эту фракцию</span>
                      )}
                    </button>
                  ))}
                </div>
                {pickNote ? <p className="home-league-pick-note">{pickNote}</p> : null}
              </div>
            </div>,
            document.body
          )
        : null}
    </div>
  );
}
