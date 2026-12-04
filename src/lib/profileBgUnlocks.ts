import { prisma } from "@/lib/prisma";
import {
  BP_L5_PROFILE_BG_ID,
  profileBgChoicesFor,
  profileBgUrl,
  type ProfileBgChoice,
} from "@/lib/profileBg";
import {
  BP_L15_PATCH_ID,
  REMOVED_PUBLIC_100_VEHICLES_PATCH_ID,
  profilePatchChoicesFor,
  profilePatchUrl,
  type ProfilePatchChoice,
} from "@/lib/profilePatches";
import {
  EVENT_DAY_KILLS_GOAL,
  EVENT_DAY_RES_GOAL,
  eventDayRewardMeta,
  loadEventDayPublicStats,
  pickEventDayPair,
} from "@/lib/eventDay";
import { notifyRewardUnlock } from "@/lib/rewardNotice";
import {
  BP_L10_NICK_STYLE_ID,
  profileNickStyleChoicesFor,
  type ProfileNickStyleChoice,
} from "@/lib/profileNickStyles";
import {
  loadBattlePassState,
  progressForNick,
} from "@/lib/battlePassData";

/**
 * Золотой фон ур. 5 пишется в инвентарь один раз и больше не снимается,
 * даже если сезон Battle Pass обнулят.
 */
export async function ensureBpL5ProfileBg(user: {
  id: string;
  nick: string | null;
  unlockedProfileBgs: string[];
}): Promise<string[]> {
  const unlocks = [...(user.unlockedProfileBgs || [])];
  if (unlocks.includes(BP_L5_PROFILE_BG_ID)) return unlocks;
  const nick = String(user.nick || "").trim();
  if (!nick) return unlocks;

  // После продажи на маркетплейсе L5 больше не выдаём автоматически.
  const sold = await prisma.bbCoinTx.findFirst({
    where: {
      userId: user.id,
      kind: "bg_sell",
      note: { contains: BP_L5_PROFILE_BG_ID },
    },
    select: { id: true },
  });
  if (sold) return unlocks;

  const state = await loadBattlePassState().catch(() => null);
  const prog = progressForNick(state, nick);
  if (prog.currentLevel < 5 && !prog.completedAt) return unlocks;

  unlocks.push(BP_L5_PROFILE_BG_ID);
  await prisma.user.update({
    where: { id: user.id },
    data: { unlockedProfileBgs: unlocks },
  });
  const { addBgQty } = await import("@/lib/profileBgStock");
  await addBgQty(user.id, BP_L5_PROFILE_BG_ID, 1).catch(() => undefined);
  await notifyRewardUnlock({
    userId: user.id,
    dedupeKey: `reward:bg:${BP_L5_PROFILE_BG_ID}`,
    title: "Турнирное золото II",
    body: "Новый фон профиля. Его можно поставить в кастомизации.",
    href: "/profile",
    linkLabel: "Открыть профиль",
    imageUrl: profileBgUrl(BP_L5_PROFILE_BG_ID),
  }).catch(() => undefined);
  return unlocks;
}

/** L10: металлический стиль ника в инвентарь навсегда. */
export async function ensureBpL10NickStyle(user: {
  id: string;
  nick: string | null;
  unlockedNickStyles: string[];
}): Promise<string[]> {
  const unlocks = [...(user.unlockedNickStyles || [])];
  if (unlocks.includes(BP_L10_NICK_STYLE_ID)) return unlocks;
  const nick = String(user.nick || "").trim();
  if (!nick) return unlocks;

  // После продажи на маркетплейсе L10 больше не выдаём автоматически.
  const sold = await prisma.bbCoinTx.findFirst({
    where: {
      userId: user.id,
      kind: "font_sell",
      note: { contains: BP_L10_NICK_STYLE_ID },
    },
    select: { id: true },
  });
  if (sold) return unlocks;

  const state = await loadBattlePassState().catch(() => null);
  const prog = progressForNick(state, nick);
  if (prog.currentLevel < 10 && !prog.completedAt) return unlocks;

  unlocks.push(BP_L10_NICK_STYLE_ID);
  await prisma.user.update({
    where: { id: user.id },
    data: { unlockedNickStyles: unlocks },
  });
  const { addFontQty } = await import("@/lib/nickStyleStock");
  await addFontQty(user.id, BP_L10_NICK_STYLE_ID, 1).catch(() => undefined);
  await notifyRewardUnlock({
    userId: user.id,
    dedupeKey: `reward:font:${BP_L10_NICK_STYLE_ID}`,
    title: "Aurum Clean",
    body: "Новый золотой стиль ника в рейтингах. Ставится в кастомизации профиля.",
    href: "/profile",
    linkLabel: "Открыть профиль",
  }).catch(() => undefined);
  return unlocks;
}

