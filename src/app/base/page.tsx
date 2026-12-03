import { getServerSession } from "next-auth";
import { notFound } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { canAccessSecretFaction } from "@/lib/secretFaction";
import { FactionBaseLab } from "@/components/FactionBaseLab";

export const dynamic = "force-dynamic";

export default async function SecretBasePage() {
  const session = await getServerSession(authOptions);
  if (!canAccessSecretFaction(session?.user?.steamId)) notFound();
  return <FactionBaseLab />;
}
