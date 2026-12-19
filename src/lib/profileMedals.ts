import { promises as fs } from "fs";
import path from "path";
import { BP_REWARDS, type BpReward } from "@/lib/battlePass";
import {
  hasBattlePassL20Reward,
  isBattlePassSeason2State,
  isBattlePassSeason3State,
  loadBattlePassState,
  progressForNick,
  type BpSeasonState,
} from "@/lib/battlePassData";
import { BP_S2_REWARDS } from "@/lib/battlePassSeason2";
import {
  BP_S3_TROPHY_ID,
  BP_S3_TROPHY_IMG,
} from "@/lib/battlePassSeason3";
import { prisma } from "@/lib/prisma";
import {
  isProfileShelfAward,
  resolveMedalShelfSlots,
  type ProfileMedalItem,
} from "@/lib/profileMedalsShared";

export {
  MEDAL_SHELF_SLOTS,
  isProfileShelfAward,
  normalizeMedalShelfIds,
  resolveMedalShelfSlots,
  type ProfileMedalItem,
  type ProfileMedalSlot,
} from "@/lib/profileMedalsShared";

const REGISTRATION_SIGN: ProfileMedalItem = {
  id: "site-registration",
  name: "Регистрация",
  short: "Знак",
  kind: "badge",
  level: 0,
  hover: "Знак регистрации на сайте",
  icon: "/awards/registration.png",
  source: "site",
};

const FRUIT_STRIKE_MVP: ProfileMedalItem = {
  id: "fruit-strike-mvp-v1",
  name: "MVP Fruit Strike",
  short: "MVP",
  kind: "medal",
  level: 0,
  hover: "Больше всего убийств на Fruit Strike Squad Cup #01",
  icon: "/awards/fruit-strike-mvp-v1.png",
  source: "site",
};

const KEECH_FRUIT_STRIKE_TROPHY: ProfileMedalItem = {
  id: "keech-fruit-strike-place1-trophy-v1",
  name: "Кубок «Алый урожай»",
  short: "1 место",
  kind: "medal",
  level: 0,
  hover: "Кубок «Алый урожай» · Награда за 1 место в Fruit Strike",
  icon: "/awards/fruit-strike-place1-trophy-v1.png",
  source: "site",
};

const KEECH_HALLOWEEN_TROPHY: ProfileMedalItem = {
  id: "keech-halloween-s2-trophy",
  name: "Гранат «Кровавая жатва»",
  short: "S2 финал",
  kind: "medal",
  level: 0,
  hover: "Гранат «Кровавая жатва» · Финал Halloween Season 2",
  icon: "/bp-halloween/pomegranate-relic-v1-cutout.png?v=3",
  source: "site",
};

const KEECH_NY3_TROPHY: ProfileMedalItem = {
  id: BP_S3_TROPHY_ID,
  name: "Ёлка «Ночная смена»",
  short: "S3 финал",
  kind: "medal",
  level: 25,
  hover: "Ёлка «Ночная смена» · Финал Battle Pass Season 3",
  icon: BP_S3_TROPHY_IMG,
  source: "bp",
};

/** Медаль лучшему прогнозеру FSSC #1. Keech видит её и как превью. */
const KEECH_FSSC_PREDICTIONS_MEDAL: ProfileMedalItem = {
  id: "keech-fssc-predictions-medal-v1",
  name: "Медаль «Прогноз»",
  short: "FSSC #1",
  kind: "medal",
  level: 0,
  hover: "За лучшие прогнозы турнира FSSC #1",
  icon: "/awards/fssc-predictions-medal-v1.png",
  source: "site",
};

/** ДР-подарок Kroasawn от Keech — золотой круасан. */
const KROASAWN_BDAY_MEDAL: ProfileMedalItem = {
  id: "kroasawn-bday-medal-a",
  name: "ДР · Золотой круасан",
  short: "ДР",
  kind: "medal",
  level: 0,
  hover: "С Днем Рождения! (от Keech 2026г.)",
  icon: "/awards/kroasawn-bday-medal-a.png",
  source: "site",
};
const KROASAWN_BDAY_STEAM_ID = "76561198075145920";

const BP_ICONS: Record<string, string> = {
  "pb1-scout-spark": "/bp-previews/l5-iskra.png",
  "pb1-gold-nick": "/bp-previews/l15-gold-nick.png",
  "pb1-aurum-clean": "/bp-previews/l15-gold-nick.png",
  "pb1-profile-customize": "/bp-assets/keech-m4a1-gold-standard-v2.png",
  "pb1-best-tester": "/awards/bp-s1-l20-pink-strawberry.png",
  "pb1-gold-bg": "/bp-previews/l5-iskra.png",
  "hw2-trophy": "/bp-halloween/pomegranate-relic-v1-cutout.png?v=3",
  [BP_S3_TROPHY_ID]: BP_S3_TROPHY_IMG,
};

function iconFor(r: BpReward): string {
  return BP_ICONS[r.id] || r.image || "/bp-previews/l20-medal.png";
}

async function loadBattlePassArchive(
  fileName: string
): Promise<BpSeasonState | null> {
  try {
    const raw = await fs.readFile(
      path.join(process.cwd(), "data", "public", fileName),
      "utf8"
    );
    const data = JSON.parse(raw) as BpSeasonState;
    if (!data || typeof data !== "object") return null;
    // Архив сезона выключен, но прошлые медали с полки не снимаем.
    return data.enabled ? data : { ...data, enabled: true };
  } catch {
    return null;
  }
}

