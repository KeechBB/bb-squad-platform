import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { getActivePublicVipForSteam } from "@/lib/panelkaVipBan";
import { VIP_PLAN_LABEL, type VipPlanId } from "@/lib/vipCatalog";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const PLAN_META: Record<
  VipPlanId,
  { title: string; server: string; icon: string; accent: string }
> = {
  pb1: {
    title: "Яблоко",
    server: "Фруктовый сад #1",
    icon: "/vip/apple.svg",
    accent: "is-pb1",
  },
  pb2: {
    title: "Киви",
    server: "Фруктовый сад #2",
    icon: "/vip/kiwi.svg",
    accent: "is-pb2",
  },
  both: {
    title: "Банан",
    server: "Оба сада · PB1 + PB2",
    icon: "/vip/banana.svg",
    accent: "is-both",
  },
};

/** GET /api/vip/status — активный VIP текущего Steam-аккаунта. */
export async function GET() {
  const session = await getServerSession(authOptions);
  const steamId = session?.user?.steamId;
  if (!steamId) {
    return NextResponse.json({ ok: true, authed: false, active: false });
  }

  const vip = await getActivePublicVipForSteam(steamId);
  if (!vip) {
    return NextResponse.json({ ok: true, authed: true, active: false });
  }

  const planId = vip.serversScope as VipPlanId;
  const meta = PLAN_META[planId] || PLAN_META.pb1;

  return NextResponse.json({
    ok: true,
    authed: true,
    active: true,
    planId,
    title: meta.title,
    planLabel: VIP_PLAN_LABEL[planId] || meta.title,
    server: meta.server,
    icon: meta.icon,
    accent: meta.accent,
    forever: vip.forever,
    startsAt: vip.startsAt,
    endsAt: vip.endsAt,
    termLabel: vip.termLabel,
    serversScopeLabel: vip.serversScopeLabel,
  });
}
