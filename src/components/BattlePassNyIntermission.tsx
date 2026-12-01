"use client";

import Link from "next/link";
import { Mountains_of_Christmas } from "next/font/google";
import type { BpPlayerProgress } from "@/lib/battlePass";
import { CanvasScaleStage } from "@/components/CanvasScaleStage";
import {
  BP_NY_SCHEDULE,
  BP_S2_S3_INTERMISSION,
  BP_S2_SCHEDULE,
} from "@/lib/battlePassSchedule";
import {
  normalizeProfileNickStyle,
  profileNickStyleCssClass,
} from "@/lib/profileNickStyles";

const nyFestiveFont = Mountains_of_Christmas({
  weight: ["400", "700"],
  subsets: ["latin"],
  display: "swap",
});

type Props = {
  selfNick: string;
  top10: BpPlayerProgress[];
  /** Пометка, что это скрытое превью «как в 00:00 01.12» */
  previewNote?: string;
};

const SNOWFLAKES = Array.from({ length: 18 }, (_, i) => i);

function podiumClass(place: number) {
  if (place === 1) return "is-podium is-gold";
  if (place === 2) return "is-podium is-silver";
  if (place === 3) return "is-podium is-bronze";
  if (place >= 4 && place <= 10) return `is-place-${place}`;
  return "";
}

/** Раскладка 01.12: финальный топ-10 Season 2 + тизер New Year BP. */
export function BattlePassNyIntermission({
  selfNick,
  top10,
  previewNote,
}: Props) {
  const slots: Array<BpPlayerProgress | null> = Array.from(
    { length: 10 },
    (_, i) => top10[i] || null
  );

  return (
    <CanvasScaleStage contentWidth="full" className="is-bp">
      <main className="bp-page bp-ny-intermission">
        <header className="bp-ny-hero">
          <div className="bp-ny-hero-text">
            <p className="bp-ny-eyebrow">{BP_S2_S3_INTERMISSION.eyebrow}</p>
            <h1 className="bp-ny-title">{BP_S2_SCHEDULE.title}</h1>
            <p className="bp-ny-headline">{BP_S2_S3_INTERMISSION.headline}</p>
            <p className="bp-ny-body">{BP_S2_S3_INTERMISSION.body}</p>
          </div>
          <div className="bp-ny-hero-meta" aria-label="Статус сезона">
            <p className="bp-ny-frozen">Подсчёт остановлен</p>
            <p className="bp-ny-frozen-when">01.12.2026 · 00:00 МСК</p>
            <p className="bp-ny-s2-dates">
              {BP_S2_SCHEDULE.startLabel} — {BP_S2_SCHEDULE.endLabel}
            </p>
          </div>
        </header>

        {previewNote ? (
          <p className="bp-ny-preview-banner" role="status">
            {previewNote}
          </p>
        ) : null}

        <div className="bp-ny-stage">
          <section className="bp-ny-board" aria-label="Финальный топ-10">
            <h2>Топ-10 прохождения</h2>
            <p className="bp-ny-board-sub">
              Финальный рейтинг Season 2 · максимум 10 мест
            </p>
            <ol className="bp-board-list bp-ny-board-list">
              {slots.map((row, i) => {
                const place = i + 1;
                if (!row) {
                  return (
                    <li
                      key={`empty-${place}`}
                      className="bp-board-row bp-ny-board-row is-empty-slot"
                      aria-label={`Место ${place} — пусто`}
                    >
                      <span className="bp-board-rank" aria-hidden>
                        {place <= 3 ? (
                          <span
                            className={`home-podium-medal place-${place} is-ghost`}
                          />
                        ) : (
                          place
                        )}
                      </span>
                      <span className="bp-board-nick is-empty">—</span>
                      <span className="bp-board-lvl">
                        Ур. <b className="bp-board-lvl-num">—</b>
                      </span>
                      <span className="bp-board-score">
                        <b>—/—</b>
                      </span>
                    </li>
                  );
                }
                const me =
                  selfNick.trim().toLowerCase() ===
                  String(row.nick || "").trim().toLowerCase();
                const nickStyle = normalizeProfileNickStyle(row.nickStyle);
                const nickStyleClass = profileNickStyleCssClass(nickStyle);
                const hasCustomNickStyle = Boolean(nickStyleClass);
                return (
                  <li
                    key={row.nick}
                    className={[
                      "bp-board-row",
                      "bp-ny-board-row",
                      podiumClass(place),
                      me ? "is-me" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                  >
                    <span
                      className={`bp-board-rank${
                        place <= 3 ? " is-medal" : ""
                      }`}
                      aria-label={`${place} место`}
                    >
                      {place <= 3 ? (
                        <span className={`home-podium-medal place-${place}`} />
                      ) : (
                        place
                      )}
                    </span>
                    <Link
                      className={`bp-board-nick${
                        hasCustomNickStyle ? " has-custom-nick-style" : ""
                      }`}
                      href={`/players/${encodeURIComponent(row.nick)}`}
                      title={row.nick}
                    >
                      <span
                        className={`bp-board-nick-label public-rating-nick-label${
                          nickStyleClass ? ` ${nickStyleClass}` : ""
                        }`}
                        data-text={hasCustomNickStyle ? row.nick : undefined}
                      >
                        {row.nick}
                      </span>
                    </Link>
                    <span className="bp-board-lvl">
                      Ур.{" "}
                      <b className="bp-board-lvl-num">{row.currentLevel}</b>
                    </span>
                    <span className="bp-board-score">
                      <b>
                        {row.current}/{row.target}
                      </b>
                    </span>
                  </li>
                );
              })}
            </ol>
          </section>

          <aside className="bp-ny-teaser" aria-label="Превью следующего сезона">
            <div className="bp-ny-teaser-frame">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                className="bp-ny-teaser-art"
                src={BP_NY_SCHEDULE.previewArt}
                alt=""
                width={1920}
                height={1080}
              />
              <div className="bp-ny-teaser-veil" aria-hidden />
              <div className="bp-ny-teaser-copy">
                <p className="bp-ny-teaser-eyebrow">Следующий сезон</p>
                <h2 className="bp-ny-teaser-title">{BP_NY_SCHEDULE.title}</h2>
                <p className="bp-ny-teaser-sub">{BP_NY_SCHEDULE.subtitle}</p>
                <p className="bp-ny-teaser-dates">
                  {BP_NY_SCHEDULE.startLabel} — {BP_NY_SCHEDULE.endLabel}
                </p>
                <p className="bp-ny-teaser-cta">
                  {BP_S2_S3_INTERMISSION.waitLabel}
                </p>
              </div>
            </div>
          </aside>
        </div>

        <section
          className={`bp-ny-soon ${nyFestiveFont.className}`}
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
              <h2 className="bp-ny-soon-title">
                Season 3 · Happy New Year скоро!
              </h2>
              <p className="bp-ny-soon-sub">
                Новый год · Фруктовый Сад ·{" "}
                {BP_NY_SCHEDULE.startLabel} — {BP_NY_SCHEDULE.endLabel}
              </p>
            </div>
          </div>
        </section>
      </main>
    </CanvasScaleStage>
  );
}
