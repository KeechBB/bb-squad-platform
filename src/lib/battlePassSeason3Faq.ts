/**
 * FAQ-текст для выбранного уровня BP S3 — без «а как считается?».
 */
import type { BpLevel, BpReward } from "@/lib/battlePass";

const SERVERS =
  "Зачёт только на серверах клана: PB1, PB2, TR1–TR5. Другие серверы Squad не считаются.";

const TIME80 =
  "Матч в зачёт, если ты провёл в нём ≥80% времени раунда. Зашёл на 2 минуты и вышел — не считается.";

const SEED = "SEED / разминочные карты без полноценного раунда в зачёт не идут.";

const TEAM_SWAP =
  "Смена команды после 5-й минуты матча → этот матч не в зачёт (антиабуз).";

export type S3FaqBlock = {
  title: string;
  bullets: string[];
};

export function buildS3LevelFaq(
  level: BpLevel,
  reward: BpReward | undefined,
  opts: {
    status: "current" | "done" | "locked";
    progressCurrent: number;
    progressTarget: number;
  }
): S3FaqBlock[] {
  const blocks: S3FaqBlock[] = [];

  blocks.push({
    title: `Уровень ${level.level} · ${level.title}`,
    bullets: [
      `Задание: ${level.task}`,
      `Прогресс: ${opts.progressCurrent}/${opts.progressTarget} ${level.unit}`,
      opts.status === "current"
        ? "Сейчас это твой активный уровень — крути задание, пока не закроешь."
        : opts.status === "done"
          ? "Уровень уже закрыт. Можно листать FAQ и смотреть награды дальше."
          : "Уровень ещё закрыт: сначала закрой предыдущие по порядку.",
    ],
  });

  blocks.push({
    title: "Где играть",
    bullets: [SERVERS, TIME80, SEED],
  });

  const how = howCounted(level);
  if (how.length) {
    blocks.push({ title: "Как считается", bullets: how });
  }

  const nuances = nuancesFor(level);
  if (nuances.length) {
    blocks.push({ title: "Нюансы", bullets: nuances });
  }

  if (reward) {
    blocks.push({
      title: "Награда за уровень",
      bullets: [
        `${reward.name} (${reward.short})`,
        reward.preview || reward.hover || "Выдаётся при закрытии уровня.",
        reward.kind === "bbc"
          ? "BBC падают на личный баланс черничных монет."
          : reward.kind === "bd"
            ? "B$ (черничные доллары) — на личный баланс $."
            : reward.kind === "bg"
              ? "Случайный фон из каталога фонов профиля. Если какой-то уже есть — попадётся другой."
              : reward.kind === "customize"
                ? "Нашивка уходит в инвентарь кастомизации профиля (у ника)."
                : reward.kind === "medal"
                  ? "Статуэтка — в инвентарь полки профиля; поставь её в слот полки."
                  : "Смотри описание награды выше.",
      ],
    });
  } else {
    blocks.push({
      title: "Награда за уровень",
      bullets: ["На этом уровне награды нет — просто открывает следующий."],
    });
  }

  if (level.hint) {
    blocks.push({
      title: "Подсказка с трека",
      bullets: [level.hint],
    });
  }

  return blocks;
}

