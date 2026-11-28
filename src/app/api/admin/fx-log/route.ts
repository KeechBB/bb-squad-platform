import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/requireAdmin";
import { BD_MARK } from "@/lib/blueberryDollar";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Meta = {
  direction?: "bbc_to_bd" | "bd_to_bbc";
  rate?: number;
  spentBbc?: number;
  gotBd?: number;
  spentBd?: number;
  gotBbc?: number;
};

function asMeta(raw: unknown): Meta {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return raw as Meta;
}

export async function GET(req: Request) {
  const gate = await requireAdmin();
  if (gate.error) return gate.error;

  const url = new URL(req.url);
  const q = String(url.searchParams.get("q") || "").trim().toLowerCase();
  const direction = String(url.searchParams.get("direction") || "").trim();
  const limitRaw = Number(url.searchParams.get("limit") || "300");
  const limit = Math.min(
    1000,
    Math.max(20, Number.isFinite(limitRaw) ? limitRaw : 300)
  );

  const rows = await prisma.actionLog.findMany({
    where: {
      category: "market",
      action: "fx_exchange",
      ...(q
        ? { searchText: { contains: q, mode: "insensitive" as const } }
        : {}),
    },
    orderBy: { createdAt: "desc" },
    take: Math.min(2000, limit * 3),
  });

  const actorIds = [
    ...new Set(rows.map((r) => r.actorId).filter((id): id is string => Boolean(id))),
  ];
  const users = actorIds.length
    ? await prisma.user.findMany({
        where: { id: { in: actorIds } },
        select: { id: true, nick: true, steamName: true, steamId: true },
      })
    : [];
  const userById = new Map(users.map((u) => [u.id, u]));

  const entries = rows
    .map((r) => {
      const m = asMeta(r.meta);
      const dir =
        m.direction === "bd_to_bbc" || m.direction === "bbc_to_bd"
          ? m.direction
          : /→\s*BBC/u.test(r.message)
            ? ("bd_to_bbc" as const)
            : ("bbc_to_bd" as const);
      const u = r.actorId ? userById.get(r.actorId) : null;
      const nick =
        r.actorNick || u?.nick || u?.steamName || "—";
      const spentBbc =
        dir === "bbc_to_bd"
          ? Math.max(0, Math.trunc(Number(m.spentBbc) || 0))
          : 0;
      const gotBd =
        dir === "bbc_to_bd"
          ? Math.max(0, Math.trunc(Number(m.gotBd) || 0))
          : 0;
      const spentBd =
        dir === "bd_to_bbc"
          ? Math.max(0, Math.trunc(Number(m.spentBd) || 0))
          : 0;
      const gotBbc =
        dir === "bd_to_bbc"
          ? Math.max(0, Math.trunc(Number(m.gotBbc) || 0))
          : 0;
      return {
        id: r.id,
        at: r.createdAt.toISOString(),
        nick,
        steamId: u?.steamId || "",
        direction: dir,
        rate: Number(m.rate) || 0,
        spentBbc,
        gotBd,
        spentBd,
        gotBbc,
        fromLabel:
          dir === "bbc_to_bd"
            ? `${spentBbc.toLocaleString("ru-RU")} BBC`
            : `${spentBd.toLocaleString("ru-RU")} ${BD_MARK}`,
        toLabel:
          dir === "bbc_to_bd"
            ? `${gotBd.toLocaleString("ru-RU")} ${BD_MARK}`
            : `${gotBbc.toLocaleString("ru-RU")} BBC`,
        message: r.message,
      };
    })
    .filter((e) => {
      if (direction === "bbc_to_bd" || direction === "bd_to_bbc") {
        if (e.direction !== direction) return false;
      }
      return true;
    })
    .slice(0, limit);

  return NextResponse.json({ ok: true, entries, bdMark: BD_MARK });
}
