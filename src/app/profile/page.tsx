import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { ProfilePageClient } from "@/components/ProfilePageClient";
import { readStoredProfileView } from "@/lib/profileViewSnapshot";
import { readStoredCareerFeed } from "@/lib/playerCareerFeed";
import { buildProfileShell, type ProfileShellUser } from "@/lib/profileShell";

/**
 * Первый кадр: shell + готовый файл профиля.
 * Клиент повторно читает тот же файл, без пересчёта статы на клике.
 */
export const dynamic = "force-dynamic";

const shellInclude = {
  clanMemberships: {
    include: {
      clan: { select: { id: true, name: true, tag: true, logoUrl: true } },
      title: { select: { name: true } },
    },
  },
  clanInvites: {
    where: { status: "PENDING" as const },
    include: {
      clan: { select: { id: true, name: true, tag: true, logoUrl: true } },
      inviter: { select: { nick: true } },
    },
    orderBy: { createdAt: "desc" as const },
  },
} as const;

export default async function ProfilePage() {
  const session = await getSession();
  const steamId = session?.user?.steamId || "";
  const nick = session?.user?.nick?.trim() || "";

  const me = steamId
    ? await prisma.user.findUnique({
        where: { steamId },
        include: shellInclude,
      })
    : null;

  const [initialView, initialShell, initialCareer] = await Promise.all([
    nick
      ? readStoredProfileView(nick, { live: false }).catch(() => null)
      : Promise.resolve(null),
    me
      ? buildProfileShell(me as ProfileShellUser, {
          isSelf: true,
          avatarUrl: session?.user?.avatarUrl,
          steamAvatar: session?.user?.steamAvatar,
        }).catch(() => null)
      : Promise.resolve(null),
    nick ? readStoredCareerFeed(nick).catch(() => null) : Promise.resolve(null),
  ]);

  return (
    <ProfilePageClient
      initialNick={nick || undefined}
      initialView={initialView}
      initialShell={initialShell}
      initialCareer={initialCareer}
    />
  );
}
