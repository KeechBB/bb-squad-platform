"use client";

import { CanvasScaleStage } from "@/components/CanvasScaleStage";
import { Season3NySoonBanner } from "@/components/Season3NySoonBanner";
import {
  BP_NY_SCHEDULE,
  BP_S2_S3_INTERMISSION,
} from "@/lib/battlePassSchedule";

type Props = {
  selfNick?: string;
  top10?: unknown;
  /** Пометка, что это скрытое превью «как в 00:00 01.12» */
  previewNote?: string;
};

/** Раскладка между сезонами: только арт Season 3 + нижний анонс (топ S2 скрыт). */
export function BattlePassNyIntermission({ previewNote }: Props) {
  return (
    <CanvasScaleStage contentWidth="full" className="is-bp">
      <main className="bp-page bp-ny-intermission is-teaser-only">
        <header className="bp-ny-hero">
          <div className="bp-ny-hero-text">
            <p className="bp-ny-eyebrow">{BP_S2_S3_INTERMISSION.eyebrow}</p>
            <h1 className="bp-ny-title">{BP_NY_SCHEDULE.title}</h1>
            <p className="bp-ny-headline">{BP_S2_S3_INTERMISSION.headline}</p>
            <p className="bp-ny-body">{BP_S2_S3_INTERMISSION.body}</p>
          </div>
          <div className="bp-ny-hero-meta" aria-label="Статус сезона">
            <p className="bp-ny-frozen">Подсчёт остановлен</p>
            <p className="bp-ny-frozen-when">01.12.2026 · 00:00 МСК</p>
            <p className="bp-ny-s2-dates">
              Season 3 · {BP_NY_SCHEDULE.startTimeLabel}{" "}
              {BP_NY_SCHEDULE.startShort} — {BP_NY_SCHEDULE.endLabel}
            </p>
          </div>
        </header>

        {previewNote ? (
          <p className="bp-ny-preview-banner" role="status">
            {previewNote}
          </p>
        ) : null}

        <div className="bp-ny-stage is-teaser-only">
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
                  Старт {BP_NY_SCHEDULE.startTimeLabel}{" "}
                  {BP_NY_SCHEDULE.startShort} — {BP_NY_SCHEDULE.endLabel}
                </p>
                <p className="bp-ny-teaser-cta">
                  {BP_S2_S3_INTERMISSION.waitLabel}
                </p>
              </div>
            </div>
          </aside>
        </div>

        <Season3NySoonBanner />
      </main>
    </CanvasScaleStage>
  );
}
