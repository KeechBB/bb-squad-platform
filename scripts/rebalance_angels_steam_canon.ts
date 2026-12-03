/**
 * Полный пересчёт трёх Angel по Steam-канону (все вкладки кроме скринов КВ).
 *
 * 1) heal + combat rebuild по каткам TR
 * 2) forceRebuild profile lines train/public/cw под s#steam
 * 3) снос legacy nickKey stamps (angel / angel# / plain)
 *
 *   npx tsx scripts/rebalance_angels_steam_canon.ts
 *   npx tsx scripts/rebalance_angels_steam_canon.ts --since 2026-10-20
 */
import { spawnSync } from "node:child_process";
import {
  ALL_ANGEL_STEAM_IDS,
  ANGEL_COLLISIONS,
} from "@/lib/nickCollisions";
import { forceRebuildProfileLines } from "@/lib/profileMatchLines";
import { rebuildProfileViewFile } from "@/lib/profileViewSnapshot";
import { invalidateProfileView } from "@/lib/profileViewCache";
import { prisma } from "@/lib/prisma";

function argVal(flag: string): string | null {
  const i = process.argv.indexOf(flag);
  if (i < 0 || i + 1 >= process.argv.length) return null;
  return String(process.argv[i + 1] || "").trim() || null;
}

async function main() {
  const since = argVal("--since") || "2026-10-20";
  console.log(`rebalance angels steam-canon since=${since}`);

  const verify = spawnSync(
    "npx",
    [
      "--yes",
      "tsx",
      "scripts/verify_angel_steam_split.ts",
      "--fix",
      "--since",
      since,
    ],
    {
      cwd: process.cwd(),
      encoding: "utf8",
      timeout: 3_600_000,
      env: process.env,
    }
  );
  process.stdout.write(verify.stdout || "");
  process.stderr.write(verify.stderr || "");
  console.log(`verify exit=${verify.status}`);

  // Extra: ensure boards lookback covers since
  const heal = spawnSync(
    "bash",
    ["scripts/ensure_angel_boards.sh"],
    {
      cwd: process.cwd(),
      encoding: "utf8",
      timeout: 600_000,
      env: {
        ...process.env,
        ANGEL_HEAL_LOOKBACK_DAYS: String(
          Math.max(
            10,
            Math.ceil(
              (Date.now() - Date.parse(`${since}T00:00:00+03:00`)) /
                (24 * 3600 * 1000)
            )
          )
        ),
      },
    }
  );
  process.stdout.write(heal.stdout || "");
  process.stderr.write(heal.stderr || "");

  for (const c of ANGEL_COLLISIONS) {
    const u = await prisma.user.findFirst({
      where: { steamId: c.steamId },
      select: { id: true, nick: true, steamId: true },
    });
    if (!u?.nick) {
      console.log(`skip ${c.steamId}: no user`);
      continue;
    }
    console.log(`rebuild profile ${u.nick} steam=${u.steamId}`);
    invalidateProfileView(u.nick);
    for (const kind of ["train", "public", "cw"] as const) {
      await forceRebuildProfileLines(u.nick, kind, u.steamId);
    }
    await rebuildProfileViewFile(u.id, u.nick);

    // Снести legacy stamps, чтобы dual-read не тянул старые нули по plain angel.
    const legacy = [
      "angel",
      "angelbb",
      `angel#${c.steamId}`,
      c.historyKey.startsWith("s#") ? null : c.historyKey,
    ].filter(Boolean) as string[];
    const steamKey = `s#${c.steamId}`;
    const del = await prisma.profileMatchLine.deleteMany({
      where: {
        kind: { in: ["train", "public"] },
        nickKey: { in: legacy.filter((k) => k !== steamKey) },
      },
    });
    const delStamp = await prisma.profileMatchStamp.deleteMany({
      where: {
        kind: { in: ["train", "public"] },
        nickKey: { in: [...legacy, steamKey] },
      },
    });
    // Пересобрать stamp на s# после чистки
    for (const kind of ["train", "public"] as const) {
      await forceRebuildProfileLines(u.nick, kind, u.steamId);
    }
    console.log(
      `  legacy lines deleted=${del.count} stamps cleared=${delStamp.count}`
    );
  }

  console.log(
    `done steams=${ALL_ANGEL_STEAM_IDS.join(",")} verifyStatus=${verify.status}`
  );
  await prisma.$disconnect();
  process.exit(verify.status === 0 ? 0 : 1);
}

main().catch(async (e) => {
  console.error(e);
  try {
    await prisma.$disconnect();
  } catch {
    /* ignore */
  }
  process.exit(1);
});
