import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { MarketplaceClient } from "@/components/MarketplaceClient";
import { canAccessBbClanMarketExtras } from "@/lib/marketBbClanAccess";

export const dynamic = "force-dynamic";

export default async function MarketplacePage() {
  const session = await getServerSession(authOptions);
  const steamId = session?.user?.steamId || null;
  const loggedIn = Boolean(steamId && session?.user?.profileComplete);
  const bbClanExtras = loggedIn
    ? await canAccessBbClanMarketExtras(steamId)
    : false;

  return (
    <main className="market-shell">
      <MarketplaceClient
        loggedIn={loggedIn}
        steamId={steamId}
        bbClanExtras={bbClanExtras}
      />
    </main>
  );
}