/** L15: кастомизация — нашивка в инвентарь навсегда. */
export async function ensureBpL15NickPatch(user: {
  id: string;
  nick: string | null;
  unlockedNickPatches: string[];
}): Promise<string[]> {
  const unlocks = [...(user.unlockedNickPatches || [])];
  // Уже есть явный id — ок. Alias pb1-* больше НЕ возвращает нашивку после продажи.
  if (unlocks.includes(BP_L15_PATCH_ID)) return unlocks;

  const { getPatchQty, addPatchQty } = await import("@/lib/nickPatchStock");
  // Копии на складе = можно ставить, даже если когда‑то продавали часть.
  const stockQty = await getPatchQty(user.id, BP_L15_PATCH_ID);
  if (stockQty > 0) {
    unlocks.push(BP_L15_PATCH_ID);
    await prisma.user.update({
      where: { id: user.id },
      data: { unlockedNickPatches: unlocks },
    });
    return unlocks;
  }

  if (
    unlocks.includes("pb1-profile-customize") ||
    unlocks.includes("pb1-gold-nick")
  ) {
    // Разовая материализация alias → stock, только если копии ещё не было и не продавали.
    const sold = await prisma.bbCoinTx.findFirst({
      where: {
        userId: user.id,
        kind: "patch_sell",
        note: { contains: BP_L15_PATCH_ID },
      },
      select: { id: true },
    });
    if (sold) return unlocks;
    unlocks.push(BP_L15_PATCH_ID);
    await prisma.user.update({
      where: { id: user.id },
      data: { unlockedNickPatches: unlocks },
    });
    await addPatchQty(user.id, BP_L15_PATCH_ID, 1).catch(() => undefined);
    return unlocks;
  }
  const nick = String(user.nick || "").trim();
  if (!nick) return unlocks;

  const state = await loadBattlePassState().catch(() => null);
  const prog = progressForNick(state, nick);
  if (prog.currentLevel < 15 && !prog.completedAt) return unlocks;

  unlocks.push(BP_L15_PATCH_ID);
  unlocks.push("pb1-profile-customize");
  await prisma.user.update({
    where: { id: user.id },
    data: { unlockedNickPatches: unlocks },
  });
  await addPatchQty(user.id, BP_L15_PATCH_ID, 1).catch(() => undefined);
  await notifyRewardUnlock({
    userId: user.id,
    dedupeKey: `reward:patch:${BP_L15_PATCH_ID}`,
    title: "M4A1 «Золотой стандарт»",
    body: "Новая нашивка. Её можно поставить у ника в рейтингах паблика, КВ и тренировок.",
    href: "/profile",
    linkLabel: "Открыть профиль",
    imageUrl: profilePatchUrl(BP_L15_PATCH_ID),
  }).catch(() => undefined);
  return unlocks;
}

/** Т-62 «Неоновый урожай» снята с сайта — чистим leftover unlock/stock/выбор. */
export async function ensurePublic100VehiclesNickPatch(user: {
  id: string;
  steamId: string;
  nick: string | null;
  unlockedNickPatches: string[];
}): Promise<string[]> {
  const removed = REMOVED_PUBLIC_100_VEHICLES_PATCH_ID;
  const prev = user.unlockedNickPatches || [];
  const unlocks = prev.filter((id) => id !== removed);
  const data: {
    unlockedNickPatches?: string[];
    nickPatch?: string | null;
  } = {};
  if (unlocks.length !== prev.length) {
    data.unlockedNickPatches = unlocks;
  }
  const row = await prisma.user.findUnique({
    where: { id: user.id },
    select: { nickPatch: true },
  });
  if (row?.nickPatch === removed) {
    data.nickPatch = null;
  }
  if (Object.keys(data).length) {
    await prisma.user.update({ where: { id: user.id }, data });
  }
  await prisma.nickPatchStock
    .deleteMany({ where: { userId: user.id, patchId: removed } })
    .catch(() => undefined);
  return unlocks;
}

