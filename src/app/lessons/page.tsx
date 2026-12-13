import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import {
  canEditKeechLessons,
  canViewKeechLessons,
  listKeechLessons,
} from "@/lib/keechLessons";
import { LessonsClient } from "@/components/LessonsClient";

export const dynamic = "force-dynamic";

export default async function LessonsPage() {
  const session = await getSession();
  if (!session?.user?.steamId) redirect("/?login=1");
  if (!session.user.profileComplete) redirect("/register");
  if (!(await canViewKeechLessons(session.user.id, session.user.steamId))) {
    redirect("/");
  }

  const lessons = await listKeechLessons();
  const canEdit = canEditKeechLessons(session.user.steamId);

  return (
    <LessonsClient initialLessons={lessons} canEdit={canEdit} />
  );
}
