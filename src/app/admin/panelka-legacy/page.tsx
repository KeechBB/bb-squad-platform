import { redirect } from "next/navigation";
import { AdminPanelka } from "@/components/AdminPanelka";
import { getSession } from "@/lib/auth";
import { getUserRole, isAdmin, syncBuiltinAdmins } from "@/lib/admin";
import { canAccessPanelka, panelkaAllowedKeys } from "@/lib/roles";
import "../panelka/panelka.css";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Старая панель серверов · BlackBerry Squad",
};

export default async function PanelkaLegacyPage() {
  const session = await getSession();
  if (!session?.user?.steamId) redirect("/");
  await syncBuiltinAdmins();
  if (!(await isAdmin(session.user.steamId))) redirect("/profile");
  const role = await getUserRole(session.user.steamId);
  if (!canAccessPanelka(role)) redirect("/admin");
  const allowedKeys = panelkaAllowedKeys(role);
  return (
    <main className="panelka-page">
      <AdminPanelka
        backHref="/admin/panelka"
        backLabel="К новой панели"
        allowedKeys={allowedKeys ? [...allowedKeys] : null}
      />
    </main>
  );
}
