"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  clanVipServersScopeShort,
  clanVipServersScopeUiLabel,
} from "@/lib/clanVipScope";

type ClanVipRow = {
  id: string;
  tag: string;
  name: string;
  logoUrl: string | null;
  members: number;
  vipGrantsEnabled: boolean;
  seededDefault: boolean;
};

export function AdminClanVipPanel() {
  const [clans, setClans] = useState<ClanVipRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [onlyOn, setOnlyOn] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setErr("");
    try {
      const res = await fetch("/api/admin/clan-vip", { cache: "no-store" });
      const raw = await res.text();
      let json: {
        ok?: boolean;
        error?: string;
        clans?: ClanVipRow[];
      } = {};
      try {
        json = raw ? (JSON.parse(raw) as typeof json) : {};
      } catch {
        setErr(
          res.ok
            ? "Плохой ответ сервера"
            : `Ошибка ${res.status}: API кланов VIP недоступен`,
        );
        setClans([]);
        return;
      }
      if (!res.ok || !json.ok) {
        setErr(json.error || `Не удалось загрузить кланы (${res.status})`);
        setClans([]);
        return;
      }
      setClans(json.clans || []);
    } catch {
      setErr("Сеть недоступна");
      setClans([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return clans.filter((c) => {
      if (onlyOn && !c.vipGrantsEnabled) return false;
      if (!needle) return true;
      return (
        c.tag.toLowerCase().includes(needle) ||
        c.name.toLowerCase().includes(needle)
      );
    });
  }, [clans, q, onlyOn]);

  const enabledCount = clans.filter((c) => c.vipGrantsEnabled).length;

  async function toggle(clan: ClanVipRow) {
    const next = !clan.vipGrantsEnabled;
    const label = `[${clan.tag}] ${clan.name}`;
    if (
      !window.confirm(
        next
          ? `Включить VIP-доступ для ${label}?\n\nСервера VIP: ${clanVipServersScopeUiLabel(clan.tag)}.\nГлава и зам смогут выдавать QueuePriority членам клана с сайта.`
          : `Выключить VIP-доступ для ${label}?\n\nКнопка выдачи VIP на странице клана пропадёт. Уже выданные VIP не снимаются.`,
      )
    ) {
      return;
    }
    setBusyId(clan.id);
    setErr("");
    try {
      const res = await fetch("/api/admin/clan-vip", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clanId: clan.id, enabled: next }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        clan?: { id: string; vipGrantsEnabled: boolean };
      };
      if (!res.ok || !json.ok) {
        setErr(json.error || "Не удалось сохранить");
        return;
      }
      setClans((prev) =>
        prev
          .map((c) =>
            c.id === clan.id
              ? { ...c, vipGrantsEnabled: Boolean(json.clan?.vipGrantsEnabled) }
              : c,
          )
          .sort((a, b) => {
            if (a.vipGrantsEnabled !== b.vipGrantsEnabled) {
              return a.vipGrantsEnabled ? -1 : 1;
            }
            return a.tag.localeCompare(b.tag, "ru");
          }),
      );
    } catch {
      setErr("Сеть недоступна");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="admin-panel card">
      <header className="admin-panel-head">
        <div>
          <h2>Вип для кланов</h2>
          <p className="muted">
            Кому разрешено выдавать VIP (QueuePriority) с страницы клана. Сейчас
            с доступом: <strong>{enabledCount}</strong> из {clans.length}.
            {" "}
            BB и HIVE — <strong>на все сервера</strong>, остальные кланы —{" "}
            <strong>только PB1</strong>.
          </p>
        </div>
        <button
          type="button"
          className="btn"
          onClick={() => void load()}
          disabled={loading}
        >
          Обновить
        </button>
      </header>

      <div className="admin-export-row" style={{ gap: 12, flexWrap: "wrap" }}>
        <input
          className="input"
          placeholder="Поиск: тег или название"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          style={{ maxWidth: 280 }}
        />
        <label className="muted" style={{ display: "inline-flex", gap: 8 }}>
          <input
            type="checkbox"
            checked={onlyOn}
            onChange={(e) => setOnlyOn(e.target.checked)}
          />
          Только с доступом
        </label>
      </div>

      {err ? <p className="form-error">{err}</p> : null}
      {loading ? <p className="muted">Загрузка…</p> : null}

      {!loading && filtered.length === 0 ? (
        <p className="muted">Нет кланов по фильтру.</p>
      ) : null}

      {!loading && filtered.length ? (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Тег</th>
                <th>Клан</th>
                <th className="ctr">Состав</th>
                <th>Доступ VIP</th>
                <th>Сервера</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((c) => (
                <tr key={c.id}>
                  <td>
                    <strong>[{c.tag}]</strong>
                  </td>
                  <td>
                    <span style={{ display: "inline-flex", gap: 10, alignItems: "center" }}>
                      {c.logoUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={c.logoUrl}
                          alt=""
                          width={28}
                          height={28}
                          style={{ borderRadius: 6, objectFit: "cover" }}
                        />
                      ) : null}
                      {c.name}
                    </span>
                  </td>
                  <td className="ctr">{c.members}</td>
                  <td>
                    {c.vipGrantsEnabled ? (
                      <span className="is-plus" title="Глава/зам может выдавать VIP">
                        ✓ с доступом
                      </span>
                    ) : (
                      <span className="muted">выкл</span>
                    )}
                    {c.seededDefault && c.vipGrantsEnabled ? (
                      <span className="muted"> · канон</span>
                    ) : null}
                  </td>
                  <td title={clanVipServersScopeUiLabel(c.tag)}>
                    <strong>{clanVipServersScopeShort(c.tag)}</strong>
                    <span className="muted" style={{ display: "block", fontSize: "0.78rem" }}>
                      {clanVipServersScopeUiLabel(c.tag)}
                    </span>
                  </td>
                  <td>
                    <button
                      type="button"
                      className={c.vipGrantsEnabled ? "btn" : "btn primary"}
                      disabled={busyId === c.id}
                      onClick={() => void toggle(c)}
                    >
                      {busyId === c.id
                        ? "…"
                        : c.vipGrantsEnabled
                          ? "Выключить"
                          : "Включить"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
