import { getSession } from "@/lib/auth";
import {
  assignableRoles,
  canAccessPanelka,
  canChangeRole,
  canDeleteUser,
  effectiveRole,
  getUserRole,
  isAdmin,
  isBuiltinSuperAdmin,
  isPublicPanelRole,
  isTrainingPanelRole,
  syncBuiltinAdmins,
  type AppRole,
} from "@/lib/admin";
import {
  canSendAdminMail,
  canViewSiteVisits,
} from "@/lib/requireAdmin";
import { prisma } from "@/lib/prisma";
import { redirect } from "next/navigation";
import { AdminShell } from "@/components/AdminShell";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function AdminPage() {
  const session = await getSession();
  if (!session?.user?.steamId) redirect("/");
  await syncBuiltinAdmins();
  if (!(await isAdmin(session.user.steamId))) redirect("/profile");

  const actorRole = (await getUserRole(session.user.steamId)) || "USER";
  const publicLimited = isPublicPanelRole(actorRole);
  const trainingLimited = isTrainingPanelRole(actorRole);
  const roleOptions = assignableRoles(actorRole);
  const showSiteVisits = canViewSiteVisits(actorRole) && !trainingLimited;
  const showMail = canSendAdminMail(actorRole);
  const showReserve = showMail;
  const showSeedVipLog = showMail;
  const showVipPurchaseLog = showMail;
  const showServers = canAccessPanelka(actorRole);
  const showTransfers = isBuiltinSuperAdmin(session.user.steamId);

  const users = await prisma.user.findMany({
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      steamId: true,
      steamName: true,
      name: true,
      nick: true,
      age: true,
      role: true,
      profileComplete: true,
      regNo: true,
      createdAt: true,
      lastSeenAt: true,
    },
  });

  const rows = users.map((u) => {
    const role = effectiveRole(u.steamId, u.role as AppRole);
    return {
      id: u.id,
      steamId: u.steamId,
      steamName: u.steamName,
      name: u.name,
      nick: u.nick,
      age: u.age,
      role,
      profileComplete: u.profileComplete,
      regNo: u.regNo,
      createdAt: u.createdAt.toISOString(),
      lastSeenAt: u.lastSeenAt?.toISOString() ?? null,
      canEditRole:
        u.steamId !== session.user.steamId &&
        canChangeRole(actorRole, role, u.steamId),
      canDelete: canDeleteUser(
        actorRole,
        role,
        u.steamId,
        u.steamId === session.user.steamId
      ),
    };
  });

  return (
    <AdminShell
      users={rows}
      roleOptions={roleOptions}
      actorRole={actorRole}
      showSiteVisits={showSiteVisits}
      showReserve={showReserve}
      showMail={showMail}
      showSeedVipLog={showSeedVipLog}
      showVipPurchaseLog={showVipPurchaseLog}
      showServers={showServers}
      showTransfers={showTransfers}
      publicLimited={publicLimited}
      trainingLimited={trainingLimited}
    />
  );
}
