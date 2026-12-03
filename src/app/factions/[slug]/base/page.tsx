import { notFound } from "next/navigation";
import { getSession } from "@/lib/auth";
import { loadFactionView } from "@/lib/factions";
import { FactionBaseLab } from "@/components/FactionBaseLab";
import { SecretFactionClassifiedStub } from "@/components/SecretFactionClassifiedStub";

type Props = { params: Promise<{ slug: string }> };

export const dynamic = "force-dynamic";

export default async function FactionBasePage({ params }: Props) {
  const { slug: raw } = await params;
  const slug = decodeURIComponent(raw);
  const session = await getSession();
  const loaded = await loadFactionView(slug, session?.user?.steamId ?? null);
  if (loaded.error === "classified") {
    return <SecretFactionClassifiedStub />;
  }
  if (loaded.error || !loaded.view) notFound();

  const isMember = Boolean(loaded.view.keech || loaded.view.mySeat);
  if (!isMember) notFound();

  const canUpgrade = Boolean(loaded.view.keech || loaded.view.canManage);
  const enc = encodeURIComponent(loaded.view.slug);

  return (
    <FactionBaseLab
      slug={loaded.view.slug}
      canUpgrade={canUpgrade}
      backHref={`/factions/${enc}`}
      apiPath={`/api/factions/${enc}/base`}
    />
  );
}
