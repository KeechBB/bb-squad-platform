import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin, requireAdminOrPublicStaff } from "@/lib/requireAdmin";
import {
  canEditProfile,
  canDeleteUser,
  canSetRole,
  effectiveRole,
  getUserRole,
  isBuiltinDeputy,
  isBuiltinSuperAdmin,
  isValidSteamId,
  parseRole,
  roleLabel,
  type AppRole,
} from "@/lib/admin";
import { ageFromBirthDate, isValidAge, isValidName, isValidNick, normalizeNick, parseBirthDate } from "@/lib/validation";
import { removeUserAvatarFiles } from "@/lib/avatar";
import { livePublish, userLiveChannel } from "@/lib/liveBus";
import { personLabel, writeActionLog } from "@/lib/actionLog";
import { parseDiscordInput, parseTelegramInput } from "@/lib/social";
import { recordNickRenameAlias } from "@/lib/tiersAliases";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

function lockedRoleForSteam(steamId: string, role: AppRole): AppRole {
  if (isBuiltinSuperAdmin(steamId)) return "SUPER_ADMIN";
  if (isBuiltinDeputy(steamId)) return "DEPUTY";
  return role;
}

function notifyRoleChange(userId: string, role: AppRole) {
  livePublish(
    userLiveChannel(userId),
    JSON.stringify({ type: "role", role })
  );
}

async function actorPerson(steamId: string) {
  const u = await prisma.user.findUnique({
    where: { steamId },
    select: { id: true, nick: true, name: true, steamName: true },
  });
  return u
    ? { id: u.id, nick: personLabel(u) }
    : { id: null as string | null, nick: steamId };
}

export async function GET(_req: Request, ctx: Ctx) {
  const { error } = await requireAdminOrPublicStaff();
  if (error) return error;
  const { id } = await ctx.params;

  const user = await prisma.user.findUnique({
    where: { id },
    select: {
      id: true,
      steamId: true,
      steamName: true,
      steamAvatar: true,
      avatarUrl: true,
      name: true,
      nick: true,
      age: true,
      role: true,
      profileComplete: true,
      regNo: true,
      createdAt: true,
      lastSeenAt: true,
      discordTag: true,
      telegram: true,
      reserveUntil: true,
      reserveReason: true,
      dayOffUntil: true,
      dayOffReason: true,
    },
  });
  if (!user) {
    return NextResponse.json({ error: "Не найден" }, { status: 404 });
  }
  return NextResponse.json({ user });
}

