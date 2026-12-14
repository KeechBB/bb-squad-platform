import Link from "next/link";
import { BP_NY_SCHEDULE } from "@/lib/battlePassSchedule";

/** Компактный новогодний анонс Season 3 на главной. */
export function HomeBattlePassNyAnnounce() {
  return (
    <Link
      href="/battle-pass"
      className="home-bp-ny"
      aria-label={`${BP_NY_SCHEDULE.title} — открыть Battle Pass`}
    >
      <div className="home-bp-ny-art" aria-hidden="true">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          className="home-bp-ny-img"
          src={BP_NY_SCHEDULE.previewArt}
          alt=""
          width={160}
          height={96}
        />
      </div>

      <div className="home-bp-ny-body">
        <p className="home-bp-ny-eyebrow">Новый год · Фруктовый сад</p>
        <h2 className="home-bp-ny-title">Battle Pass Season 3</h2>
        <p className="home-bp-ny-meta">
          Ночная смена в саду. Старт{" "}
          <strong>
            {BP_NY_SCHEDULE.startLabel} {BP_NY_SCHEDULE.startTimeLabel}
          </strong>
        </p>
        <p className="home-bp-ny-cta">Открыть Battle Pass →</p>
      </div>
    </Link>
  );
}
