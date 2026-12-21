/**
 * Отдельный процесс: переписывает готовые файлы паблик-статы кланов.
 * Страница клана этот пересчёт не ждёт.
 */
import { prisma } from "../src/lib/prisma";
import { warmClanPublicStats } from "../src/lib/clanPublicStatsCache";

async function main() {
  const only = String(process.argv[2] || "").trim();
  const clans = await prisma.clan.findMany({
    where: {
      isExternal: false,
      ...(only ? { tag: { equals: only, mode: "insensitive" } } : {}),
    },
    select: { id: true, tag: true },
    orderBy: { name: "asc" },
  });
  for (const clan of clans) {
    const snap = await warmClanPublicStats(clan.id, clan.tag);
    console.log(
      `${clan.tag} players ${snap.public.playersWithCombat}/${snap.public.membersTotal}`
    );
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect().catch(() => undefined);
  });