export async function PATCH(req: Request, ctx: Ctx) {
  const gate = await requireAdmin();
  if (gate.error) return gate.error;
  const actorSteamId = gate.session!.user.steamId;
  const actorRole = (await getUserRole(actorSteamId)) || "USER";
  const actor = await actorPerson(actorSteamId);

  const { id } = await ctx.params;
  const existing = await prisma.user.findUnique({ where: { id } });
  if (!existing) {
    return NextResponse.json({ error: "Не найден" }, { status: 404 });
  }
  const existingRole = effectiveRole(existing.steamId, existing.role as AppRole);
  const isSelf = existing.steamId === actorSteamId;
  const mayEditProfile =
    isSelf || canEditProfile(actorRole, existingRole, existing.steamId);
  const targetNick = personLabel(existing);

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Некорректные данные" }, { status: 400 });
  }

  const b = body as {
    name?: string;
    nick?: string;
    age?: number;
    birthDate?: string;
    steamId?: string;
    role?: string;
    roleOnly?: boolean;
    clearAvatar?: boolean;
    discord?: string;
    telegram?: string;
  };

  if (b.clearAvatar) {
    if (!mayEditProfile) {
      return NextResponse.json(
        { error: "Недостаточно прав для правки этого профиля" },
        { status: 403 }
      );
    }
    await removeUserAvatarFiles(existing.id);
    const user = await prisma.user.update({
      where: { id },
      data: { avatarUrl: null },
    });
    await writeActionLog({
      category: "admin",
      action: "clear_avatar",
      message: `${actor.nick} сбросил аватар у ${targetNick}`,
      actorId: actor.id,
      actorNick: actor.nick,
      targetId: existing.id,
      targetNick,
    });
    return NextResponse.json({ ok: true, user });
  }

  if (b.roleOnly || (b.role && b.name === undefined && b.nick === undefined)) {
    const role = parseRole(String(b.role || ""));
    if (!role) {
      return NextResponse.json({ error: "Некорректная роль" }, { status: 400 });
    }
    if (isSelf) {
      return NextResponse.json({ error: "Нельзя менять свою роль" }, { status: 403 });
    }
    if (!canSetRole(actorRole, existingRole, existing.steamId, role)) {
      return NextResponse.json(
        { error: "Недостаточно прав для этой роли" },
        { status: 403 }
      );
    }
    const nextRole = lockedRoleForSteam(existing.steamId, role);
    const user = await prisma.user.update({
      where: { id },
      data: { role: nextRole },
    });
    notifyRoleChange(user.id, nextRole);
    await writeActionLog({
      category: "admin",
      action: "role_set",
      message: `${actor.nick} выдал ${targetNick} роль «${roleLabel(nextRole)}» (было «${roleLabel(existingRole)}»)`,
      actorId: actor.id,
      actorNick: actor.nick,
      targetId: existing.id,
      targetNick,
      meta: { from: existingRole, to: nextRole },
    });
    // Queue + камеры — в фоне: SSH на игровой хост может висеть минуты и
    // раньше ронял/таймаутил смену роли в UI.
    if (nextRole !== existingRole) {
      const steamId = existing.steamId;
      const byNick = actor.nick;
      const bySteamId = actorSteamId;
      void (async () => {
        try {
          const { syncStaffQueuePriorityForUser } = await import(
            "@/lib/panelkaVipBan"
          );
          await syncStaffQueuePriorityForUser({
            steamId,
            role: nextRole,
            nick: targetNick,
            byNick,
          });
        } catch (err) {
          console.error("[role] queue sync", steamId, err);
        }
        try {
          const { syncStaffCameraForUser } = await import(
            "@/lib/panelkaCameras"
          );
          await syncStaffCameraForUser({
            steamId,
            role: nextRole,
            nick: targetNick,
            byNick,
            bySteamId,
          });
        } catch (err) {
          console.error("[role] camera sync", steamId, err);
        }
      })();
    }
    return NextResponse.json({
      ok: true,
      user,
      queueSync: { action: "pending" },
      cameraSync: { action: "pending" },
    });
  }

  if (!mayEditProfile) {
    return NextResponse.json(
      { error: "Недостаточно прав для правки этого профиля" },
      { status: 403 }
    );
  }

  const name = String(b.name ?? "").trim();
  const nick = normalizeNick(String(b.nick ?? ""));
  const steamId = String(b.steamId ?? "").trim();

  if (!isValidName(name)) {
    return NextResponse.json({ error: "Имя: от 2 до 40 символов" }, { status: 400 });
  }
  if (!isValidNick(nick)) {
    return NextResponse.json(
      { error: "Ник: буквы (лат/кирилл), цифры, символы и пробелы, 2–24" },
      { status: 400 }
    );
  }
  const birthRaw = String(b.birthDate ?? "").trim();
  let age = Number(b.age);
  let birthDate: Date | null = null;
  if (birthRaw) {
    const fromBirth = ageFromBirthDate(birthRaw);
    const parsed = parseBirthDate(birthRaw);
    if (fromBirth == null || !parsed) {
      return NextResponse.json(
        { error: "Дата рождения: ДД.ММ.ГГГГ или календарь (возраст 14–99)" },
        { status: 400 }
      );
    }
    age = fromBirth;
    birthDate = parsed;
  } else if (!isValidAge(age)) {
    return NextResponse.json({ error: "Возраст: 14–99" }, { status: 400 });
  }
  if (!isValidSteamId(steamId)) {
    return NextResponse.json({ error: "Steam ID: 15–20 цифр" }, { status: 400 });
  }

  const discordRaw = String(b.discord ?? "").trim();
  const telegramRaw = String(b.telegram ?? "").trim();
  const discord = parseDiscordInput(discordRaw);
  if ("error" in discord) {
    return NextResponse.json({ error: discord.error }, { status: 400 });
  }
  const telegram = parseTelegramInput(telegramRaw);
  if ("error" in telegram) {
    return NextResponse.json({ error: telegram.error }, { status: 400 });
  }

  let nextRole = existingRole;
  if (b.role != null) {
    const role = parseRole(String(b.role));
    if (!role) {
      return NextResponse.json({ error: "Некорректная роль" }, { status: 400 });
    }
    if (isSelf) {
      return NextResponse.json({ error: "Нельзя менять свою роль" }, { status: 403 });
    }
    if (!canSetRole(actorRole, existingRole, existing.steamId, role)) {
      return NextResponse.json(
        { error: "Недостаточно прав для этой роли" },
        { status: 403 }
      );
    }
    nextRole = role;
  }

  const nickTaken = await prisma.user.findFirst({
    where: {
      nick: { equals: nick, mode: "insensitive" },
      NOT: { id },
    },
  });
  if (nickTaken) {
    return NextResponse.json({ error: "Ник уже занят" }, { status: 409 });
  }

  const steamTaken = await prisma.user.findFirst({
    where: { steamId, NOT: { id } },
  });
  if (steamTaken) {
    return NextResponse.json({ error: "Steam ID уже занят" }, { status: 409 });
  }

  try {
    const locked = lockedRoleForSteam(steamId, nextRole);
    const prevNick = String(existing.nick || "").trim();
    const nickChanged =
      Boolean(prevNick) &&
      prevNick.localeCompare(nick, undefined, { sensitivity: "accent" }) !== 0;
    const user = await prisma.user.update({
      where: { id },
      data: {
        name,
        nick,
        age,
        ...(birthDate ? { birthDate } : {}),
        steamId,
        role: locked,
        discordTag: discord.tag,
        discordId: discord.id,
        telegram: telegram.username,
      },
    });
    if (nickChanged) {
      const alias = await recordNickRenameAlias(prevNick, nick);
      if (!alias.ok) {
        console.warn("[admin] nick alias write failed:", alias.error);
      }
    }
    let queueSync: { action?: string; error?: string } | null = null;
    if (locked !== existingRole) {
      notifyRoleChange(user.id, locked);
      await writeActionLog({
        category: "admin",
        action: "role_set",
        message: `${actor.nick} выдал ${targetNick} роль «${roleLabel(locked)}» (было «${roleLabel(existingRole)}»)`,
        actorId: actor.id,
        actorNick: actor.nick,
        targetId: existing.id,
        targetNick,
        meta: { from: existingRole, to: locked },
      });
      try {
        const { syncStaffQueuePriorityForUser } = await import(
          "@/lib/panelkaVipBan"
        );
        const sync = await syncStaffQueuePriorityForUser({
          steamId: user.steamId,
          role: locked,
          nick: nick || targetNick,
          byNick: actor.nick,
        });
        queueSync = sync.ok
          ? { action: sync.action }
          : { error: sync.error };
      } catch (err) {
        queueSync = {
          error: err instanceof Error ? err.message : "queue sync fail",
        };
      }
    }
    await writeActionLog({
      category: "admin",
      action: "edit_profile",
      message: `${actor.nick} изменил анкету ${targetNick}${nickChanged ? ` → ${nick}` : ""}`,
      actorId: actor.id,
      actorNick: actor.nick,
      targetId: existing.id,
      targetNick: nick || targetNick,
    });
    return NextResponse.json({ ok: true, user, nickChanged, queueSync });
  } catch {
    return NextResponse.json({ error: "Не удалось сохранить" }, { status: 500 });
  }
}

