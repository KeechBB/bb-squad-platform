"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

type Side = { id: string; name: string; color: string };

type BetLine = {
  id: string;
  nick: string;
  from: string;
  pickFactionId: string;
  pick: string;
  amount: number;
  status: string;
  payout: number;
};

type MatchBet = {
  id: string;
  dayLabel: string;
  mapLabel: string;
  serverLabel: string;
  status: string;
  betsOpen: boolean;
  home: Side;
  away: Side;
  pot: number;
  homeStake: number;
  awayStake: number;
  homeOdds: number | null;
  awayOdds: number | null;
  winnerId: string | null;
  myBets: {
    id: string;
    pickFactionId: string;
    amount: number;
    isPersonal: boolean;
    status: string;
    payout: number;
  }[];
  bets: BetLine[];
};

type Board = {
  canBet: boolean;
  canBetTreasury: boolean;
  myPersonal: number;
  myTreasury: number;
  matches: MatchBet[];
};

function fmt(n: number) {
  return Math.round(n).toLocaleString("ru-RU");
}

function oddsLabel(n: number | null) {
  if (n == null) return "—";
  return n.toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function potentialPayout(amount: number, sideStake: number, pot: number) {
  if (amount <= 0 || sideStake <= 0 || pot <= 0) return 0;
  return Math.floor((amount / sideStake) * pot);
}

export function FactionLeagueBetsBoard({ slug }: { slug: string }) {
  const [data, setData] = useState<Board | null>(null);
  const [err, setErr] = useState("");
  const [openId, setOpenId] = useState("");
  const [pickId, setPickId] = useState("");
  const [amount, setAmount] = useState("");
  const [source, setSource] = useState<"personal" | "treasury">("personal");
  const [busy, setBusy] = useState(false);
  const [updatedAt, setUpdatedAt] = useState("");

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setErr("");
      try {
        const res = await fetch(
          `/api/factions/${encodeURIComponent(slug)}/league-bets`,
          { cache: "no-store" }
        );
        const json = (await res.json().catch(() => ({}))) as Board & { error?: string };
        if (!res.ok) {
          if (!silent) setErr(json.error || "Не удалось загрузить ставки на матчи");
          return;
        }
        setData(json);
        setUpdatedAt(
          new Date().toLocaleTimeString("ru-RU", {
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
          })
        );
        if (!json.canBetTreasury) setSource("personal");
      } catch {
        if (!silent) setErr("Сеть недоступна");
      }
    },
    [slug]
  );

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => {
      void load(true);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [load]);

  useEffect(() => {
    if (!openId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenId("");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openId]);

  const selected = data?.matches.find((m) => m.id === openId) || null;

  const myPotential = useMemo(() => {
    if (!selected) return 0;
    return selected.myBets
      .filter((b) => b.status === "pending")
      .reduce((sum, b) => {
        const stake =
          b.pickFactionId === selected.home.id ? selected.homeStake : selected.awayStake;
        return sum + potentialPayout(b.amount, stake, selected.pot);
      }, 0);
  }, [selected]);

  const draftAmount = Math.trunc(Number(String(amount).replace(/\s/g, "")) || 0);
  const draftSideStake =
    selected && pickId === selected.home.id
      ? selected.homeStake
      : selected && pickId === selected.away.id
        ? selected.awayStake
        : 0;
  const draftWin =
    selected && draftAmount > 0 && pickId
      ? potentialPayout(draftAmount, draftSideStake + draftAmount, selected.pot + draftAmount)
      : 0;

  async function submit() {
    if (!selected || !data?.canBet) return;
    const n = Math.trunc(Number(String(amount).replace(/\s/g, "")) || 0);
    if (!pickId) {
      setErr("Выбери фракцию");
      return;
    }
    setBusy(true);
    setErr("");
    try {
      const res = await fetch(
        `/api/factions/${encodeURIComponent(slug)}/league-bets`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            matchId: selected.id,
            pickFactionId: pickId,
            amount: n,
            source: data.canBetTreasury && source === "treasury" ? "treasury" : "personal",
          }),
        }
      );
      const json = (await res.json().catch(() => ({}))) as Board & { error?: string };
      if (!res.ok) {
        setErr(json.error || "Ставка не принята");
        return;
      }
      setData(json);
      setAmount("");
    } catch {
      setErr("Сеть недоступна");
    } finally {
      setBusy(false);
    }
  }

  function openMatch(id: string) {
    setOpenId(id);
    setPickId("");
    setErr("");
  }

  return (
    <div className="faction-league-bets">
      <p className="muted">
        Ставка на победителя матча лиги. Календарь тот же, что в «Лиге фракций».
        Приём до 20:00 МСК в день матча. Личный B$ — выигрыш на личный баланс.
        Глава или зам из казны — выигрыш в казну. Проигрыш списывает ставку.
      </p>
      {data ? (
        <p className="faction-league-bets-bal">
          Личный B$: <b>{fmt(data.myPersonal)}</b>
          {data.canBetTreasury ? (
            <>
              {" · "}
              Казна: <b>{fmt(data.myTreasury)}</b>
            </>
          ) : null}
        </p>
      ) : null}
      {err && !openId ? <p className="error">{err}</p> : null}
      {!data && !err ? <p className="muted">Загрузка…</p> : null}
      <div className="faction-league-cal">
        {data?.matches.map((m) => (
          <button
            key={m.id}
            type="button"
            className={`faction-league-card${openId === m.id ? " is-on" : ""}`}
            onClick={() => openMatch(m.id)}
          >
            <span className="faction-league-card-day">{m.dayLabel} · 20:00</span>
            <span>
              <b style={{ color: m.home.color }}>{m.home.name}</b>
              {" vs "}
              <b style={{ color: m.away.color }}>{m.away.name}</b>
            </span>
            <span className="faction-league-card-meta">
              банк {fmt(m.pot)} B$ · {m.betsOpen ? "ставки открыты" : "ставки закрыты"}
            </span>
          </button>
        ))}
      </div>

      {selected && data ? (
        <div
          className="league-bet-backdrop"
          role="presentation"
          onClick={() => setOpenId("")}
        >
          <div
            className="league-bet-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="league-bet-title"
            onClick={(e) => e.stopPropagation()}
          >
            <header className="league-bet-modal-head">
              <div>
                <p className="faction-league-card-day">
                  {selected.dayLabel} · 20:00 · {selected.mapLabel} · {selected.serverLabel}
                </p>
                <h2 id="league-bet-title">
                  <b style={{ color: selected.home.color }}>{selected.home.name}</b>
                  {" vs "}
                  <b style={{ color: selected.away.color }}>{selected.away.name}</b>
                </h2>
              </div>
              <button type="button" className="btn" onClick={() => setOpenId("")}>
                Закрыть
              </button>
            </header>
            {err ? <p className="error">{err}</p> : null}
            <p className="league-bet-live muted">
              Цифры обновляются сами
              {updatedAt ? ` · ${updatedAt}` : ""}
            </p>

            <div className="league-bet-radial">
              <button
                type="button"
                className={`league-bet-node league-bet-node--home${pickId === selected.home.id ? " is-on" : ""}`}
                onClick={() => setPickId(selected.home.id)}
              >
                <span className="league-bet-node-kicker">Хозяева</span>
                <b style={{ color: selected.home.color }}>{selected.home.name}</b>
                <span>поставлено {fmt(selected.homeStake)} B$</span>
                <span>кэф {oddsLabel(selected.homeOdds)}</span>
              </button>

              <div className="league-bet-hub">
                <span className="league-bet-node-kicker">Банк</span>
                <strong>{fmt(selected.pot)} B$</strong>
                <span>{selected.betsOpen ? "ставки открыты" : "ставки закрыты"}</span>
              </div>

              <button
                type="button"
                className={`league-bet-node league-bet-node--away${pickId === selected.away.id ? " is-on" : ""}`}
                onClick={() => setPickId(selected.away.id)}
              >
                <span className="league-bet-node-kicker">Гости</span>
                <b style={{ color: selected.away.color }}>{selected.away.name}</b>
                <span>поставлено {fmt(selected.awayStake)} B$</span>
                <span>кэф {oddsLabel(selected.awayOdds)}</span>
              </button>

              <div className="league-bet-node league-bet-node--mine">
                <span className="league-bet-node-kicker">Твои ставки</span>
                {selected.myBets.length ? (
                  selected.myBets.map((b) => {
                    const side = b.pickFactionId === selected.home.id ? selected.home : selected.away;
                    const stake =
                      b.pickFactionId === selected.home.id
                        ? selected.homeStake
                        : selected.awayStake;
                    const live =
                      b.status === "pending"
                        ? potentialPayout(b.amount, stake, selected.pot)
                        : b.payout;
                    return (
                      <span key={b.id} className="league-bet-mine-line">
                        <b>{fmt(b.amount)} B$ на {side.name}</b>
                        <span>
                          {b.isPersonal ? "личные" : "казна"}
                          {" · "}
                          {b.status === "pending" ? `сейчас ${fmt(live)} B$` : `выплата ${fmt(live)} B$`}
                        </span>
                      </span>
                    );
                  })
                ) : (
                  <span>Пока нет ставки на этот матч</span>
                )}
                {selected.myBets.some((b) => b.status === "pending") &&
                new Set(
                  selected.myBets
                    .filter((b) => b.status === "pending")
                    .map((b) => b.pickFactionId)
                ).size === 1 ? (
                  <b>Если эта сторона выиграет сейчас: {fmt(myPotential)} B$</b>
                ) : null}
              </div>

              <div className="league-bet-node league-bet-node--form">
                <span className="league-bet-node-kicker">Поставить</span>
                {data.canBet && selected.betsOpen ? (
                  <>
                    <div className="faction-league-pick">
                      {[selected.home, selected.away].map((side) => (
                        <button
                          key={side.id}
                          type="button"
                          className={`btn${pickId === side.id ? " primary" : ""}`}
                          onClick={() => setPickId(side.id)}
                        >
                          {side.name}
                        </button>
                      ))}
                    </div>
                    {data.canBetTreasury ? (
                      <div className="faction-league-pick">
                        <button
                          type="button"
                          className={`btn${source === "personal" ? " primary" : ""}`}
                          onClick={() => setSource("personal")}
                        >
                          Личный B$
                        </button>
                        <button
                          type="button"
                          className={`btn${source === "treasury" ? " primary" : ""}`}
                          onClick={() => setSource("treasury")}
                        >
                          Казна
                        </button>
                      </div>
                    ) : null}
                    <div className="faction-league-pick">
                      <input
                        value={amount}
                        onChange={(e) => setAmount(e.target.value)}
                        placeholder="Сумма от 1 B$"
                        inputMode="numeric"
                      />
                      <button
                        type="button"
                        className="btn primary"
                        disabled={busy}
                        onClick={() => void submit()}
                      >
                        {busy ? "Ставлю…" : "Поставить"}
                      </button>
                    </div>
                    {draftWin > 0 ? (
                      <span>Если эта сторона выиграет сейчас: {fmt(draftWin)} B$</span>
                    ) : null}
                  </>
                ) : (
                  <span className="muted">
                    {selected.betsOpen
                      ? "Ставить может участник фракции лиги"
                      : "Приём ставок на этот матч закрыт"}
                  </span>
                )}
              </div>
            </div>

            <div className="league-bet-feed">
              <h3>Кто сколько поставил</h3>
              {selected.bets.length ? (
                <ul>
                  {selected.bets.map((b) => (
                    <li key={b.id}>
                      <b>{b.nick}</b>
                      <span>{b.from}</span>
                      <span>{b.pick}</span>
                      <span>{fmt(b.amount)} B$</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">На этот матч ещё никто не ставил.</p>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
