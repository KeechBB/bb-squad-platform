import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { canBookClanWar, isAdmin } from "@/lib/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.steamId) {
    return NextResponse.json({ admin: false, cwBook: false }, { status: 401 });
  }
  const steamId = session.user.steamId;
  const [admin, cwBook] = await Promise.all([
    isAdmin(steamId),
    canBookClanWar(steamId),
  ]);
  return NextResponse.json({ admin, cwBook });
}
