import { CanvasScaleStage } from "@/components/CanvasScaleStage";
import { BP_NY_SCHEDULE } from "@/lib/battlePassSchedule";

/** Публичная заглушка Season 3: «готовимся / в разработке». */
export function BattlePassPreparing() {
  return (
    <CanvasScaleStage contentWidth="full" className="is-bp">
      <main className="bp-page bp-intermission bp-preparing">
        <section className="bp-intermission-card" aria-live="polite">
          <p className="bp-intermission-eyebrow">Season 3 · Новый год</p>
          <h1 className="bp-intermission-title">Battle Pass</h1>
          <p className="bp-intermission-headline">Готовимся</p>
          <p className="bp-intermission-body">
            Новыйдняя смена в саду ещё в разработке.
            <br />
            Собираем награды, модалки и трек сезона — скоро откроем.
          </p>
          <p className="bp-intermission-wait">В разработке</p>
          <p className="bp-intermission-dates">
            План окна · {BP_NY_SCHEDULE.startLabel} — {BP_NY_SCHEDULE.endLabel}
          </p>
        </section>
      </main>
    </CanvasScaleStage>
  );
}
