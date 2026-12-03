import { getServerSession } from "next-auth";
import { redirect, notFound } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { canAccessSecretFaction, SECRET_FACTION_SLUG } from "@/lib/secretFaction";
import { factionBasePath } from "@/lib/factionMgmtBg";

export const dynamic = "force-dynamic";

/** Старый ярлык /base → база Норы (Keech). */
export default async function SecretBasePage() {
  const session = await getServerSession(authOptions);
  if (!canAccessSecretFaction(session?.user?.steamId)) notFound();
  redirect(factionBasePath(SECRET_FACTION_SLUG));
}
