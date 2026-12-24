"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { HomeFruitGardenOnline } from "@/components/HomeFruitGardenOnline";
import type { HomeCwCard } from "@/components/HomeCwAnnounce";
import type { HomeLeagueCard } from "@/lib/factionLeagueNames";
import type { EventDayProgress } from "@/lib/eventDay";
import type { FruitGardenStatus } from "@/lib/fruitGardenStatus";
import "@/app/home-portal.css";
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
  { href: "/tournaments", title: "Турниры", note: "Сетка, команды и матчи лиги" },
  { href: "/cw", title: "Клановые войны", note: "Календарь, состав и ближайший слот" },
  { href: "/tm", title: "Тренировка", note: "Сборы клана и разбор матчей" },
  { href: "/public", title: "Рейтинг паблика", note: "Кто сейчас сильнее в саду" },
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
      <div className="hp-bg" aria-hidden="true" />
      <div className="hp-vine hp-vine-left" aria-hidden="true" />
      <div className="hp-vine hp-vine-right" aria-hidden="true" />

      <div className="hp-shell">
        <header className="hp-hero">
          <img src="/blackberry.png" alt="" width={72} height={72} />
          <div>
            <p className="hp-kicker">BLACKBERRY SQUAD · {HOME_SEASON_LABEL[preview]}</p>
            <h1>Игровой штаб</h1>
            <p>Серверы, матчи и твой клан на одном экране. Разделы собраны по смыслу, вход в один клик.</p>
          </div>
        </header>

        <nav className="hp-subnav" aria-label="Разделы штаба">
          <a href="#hp-now">Сейчас</a>
          <a href="#hp-arena">Арена</a>
          <a href="#hp-mine">Моё</a>
          <a href="#hp-shop">Магазин</a>
        </nav>

        <aside className="hp-ad hp-ad-wide" aria-label="Рекламный слот">
          <span>РЕКЛАМА</span>
          <strong>Место партнёра сада</strong>
          <em>полоса под шапкой · если слот свободен, здесь свой сезон</em>
        </aside>

        <section className="hp-grid" id="hp-now">
          <article className="hp-card hp-live">
            <p className="hp-card-kicker">Сад сейчас</p>
            <HomeFruitGardenOnline initial={fruit} />
          </article>

          <article className="hp-card hp-now">
            <p className="hp-card-kicker">Что происходит</p>
            <h2>Ближайшее на площадке</h2>
            <div className="hp-now-list">
              {nextCw ? (
                <Link href="/cw" className="hp-now-item">
                  <b>Клановые войны</b>
                  <span>
                    {nextCw.dateLabel} · {nextCw.timeMsk} · vs {nextCw.opp}
                  </span>
                  <small>
                    {nextCw.map} · {nextCw.server}
                  </small>
                </Link>
              ) : (
                <Link href="/cw" className="hp-now-item">
                  <b>Клановые войны</b>
                  <span>{showCw ? "Ближайший слот пока не назначен" : "Календарь войн клана"}</span>
                  <small>Открыть расписание</small>
                </Link>
              )}

              {nextLeague ? (
                <Link href="/factions/me" className="hp-now-item">
                  <b>Лига фракций</b>
                  <span>
                    {nextLeague.dayLabel} · {nextLeague.homeName} vs {nextLeague.awayName}
                  </span>
                  <small>{nextLeague.mapLabel}</small>
                </Link>
              ) : (
                <Link href="/tournaments" className="hp-now-item">
                  <b>Турниры</b>
                  <span>Текущая лига и команды</span>
                  <small>Открыть арену</small>
                </Link>
              )}

              <Link href="/tm" className="hp-now-item">
                <b>Тренировка</b>
                <span>Следующий сбор и статистика</span>
                <small>Открыть тренировки</small>
              </Link>
            </div>
          </article>

          <article className="hp-card hp-event">
            <p className="hp-card-kicker">Ивент дня</p>
            <h2>Нашивки сада</h2>
            <p className="hp-muted">{eventDay.untilLabel}</p>
            <ul>
              {eventDay.slots.map((slot) => (
                <li key={slot.patchId}>
                  <b>{slot.title}</b>
                  <span>
                    {slot.current} / {slot.goal}
                    {slot.kind === "kills" ? " киллов" : " ресов"}
                  </span>
                </li>
              ))}
            </ul>
          </article>
        </section>

        <section className="hp-arena" id="hp-arena">
          <div className="hp-section-head">
            <p className="hp-card-kicker">Арена</p>
            <h2>Куда идти играть</h2>
          </div>
          <div className="hp-arena-grid">
            {ARENA.map((item) => (
              <Link key={item.href} href={item.href} className="hp-door">
                <b>{item.title}</b>
                <span>{item.note}</span>
              </Link>
            ))}
          </div>
        </section>

        <section className="hp-split">
          <article className="hp-card" id="hp-mine">
            <p className="hp-card-kicker">Моё</p>
            <h2>Клан, команда, фракция</h2>
            <div className="hp-mine-grid">
              <Link href={clanHref}>Мой клан</Link>
              <Link href="/tournaments?tab=teams&sub=my-team">Моя команда</Link>
              <Link href={factionHref}>Моя фракция</Link>
              <Link href="/profile">Мой профиль</Link>
            </div>
          </article>

          <article className="hp-card" id="hp-shop">
            <p className="hp-card-kicker">Магазин</p>
            <h2>Сезон и торговля</h2>
            <div className="hp-mine-grid">
              <Link href="/battle-pass">Battle Pass</Link>
              <Link href="/marketplace">Торговая площадка</Link>
              <Link href="/vip">VIP Доступ</Link>
            </div>
          </article>

          <aside className="hp-ad hp-ad-side" aria-label="Рекламный слот">
            <span>РЕКЛАМА</span>
            <strong>Правая колонна</strong>
            <em>300×250 · партнёр или баннер Battle Pass</em>
          </aside>
        </section>

        <div className="hp-season-preview" aria-label="Предпросмотр сезона">
          <span>Сезон на staging</span>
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
          <small>На сайте сезон сам берётся из месяца по Москве. Сейчас в календаре: {HOME_SEASON_LABEL[liveSeason]}.</small>
        </div>
      </div>
    </div>
  );
}

export function homePortalSeason(raw?: string | null): HomeSeason {
  return isHomeSeason(raw) ? raw : homeSeasonForDate();
}