export async function DELETE(_req: Request, ctx: Ctx) {
  const gate = await requireAdmin();
  if (gate.error) return gate.error;
  const actorSteamId = gate.session!.user.steamId;
  const actorRole = (await getUserRole(actorSteamId)) || "USER";
  const actor = await actorPerson(actorSteamId);

  const { id } = await ctx.params;
  const existing = await prisma.user.findUnique({
    where: { id },
    include: {
      ledClans: { select: { id: true, tag: true, name: true } },
    },
  });
  if (!existing) {
    return NextResponse.json({ error: "Не найден" }, { status: 404 });
  }

  const existingRole = effectiveRole(existing.steamId, existing.role as AppRole);
  const isSelf = existing.steamId === actorSteamId;
  if (!canDeleteUser(actorRole, existingRole, existing.steamId, isSelf)) {
    return NextResponse.json(
      { error: "Удалять могут только главный админ и HR" },
      { status: 403 }
    );
  }

  for (const clan of existing.ledClans) {
    const others = await prisma.clanMember.count({
      where: { clanId: clan.id, NOT: { userId: existing.id } },
    });
    if (others > 0) {
      return NextResponse.json(
        {
          error: `Сначала передай главу или распусти клан [${clan.tag}] ${clan.name}`,
        },
        { status: 409 }
      );
    }
    await prisma.clan.delete({ where: { id: clan.id } });
  }

  const targetNick = personLabel(existing);
  await removeUserAvatarFiles(existing.id);
  await prisma.user.delete({ where: { id: existing.id } });

  livePublish(
    userLiveChannel(existing.id),
    JSON.stringify({ type: "deleted" })
  );

  await writeActionLog({
    category: "admin",
    action: "delete_user",
    message: `${actor.nick} удалил пользователя ${targetNick}`,
    actorId: actor.id,
    actorNick: actor.nick,
    targetId: existing.id,
    targetNick,
  });

  return NextResponse.json({ ok: true });
}
