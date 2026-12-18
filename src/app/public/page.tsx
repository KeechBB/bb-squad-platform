import { PublicRatingLoader } from "@/components/PublicRatingLoader";
import { getPublicRatingPagePayload } from "@/lib/publicRatingPageCache";

export const dynamic = "force-dynamic";

/** Первый экран — только верх таблицы. Полный снимок клиент догружает сам. */
export default async function PublicRatingPage() {
  const data = await getPublicRatingPagePayload();
  return (
    <main className="public-rating-page">
      <PublicRatingLoader
        initial={{
          rows: data.board.rows.slice(0, 50),
          matches: data.board.matches,
          updatedAt: data.board.updatedAt,
          matchHistory: data.matchHistory.slice(0, 40),
        }}
        hydrateFull
      />
    </main>
  );
}
