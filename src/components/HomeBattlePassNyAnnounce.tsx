import Link from "next/link";
import { BP_NY_SCHEDULE } from "@/lib/battlePassSchedule";

const BULBS = Array.from({ length: 14 }, (_, i) => i);
const FLAKES = Array.from({ length: 16 }, (_, i) => i);

/** Праздничный анонс Season 3 на главной. */
export function HomeBattlePassNyAnnounce() {
  return (
    <Link
      href="/battle-pass"
      className="home-bp-ny"
      aria-label={`${BP_NY_SCHEDULE.title} — открыть Battle Pass`}
    >
      <div className="home-bp-ny-garland" aria-hidden="true">
        {BULBS.map((i) => (
          <span
            key={i}
            className={`home-bp-ny-bulb is-c${(i % 5) + 1}`}
            style={{ animationDelay: `${(i % 8) * 0.14}s` }}
          />
        ))}
      </div>

      <div className="home-bp-ny-snow" aria-hidden="true">
        {FLAKES.map((i) => (
          <span
            key={i}
            className="home-bp-ny-flake"
            style={{
              left: `${4 + ((i * 17) % 92)}%`,
              animationDelay: `${(i % 9) * 0.35}s`,
              animationDuration: `${3.6 + (i % 5) * 0.55}s`,
              fontSize: `${0.45 + (i % 3) * 0.14}rem`,
            }}
          >
            ❅
          </span>
        ))}
      </div>

      <div className="home-bp-ny-art" aria-hidden="true">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          className="home-bp-ny-img"
          src={BP_NY_SCHEDULE.previewArt}
          alt=""
          width={280}
          height={160}
        />
        <span className="home-bp-ny-art-veil" />
      </div>

      <div className="home-bp-ny-body">
        <p className="home-bp-ny-eyebrow">Новый год · Фруктовый сад</p>
        <h2 className="home-bp-ny-title">Battle Pass Season 3</h2>
        <p className="home-bp-ny-meta">
          Ночная смена в саду. Старт{" "}
          <strong>
            {BP_NY_SCHEDULE.startLabel} {BP_NY_SCHEDULE.startTimeLabel}
          </strong>{" "}
          — до {BP_NY_SCHEDULE.endLabel}. PB1 · PB2 · TR1–TR5.
        </p>
        <p className="home-bp-ny-cta">Открыть Battle Pass →</p>
      </div>
    </Link>
  );
}
