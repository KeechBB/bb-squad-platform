import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { livePublish, livePublishSite, userLiveChannel } from "@/lib/liveBus";
import { kitFromDeployRole } from "@/lib/squadKits";
import { nickCompact } from "@/lib/nickIdentity";
import {
  normalizeEosId,
  normalizeSteamId,
  roleEventKey,
  type SquadRoleIngestEvent,
} from "@/lib/squadRoles";
import {
  isPublicServerKey,
  isTrainingServerKey,
} from "@/lib/squadServers";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Body = {
  events?: SquadRoleIngestEvent[];
  serverKey?: string;
};

function unauthorized() {
  return NextResponse.json({ error: "unauthorized" }, { status: 401 });
}

function checkSecret(req: Request): boolean {
  const secret = process.env.SQUAD_INGEST_SECRET?.trim();
  if (!secret) return false;
  const auth = req.headers.get("authorization") || "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  const header = req.headers.get("x-squad-ingest-secret")?.trim() || "";
  return bearer === secret || header === secret;
}

async function resolveUser(opts: {
  steamRaw: string;
  eosId: string | null;
  nick: string | null;
}): Promise<{ steamId: string; userId: string | null } | null> {
  let steamId = normalizeSteamId(opts.steamRaw);
  if (!steamId && opts.eosId) {
    const mapped = await prisma.squadEosSteamMap.findUnique({
      where: { eosId: opts.eosId },
      select: { steamId: true },
    });
    steamId = normalizeSteamId(mapped?.steamId || "") || "";
  }
  if (steamId) {
    const user = await prisma.user.findUnique({
      where: { steamId },
      select: { id: true },
    });
    return { steamId, userId: user?.id ?? null };
  }
  const nick = (opts.nick || "").trim();
  if (nick) {
    const byNick = await prisma.user.findFirst({
      where: {
        profileComplete: true,
        nick: { equals: nick, mode: "insensitive" },
      },
      select: { id: true, steamId: true },
    });
    if (byNick) {
      return {
        steamId: normalizeSteamId(byNick.steamId) || byNick.steamId,
        userId: byNick.id,
      };
    }
    // «Nestor Mahno» в логе ↔ «NestorMahno» в профиле
    const compact = nickCompact(nick);
    if (compact.length >= 2) {
      const rows = await prisma.$queryRaw<
        { id: string; steamId: string }[]
      >`
        SELECT id, "steamId"
        FROM "User"
        WHERE "profileComplete" = true
          AND regexp_replace(lower(trim(nick)), '[[:space:]]+', '', 'g') = ${compact}
        LIMIT 2
      `;
      if (rows.length === 1) {
        return {
          steamId: normalizeSteamId(rows[0].steamId) || rows[0].steamId,
          userId: rows[0].id,
        };
      }
    }
  }
  return null;
}

