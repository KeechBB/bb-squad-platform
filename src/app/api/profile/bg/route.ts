import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { canUseProfileBg, normalizeProfileBg } from "@/lib/profileBg";
import {
  canUseProfilePatch,
  normalizeProfilePatch,
} from "@/lib/profilePatches";
import {
  canUseProfileNickStyle,
  normalizeProfileNickStyle,
} from "@/lib/profileNickStyles";
import {
  ensureBpL10NickStyle,
  ensureBpL5ProfileBg,
  ensureBpL15NickPatch,
} from "@/lib/profileBgUnlocks";
import { upsertNickPatchesCacheUser } from "@/lib/nickPatchesCache";
import { buildPlayerMedalInventory } from "@/lib/profileMedals";
import { normalizeMedalShelfIds } from "@/lib/profileMedalsShared";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function sameIdList(a: unknown, b: unknown): boolean {
  const left = Array.isArray(a)
    ? a.map((x) => String(x || "").trim()).filter(Boolean)
    : [];
  const right = Array.isArray(b)
    ? b.map((x) => String(x || "").trim()).filter(Boolean)
    : [];
  if (left.length !== right.length) return false;
  return left.every((id, i) => id === right[i]);
}

export async function PATCH(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.steamId || !session.user.profileComplete) {
    return NextResponse.json({ error: "auth" }, { status: 401 });
  }

  let body: {
    bg?: unknown;
    nickPatch?: unknown;
    nickStyle?: unknown;
    medalShelfIds?: unknown;
  } = {};
  try {
    body = (await req.json()) as {
      bg?: unknown;
      nickPatch?: unknown;
      nickStyle?: unknown;
      medalShelfIds?: unknown;
    };
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }

  const bg = normalizeProfileBg(body.bg);
  const nickPatch =
    body.nickPatch === undefined
      ? undefined
      : normalizeProfilePatch(body.nickPatch);
  const nickStyle =
    body.nickStyle === undefined
      ? undefined
      : normalizeProfileNickStyle(body.nickStyle);

  const current = await prisma.user.findUnique({
    where: { steamId: session.user.steamId },
    select: {
      id: true,
      nick: true,
      unlockedProfileBgs: true,
      unlockedNickPatches: true,
      nickPatch: true,
      unlockedNickStyles: true,
      nickStyle: true,
      medalShelfIds: true,
    },
  });
  if (!current) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  let nextMedalShelfIds: string[] | undefined;
  if (body.medalShelfIds !== undefined) {
    if (sameIdList(body.medalShelfIds, current.medalShelfIds)) {
      nextMedalShelfIds = Array.isArray(current.medalShelfIds)
        ? current.medalShelfIds
        : [];
    } else {
      const inventory = current.nick
        ? await buildPlayerMedalInventory(current.nick).catch(() => [])
        : [];
      nextMedalShelfIds = normalizeMedalShelfIds(
        body.medalShelfIds,
        new Set(inventory.map((m) => m.id))
      );
    }
  }

  const unlockCtx = { steamId: session.user.steamId };
  let bgUnlocks = current.unlockedProfileBgs || [];
  if (!canUseProfileBg(bg, { ...unlockCtx, unlocks: bgUnlocks })) {
    bgUnlocks = await ensureBpL5ProfileBg(current);
  }
  if (!canUseProfileBg(bg, { ...unlockCtx, unlocks: bgUnlocks })) {
    return NextResponse.json({ error: "locked" }, { status: 403 });
  }

  const nextPatch =
    nickPatch === undefined
      ? normalizeProfilePatch(current.nickPatch)
      : nickPatch;
  let patchUnlocks = current.unlockedNickPatches || [];
  if (
    !canUseProfilePatch(nextPatch, { ...unlockCtx, unlocks: patchUnlocks })
  ) {
    const { syncUnlocksFromStock } = await import("@/lib/nickPatchStock");
    const syncedPatches = await syncUnlocksFromStock(current.id);
    patchUnlocks = await ensureBpL15NickPatch({
      ...current,
      unlockedNickPatches: syncedPatches,
    });
  }
  if (
    !canUseProfilePatch(nextPatch, { ...unlockCtx, unlocks: patchUnlocks })
  ) {
    return NextResponse.json({ error: "locked" }, { status: 403 });
  }

  const nextNickStyle =
    nickStyle === undefined
      ? normalizeProfileNickStyle(current.nickStyle)
      : nickStyle;
  let nickStyleUnlocks = current.unlockedNickStyles || [];
  if (
    !canUseProfileNickStyle(nextNickStyle, {
      unlocks: nickStyleUnlocks,
      steamId: session.user.steamId,
    })
  ) {
    nickStyleUnlocks = await ensureBpL10NickStyle(current);
  }
  if (
    !canUseProfileNickStyle(nextNickStyle, {
      unlocks: nickStyleUnlocks,
      steamId: session.user.steamId,
    })
  ) {
    return NextResponse.json({ error: "locked" }, { status: 403 });
  }

  const me = await prisma.user.update({
    where: { steamId: session.user.steamId },
    data: {
      profileBg: bg,
      ...(nickPatch !== undefined ? { nickPatch: nextPatch } : {}),
      ...(nickStyle !== undefined ? { nickStyle: nextNickStyle } : {}),
      ...(nextMedalShelfIds !== undefined
        ? { medalShelfIds: nextMedalShelfIds }
        : {}),
    },
    select: {
      nick: true,
      steamId: true,
      profileBg: true,
      nickPatch: true,
      nickStyle: true,
      medalShelfIds: true,
    },
  });

  const patchOrStyleChanged =
    (nickPatch !== undefined && nextPatch !== normalizeProfilePatch(current.nickPatch)) ||
    (nickStyle !== undefined &&
      nextNickStyle !== normalizeProfileNickStyle(current.nickStyle));
  if (patchOrStyleChanged) {
    // Не блокируем ответ полной пересборкой всех юзеров.
    void upsertNickPatchesCacheUser({
      nick: me.nick,
      steamId: me.steamId,
      nickPatch: me.nickPatch,
      nickStyle: me.nickStyle,
    }).catch((e) => {
      console.warn("[profile/bg] upsertNickPatchesCacheUser failed", e);
    });
  }

  return NextResponse.json({
    bg: me.profileBg || null,
    nickPatch: me.nickPatch || null,
    nickStyle: me.nickStyle || null,
    medalShelfIds: Array.isArray(me.medalShelfIds) ? me.medalShelfIds : [],
  });
}
