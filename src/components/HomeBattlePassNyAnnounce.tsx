import Link from "next/link";
import { BP_NY_SCHEDULE } from "@/lib/battlePassSchedule";

type Props = {
  /** Заполнить родительский box на хабе (без max-width). */
  fill?: boolean;
};

/** Компактный новогодний анонс Season 3 — на зимнем баннере. */
export function HomeBattlePassNyAnnounce({ fill = false }: Props) {
  return (
    <Link
      href="/battle-pass"
      className={`home-bp-ny${fill ? " is-fill" : ""}`}
      aria-label={`${BP_NY_SCHEDULE.title} — открыть Battle Pass`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        className="home-bp-ny-bg"
        src="/bp-ny/home-announce-frost.png"
        alt=""
        width={823}
        height={225}
      />
      <span className="home-bp-ny-veil" aria-hidden="true" />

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