export async function POST(req: Request) {
  if (!checkSecret(req)) return unauthorized();

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }

  const events = Array.isArray(body.events) ? body.events : [];
  if (events.length > 2000) {
    return NextResponse.json({ error: "too many events" }, { status: 400 });
  }
  if (events.length === 0) {
    return NextResponse.json({ ok: true, accepted: 0, skipped: 0 });
  }

  const defaultServer = (body.serverKey || "TR1").trim() || "TR1";
  let accepted = 0;
  let skipped = 0;
  const touchedUsers = new Set<string>();
  const rows: {
    userId?: string;
    steamId: string;
    eosId: string | null;
    nickAtSpawn: string | null;
    roleRaw: string;
    kit: string;
    serverKey: string;
    spawnedAt: Date;
    eventKey: string;
  }[] = [];
  const seenKeys = new Set<string>();

  for (const raw of events) {
    if (raw.type && raw.type !== "role") {
      skipped += 1;
      continue;
    }
    const at = new Date(raw.at);
    if (Number.isNaN(at.getTime())) {
      skipped += 1;
      continue;
    }
    const roleRaw = String(raw.role || "").trim();
    const kit = kitFromDeployRole(roleRaw);
    if (!kit) {
      skipped += 1;
      continue;
    }
    let serverKey = (raw.serverKey || defaultServer).trim() || defaultServer;
    const isTraining = isTrainingServerKey(serverKey);
    const isPublic = isPublicServerKey(serverKey);
    if (!isTraining && !isPublic) {
      skipped += 1;
      continue;
    }
    if (isPublic) {
      const { normalizePublicMatchServerKey } = await import(
        "@/lib/publicMatches"
      );
      serverKey = normalizePublicMatchServerKey(serverKey) || "TPUB1";
    }
    // Пишем все спавны TR1/TR2 (в т.ч. слот КВ ~20:00). Фильтр 21:30–01:00 —
    // только при показе китов BB на профиле.

    const eosId = raw.eosId ? normalizeEosId(String(raw.eosId)) : null;
    const steamRaw = normalizeSteamId(String(raw.steamId || "")) || "";
    const nick =
      raw.nick == null ? null : String(raw.nick).trim() || null;

    if (eosId && steamRaw) {
      await prisma.squadEosSteamMap.upsert({
        where: { eosId },
        create: { eosId, steamId: steamRaw, nick: nick || undefined },
        update: {
          steamId: steamRaw,
          ...(nick ? { nick } : {}),
        },
      });
    }

    let resolved = await resolveUser({ steamRaw, eosId, nick });
    if (!resolved) {
      skipped += 1;
      continue;
    }
    // Если DeployRole пришёл с чужим steam, а на сервере есть сессия
    // с этим ником у зареганного игрока — берём steam с join (профиль).
    if (nick && isTraining) {
      const sess = await prisma.squadServerSession.findFirst({
        where: {
          serverKey,
          nickAtJoin: { equals: nick, mode: "insensitive" },
          joinedAt: { lte: at, gte: new Date(at.getTime() - 6 * 3600_000) },
          OR: [{ leftAt: null }, { leftAt: { gt: at } }],
          user: {
            profileComplete: true,
            nick: { equals: nick, mode: "insensitive" },
          },
        },
        orderBy: { joinedAt: "desc" },
        select: { steamId: true, userId: true },
      });
      const sessSteam = normalizeSteamId(sess?.steamId || "") || "";
      if (sessSteam && sessSteam !== resolved.steamId) {
        resolved = {
          steamId: sessSteam,
          userId: sess?.userId ?? resolved.userId,
        };
      }
    }
    const { steamId, userId } = resolved;
    const userKey = eosId || steamId;
    const eventKey = roleEventKey({
      serverKey,
      spawnedAt: at,
      userKey,
      roleRaw,
    });
    if (seenKeys.has(eventKey)) {
      skipped += 1;
      continue;
    }
    seenKeys.add(eventKey);
    rows.push({
      userId: userId || undefined,
      steamId,
      eosId,
      nickAtSpawn: nick,
      roleRaw,
      kit,
      serverKey,
      spawnedAt: at,
      eventKey,
    });
    if (userId) touchedUsers.add(userId);
  }

  const CHUNK = 400;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK);
    try {
      const res = await prisma.squadRoleEvent.createMany({
        data: chunk,
        skipDuplicates: true,
      });
      accepted += res.count;
      skipped += chunk.length - res.count;
    } catch {
      // Do NOT fall back to .create() — duplicates log prisma:error per row
      // and were spamming ~millions of lines under load.
      skipped += chunk.length;
    }
  }

  for (const userId of touchedUsers) {
    livePublish(
      userLiveChannel(userId),
      JSON.stringify({ type: "kits", t: Date.now() })
    );
  }
  if (accepted > 0) {
    livePublishSite({
      kind: "kits",
      accepted,
      skipped,
      t: Date.now(),
    });
  }

  return NextResponse.json({ ok: true, accepted, skipped });
}
