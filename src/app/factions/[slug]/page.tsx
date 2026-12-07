import { notFound } from "next/navigation";
import { getSession } from "@/lib/auth";
import { loadFactionView } from "@/lib/factions";
import {
  readUserFactionPageLayout,
  defaultFactionPageLayout,
  defaultNoraFactionPageLayout,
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
  const personal = loaded.view.keech || loaded.view.canManage;
  const empty = isNoraFactionSlug(loaded.view.slug)
    ? defaultNoraFactionPageLayout()
    : defaultFactionPageLayout();
  const layout =
    personal && loaded.me?.id
      ? await readUserFactionPageLayout(loaded.view.id, loaded.me.id, {
          keech: loaded.view.keech,
          slug: loaded.view.slug,
        })
      : empty;
  return <FactionPageClient initial={loaded.view} initialLayout={layout} />;
}
