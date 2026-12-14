import { notFound } from "next/navigation";
import { getSession } from "@/lib/auth";
import { isBuiltinSuperAdmin } from "@/lib/admin";
import { ReplayViewer } from "@/components/ReplayViewer";
import { getReplay } from "@/lib/replays";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }> };

export default async function ReplayDetailPage({ params }: Props) {
  const session = await getSession();
  // Beta: только Keech. Остальным — как будто раздела нет.
  if (!isBuiltinSuperAdmin(session?.user?.steamId)) notFound();

  const { id } = await params;
  const data = getReplay(id);
  if (!data) notFound();

  return (
    <main className="replay-page replay-page-stage">
      <ReplayViewer data={data} />
    </main>
  );
}
