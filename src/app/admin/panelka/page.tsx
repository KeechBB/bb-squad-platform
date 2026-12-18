import { redirect } from "next/navigation";
import { AdminPanelkaNavy } from "@/components/AdminPanelkaNavy";
import { getSession } from "@/lib/auth";
import { getUserRole, isAdmin, syncBuiltinAdmins } from "@/lib/admin";
import { canAccessPanelka, panelkaAllowedKeys } from "@/lib/roles";
import "./panelka.css";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Панель серверов · BlackBerry Squad",
};

export default async function PanelkaPage() {
  const session = await getSession();
  if (!session?.user?.steamId) redirect("/");
  await syncBuiltinAdmins();
  if (!(await isAdmin(session.user.steamId))) redirect("/profile");
  const role = await getUserRole(session.user.steamId);
  if (!canAccessPanelka(role)) redirect("/admin");
  const allowedKeys = panelkaAllowedKeys(role);
  return (
    <main className="panelka-page">
      <AdminPanelkaNavy
        backHref="/admin"
        backLabel="К админке"
        allowedKeys={allowedKeys ? [...allowedKeys] : null}
      />
    </main>
  );
}
