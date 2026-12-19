"use client";

import { useCallback, useEffect, useState } from "react";

type Side = { id: string; name: string; color: string };

type MatchBet = {
  id: string;
  dayLabel: string;
  mapLabel: string;
  status: string;
  betsOpen: boolean;
  home: Side;
  away: Side;
  pot: number;
  homeStake: number;
  awayStake: number;
  winnerId: string | null;
  myBets: {
    pickFactionId: string;
    amount: number;
    isPersonal: boolean;
    status: string;
  }[];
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

export function FactionLeagueBetsBoard({ slug }: { slug: string }) {
  const [data, setData] = useState<Board | null>(null);
  const [err, setErr] = useState("");
  const [matchId, setMatchId] = useState("");
  const [pickId, setPickId] = useState("");
  const [amount, setAmount] = useState("");
  const [source, setSource] = useState<"personal" | "treasury">("personal");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setErr("");
    try {
      const res = await fetch(
        `/api/factions/${encodeURIComponent(slug)}/league-bets`,
        { cache: "no-store" }
      );
      const json = (await res.json().catch(() => ({}))) as Board & { error?: string };
      if (!res.ok) {
        setErr(json.error || "Не удалось загрузить ставки на матчи");
        return;
      }
      setData(json);
      setMatchId((cur) => cur || json.matches.find((m) => m.betsOpen)?.id || json.matches[0]?.id || "");
      if (!json.canBetTreasury) setSource("personal");
    } catch {
      setErr("Сеть недоступна");
    }
  }, [slug]);

  useEffect(() => {
    void load();
  }, [load]);

  const selected = data?.matches.find((m) => m.id === matchId) || null;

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

  return (
    <div className="faction-league-bets">
      <p className="muted">
        Ставка на победителя матча лиги. Календарь тот же, что в «Лиге фракций».
        Приём до 21:00 МСК в день матча. Личный B$ — выигрыш на личный баланс.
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
      {err ? <p className="error">{err}</p> : null}
      {!data ? <p className="muted">Загрузка…</p> : null}
      <div className="faction-league-cal">
        {data?.matches.map((m) => (
          <button
            key={m.id}
            type="button"
            className={`faction-league-card${matchId === m.id ? " is-on" : ""}`}
            onClick={() => {
              setMatchId(m.id);
              setPickId("");
            }}
          >
            <span className="faction-league-card-day">{m.dayLabel} · 21:00</span>
            <span>
              <b style={{ color: m.home.color }}>{m.home.name}</b>
              {" vs "}
              <b style={{ color: m.away.color }}>{m.away.name}</b>
            </span>
            <span className="muted">
              банк {fmt(m.pot)} B$
              {m.betsOpen ? " · ставки открыты" : " · ставки закрыты"}
            </span>
            {m.myBets.length ? (
              <span>
                ваша ставка{" "}
                {m.myBets
                  .map((b) => `${fmt(b.amount)} ${b.isPersonal ? "личные" : "казна"}`)
                  .join(" · ")}
              </span>
            ) : null}
          </button>
        ))}
      </div>
      {selected && data?.canBet && selected.betsOpen ? (
        <div className="faction-league-bet-form">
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
        </div>
      ) : null}
    </div>
  );
}
