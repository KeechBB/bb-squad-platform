"use client";

import Link from "next/link";
import { useState } from "react";
import { SECRET_FACTION_CLASSIFIED } from "@/lib/secretFaction";

/** Заглушка для всех, кроме Keech: модалка «Информация засекречена». */
export function SecretFactionClassifiedStub() {
  const [open, setOpen] = useState(true);

  return (
    <main className="faction-mgmt-denied-page">
      {open ? (
        <div
          className="profile-match-modal"
          role="presentation"
          onClick={() => setOpen(false)}
        >
          <div className="profile-match-modal-backdrop" />
          <div
            className="profile-match-modal-panel faction-mgmt-denied-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="secret-faction-classified-title"
            onClick={(e) => e.stopPropagation()}
          >
            <header className="profile-match-modal-head">
              <div>
                <h3 id="secret-faction-classified-title">{SECRET_FACTION_CLASSIFIED}</h3>
                <p className="profile-match-modal-sub muted">
                  Доступ к этой фракции закрыт. У тебя нет допуска.
                </p>
              </div>
              <button
                type="button"
                className="profile-match-modal-close"
                onClick={() => setOpen(false)}
              >
                ×
              </button>
            </header>
            <div className="profile-match-modal-body">
              <div className="clan-invite-row" style={{ marginTop: 4 }}>
                <Link href="/" className="btn primary">
                  На главную
                </Link>
                <button type="button" className="btn" onClick={() => setOpen(false)}>
                  Закрыть
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="clan-invite-row" style={{ margin: "24px auto", maxWidth: 360 }}>
          <p className="muted" style={{ marginBottom: 12 }}>
            {SECRET_FACTION_CLASSIFIED}
          </p>
          <Link href="/" className="btn primary">
            На главную
          </Link>
          <button type="button" className="btn" onClick={() => setOpen(true)}>
            Показать снова
          </button>
        </div>
      )}
    </main>
  );
}
