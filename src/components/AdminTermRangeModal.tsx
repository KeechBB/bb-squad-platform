"use client";

import { useMemo, useState } from "react";
import type { VipServersScope } from "@/lib/panelkaVipBan";

export type TermRange = {
  startsAt: string; // datetime-local value
  endsAt: string;
  forever: boolean;
};

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

export function toLocalInput(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function addDays(base: Date, days: number): Date {
  const d = new Date(base.getTime());
  d.setDate(d.getDate() + days);
  return d;
}

type Props = {
  title: string;
  confirmLabel: string;
  steamId: string;
  nick: string;
  reasonLabel?: string;
  reasonRequired?: boolean;
  busy?: boolean;
  /** Under toolbar buttons instead of viewport center */
  placement?: "center" | "top";
  /** VIP: choose PB1 / PB2 / both for live reload */
  showServersScope?: boolean;
  defaultServersScope?: VipServersScope;
  onClose: () => void;
  onConfirm: (payload: {
    steamId: string;
    nick: string;
    reason: string;
    startsAt: string;
    endsAt: string;
    forever: boolean;
    serversScope: VipServersScope;
  }) => void;
};

export function AdminTermRangeModal({
  title,
  confirmLabel,
  steamId: initialSteam,
  nick: initialNick,
  reasonLabel = "Комментарий",
  reasonRequired = false,
  busy = false,
  placement = "top",
  showServersScope = false,
  defaultServersScope = "pb1",
  onClose,
  onConfirm,
}: Props) {
  const now = useMemo(() => new Date(), []);
  const [steamId, setSteamId] = useState(initialSteam);
  const [nick, setNick] = useState(initialNick);
  const [reason, setReason] = useState("");
  const [forever, setForever] = useState(false);
  const [startsAt, setStartsAt] = useState(toLocalInput(now));
  const [endsAt, setEndsAt] = useState(toLocalInput(addDays(now, 7)));
  const [serversScope, setServersScope] = useState<VipServersScope>(defaultServersScope);

  function applyPreset(days: number | "forever") {
    if (days === "forever") {
      setForever(true);
      return;
    }
    setForever(false);
    const start = startsAt ? new Date(startsAt) : new Date();
    if (Number.isNaN(start.getTime())) return;
    setEndsAt(toLocalInput(addDays(start, days)));
  }

  const body = (
    <>
      <header>
        <div>
          <h3>{title}</h3>
          <p className="panelka-mod-meta">Срок: календарь или пресет</p>
        </div>
        <button type="button" onClick={onClose}>
          Закрыть
        </button>
      </header>

      <div className="admin-term-body">
        <label className="field">
          <span>Steam ID</span>
          <input
            value={steamId}
            onChange={(e) => setSteamId(e.target.value.trim())}
            placeholder="7656…"
            autoComplete="off"
          />
        </label>
        <label className="field">
          <span>Ник (необязательно)</span>
          <input
            value={nick}
            onChange={(e) => setNick(e.target.value)}
            placeholder="как в игре"
            autoComplete="off"
          />
        </label>
        <label className="field">
          <span>{reasonLabel}</span>
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={reasonRequired ? "обязательно" : "необязательно"}
            autoComplete="off"
          />
        </label>

        {showServersScope ? (
          <div className="admin-term-scope" role="group" aria-label="Серверы VIP">
            <span className="admin-term-scope-label">Куда выдать VIP</span>
            <div className="admin-term-scope-checks">
              {(
                [
                  { id: "pb1", label: "PB1" },
                  { id: "pb2", label: "PB2" },
                  { id: "both", label: "Оба" },
                ] as const
              ).map((opt) => (
                <label
                  key={opt.id}
                  className={`admin-term-scope-check${serversScope === opt.id ? " is-on" : ""}`}
                >
                  <input
                    type="checkbox"
                    checked={serversScope === opt.id}
                    disabled={busy}
                    onChange={() => setServersScope(opt.id)}
                  />
                  <span>{opt.label}</span>
                </label>
              ))}
            </div>
            <p className="muted admin-term-scope-hint">
              VIP пишется в Admins.PB1 / Admins.PB2 отдельно. По умолчанию — только PB1.
            </p>
          </div>
        ) : null}

        <div className="admin-term-presets" role="group" aria-label="Пресеты срока">
          <button type="button" disabled={busy} onClick={() => applyPreset(1)}>
            День
          </button>
          <button type="button" disabled={busy} onClick={() => applyPreset(7)}>
            Неделя
          </button>
          <button type="button" disabled={busy} onClick={() => applyPreset(30)}>
            Месяц
          </button>
          <button type="button" disabled={busy} onClick={() => applyPreset(90)}>
            3 месяца
          </button>
          <button type="button" disabled={busy} onClick={() => applyPreset(365)}>
            Год
          </button>
          <button
            type="button"
            className={forever ? "is-on" : ""}
            disabled={busy}
            onClick={() => applyPreset("forever")}
          >
            Навсегда
          </button>
        </div>

        <div className="admin-term-dates">
          <label className="field">
            <span>От</span>
            <input
              type="datetime-local"
              value={startsAt}
              disabled={busy}
              onChange={(e) => setStartsAt(e.target.value)}
            />
          </label>
          <label className="field">
            <span>До</span>
            <input
              type="datetime-local"
              value={endsAt}
              disabled={busy || forever}
              onChange={(e) => {
                setForever(false);
                setEndsAt(e.target.value);
              }}
            />
          </label>
        </div>
        {forever ? <p className="muted">Срок: бессрочно</p> : null}
      </div>

      <div className="panelka-mod-form-actions">
        <button
          type="button"
          className="btn primary"
          disabled={
            busy ||
            !/^7656\d{13}$/.test(steamId) ||
            (reasonRequired && reason.trim().length < 2) ||
            (!forever && !endsAt)
          }
          onClick={() =>
            onConfirm({
              steamId,
              nick: nick.trim(),
              reason: reason.trim(),
              startsAt,
              endsAt,
              forever,
              serversScope,
            })
          }
        >
          {busy ? "…" : confirmLabel}
        </button>
        <button type="button" className="btn" disabled={busy} onClick={onClose}>
          Отмена
        </button>
      </div>
    </>
  );

  if (placement === "top") {
    return (
      <div
        className="panelka-modal admin-term-modal admin-term-inline"
        role="dialog"
        aria-modal="true"
      >
        {body}
      </div>
    );
  }

  return (
    <div className="panelka-modal-bg admin-term-backdrop" onClick={onClose} role="presentation">
      <div
        className="panelka-modal admin-term-modal"
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
      >
        {body}
      </div>
    </div>
  );
}