function howCounted(level: BpLevel): string[] {
  const u = level.unit.toLowerCase();
  const task = level.task.toLowerCase();

  if (u.includes("матч") && task.includes("сыграть")) {
    return [
      "Считаются отдельные матчи, закрытые при открытом этом уровне.",
      "Один и тот же матч дважды не копится.",
      TIME80,
    ];
  }
  if (u.includes("побед")) {
    return [
      "Победа = твоя команда выиграла раунд по тикетам / условиям режима.",
      TEAM_SWAP,
      task.includes("подряд")
        ? "Подряд: поражение или незачтённый матч сбрасывает серию в ноль."
        : "Достаточно одной победы (или числа из задания).",
    ];
  }
  if (u.includes("нок")) {
    return [
      "Нок = противник ушёл в состояние «раненого» от твоего урона (до добивания).",
      "Нужно набрать число ноков в одном матче (не накопительно по сезону), если в задании «за один матч».",
    ];
  }
  if (u.includes("убийств")) {
    return [
      "Убийство = финальный килл (не нок). Считается из лога матча.",
      task.includes("накопительно")
        ? "Накопительно: сумма киллов со всех зачтённых матчей, пока уровень открыт."
        : "В одном матче: всё число нужно закрыть за одну катку.",
    ];
  }
  if (u.includes("ревайв")) {
    return [
      "Ревайв = успешное поднятие союзника медиком / китом с ревом.",
      task.includes("накопительно")
        ? "Накопительно: сумма ревов, пока уровень открыт."
        : "В одном матче: закрой число ревов за одну катку.",
    ];
  }
  if (u.includes("пехоток")) {
    return [
      "Пехотка = лёгкая техника: logi, транспорт, лёгкие вооружённые машины.",
      "Не считаются: MRAP, БТР/БМП (IFV/APC), танки.",
      "Накопительно на уровне, любая фракция противника.",
    ];
  }
  if (u.includes("сопл")) {
    return [
      "Сопля = logi-грузовик с припасами (логистика).",
      "Не путать с пехоткой/MRAP/БТР: только logi.",
      "Уничтожение засчитывается тебе, если килл техники за тобой в логе.",
    ];
  }
  if (u.includes("бтр")) {
    return [
      "БТР / БМП = техника класса APC / IFV.",
      "MRAP и основной боевой танк сюда не входят.",
    ];
  }
  if (u.includes("танк")) {
    return [
      "Танк = основной боевой танк (MBT).",
      "БТР/БМП и лёгкая техника не засчитываются как танк.",
    ];
  }
  if (u.includes("карт")) {
    return [
      "Нужны карты из списка уровня (см. нюансы / подсказку).",
      "Любой режим на этой карте · матч ≥80%.",
      "Накопительно: две разные катки на подходящих картах.",
    ];
  }
  if (u.includes("mvp")) {
    return [
      "MVP берётся из итогов матча на наших серверах (как на сайте в MVP).",
      "Для этого уровня подходит MVP Убийца или MVP Медик — любой один.",
    ];
  }
  return [
    "Считается прогресс из логов матчей на серверах клана.",
    TIME80,
  ];
}

function nuancesFor(level: BpLevel): string[] {
  const out: string[] = [];
  const task = level.task.toLowerCase();

  if (task.includes("зимн") || task.includes("лесн") || level.level === 12) {
    out.push(
      "Зимние: Belaya, Mestia, Goose Bay (снег).",
      "Лесные / зелёные: Gorodok, Fool’s Road, Black Coast, Harju; Yehorivka — поля с перелесками.",
      "В пуле уровня сейчас: Narva, Yehorivka, Gorodok, Mestia, Black Coast, Belaya (Narva — скорее город, но в пуле)."
    );
  }
  if (task.includes("≤2 смерт") || task.includes("≤3 смерт")) {
    out.push(
      "Смерти — твои смерти в матче (give up / bleedout / респаун после смерти).",
      "Ноки союзников на тебя не влияют."
    );
  }
  if (task.includes("победа команды") || task.includes("и победа")) {
    out.push(
      "Нужно и выполнить числовой кусок задания, и чтобы команда выиграла этот же матч.",
      TEAM_SWAP
    );
  }
  if (task.includes("разниц") && task.includes("тикет")) {
    out.push(
      "Разница тикетов = ваши тикеты минус тикеты врага в конце раунда.",
      "Пример: 300:150 → разница 150. Нужна разница строго больше порога из задания.",
      TEAM_SWAP
    );
  }
  if (task.includes("подряд")) {
    out.push("Любой проигрыш или незачётный матч обнуляет серию побед.");
  }
  if (level.level === 1) {
    out.push("Первый уровень — просто зайти и отыграть полноценный матч.");
  }
  if (level.level === 25) {
    out.push(
      "Финал сезона: после закрытия получишь статуэтку на полку профиля.",
      "Поставь её в слот полки в кастомизации, чтобы висели у всех на профиле."
    );
  }
  return out;
}
