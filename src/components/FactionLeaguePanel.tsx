"use client";

import { useCallback, useEffect, useState } from "react";

type Side = { id: string; name: string; slug: string; color: string };

type MatchRow = {
  id: string;
  day: string;
  dayLabel: string;
  mapLabel: string;
  status: string;
  home: Side;
  away: Side;
  r1: string | null;
  r2: string | null;
  sum: string | null;
  winnerName: string | null;
  winnerDelta?: number;
  loserName?: string;
  loserDelta?: number;
};

type Board = {
  canRecordAny: boolean;
  viewerFactionId: string;
  standings: {
    factionId: string;
    name: string;
    color: string;
    played: number;
    wins: number;
    losses: number;
    rating: number;
  }[];
  results: MatchRow[];
  calendar: MatchRow[];
  history: MatchRow[];
};

type Detail = {
  id: string;
  dayLabel: string;
  mapLabel: string;
  status: string;
  home: Side;
  away: Side;
  r1Home: number | null;
  r1Away: number | null;
  r2Home: number | null;
  r2Away: number | null;
  sum: { home: number; away: number } | null;
  betsOpen: boolean;
  balance: {
    home: BalanceSide;
    away: BalanceSide;
  };
  analytics: {
    ticketSum: { home: number; away: number } | null;
    rounds: { key: string; tickets: string; note: string; delta: number }[];
    bullets: { tone: string; text: string }[];
    worse: Swing[];
    better: Swing[];
    rosterCount: number;
  };
};

type BalanceSide = {
  faction: string;
  people: number;
  hoursSum: number;
  hoursKnown: number;
  squads: { name: string; hours: number; people: number }[];
  players: { nick: string; squad: string; hours: number | null; kills: number; deaths: number }[];
};

type Swing = {
  nick: string;
  kills: number;
  avgKills: number;
  delta: number;
  deaths: number;
  kd: number;
};

function statusRu(status: string): string {
  if (status === "settled") return "сыгран";
  if (status === "tied") return "равная сумма";
  return "в календаре";
}

