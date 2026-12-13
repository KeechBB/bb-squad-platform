"use client";

import { BP_NY_SCHEDULE } from "@/lib/battlePassSchedule";

const SNOWFLAKES = Array.from({ length: 22 }, (_, i) => i);
const ORNAMENTS = ["🎁", "⭐", "🔔", "❄️", "🍬", "✨"];

/** Праздничный тизер Season 3 · Happy New Year (BP / паблик / моя команда). */
export function Season3NySoonBanner({
  className = "",
}: {
  className?: string;
}) {
  return (
    <section
      className={`bp-ny-soon${className ? ` ${className}` : ""}`}
      aria-label="Анонс Season 3 Happy New Year"
    >
      <div className="bp-ny-soon-garland" aria-hidden>
        {Array.from({ length: 18 }, (_, i) => (
          <span
            key={i}
            className={`bp-ny-soon-bulb is-c${(i % 5) + 1}`}
            style={{ animationDelay: `${(i % 7) * 0.18}s` }}
          />
        ))}
      </div>

      <div className="bp-ny-soon-ornaments" aria-hidden>
        {ORNAMENTS.map((glyph, i) => (
          <span
            key={`${glyph}-${i}`}
            className={`bp-ny-soon-ornament is-o${i + 1}`}
            style={{ animationDelay: `${i * 0.4}s` }}
          >
            {glyph}
          </span>
        ))}
      </div>

      <div className="bp-ny-soon-inner">
        <div className="bp-ny-soon-tree" aria-hidden>
          <div className="bp-ny-soon-snow" aria-hidden>
            {SNOWFLAKES.map((i) => (
              <span
                key={i}
                className="bp-ny-soon-flake"
                style={{
                  left: `${4 + ((i * 17) % 92)}%`,
                  animationDelay: `${(i % 9) * 0.35}s`,
                  animationDuration: `${3.2 + (i % 5) * 0.55}s`,
                  fontSize: `${0.55 + (i % 4) * 0.18}rem`,
                }}
              >
                ❅
              </span>
            ))}
          </div>
          <span className="bp-ny-soon-star">✦</span>
          <span className="bp-ny-soon-tree-body">🎄</span>
        </div>

        <div className="bp-ny-soon-copy">
          <p className="bp-ny-soon-kicker">Скоро на площадке</p>
          <h2 className="bp-ny-soon-title">Season 3 · Happy New Year скоро!</h2>
          <p className="bp-ny-soon-sub">
            Новый год · Фруктовый Сад · {BP_NY_SCHEDULE.startLabel} —{" "}
            {BP_NY_SCHEDULE.endLabel}
          </p>
          <p className="bp-ny-soon-start">
            Battle Pass стартует с {BP_NY_SCHEDULE.startTimeLabel}{" "}
            {BP_NY_SCHEDULE.startShort}
          </p>
        </div>
      </div>

      <div className="bp-ny-soon-garland bp-ny-soon-garland-bottom" aria-hidden>
        {Array.from({ length: 16 }, (_, i) => (
          <span
            key={`b-${i}`}
            className={`bp-ny-soon-bulb is-c${((i + 2) % 5) + 1}`}
            style={{ animationDelay: `${(i % 7) * 0.18}s` }}
          />
        ))}
      </div>
    </section>
  );
}
