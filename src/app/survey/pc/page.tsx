import { getSession } from "@/lib/auth";
import { redirect } from "next/navigation";
import { PcSurveyForm } from "@/components/PcSurveyForm";

export default async function PcSurveyPage() {
  const session = await getSession();
  if (!session?.user?.steamId) redirect("/");

  return (
    <main>
      <section className="hero">
        <p className="eyebrow">BlackBerry</p>
        <h1>Опрос ПК</h1>
        <p className="lead">
          Собираем железо и часы в Squad по каждому игроку клана. Заполни один
          раз — можно править позже. Данные уходят в общую таблицу на Plaza.
        </p>
      </section>
      <PcSurveyForm />
    </main>
  );
}