export function FactionLeaguePanel({
  slug,
  canManage,
}: {
  slug: string;
  canManage: boolean;
}) {
  const [tab, setTab] = useState<"rating" | "calendar">("rating");
  const [board, setBoard] = useState<Board | null>(null);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(true);
  const [openId, setOpenId] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [detailTab, setDetailTab] = useState<"balance" | "analytics">("balance");
  const [detailErr, setDetailErr] = useState("");
  const [r1h, setR1h] = useState("");
  const [r1a, setR1a] = useState("");
  const [r2h, setR2h] = useState("");
  const [r2a, setR2a] = useState("");
  const [rosterText, setRosterText] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setErr("");
    try {
      const res = await fetch(`/api/factions/${encodeURIComponent(slug)}/league`, {
        cache: "no-store",
      });
      const json = (await res.json().catch(() => ({}))) as Board & { error?: string };
      if (!res.ok) {
        setErr(json.error || "Не удалось загрузить лигу");
        return;
      }
      setBoard(json);
    } catch {
      setErr("Сеть недоступна");
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    void load();
  }, [load]);

  async function openMatch(id: string) {
    setOpenId(id);
    setDetail(null);
    setDetailErr("");
    setDetailTab("balance");
    try {
      const res = await fetch(
        `/api/factions/${encodeURIComponent(slug)}/league?matchId=${encodeURIComponent(id)}`,
        { cache: "no-store" }
      );
      const json = (await res.json().catch(() => ({}))) as Detail & { error?: string };
      if (!res.ok) {
        setDetailErr(json.error || "Не удалось открыть матч");
        return;
      }
      setDetail(json);
      setR1h(json.r1Home == null ? "" : String(json.r1Home));
      setR1a(json.r1Away == null ? "" : String(json.r1Away));
      setR2h(json.r2Home == null ? "" : String(json.r2Home));
      setR2a(json.r2Away == null ? "" : String(json.r2Away));
    } catch {
      setDetailErr("Сеть недоступна");
    }
  }

  function parseRoster() {
    const lines = rosterText
      .split(/\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    return lines.map((line) => {
      const p = line.split(/[;,\t]/).map((x) => x.trim());
      const sideRaw = (p[1] || "").toLowerCase();
      const side =
        sideRaw === "away" ||
        sideRaw === "гости" ||
        sideRaw === detail?.away.name.toLowerCase()
          ? "away"
          : "home";
      return {
        nick: p[0] || "",
        side,
        kills: Number(p[2] || 0),
        deaths: Number(p[3] || 0),
        res: Number(p[4] || 0),
        hours: p[5] ? Number(p[5]) : null,
        squad: p[6] || "",
      };
    });
  }

  async function saveResult() {
    if (!openId || !detail) return;
    setSaving(true);
    setDetailErr("");
    try {
      const roster = rosterText.trim() ? parseRoster() : undefined;
      const res = await fetch(`/api/factions/${encodeURIComponent(slug)}/league`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "result",
          matchId: openId,
          r1Home: Number(r1h),
          r1Away: Number(r1a),
          r2Home: Number(r2h),
          r2Away: Number(r2a),
          roster,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        detail?: Detail;
      };
      if (!res.ok) {
        setDetailErr(json.error || "Итог не записан");
        return;
      }
      if (json.detail) setDetail(json.detail);
      await load();
    } catch {
      setDetailErr("Сеть недоступна");
    } finally {
      setSaving(false);
    }
  }

  const canRecordMatch =
    Boolean(board?.canRecordAny) &&
    Boolean(detail) &&
    detail?.status !== "settled" &&
    (canManage ||
      detail?.home.id === board?.viewerFactionId ||
      detail?.away.id === board?.viewerFactionId);

  return (
    <div className="faction-league">
      <p className="muted faction-league-lead">
        Пять фракций: Орда, Сброд, Табор, Улей, Стая. Матч каждые 3 дня с 19.12.2026,
        пауза 24–28 декабря. Старт в 21:00 МСК. На поле выходят все, кто пришёл.
        Победитель — сумма тикетов за 2 раунда со сменой сторон. Карты FCL 24×24 пока скрыты.
      </p>
      <div className="admin-tabs clan-tabs xfer-subtabs" role="tablist">
        <button
          type="button"
          className={`admin-tab${tab === "rating" ? " active" : ""}`}
          onClick={() => setTab("rating")}
        >
          Рейтинг фракций
        </button>
        <button
          type="button"
          className={`admin-tab${tab === "calendar" ? " active" : ""}`}
          onClick={() => setTab("calendar")}
        >
          Календарь
        </button>
      </div>
      {err ? <p className="error">{err}</p> : null}
      {loading && !board ? <p className="muted">Загрузка…</p> : null}

      {board && tab === "rating" ? (
        <>
          <div className="xfer-table-wrap">
            <table className="xfer-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Фракция</th>
                  <th>Игры</th>
                  <th>Победы</th>
                  <th>Поражения</th>
                  <th>Рейтинг</th>
                </tr>
              </thead>
              <tbody>
                {board.standings.map((s, i) => (
                  <tr key={s.factionId}>
                    <td>{i + 1}</td>
                    <td style={{ color: s.color }}>{s.name}</td>
                    <td>{s.played}</td>
                    <td>{s.wins}</td>
                    <td>{s.losses}</td>
                    <td>
                      {s.rating > 0 ? "+" : ""}
                      {s.rating}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="xfer-table-wrap">
            <table className="xfer-table">
              <thead>
                <tr>
                  <th>Дата</th>
                  <th>Карта</th>
                  <th>Матч</th>
                  <th>Сумма</th>
                  <th>Победитель</th>
                </tr>
              </thead>
              <tbody>
                {board.results.length ? (
                  board.results.map((m) => (
                    <tr
                      key={m.id}
                      className="faction-league-row"
                      onClick={() => void openMatch(m.id)}
                    >
                      <td>{m.dayLabel}</td>
                      <td>{m.mapLabel}</td>
                      <td>
                        <span style={{ color: m.home.color }}>{m.home.name}</span>
                        {" — "}
                        <span style={{ color: m.away.color }}>{m.away.name}</span>
                      </td>
                      <td>{m.sum || "—"}</td>
                      <td>
                        {m.winnerName}{" "}
                        <b>+{m.winnerDelta ?? 25}</b>
                        {" · "}
                        {m.loserName}{" "}
                        <b>{m.loserDelta ?? -25}</b>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={5} className="muted">
                      Сыгранных матчей ещё нет.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      ) : null}

      {board && tab === "calendar" ? (
        <div className="faction-league-cal">
          {[...board.calendar, ...board.history.filter((h) => !board.calendar.some((c) => c.id === h.id))]
            .sort((a, b) => a.day.localeCompare(b.day))
            .map((m) => (
              <button
                key={m.id}
                type="button"
                className="faction-league-card"
                onClick={() => void openMatch(m.id)}
              >
                <span className="faction-league-card-day">{m.dayLabel} · 21:00</span>
                <span>
                  <b style={{ color: m.home.color }}>{m.home.name}</b>
                  {" vs "}
                  <b style={{ color: m.away.color }}>{m.away.name}</b>
                </span>
                <span className="muted">
                  карта {m.mapLabel} · {statusRu(m.status)}
                  {m.sum ? ` · ${m.sum}` : ""}
                </span>
              </button>
            ))}
        </div>
      ) : null}

      {openId ? (
        <div className="faction-league-detail">
          <div className="faction-league-detail-head">
            <strong>
              {detail
                ? `${detail.dayLabel} · ${detail.home.name} vs ${detail.away.name}`
                : "Матч"}
            </strong>
            <button type="button" className="btn" onClick={() => setOpenId(null)}>
              Закрыть
            </button>
          </div>
          {detailErr ? <p className="error">{detailErr}</p> : null}
          {!detail && !detailErr ? <p className="muted">Открываю разбор…</p> : null}
          {detail ? (
            <>
              <p className="muted">
                Карта {detail.mapLabel}
                {detail.sum
                  ? ` · сумма тикетов ${detail.sum.home}:${detail.sum.away}`
                  : " · тикеты ещё не внесены"}
              </p>
              <div className="admin-tabs clan-tabs xfer-subtabs" role="tablist">
                <button
                  type="button"
                  className={`admin-tab${detailTab === "balance" ? " active" : ""}`}
                  onClick={() => setDetailTab("balance")}
                >
                  Баланс
                </button>
                <button
                  type="button"
                  className={`admin-tab${detailTab === "analytics" ? " active" : ""}`}
                  onClick={() => setDetailTab("analytics")}
                >
                  Аналитика
                </button>
              </div>
              {detailTab === "balance" ? (
                <div className="faction-league-balance">
                  {[detail.balance.home, detail.balance.away].map((side) => (
                    <div key={side.faction} className="faction-league-balance-side">
                      <h4>
                        {side.faction} · {side.people} чел.
                        {side.hoursKnown
                          ? ` · ${side.hoursSum.toLocaleString("ru-RU")} ч`
                          : ""}
                      </h4>
                      {side.people ? (
                        <ul>
                          {side.squads.map((sq) => (
                            <li key={sq.name}>
                              {sq.name}: {sq.people} · {Math.round(sq.hours)} ч
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="muted">Состав ещё не занесён.</p>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="cw-analytics">
                  {detail.analytics.ticketSum ? (
                    <p className="cw-analytics-sum">
                      Сумма тикетов{" "}
                      <b>
                        {detail.analytics.ticketSum.home}:
                        {detail.analytics.ticketSum.away}
                      </b>
                    </p>
                  ) : null}
                  <ul className="cw-analytics-rounds">
                    {detail.analytics.rounds.map((r) => (
                      <li
                        key={r.key}
                        className={r.delta < 0 ? "is-bad" : r.delta > 0 ? "is-good" : ""}
                      >
                        <b>{r.key.toUpperCase()}</b> {r.tickets}
                        <span>{r.note}</span>
                      </li>
                    ))}
                  </ul>
                  <ul className="cw-analytics-bullets">
                    {detail.analytics.bullets.map((b, i) => (
                      <li key={i} className={`is-${b.tone}`}>
                        {b.text}
                      </li>
                    ))}
                  </ul>
                  {detail.analytics.better.length ? (
                    <section>
                      <h3>Лучше обычного</h3>
                      <ul>
                        {detail.analytics.better.map((s) => (
                          <li key={s.nick}>
                            <b>{s.nick}</b> {s.kills} кил (ср. {s.avgKills}) · Δ+
                            {s.delta} · KD {s.kd}
                          </li>
                        ))}
                      </ul>
                    </section>
                  ) : null}
                  {detail.analytics.worse.length ? (
                    <section>
                      <h3>Хуже обычного</h3>
                      <ul>
                        {detail.analytics.worse.map((s) => (
                          <li key={s.nick}>
                            <b>{s.nick}</b> {s.kills} кил (ср. {s.avgKills}) · Δ
                            {s.delta} · KD {s.kd}
                          </li>
                        ))}
                      </ul>
                    </section>
                  ) : null}
                </div>
              )}

              {canRecordMatch ? (
                <div className="faction-league-result">
                  <h4>Итог двух раундов</h4>
                  <p className="muted">
                    Тикеты хозяев : гостей. Победитель по сумме. Равная сумма матч не закрывает.
                  </p>
                  <div className="faction-league-tickets">
                    <label>
                      R1
                      <input value={r1h} onChange={(e) => setR1h(e.target.value)} />
                      :
                      <input value={r1a} onChange={(e) => setR1a(e.target.value)} />
                    </label>
                    <label>
                      R2
                      <input value={r2h} onChange={(e) => setR2h(e.target.value)} />
                      :
                      <input value={r2a} onChange={(e) => setR2a(e.target.value)} />
                    </label>
                  </div>
                  <label className="faction-league-roster">
                    Состав, по строке: ник; home или away; киллы; смерти; ресы; часы; отряд
                    <textarea
                      value={rosterText}
                      onChange={(e) => setRosterText(e.target.value)}
                      rows={4}
                    />
                  </label>
                  <button
                    type="button"
                    className="btn primary"
                    disabled={saving}
                    onClick={() => void saveResult()}
                  >
                    {saving ? "Записываю…" : "Записать итог"}
                  </button>
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
