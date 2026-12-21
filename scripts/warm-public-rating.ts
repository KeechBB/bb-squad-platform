/**
 * Отдельный процесс: переписывает готовый файл рейтинга паблика.
 * Страница /public этот пересчёт не ждёт.
 */
import { rebuildPublicRatingPageFile } from "../src/lib/publicRatingPageCache";
import { rebuildPublicMatchStatsFile } from "../src/lib/publicMatchStats";
import { prisma } from "../src/lib/prisma";

async function main() {
  const data = await rebuildPublicRatingPageFile();
  console.log(
    `rows ${data.board.rows.length} matches ${data.board.matches} built ${data.builtAt}`
  );
  const all = process.argv.includes("--all");
  const recent = await prisma.publicMatch.findMany({
    orderBy: { endedAt: "desc" },
    ...(all ? {} : { take: 40 }),
    select: { id: true },
  });
  let wrote = 0;
  for (const row of recent) {
    if (await rebuildPublicMatchStatsFile(row.id)) wrote += 1;
  }
  console.log(`match-stats ${wrote}/${recent.length}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect().catch(() => undefined);
  });
