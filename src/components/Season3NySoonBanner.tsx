"use client";

import { Mountains_of_Christmas } from "next/font/google";
import { BP_NY_SCHEDULE } from "@/lib/battlePassSchedule";

const nyFestiveFont = Mountains_of_Christmas({
  weight: ["400", "700"],
  subsets: ["latin"],
  display: "swap",
});

const SNOWFLAKES = Array.from({ length: 18 }, (_, i) => i);

/** Праздничный тизер Season 3 · Happy New Year (BP / паблик / моя команда). */
export function Season3NySoonBanner({
  className = "",
}: {
  className?: string;
}) {
  return (
    <section
      className={`bp-ny-soon ${nyFestiveFont.className}${className ? ` ${className}` : ""}`}
      aria-label="Анонс Season 3 Happy New Year"
    >
      <div className="bp-ny-soon-garland" aria-hidden>
        {Array.from({ length: 14 }, (_, i) => (
          <span
            key={i}
            className={`bp-ny-soon-bulb is-c${(i % 5) + 1}`}
            style={{ animationDelay: `${(i % 7) * 0.18}s` }}
          />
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
        </div>
      </div>
    </section>
  );
}