async function fruitStrikeAwardIds(userId: string): Promise<{
  trophy: boolean;
  mvp: boolean;
  prediction: boolean;
}> {
  try {
    const raw = await fs.readFile(
      path.join(process.cwd(), "data", "tournaments", "fruit-strike-s1-awards.json"),
      "utf8"
    );
    const data = JSON.parse(raw) as {
      trophyUserIds?: string[];
      mvpUserIds?: string[];
      predictionUserIds?: string[];
    };
    return {
      trophy: (data.trophyUserIds || []).includes(userId),
      mvp: (data.mvpUserIds || []).includes(userId),
      prediction: (data.predictionUserIds || []).includes(userId),
    };
  } catch {
    return { trophy: false, mvp: false, prediction: false };
  }
}

const medalInventoryMemo = new Map<
  string,
  { at: number; items: ProfileMedalItem[] }
>();
const MEDAL_INVENTORY_TTL_MS = 45_000;

/** Все награды, которые игрок открыл (инвентарь для кастомизации). */
export async function buildPlayerMedalInventory(
  nick: string
): Promise<ProfileMedalItem[]> {
  const clean = String(nick || "").trim();
  if (!clean) return [];
  const memoKey = clean.toLowerCase();
  const hit = medalInventoryMemo.get(memoKey);
  if (hit && Date.now() - hit.at < MEDAL_INVENTORY_TTL_MS) {
    return hit.items;
  }
  const items = await buildPlayerMedalInventoryFresh(clean);
  medalInventoryMemo.set(memoKey, { at: Date.now(), items });
  return items;
}

async function buildPlayerMedalInventoryFresh(
  clean: string
): Promise<ProfileMedalItem[]> {
  const { collisionBySiteNick, resolveProfileAccountNick } = await import(
    "@/lib/nickCollisions"
  );
  const collision = collisionBySiteNick(clean);
  const accountNick = resolveProfileAccountNick(clean);
  const bpNick = collision?.siteNick || clean;
  const live = await loadBattlePassState().catch(() => null);
  const liveS3 = isBattlePassSeason3State(live);
  const liveS2 = isBattlePassSeason2State(live);
  const s1 =
    liveS2 || liveS3
      ? await loadBattlePassArchive("battle-pass-s1.json").catch(() => null)
      : live;
  const s2 = liveS2
    ? live
    : liveS3
      ? await loadBattlePassArchive("battle-pass-s2.json").catch(() => null)
      : null;

  const medalRows = (
    state: BpSeasonState | null,
    rewards: BpReward[],
    finaleL20: boolean
  ) => {
    if (!state) return [] as ProfileMedalItem[];
    const prog = progressForNick(state, bpNick, collision?.steamId);
    return rewards
      .filter((r) => r.kind === "medal")
      .filter((r) => {
        if (finaleL20 && r.level === 20 && hasBattlePassL20Reward(state, clean)) {
          return true;
        }
        return Boolean(prog.completedAt) || prog.currentLevel >= r.level;
      })
      .map((r) => ({
        id: r.id,
        name: r.name,
        short: r.short,
        kind: r.kind,
        level: r.level,
        hover: r.hover || r.preview || r.name,
        icon: iconFor(r),
        source: "bp" as const,
      }));
  };

  const bp = [
    ...medalRows(s1, BP_REWARDS, true),
    ...medalRows(s2, BP_S2_REWARDS, false),
  ];

  const registered =
    (collision?.steamId
      ? await prisma.user.findFirst({
          where: { steamId: collision.steamId, profileComplete: true },
          select: { id: true, nick: true, steamId: true, medalShelfIds: true },
        })
      : null) ||
    (await prisma.user.findFirst({
      where: { nick: accountNick, profileComplete: true },
      select: { id: true, nick: true, steamId: true, medalShelfIds: true },
    })) ||
    (await prisma.user.findFirst({
      where: {
        nick: { equals: accountNick, mode: "insensitive" },
        profileComplete: true,
      },
      select: { id: true, nick: true, steamId: true, medalShelfIds: true },
    }));
  const signs = registered ? [REGISTRATION_SIGN] : [];
  const award = registered
    ? await fruitStrikeAwardIds(registered.id)
    : { trophy: false, mvp: false, prediction: false };
  const keech = (registered?.nick || clean).toLowerCase() === "keech";
  const kroasawn =
    registered?.steamId === KROASAWN_BDAY_STEAM_ID ||
    (registered?.nick || clean).toLowerCase() === "kroasawn";
  const cups: ProfileMedalItem[] = [];
  if (award.trophy || keech) cups.push(KEECH_FRUIT_STRIKE_TROPHY);
  if (award.mvp) cups.push(FRUIT_STRIKE_MVP);
  if (award.prediction || keech) cups.push(KEECH_FSSC_PREDICTIONS_MEDAL);
  const s2Prog = s2 ? progressForNick(s2, bpNick, collision?.steamId) : null;
  const s2Finished =
    Boolean(s2Prog?.completedAt) || (s2Prog?.currentLevel || 0) >= 25;
  if (keech || s2Finished) cups.push(KEECH_HALLOWEEN_TROPHY);
  const s3Prog =
    liveS3 && live ? progressForNick(live, bpNick, collision?.steamId) : null;
  const s3Finished = Boolean(s3Prog?.completedAt);
  // S3 статуэтка: Keech видит превью, остальные — после финиша сезона.
  if (keech || s3Finished) cups.push(KEECH_NY3_TROPHY);
  if (kroasawn) cups.push(KROASAWN_BDAY_MEDAL);
  return [...cups, ...signs, ...bp].filter(isProfileShelfAward);
}

/** Награды на полке (без null) — совместимость со старым API. */
export async function buildPlayerMedalShelf(
  nick: string,
  selectedIds?: string[] | null
): Promise<ProfileMedalItem[]> {
  const inventory = await buildPlayerMedalInventory(nick);
  return resolveMedalShelfSlots(inventory, selectedIds).filter(
    (x): x is ProfileMedalItem => Boolean(x)
  );
}
