/**
 * Выдача наград BP S3 при открытии уровня.
 * Пока сезон в превью — helper готов; скорер вызовет при старте.
 */
import { prisma } from "@/lib/prisma";
import { PROFILE_BG_OPTIONS, type ProfileBgId } from "@/lib/profileBg";
import { addBgQty } from "@/lib/profileBgStock";
import { notifyRewardUnlock } from "@/lib/rewardNotice";
import { profileBgUrl } from "@/lib/profileBg";
import {
  BP_S3_BD_AMOUNT,
  BP_S3_BBC_AMOUNT,
  BP_S3_REWARDS,
  BP_S3_TROPHY_ID,
} from "@/lib/battlePassSeason3";
import type { BpReward } from "@/lib/battlePass";

function rewardAt(level: number): BpReward | undefined {
  return BP_S3_REWARDS.find((r) => r.level === level);
}

/** Детерминированный фон от userId+level (стабильно при ретрае). */
export function pickS3RandomBgId(
  userId: string,
  level: number,
  owned: readonly string[] = []
): ProfileBgId {
  const pool = PROFILE_BG_OPTIONS.map((o) => o.id).filter(
    (id) => !owned.includes(id)
  );
  const list = pool.length ? pool : PROFILE_BG_OPTIONS.map((o) => o.id);
  let h = level * 2654435761;
  for (let i = 0; i < userId.length; i++) {
    h = (h ^ userId.charCodeAt(i)) * 16777619;
  }
  const idx = Math.abs(h) % list.length;
  return list[idx]!;
}

export type S3GrantResult =
  | { ok: true; kind: string; detail?: string }
  | { ok: false; error: string };

async function unlockBgOnce(userId: string, bgId: ProfileBgId): Promise<void> {
  const u = await prisma.user.findUnique({
    where: { id: userId },
    select: { unlockedProfileBgs: true },
  });
  if (!u) return;
  const list = [...(u.unlockedProfileBgs || [])];
  if (list.includes(bgId)) return;
  list.push(bgId);
  await prisma.user.update({
    where: { id: userId },
    data: { unlockedProfileBgs: list },
  });
  await addBgQty(userId, bgId, 1).catch(() => undefined);
  await notifyRewardUnlock({
    userId,
    dedupeKey: `reward:bg:s3:${bgId}`,
    title: "Случайный фон · BP S3",
    body: "Новый фон профиля из Battle Pass Season 3.",
    href: "/profile",
    linkLabel: "Открыть профиль",
    imageUrl: profileBgUrl(bgId) || undefined,
  }).catch(() => undefined);
}

/**
 * Выдать награду уровня.
 * Нашивка — через unlockPatch; валюта — через credit*; статуэтка — инвентарь полки.
 */
export async function grantS3LevelReward(opts: {
  userId: string;
  level: number;
  ownedBgs?: readonly string[];
  creditBbc: (amount: number, note: string) => Promise<void>;
  creditBd: (amount: number, note: string) => Promise<void>;
  unlockPatch: (patchId: string) => Promise<void>;
}): Promise<S3GrantResult> {
  const reward = rewardAt(opts.level);
  if (!reward) {
    return { ok: false, error: "no_reward" };
  }
  if (reward.kind === "bbc") {
    const amount = reward.amount ?? BP_S3_BBC_AMOUNT;
    await opts.creditBbc(amount, `bp-s3:l${opts.level}:${reward.id}`);
    return { ok: true, kind: "bbc", detail: String(amount) };
  }
  if (reward.kind === "bd") {
    const amount = reward.amount ?? BP_S3_BD_AMOUNT;
    await opts.creditBd(amount, `bp-s3:l${opts.level}:${reward.id}`);
    return { ok: true, kind: "bd", detail: String(amount) };
  }
  if (reward.kind === "bg" && reward.id.startsWith("ny3-bg-random-")) {
    const bgId = pickS3RandomBgId(
      opts.userId,
      opts.level,
      opts.ownedBgs || []
    );
    await unlockBgOnce(opts.userId, bgId);
    return { ok: true, kind: "bg", detail: bgId };
  }
  if (reward.kind === "customize") {
    await opts.unlockPatch(reward.id);
    return { ok: true, kind: "patch", detail: reward.id };
  }
  if (reward.kind === "nick") {
    const u = await prisma.user.findUnique({
      where: { id: opts.userId },
      select: { unlockedNickStyles: true },
    });
    if (!u) return { ok: false, error: "no_user" };
    const list = [...(u.unlockedNickStyles || [])];
    if (!list.includes(reward.id)) {
      list.push(reward.id);
      await prisma.user.update({
        where: { id: opts.userId },
        data: { unlockedNickStyles: list },
      });
    }
    const { addFontQty } = await import("@/lib/nickStyleStock");
    await addFontQty(opts.userId, reward.id, 1).catch(() => undefined);
    await notifyRewardUnlock({
      userId: opts.userId,
      dedupeKey: `reward:font:s3:${reward.id}`,
      title: reward.name,
      body: "Новый стиль ника из Battle Pass Season 3. Ставится в кастомизации профиля.",
      href: "/profile",
      linkLabel: "Открыть профиль",
    }).catch(() => undefined);
    return { ok: true, kind: "nick", detail: reward.id };
  }
  if (reward.kind === "medal" && reward.id === BP_S3_TROPHY_ID) {
    return { ok: true, kind: "trophy", detail: BP_S3_TROPHY_ID };
  }
  return { ok: true, kind: reward.kind };
}
