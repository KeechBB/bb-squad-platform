"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  PlayerModModal,
  type RosterPerson,
} from "@/components/AdminPanelka";
import { ListPager, pageSlice } from "@/components/ListPager";
import {
  matchesPublicServerFilter,
  normalizePublicServerKey,
  PUBLIC_SERVER_FILTER_OPTS,
  publicServerTagClass,
  type PublicServerFilter,
} from "@/lib/publicServerFilter";
import "@/app/admin/panelka/panelka.css";

type AutomodEntry = {
  id: string;
  event: string;
  action: string;
  date: string;
  clock: string;
  key: string;
  steamId: string;
  name: string;
  reason: string;
  rule?: string;
  evidence?: string;
  duration?: string;
  ladderStep?: number | null;
  byNick?: string;
};

const PAGE_SIZE = 100;

const ACTION_LABEL: Record<string, string> = {
  kick: "Кик",
  ban: "Бан",
  warn: "Warn",
  tk_hit: "ТК-улика",
  cheat_alert: "Подозрение",
  error: "Ошибка",
};

function actionLabel(action: string): string {
  return ACTION_LABEL[action] || action || "действие";
}

/** YYYY-MM-DD по МСК */
function todayMskYmd(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Moscow",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function normalizeEntryDate(raw: string): string {
  const s = (raw || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = s.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  return s;
}

export function AdminAutomodLogPanel() {
  const today = useMemo(() => todayMskYmd(), []);
  const [entries, setEntries] = useState<AutomodEntry[]>([]);
  const [q, setQ] = useState("");
  const [qApplied, setQApplied] = useState("");
  const [action, setAction] = useState<string>("");
  const [server, setServer] = useState<PublicServerFilter>("");
  const [date, setDate] = useState<string>("");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [card, setCard] = useState<{
    serverKey: string;
    player: RosterPerson;
  } | null>(null);

  const load = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) {
      setLoading(true);
      setErr(null);
    }
    try {
      const res = await fetch("/api/admin/panelka?op=automod-log&limit=1000", {
        cache: "no-store",
      });
      const data = (await res.json()) as {
        ok?: boolean;
        entries?: AutomodEntry[];
        error?: string;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "не удалось загрузить лог автомода");
      }
      setEntries(data.entries || []);
    } catch (e) {
      if (!opts?.silent) {
        setErr(e instanceof Error ? e.message : "ошибка");
      }
    } finally {
      if (!opts?.silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load({ silent: true }), 15000);
    return () => window.clearInterval(timer);
  }, [load]);

  const filtered = useMemo(() => {
    const needle = qApplied.trim().toLowerCase();
    const day = date.trim();
    return entries.filter((row) => {
      if (action && row.action !== action) return false;
      if (!matchesPublicServerFilter(row.key, server)) return false;
      if (day && normalizeEntryDate(row.date) !== day) return false;
      if (!needle) return true;
      const blob = [
        row.name,
        row.reason,
        row.rule,
        row.evidence,
        row.key,
        row.steamId,
        actionLabel(row.action),
        row.byNick,
      ]
        .join(" ")
        .toLowerCase();
      return blob.includes(needle);
    });
  }, [entries, action, server, qApplied, date]);

  useEffect(() => {
    setPage(1);
  }, [action, server, qApplied, date]);

  const sliced = useMemo(
    () => pageSlice(filtered, page, PAGE_SIZE),
    [filtered, page]
  );

  useEffect(() => {
    if (page !== sliced.page) setPage(sliced.page);
  }, [page, sliced.page]);

  function applySearch(e: FormEvent) {
    e.preventDefault();
    setQApplied(q.trim());
  }

  function openCard(row: AutomodEntry) {
    if (!row.steamId) return;
    setCard({
      serverKey: normalizePublicServerKey(row.key) || "PB1",
      player: {
        id: 0,
        name: row.name || row.steamId,
        steamId: row.steamId,
        leader: false,
        role: "",
      },
    });
  }

  async function onCardAction(
    act: "team" | "kick" | "ban" | "unsquad" | "warn",
    payload: { reason?: string; duration?: string; message?: string }
  ): Promise<boolean> {
    if (!card) return false;
    setBusy(true);
    try {
      const res = await fetch("/api/admin/panelka", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          key: card.serverKey,
          action: act,
          steamId: card.player.steamId,
          targetName: card.player.name,
          reason: payload.reason || payload.message || "",
          duration: payload.duration || "",
        }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      const ok = Boolean(res.ok && data.ok);
      if (ok) window.setTimeout(() => void load({ silent: true }), 900);
      return ok;
    } catch {
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card journal-card">
      <form className="journal-toolbar" onSubmit={applySearch}>
        <label className="field" style={{ margin: 0, flex: 1, minWidth: 180 }}>
          <span>Поиск</span>
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Ник, Steam, причина, улика, правило…"
            autoComplete="off"
          />
        </label>
        <label className="field" style={{ margin: 0, minWidth: 150 }}>
          <span>Дата</span>
          <input
            type="date"
            value={date}
            max={today}
            onChange={(e) => setDate(e.target.value)}
            aria-label="Фильтр по дате"
          />
        </label>
        {date ? (
          <button
            type="button"
            className="btn"
            onClick={() => setDate("")}
            title="Сбросить дату"
          >
            Все даты
          </button>
        ) : null}
        <div className="attend-mode-toggle" role="group" aria-label="Сервер">
          {PUBLIC_SERVER_FILTER_OPTS.map(({ value, label, className }) => (
            <button
              key={value || "both"}
              type="button"
              className={`${className}${server === value ? " active" : ""}`.trim()}
              onClick={() => setServer(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="attend-mode-toggle" role="group" aria-label="Тип">
          {(
            [
              ["", "Все"],
              ["kick", "Кик"],
              ["ban", "Бан"],
              ["tk_hit", "ТК-улики"],
              ["cheat_alert", "Подозрения"],
              ["error", "Ошибки"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value || "all"}
              type="button"
              className={action === value ? "active" : ""}
              onClick={() => setAction(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <button type="submit" className="btn" disabled={loading}>
          {loading ? "…" : "Найти"}
        </button>
      </form>

      {err ? <p style={{ color: "#fca5a5" }}>{err}</p> : null}

      <div className="journal-window">
        <div className="journal-window-head">
          <span>
            Глаз бога · лог автомода{" "}
            {server || "PB1+PB2"}
          </span>
          <span className="muted">
            {filtered.length
              ? `${filtered.length} записей · стр. ${sliced.page}/${sliced.pageCount}`
              : "пусто"}
            {date ? ` · ${date}` : ""}
            {qApplied ? ` · «${qApplied}»` : ""}
          </span>
        </div>
        <div className="journal-chat" role="log" aria-live="polite">
          {!loading && filtered.length === 0 ? (
            <p className="journal-empty muted">
              Пока нет срабатываний автомода. Кики, баны, ТК-улики и доказательства
              появятся здесь.
            </p>
          ) : null}
          {sliced.rows.map((row) => (
            <article
              key={row.id}
              className={`journal-msg journal-msg-cat-admin`}
            >
              <header className="journal-msg-meta">
                <time>
                  {[row.date, row.clock].filter(Boolean).join(" ") || "—"}
                </time>
                <span className="journal-msg-badge">
                  {actionLabel(row.action)}
                </span>
                {row.key ? (
                  <span className={publicServerTagClass(row.key)}>
                    {normalizePublicServerKey(row.key)}
                  </span>
                ) : null}
                {row.rule ? (
                  <span className="journal-msg-tag">{row.rule}</span>
                ) : null}
                {row.duration ? (
                  <span className="journal-msg-tag">срок {row.duration}</span>
                ) : null}
                {typeof row.ladderStep === "number" ? (
                  <span className="journal-msg-tag">
                    ступень {row.ladderStep}
                  </span>
                ) : null}
              </header>
              <p className="journal-msg-body">
                <b>{row.byNick || "Глаз бога"}</b>
                {" → "}
                {row.steamId ? (
                  <button
                    type="button"
                    className="mod-log-nick"
                    onClick={() => openCard(row)}
                    title="Открыть карточку игрока"
                  >
                    {row.name || row.steamId}
                  </button>
                ) : (
                  <b>{row.name || "—"}</b>
                )}
                {row.reason ? (
                  <>
                    {": "}
                    <span>{row.reason}</span>
                  </>
                ) : null}
              </p>
              {row.evidence ? (
                <p
                  className="journal-msg-body muted"
                  style={{ marginTop: 4, whiteSpace: "pre-line" }}
                >
                  {row.action === "tk_hit"
                    ? row.evidence
                    : `Улика: ${row.evidence}`}
                </p>
              ) : null}
            </article>
          ))}
        </div>
        <ListPager
          page={sliced.page}
          pageCount={sliced.pageCount}
          total={sliced.total}
          pageSize={PAGE_SIZE}
          onChange={setPage}
          label="Страницы лога автомода"
        />
      </div>

      {card ? (
        <PlayerModModal
          serverKey={card.serverKey}
          player={card.player}
          busy={busy}
          onClose={() => setCard(null)}
          onOpenPlayer={(next) =>
            setCard((prev) => (prev ? { ...prev, player: next } : prev))
          }
          onAction={onCardAction}
        />
      ) : null}
    </section>
  );
}
