import { notFound } from "next/navigation";
import { getSession } from "@/lib/auth";
import { loadFactionView } from "@/lib/factions";
import {
  readUserFactionPageLayout,
  readFactionPageLayout,
  defaultFactionPageLayout,
  isNoraFactionSlug,
} from "@/lib/factionPageLayout";
import { FactionPageClient } from "@/components/FactionPageClient";
import { SecretFactionClassifiedStub } from "@/components/SecretFactionClassifiedStub";

type Props = { params: Promise<{ slug: string }> };

export default async function FactionPage({ params }: Props) {
  const { slug } = await params;
  const session = await getSession();
  const decoded = decodeURIComponent(slug);
  const loaded = await loadFactionView(decoded, session?.user?.steamId ?? null);
  if (loaded.error === "classified") {
    return <SecretFactionClassifiedStub />;
  }
  if (loaded.error || !loaded.view) notFound();
  const isNora = isNoraFactionSlug(loaded.view.slug);
  const personal = loaded.view.keech || loaded.view.canManage;
  /** Бездна: одна shared-раскладка для всех посетителей. */
  const layout = isNora
    ? await readFactionPageLayout(loaded.view.id, loaded.view.slug)
    : personal && loaded.me?.id
      ? await readUserFactionPageLayout(loaded.view.id, loaded.me.id, {
          keech: loaded.view.keech,
          slug: loaded.view.slug,
        })
      : defaultFactionPageLayout();
  return <FactionPageClient initial={loaded.view} initialLayout={layout} />;
}
