"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { BpLevel, BpPlayerProgress, BpReward } from "@/lib/battlePass";
import { CanvasScaleStage } from "@/components/CanvasScaleStage";
import {
  BP_S2_HERO_ART,
  BP_S2_IDLE_ART,
  BP_S2_LEVELS,
  BP_S2_REWARDS,
  s2RewardFullImage,
  s2RewardMileImage,
} from "@/lib/battlePassSeason2";
import {
  BP_S3_HERO_ART,
  BP_S3_IDLE_ART,
  s3RewardFullImage,
  s3RewardMileImage,
} from "@/lib/battlePassSeason3";
import { buildS3LevelFaq } from "@/lib/battlePassSeason3Faq";
import { NickPatchMark } from "@/components/NickPatchMark";
import { BpRewardMock } from "@/components/BpRewardMock";
import {
  normalizeProfileNickStyle,
  profileNickStyleCssClass,
} from "@/lib/profileNickStyles";

const PAGE_SIZE = 10;
const TOP_CAP = 50;

type Props = {
  selfNick: string;
  selfName: string;
  selfAvatarUrl: string | null;
  selfProgress: BpPlayerProgress;
  leaderboard: BpPlayerProgress[];
  statusNote?: string;
  scoringEnabled?: boolean;
  seasonTitle?: string;
  seasonSubtitle?: string;
  startLabel?: string;
  endLabel?: string;
  levels?: BpLevel[];
  rewards?: BpReward[];
  /** Season 3 NY: превью-арт и картинки наград из S3 */
  seasonSkin?: "halloween" | "ny3";
};

function podiumClass(place: number) {
  if (place === 1) return "is-podium is-gold";
  if (place === 2) return "is-podium is-silver";
  if (place === 3) return "is-podium is-bronze";
  return "";
}

/**
 * Раскладка строго по белому вайрфрейму:
 * [шапка]
 * [25 уровней]
 * [задание+5 бойцов | рейтинг]
 * [5 кругов наград | превью награды / halloween-арт]
 */
