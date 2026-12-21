"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  PlayerModModal,
  type RosterPerson,
} from "@/components/AdminPanelka";
import {
  matchesPublicServerFilter,
  normalizePublicServerKey,
  PUBLIC_SERVER_FILTER_OPTS,
  publicServerTagClass,
  type PublicServerFilter,
} from "@/lib/publicServerFilter";
import "@/app/admin/panelka/panelka.css";

type ReportEntry = {
  id: string;
  kind: string;
  date: string;
  clock: string;
  key: string;
  steamId: string;
  name: string;
  reason: string;
  byNick: string;
  bySteamId?: string;
};

export function AdminReportsPanel() {
  const [entries, setEntries] = useState<ReportEntry[]>([]);
  const [q, setQ] = useState("");
  const [qApplied, setQApplied] = useState("");
  const [server, setServer] = useState<PublicServerFilter>("");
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
      const res = await fetch("/api/admin/panelka?op=staff-log&limit=800", {
        cache: "no-store",
      });
      const data = (await res.json()) as {
        ok?: boolean;
        entries?: ReportEntry[];
        error?: string;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "не удалось загрузить жалобы");
      }
      setEntries((data.entries || []).filter((row) => row.kind === "report"));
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
    return entries.filter((row) => {
      if (!matchesPublicServerFilter(row.key, server)) return false;
      if (!needle) return true;
      const blob = [row.name, row.byNick, row.reason, row.key, row.steamId, row.bySteamId]
        .join(" ")
        .toLowerCase();
      return blob.includes(needle);
    });
  }, [entries, qApplied, server]);

  function applySearch(e: FormEvent) {
    e.preventDefault();
    setQApplied(q.trim());
  }

  function openCard(serverKey: string, steamId: string, nick: string) {
    if (!steamId || !serverKey) return;
    setCard({
      serverKey: normalizePublicServerKey(serverKey) || serverKey,
      player: {
        id: 0,
        name: nick || steamId,
        steamId,
        leader: false,
        role: "",
      },
    });
  }

  async function onCardAction(
    action: "team" | "kick" | "ban" | "unsquad" | "warn",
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
          action,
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
            placeholder="Кто написал, на кого, причина, сервер…"
            autoComplete="off"
          />
        </label>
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
        <button type="submit" className="btn" disabled={loading}>
          {loading ? "…" : "Найти"}
        </button>
      </form>

      {err ? <p style={{ color: "#fca5a5" }}>{err}</p> : null}

      <div className="journal-window">
        <div className="journal-window-head">
          <span>Жалобы с серверов (!r) · {server || "PB1+PB2"}</span>
          <span className="muted">
            {filtered.length ? `${filtered.length} записей` : "пусто"}
            {qApplied ? ` · «${qApplied}»` : ""}
          </span>
        </div>
        <div className="journal-chat" role="log" aria-live="polite">
          {!loading && filtered.length === 0 ? (
            <p className="journal-empty muted">
              Пока нет жалоб. Игроки пишут в чат:{" "}
              <code>!r ник причина</code> — сюда попадёт кто, когда и на кого.
            </p>
          ) : null}
          {filtered.map((row) => {
            const when = [row.date, row.clock].filter(Boolean).join(" ") || "—";
            const reporterSid = (row.bySteamId || "").trim();
            const targetSid = (row.steamId || "").trim();
            return (
              <article
                key={row.id}
                className="journal-msg journal-msg-cat-admin"
              >
                <header className="journal-msg-meta">
                  <time>{when}</time>
                  <span className="journal-msg-badge">Жалоба</span>
                  {row.key ? (
                    <span className={publicServerTagClass(row.key)}>
                      {normalizePublicServerKey(row.key)}
                    </span>
                  ) : null}
                </header>
                <p className="journal-msg-body">
                  {reporterSid && row.key ? (
                    <button
                      type="button"
                      className="mod-log-nick"
                      onClick={() =>
                        openCard(row.key, reporterSid, row.byNick || reporterSid)
                      }
                      title="Карточка того, кто написал"
                    >
                      {row.byNick || reporterSid}
                    </button>
                  ) : (
                    <b>{row.byNick || "игрок"}</b>
                  )}
                  {" → "}
                  {targetSid && row.key ? (
                    <button
                      type="button"
                      className="mod-log-nick"
                      onClick={() =>
                        openCard(row.key, targetSid, row.name || targetSid)
                      }
                      title="Карточка на кого жалоба"
                    >
                      {row.name || targetSid}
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
              </article>
            );
          })}
        </div>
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
