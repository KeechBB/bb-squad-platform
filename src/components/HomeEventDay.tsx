"use client";

import { useState } from "react";
import Link from "next/link";
import type { EventDayProgress, EventDaySlot } from "@/lib/eventDay";
import { profilePatchUrl } from "@/lib/profilePatches";

const EVENT_DAY_WINDOW_LABEL = "00:00–23:59";

type Props = {
  progress: EventDayProgress;
  loggedIn: boolean;
};

const SNOW = Array.from({ length: 12 }, (_, i) => i);

function pct(now: number, goal: number) {
  if (goal <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((now / goal) * 100)));
}

function SlotCard({ slot }: { slot: EventDaySlot }) {
  const src = profilePatchUrl(slot.patchId);
  const quest =
    slot.kind === "kills"
      ? `${slot.goal} киллов`
      : `${slot.goal} ресов (из нока)`;
  const label =
    slot.kind === "kills" ? "Прогресс киллов" : "Прогресс ресов";

  return (
    <article
      className="home-event-day-card"
      data-reward={slot.patchId}
      data-kind={slot.kind}
    >
      <div className="home-event-day-art" aria-hidden="true">
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            className="home-event-day-gun home-event-day-gun--flip"
            src={src}
            alt=""
            width={320}
            height={90}
          />
        ) : null}
      </div>
      <div className="home-event-day-copy">
        <h3>{slot.title}</h3>
        <p>
          <strong>{quest}</strong> · {EVENT_DAY_WINDOW_LABEL}
        </p>
        <div className="home-event-day-bar" aria-label={label}>
          <span style={{ width: `${pct(slot.current, slot.goal)}%` }} />
          <em>
            {Math.min(slot.current, slot.goal)} / {slot.goal}
            {slot.unlocked || slot.done ? " · получено" : ""}
          </em>
        </div>
      </div>
    </article>
  );
}

export function HomeEventDay({ progress, loggedIn }: Props) {
  const [open, setOpen] = useState(false);
  if (!progress.live) return null;

  return (
    <section
      className={`home-event-day is-ny${open ? " is-open" : " is-collapsed"}`}
      aria-label="Ивент дня"
    >
      <div className="home-event-day-garland" aria-hidden="true">
        {Array.from({ length: 11 }, (_, i) => (
          <span
            key={i}
            className={`home-event-day-bulb is-c${(i % 5) + 1}`}
            style={{ animationDelay: `${(i % 7) * 0.16}s` }}
          />
        ))}
      </div>

      <div className="home-event-day-snow" aria-hidden="true">
        {SNOW.map((i) => (
          <span
            key={i}
            className="home-event-day-flake"
            style={{
              left: `${6 + ((i * 19) % 88)}%`,
              animationDelay: `${(i % 8) * 0.4}s`,
              animationDuration: `${3.4 + (i % 4) * 0.6}s`,
              fontSize: `${0.5 + (i % 3) * 0.16}rem`,
            }}
          >
            ❅
          </span>
        ))}
      </div>

      <button
        type="button"
        className="home-event-day-toggle"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="home-event-day-head">
          <span className="home-event-day-eyebrow">
            Ивент дня · Зимний сад · New Year
          </span>
          <span className="home-event-day-title">Ежедневные нашивки</span>
          <span className="home-event-day-until">
            Действует <strong>{progress.untilLabel}</strong>
          </span>
        </span>
        <span className="home-event-day-toggle-hint">
          {open ? "Свернуть" : "Раскрыть"}
        </span>
      </button>

      {open ? (
        <div className="home-event-day-body">
          {!loggedIn ? (
            <p className="home-event-day-stub">
              Зарегистрируйтесь на сайте для участия в ивенте.{" "}
              <Link href="/register">Регистрация →</Link>
            </p>
          ) : (
            <div className="home-event-day-grid">
              {progress.slots.map((slot) => (
                <SlotCard key={`${slot.kind}-${slot.patchId}`} slot={slot} />
              ))}
            </div>
          )}

          {loggedIn ? (
            <p className="home-event-day-foot">
              Награда остаётся в кастомизации навсегда. Пара нашивок меняется
              каждый день. <Link href="/profile">Открыть профиль →</Link>
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