export function Season2BattlePass({
  selfNick,
  selfName,
  selfAvatarUrl,
  selfProgress,
  leaderboard,
  statusNote,
  scoringEnabled,
  seasonTitle = "Battle Pass Season 2",
  seasonSubtitle = "Halloween · Фруктовый Сад",
  startLabel = "03.11.2026",
  endLabel = "30.11.2026",
  levels = BP_S2_LEVELS,
  rewards = BP_S2_REWARDS,
  seasonSkin = "halloween",
}: Props) {
  const [selected, setSelected] = useState(selfProgress.currentLevel);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [boardPage, setBoardPage] = useState(0);
  const isNy3 = seasonSkin === "ny3";
  const mileImage =
    isNy3 ? s3RewardMileImage : s2RewardMileImage;
  const fullImage =
    isNy3 ? s3RewardFullImage : s2RewardFullImage;
  const idleArt = isNy3 ? BP_S3_IDLE_ART : BP_S2_IDLE_ART;
  const heroArt = isNy3 ? BP_S3_HERO_ART : BP_S2_HERO_ART;

  const milestoneRewards = useMemo(
    () =>
      [5, 10, 15, 20, 25]
        .map((lv) => rewards.find((r) => r.level === lv))
        .filter(Boolean) as BpReward[],
    [rewards]
  );

  const level = useMemo(
    () => levels.find((l) => l.level === selected) || levels[0],
    [selected, levels]
  );

  const selectedReward = useMemo(
    () => rewards.find((r) => r.level === selected),
    [rewards, selected]
  );

  const previewReward = useMemo(
    () => (previewId ? rewards.find((r) => r.id === previewId) || null : null),
    [previewId, rewards]
  );
  const hoverReward = useMemo(
    () => (hoverId ? rewards.find((r) => r.id === hoverId) || null : null),
    [hoverId, rewards]
  );
  /** Правое окно: ховер → клик-превью → idle (S2) / пусто без награды (S3) */
  const sideReward = hoverReward || previewReward;
  const showSideIdle = !isNy3 || Boolean(sideReward);

  const cur = selfProgress.currentLevel;
  const progressCurrent =
    selected === cur ? selfProgress.current : selected < cur ? level.target : 0;
  const progressTarget = level.target;
  const pct = Math.min(
    100,
    Math.round((progressCurrent / Math.max(1, progressTarget)) * 100)
  );

  const faq = useMemo(() => {
    if (!isNy3) return null;
    const status =
      selected === cur ? "current" : selected < cur ? "done" : "locked";
    return buildS3LevelFaq(level, selectedReward, {
      status,
      progressCurrent,
      progressTarget,
    });
  }, [
    isNy3,
    level,
    selectedReward,
    selected,
    cur,
    progressCurrent,
    progressTarget,
  ]);

  function faqHi(text: string) {
    // Числа, ≥80%, BBC/B$, PB/TR, «не нок» и т.п. — жёлтым.
    const parts = text.split(
      /(\d[\d\s ]*|\d+\/\d+|≥\s*\d+%|PB\d|TR\d–TR\d|TR\d|BBC|B\$|SEED|не нок|финальный килл|накопительно|≥80%)/gi
    );
    return parts.map((p, i) =>
      /^(?:\d[\d\s ]*|\d+\/\d+|≥\s*\d+%|PB\d|TR\d–TR\d|TR\d|BBC|B\$|SEED|не нок|финальный килл|накопительно|≥80%)$/i.test(
        p
      ) ? (
        <em key={i} className="bp-s2-faq-hi">
          {p}
        </em>
      ) : (
        <span key={i}>{p}</span>
      )
    );
  }

  /** Доля заполненной полоски трека: закрытые уровни + доля текущего. */
  const trackFillPct = useMemo(() => {
    const n = Math.max(1, levels.length - 1);
    const done = Math.max(0, Math.min(cur - 1, levels.length - 1));
    const curFrac =
      cur >= 1 && cur <= levels.length
        ? Math.min(1, selfProgress.current / Math.max(1, selfProgress.target))
        : 0;
    return Math.min(100, ((done + curFrac) / n) * 100);
  }, [cur, levels.length, selfProgress.current, selfProgress.target]);

  const boardRows = useMemo(
    () => leaderboard.slice(0, TOP_CAP),
    [leaderboard]
  );
  // Страницы только по реальным игрокам (не пустые «—» на 2/5).
  const pageCount = Math.max(1, Math.ceil(boardRows.length / PAGE_SIZE));
  const pageSafe = Math.min(Math.max(0, boardPage), pageCount - 1);
  const pageSlots = useMemo(() => {
    const start = pageSafe * PAGE_SIZE;
    const slice = boardRows.slice(start, start + PAGE_SIZE);
    // На последней неполной странице не добиваем пустыми слотами.
    return slice;
  }, [boardRows, pageSafe]);

  function openReward(r: BpReward) {
    setPreviewId(r.id);
    setSelected(r.level);
  }

  function pickLevel(lv: number) {
    setSelected(lv);
    const hit = rewards.find((r) => r.level === lv);
    setPreviewId(hit?.id ?? null);
  }

  return (
    <CanvasScaleStage contentWidth="full" className="is-bp">
      <main className={`bp-page bp-s2${isNy3 ? " is-ny3" : ""}`}>
        {/* 1 — шапка */}
        <header className="bp-s2-hero">
          <p className="bp-s2-hero-eyebrow">{seasonSubtitle}</p>
          <h1 className="bp-s2-hero-title">{seasonTitle}</h1>
          <p className="bp-s2-hero-dates">
            {startLabel} — {endLabel}
          </p>
          {statusNote ? <p className="bp-s2-hero-status">{statusNote}</p> : null}
        </header>

        {/* 2 — трек уровней */}
        <section
          className="bp-s2-track"
          aria-label={isNy3 ? "Уровни Season 3" : "Уровни Season 2"}
        >
          <div className="bp-s2-track-line" aria-hidden />
          {isNy3 ? (
            <div
              className="bp-s2-track-line-fill"
              style={{ width: `${trackFillPct}%` }}
              aria-hidden
            />
          ) : null}
          {levels.map((l) => {
            const rew = rewards.find((r) => r.level === l.level);
            return (
              <button
                key={l.level}
                type="button"
                className={[
                  "bp-s2-node",
                  selected === l.level ? "is-on" : "",
                  l.level > cur ? "is-locked" : "",
                  l.level < cur ? "is-done" : "",
                  l.level === cur ? "is-current" : "",
                  !isNy3 && rew ? "has-reward" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                title={
                  rew
                    ? `${l.title} · ${rew.name}`
                    : `${l.title} · ${l.task}`
                }
                onClick={() => pickLevel(l.level)}
              >
                {!isNy3 ? (
                  rew ? (
                    <span className="bp-s2-node-reward">
                      <span
                        className={`bp-s2-reward-mark kind-${rew.kind}`}
                        title={rew.name}
                      >
                        <span className="bp-s2-reward-mark-short">
                          {rew.short}
                        </span>
                        <span className="bp-s2-reward-mark-name">
                          {rew.name}
                        </span>
                      </span>
                    </span>
                  ) : (
                    <span
                      className="bp-s2-node-reward bp-s2-node-reward-empty"
                      aria-hidden
                    />
                  )
                ) : null}
                <span className="bp-s2-node-disc">{l.level}</span>
              </button>
            );
          })}
        </section>

        {/* 3+4 — середина: арт (+задание на S2) | рейтинг */}
        <div className="bp-s2-mid">
          <section className="bp-s2-stage" aria-live="polite">
            <div className={`bp-s2-task${isNy3 ? " is-art-only" : ""}`}>
              {!isNy3 ? (
                <>
                  <div className="bp-s2-task-head">
                    <span>Уровень {level.level}</span>
                    <h2>{level.title}</h2>
                  </div>
                  <p className="bp-s2-task-body">{level.task}</p>
                  <div className="bp-s2-task-progress">
                    <div className="bp-s2-task-meta">
                      <span>
                        {selected === cur
                          ? "Текущее задание"
                          : selected < cur
                            ? "Выполнено"
                            : "Ещё не открыто"}
                      </span>
                      <span>
                        {progressCurrent}/{progressTarget} {level.unit}
                      </span>
                    </div>
                    <div
                      className="bp-s2-task-bar"
                      role="progressbar"
                      aria-valuenow={progressCurrent}
                      aria-valuemin={0}
                      aria-valuemax={progressTarget}
                    >
                      <i style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                </>
              ) : null}
              <div className="bp-s2-task-art">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={heroArt} alt="" />
              </div>
            </div>
          </section>

          <aside className="bp-s2-board" aria-label="Рейтинг игроков">
            <h3>Рейтинги игроков</h3>
            <p className="bp-s2-board-sub">
              Топ-{TOP_CAP} · по {PAGE_SIZE} на странице
            </p>
            {boardRows.length === 0 ? (
              <p className="bp-s2-board-empty bp-s2-board-empty-hint">
                {scoringEnabled
                  ? "Рейтинг пуст — места ждут первых."
                  : "Подсчёт ещё не стартовал — сетка готова."}
              </p>
            ) : null}
            <ol
              className="bp-board-list bp-s2-board-list"
              start={pageSafe * PAGE_SIZE + 1}
            >
              {pageSlots.map((row, i) => {
                const place = pageSafe * PAGE_SIZE + i + 1;
                if (!row) {
                  return (
                    <li
                      key={`empty-${place}`}
                      className="bp-board-row bp-s2-board-row is-empty-slot"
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
                      <span className="bp-s2-board-player">
                        <span className="bp-board-nick is-empty">—</span>
                      </span>
                      <span className="bp-board-lvl">
                        Ур. <b className="bp-board-lvl-num">—</b>
                      </span>
                      {!isNy3 ? (
                        <span className="bp-board-score">
                          <b>—/—</b>
                        </span>
                      ) : null}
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
                      "bp-s2-board-row",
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
                    <span className="bp-s2-board-player">
                      <Link
                        className={`bp-board-nick${
                          hasCustomNickStyle ? ` has-custom-nick-style` : ""
                        }`}
                        href={`/players/${encodeURIComponent(row.nick)}`}
                        title={row.nick}
                      >
                        <span
                          className={`bp-board-nick-label public-rating-nick-label${
                            nickStyleClass ? ` ${nickStyleClass}` : ""
                          }`}
                          data-text={
                            hasCustomNickStyle ? row.nick : undefined
                          }
                        >
                          {row.nick}
                        </span>
                      </Link>
                      <NickPatchMark
                        patchId={row.nickPatch}
                        className="bp-s2-board-patch-mark"
                      />
                    </span>
                    <span className="bp-board-lvl">
                      Ур.{" "}
                      <b className="bp-board-lvl-num">{row.currentLevel}</b>
                    </span>
                    {!isNy3 ? (
                      <span className="bp-board-score">
                        <b>
                          {row.current}/{row.target}
                        </b>
                      </span>
                    ) : null}
                  </li>
                );
              })}
            </ol>
            <div className="bp-s2-board-pager">
              <button
                type="button"
                disabled={pageSafe <= 0}
                onClick={() => setBoardPage((p) => Math.max(0, p - 1))}
              >
                ←
              </button>
              <span>
                {pageSafe + 1}/{pageCount}
              </span>
              <button
                type="button"
                disabled={pageSafe >= pageCount - 1}
                onClick={() =>
                  setBoardPage((p) => Math.min(pageCount - 1, p + 1))
                }
              >
                →
              </button>
            </div>
          </aside>
        </div>

        {/* 5+6 — низ: FAQ (S3) / 5 кругов (S2) | превью награды */}
        <div className="bp-s2-bottom">
          {isNy3 && faq && (faq.bullets.length > 0 || faq.how.length > 0) ? (
            <section className="bp-s2-faq" aria-label="FAQ уровня">
              <article className="bp-s2-faq-sheet">
                <h3 className="bp-s2-faq-title">{faq.title}</h3>
                <ul className="bp-s2-faq-list">
                  {faq.bullets.map((b, i) => (
                    <li key={`lead-${i}`}>{faqHi(b)}</li>
                  ))}
                </ul>
                <h4 className="bp-s2-faq-how-title">{faq.howTitle}</h4>
                <ul className="bp-s2-faq-list">
                  {faq.how.map((b, i) => (
                    <li key={`how-${i}`}>{faqHi(b)}</li>
                  ))}
                </ul>
              </article>
            </section>
          ) : isNy3 ? (
            <section className="bp-s2-faq is-empty" aria-hidden>
              <div className="bp-s2-faq-empty" />
            </section>
          ) : (
            <section className="bp-s2-milestones" aria-label="Награды сезона">
              {milestoneRewards.map((r) => {
                const isBg = r.kind === "bg";
                const iconSrc = mileImage(r);
                return (
                  <button
                    key={r.id}
                    type="button"
                    className={[
                      "bp-s2-mile",
                      isBg ? "is-bg" : "is-clean",
                      r.id === "hw2-trophy" ? "is-relic" : "",
                      r.id === "hw2-nick" ? "is-nick" : "",
                      r.id === "hw2-knife" || r.id === "hw2-gun"
                        ? "is-blood-knife"
                        : "",
                      previewId === r.id ? "is-on" : "",
                      hoverId === r.id ? "is-hover" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    onClick={() => openReward(r)}
                    onMouseEnter={() => setHoverId(r.id)}
                    onMouseLeave={() => setHoverId(null)}
                    onFocus={() => setHoverId(r.id)}
                    onBlur={() => setHoverId(null)}
                    title={`Уровень ${r.level} · ${r.name}`}
                  >
                    <span
                      className="bp-s2-mile-lvl"
                      data-text={`Уровень ${r.level}`}
                    >
                      Уровень {r.level}
                    </span>
                    <span className="bp-s2-mile-ring">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={iconSrc} alt="" />
                    </span>
                  </button>
                );
              })}
            </section>
          )}

          <aside
            className={`bp-s2-side-art${sideReward ? " has-preview" : ""}${
              hoverReward ? " is-hovering" : ""
            }`}
            aria-label="Превью награды"
          >
            {sideReward ? (
              <div className="bp-s2-side-preview">
                {previewReward && !hoverReward ? (
                  <button
                    type="button"
                    className="bp-s2-preview-close"
                    aria-label="Закрыть"
                    onClick={() => setPreviewId(null)}
                  >
                    ×
                  </button>
                ) : null}
                <p className="bp-s2-side-preview-lvl">
                  Уровень {sideReward.level} · {sideReward.short}
                </p>
                <strong className="bp-s2-side-preview-name">
                  {sideReward.name}
                </strong>
                <p className="bp-s2-side-preview-desc">
                  <span className="bp-s2-side-preview-desc-label">
                    За что награда
                  </span>
                  {sideReward.preview || sideReward.hover}
                </p>
                {sideReward.kind === "nick" ? (
                  <div className="bp-s2-side-preview-art is-nick-mock">
                    <BpRewardMock
                      reward={sideReward}
                      player={{
                        nick: selfNick || "Keech",
                        name: selfName || "",
                        avatarUrl: selfAvatarUrl,
                      }}
                    />
                  </div>
                ) : (
                  <div
                    className={`bp-s2-side-preview-art${
                      sideReward.kind === "bg" ? " is-bg" : ""
                    }${
                      sideReward.id === "hw2-trophy" ||
                      sideReward.id === "ny3-trophy-tree"
                        ? " is-relic"
                        : ""
                    }${
                      sideReward.id === "hw2-knife" ||
                      sideReward.id === "hw2-gun"
                        ? " is-blood-knife"
                        : ""
                    }`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={fullImage(sideReward)} alt="" />
                  </div>
                )}
              </div>
            ) : showSideIdle ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img className="bp-s2-side-idle" src={idleArt} alt="" />
            ) : (
              <div className="bp-s2-side-empty" aria-hidden />
            )}
          </aside>
        </div>
      </main>
    </CanvasScaleStage>
  );
}
