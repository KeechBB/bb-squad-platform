"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { HomeFruitGardenOnline } from "@/components/HomeFruitGardenOnline";
import type { HomeCwCard } from "@/components/HomeCwAnnounce";
import type { HomeLeagueCard } from "@/lib/factionLeagueNames";
import type { EventDayProgress } from "@/lib/eventDay";
import type { FruitGardenStatus } from "@/lib/fruitGardenStatus";
import "@/app/home-portal.css";
import { HomePortalScene } from "@/components/HomePortalScene";
import {
  HOME_SEASON_LABEL,
  homeSeasonForDate,
  isHomeSeason,
  type HomeSeason,
} from "@/lib/homeSeason";

type FruitKey = "PB1" | "PB2";

type Props = {
  season: HomeSeason;
  showCw: boolean;
  cwCards: HomeCwCard[];
  leagueCard: HomeLeagueCard[];
  eventDay: EventDayProgress;
  clanHref: string;
  factionHref: string;
  fruit?: Partial<Record<FruitKey, FruitGardenStatus>>;
};

const SEASONS: HomeSeason[] = ["winter", "spring", "summer", "autumn"];

const ARENA = [
  { href: "/tournaments", title: "Турниры" },
  { href: "/cw", title: "Клановые войны" },
  { href: "/tm", title: "Тренировка" },
  { href: "/public", title: "Рейтинг" },
] as const;

export function HomePortal({
  season,
  showCw,
  cwCards,
  leagueCard,
  eventDay,
  clanHref,
  factionHref,
  fruit,
}: Props) {
  const liveSeason = useMemo(() => homeSeasonForDate(), []);
  const [preview, setPreview] = useState<HomeSeason>(season || liveSeason);
  const nextCw = cwCards[0] || null;
  const nextLeague = leagueCard[0] || null;

  return (
    <div className={`hp-portal is-${preview}`} data-season={preview}>
      <HomePortalScene season={preview} />

      <div className="hp-shell">
        <header className="hp-hero">
          <img src="/blackberry.png" alt="" width={56} height={56} />
          <h1>BLACKBERRY</h1>
        </header>

        <aside className="hp-ad hp-ad-wide" aria-label="Рекламный слот">
          <span>РЕКЛАМА</span>
        </aside>

        <section className="hp-grid">
          <article className="hp-card hp-live">
            <h2>Сервер</h2>
            <HomeFruitGardenOnline initial={fruit} />
          </article>

          <article className="hp-card hp-now">
            <h2>Сегодня</h2>
            <div className="hp-now-list">
              <Link href="/cw" className="hp-now-item">
                <b>Клановые войны</b>
                <span>
                  {nextCw
                    ? `${nextCw.dateLabel} · ${nextCw.timeMsk} · vs ${nextCw.opp}`
                    : showCw
                      ? "Слот не назначен"
                      : "Календарь"}
                </span>
              </Link>

              <Link href={nextLeague ? "/factions/me" : "/tournaments"} className="hp-now-item">
                <b>{nextLeague ? "Лига фракций" : "Турниры"}</b>
                <span>
                  {nextLeague
                    ? `${nextLeague.homeName} vs ${nextLeague.awayName}`
                    : "Лига и команды"}
                </span>
              </Link>

              <Link href="/tm" className="hp-now-item">
                <b>Тренировка</b>
                <span>Сборы клана</span>
              </Link>
            </div>
          </article>

          <article className="hp-card hp-event">
            <h2>Ивент дня</h2>
            <ul>
              {eventDay.slots.map((slot) => (
                <li key={slot.patchId}>
                  <b>{slot.title}</b>
                  <span>
                    {slot.current} / {slot.goal}
                  </span>
                </li>
              ))}
            </ul>
          </article>
        </section>

        <section className="hp-arena-grid">
          {ARENA.map((item) => (
            <Link key={item.href} href={item.href} className="hp-door">
              {item.title}
            </Link>
          ))}
        </section>

        <section className="hp-split">
          <article className="hp-card">
            <h2>Моё</h2>
            <div className="hp-mine-grid">
              <Link href={clanHref}>Мой клан</Link>
              <Link href="/tournaments?tab=teams&sub=my-team">Моя команда</Link>
              <Link href={factionHref}>Моя фракция</Link>
              <Link href="/profile">Профиль</Link>
            </div>
          </article>

          <article className="hp-card">
            <h2>Магазин</h2>
            <div className="hp-mine-grid">
              <Link href="/battle-pass">Battle Pass</Link>
              <Link href="/marketplace">Площадка</Link>
              <Link href="/vip">VIP</Link>
            </div>
          </article>

          <aside className="hp-ad hp-ad-side" aria-label="Рекламный слот">
            <span>РЕКЛАМА</span>
          </aside>
        </section>

        <div className="hp-season-preview" aria-label="Сезон">
          {SEASONS.map((id) => (
            <button
              key={id}
              type="button"
              className={preview === id ? "is-on" : ""}
              onClick={() => setPreview(id)}
            >
              {HOME_SEASON_LABEL[id]}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export function homePortalSeason(raw?: string | null): HomeSeason {
  return isHomeSeason(raw) ? raw : homeSeasonForDate();
}
