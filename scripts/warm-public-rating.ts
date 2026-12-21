/**
 * Отдельный процесс: переписывает готовый файл рейтинга паблика.
 * Страница /public этот пересчёт не ждёт.
 */
import { rebuildPublicRatingPageFile } from "../src/lib/publicRatingPageCache";
import { prisma } from "../src/lib/prisma";

async function main() {
  const data = await rebuildPublicRatingPageFile();
  console.log(
    `rows ${data.board.rows.length} matches ${data.board.matches} built ${data.builtAt}`
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect().catch(() => undefined);
  });
