import { promises as fs } from "node:fs";
import path from "node:path";
import { prisma } from "@/lib/prisma";
import {
  normalizeProfilePatch,
  profilePatchTip,
  profilePatchUrl,
} from "@/lib/profilePatches";
import { normalizeProfileNickStyle } from "@/lib/profileNickStyles";

export type NickPatchPublicRow = {
  nick: string;
  steamId: string;
  patchId: string | null;
  url: string;
  tip: string;
  styleId: string | null;
};

const CACHE_ROOTS = [
  path.join(process.cwd(), "data", "public"),
  path.join(process.cwd(), "data", "kv-cache", "data"),
  "/var/www/blackberry-kv/public/data",
  "/var/www/blackberry-kv/data",
];

function payloadFromRows(rows: NickPatchPublicRow[]) {
  return {
    updatedAt: new Date().toISOString(),
    rows,
    bySteam: Object.fromEntries(rows.map((r) => [r.steamId, r])),
    byNick: Object.fromEntries(
      rows.map((r) => [r.nick.trim().toLowerCase(), r])
    ),
  };
}

async function writePayloadToRoots(
  payload: ReturnType<typeof payloadFromRows>
): Promise<void> {
  const body = JSON.stringify(payload) + "\n";
  await Promise.all(
    CACHE_ROOTS.map(async (dir) => {
      try {
        await fs.mkdir(dir, { recursive: true });
        await fs.writeFile(path.join(dir, "nick-patches.json"), body, "utf8");
      } catch (e) {
        console.warn("[nickPatchesCache] write failed", dir, e);
      }
    })
  );
}

/** Снимок оформления ника для рейтингов (паблик / КВ / ТМ). */
export async function writeNickPatchesCache(): Promise<NickPatchPublicRow[]> {
  nickPatchUsersMemo = null;
  const users = await prisma.user.findMany({
    where: {
      profileComplete: true,
      nick: { not: null },
      OR: [{ nickPatch: { not: null } }, { nickStyle: { not: null } }],
    },
    select: {
      nick: true,
      steamId: true,
      nickPatch: true,
      nickStyle: true,
    },
  });

  const rows: NickPatchPublicRow[] = [];
  for (const u of users) {
    const row = rowFromUser(u);
    if (!row) continue;
    rows.push(row);
  }

  await writePayloadToRoots(payloadFromRows(rows));
  return rows;
}

/**
 * Быстрый апдейт одного игрока в nick-patches.json (без findMany всех юзеров).
 * Нет файла / битый JSON → полный rewrite.
 */
export async function upsertNickPatchesCacheUser(u: {
  nick: string | null;
  steamId: string;
  nickPatch: string | null;
  nickStyle: string | null;
}): Promise<void> {
  nickPatchUsersMemo = null;
  const primary = path.join(CACHE_ROOTS[0], "nick-patches.json");
  let rows: NickPatchPublicRow[] = [];
  try {
    const raw = await fs.readFile(primary, "utf8");
    const parsed = JSON.parse(raw) as { rows?: NickPatchPublicRow[] };
    rows = Array.isArray(parsed.rows) ? parsed.rows : [];
  } catch {
    await writeNickPatchesCache();
    return;
  }

  const next = rows.filter((r) => r.steamId !== u.steamId);
  const row = rowFromUser(u);
  if (row) next.push(row);
  await writePayloadToRoots(payloadFromRows(next));
}

function rowFromUser(u: {
  nick: string | null;
  steamId: string;
  nickPatch: string | null;
  nickStyle: string | null;
}): NickPatchPublicRow | null {
  const patchId = normalizeProfilePatch(u.nickPatch);
  const url = profilePatchUrl(patchId);
  const styleId = normalizeProfileNickStyle(u.nickStyle);
  if (!patchId && !styleId) return null;
  return {
    nick: String(u.nick || ""),
    steamId: u.steamId,
    patchId,
    url: url || "",
    tip: patchId ? profilePatchTip(patchId) : "",
    styleId,
  };
}

let nickPatchUsersMemo: {
  at: number;
  data: Awaited<ReturnType<typeof loadNickPatchUsersRaw>>;
} | null = null;

async function loadNickPatchUsersRaw() {
  return prisma.user.findMany({
    where: {
      profileComplete: true,
      OR: [{ nickPatch: { not: null } }, { nickStyle: { not: null } }],
    },
    select: {
      nick: true,
      steamId: true,
      nickPatch: true,
      nickStyle: true,
    },
  });
}

async function loadNickPatchUsers() {
  if (nickPatchUsersMemo && Date.now() - nickPatchUsersMemo.at < 30_000) {
    return nickPatchUsersMemo.data;
  }
  const data = await loadNickPatchUsersRaw();
  nickPatchUsersMemo = { at: Date.now(), data };
  return data;
}

export async function loadNickPatchBySteam(): Promise<
  Map<string, NickPatchPublicRow>
> {
  const users = await loadNickPatchUsers();
  const map = new Map<string, NickPatchPublicRow>();
  for (const u of users) {
    const row = rowFromUser(u);
    if (!row) continue;
    map.set(u.steamId, row);
  }
  return map;
}

/** Ник → нашивка/стиль (ключ = lower(nick)). */
export async function loadNickPatchByNick(): Promise<
  Map<string, NickPatchPublicRow>
> {
  const users = await loadNickPatchUsers();
  const map = new Map<string, NickPatchPublicRow>();
  for (const u of users) {
    const row = rowFromUser(u);
    if (!row) continue;
    const key = String(u.nick || "")
      .trim()
      .toLowerCase();
    if (!key) continue;
    map.set(key, row);
  }
  return map;
}