export async function profileBgChoicesForUser(user: {
  id: string;
  steamId: string;
  nick: string | null;
  unlockedProfileBgs: string[];
}): Promise<ProfileBgChoice[]> {
  const unlocks = await ensureBpL5ProfileBg(user);
  return profileBgChoicesFor({ steamId: user.steamId, unlocks });
}

/** Уже выдавали эту нашивку за этот день (МСК)? */
async function eventDayGrantedToday(
  userId: string,
  patchId: string,
  day: string
): Promise<boolean> {
  const row = await prisma.userNotice.findUnique({
    where: {
      userId_dedupeKey: {
        userId,
        dedupeKey: `reward:patch:${patchId}:${day}`,
      },
    },
    select: { id: true },
  });
  return Boolean(row);
}

/**
 * Ивент дня: из пула 5 rare Жатвы каждый день 2 нашивки
 * (киллы / ресы). Новый день → новая пара; +1 копия при выполнении.
 */
export async function ensureEventDayNickPatches(user: {
  id: string;
  nick: string | null;
  steamId?: string | null;
  unlockedNickPatches: string[];
}): Promise<string[]> {
  const unlocks = [...(user.unlockedNickPatches || [])];
  const nick = String(user.nick || "").trim();
  const steamId = String(user.steamId || "").trim() || null;
  // Ивент дня — только по Steam (ник сам по себе прогресс не даёт).
  if (!steamId && !nick) return unlocks;

  const stats = await loadEventDayPublicStats(nick, steamId).catch(() => null);
  if (!stats) return unlocks;

  const { addPatchQty } = await import("@/lib/nickPatchStock");
  const [killsId, resId] = pickEventDayPair(stats.day);

  const candidates: string[] = [];
  if (stats.kills >= EVENT_DAY_KILLS_GOAL) candidates.push(killsId);
  if (stats.res >= EVENT_DAY_RES_GOAL) candidates.push(resId);

  const granted: string[] = [];
  for (const id of candidates) {
    if (await eventDayGrantedToday(user.id, id, stats.day)) continue;
    await addPatchQty(user.id, id, 1);
    if (!unlocks.includes(id)) unlocks.push(id);
    granted.push(id);
  }
  if (!granted.length) return unlocks;

  for (const id of granted) {
    const meta = eventDayRewardMeta(id);
    if (!meta) continue;
    await notifyRewardUnlock({
      userId: user.id,
      dedupeKey: `reward:patch:${id}:${stats.day}`,
      title: meta.title,
      body: `${meta.body} (+1 копия в инвентарь)`,
      href: "/marketplace",
      linkLabel: "Торговая площадка",
      imageUrl: meta.imageUrl || profilePatchUrl(id as never),
    }).catch(() => undefined);
  }
  return unlocks;
}

export async function profilePatchChoicesForUser(user: {
  id: string;
  steamId: string;
  nick: string | null;
  unlockedNickPatches: string[];
}): Promise<ProfilePatchChoice[]> {
  const { migrateUnlocksToStock, syncUnlocksFromStock } = await import(
    "@/lib/nickPatchStock"
  );
  await migrateUnlocksToStock(user.id);
  const synced = await syncUnlocksFromStock(user.id);
  let unlocks = await ensureBpL15NickPatch({
    ...user,
    unlockedNickPatches: synced,
  });
  unlocks = await ensurePublic100VehiclesNickPatch({
    ...user,
    unlockedNickPatches: unlocks,
  });
  unlocks = await ensureEventDayNickPatches({
    ...user,
    unlockedNickPatches: unlocks,
  });
  return profilePatchChoicesFor({ steamId: user.steamId, unlocks });
}

export async function profileNickStyleChoicesForUser(user: {
  id: string;
  steamId?: string;
  nick: string | null;
  unlockedNickStyles: string[];
}): Promise<ProfileNickStyleChoice[]> {
  const unlocks = await ensureBpL10NickStyle(user);
  return profileNickStyleChoicesFor({ unlocks, steamId: user.steamId });
}
