/**
 * FAQ выбранного уровня BP S3 — одно окно:
 * заголовок → пункты → «Как считается».
 */
import type { BpLevel, BpReward } from "@/lib/battlePass";

const TEAM_SWAP =
  "Смена команды после 5-й минуты матча → этот матч не в зачёт.";

export type S3LevelFaq = {
  title: string;
  bullets: string[];
  howTitle: string;
  how: string[];
};

export function buildS3LevelFaq(
  level: BpLevel,
  reward: BpReward | undefined,
  opts: {
    status: "current" | "done" | "locked";
    progressCurrent: number;
    progressTarget: number;
  }
): S3LevelFaq {
  // Ур. 1 — регистрация на сайте (уже зареган → сразу ур. 2).
  if (level.level === 1) {
    const statusLine =
      opts.status === "current"
        ? "Сейчас это твой активный уровень."
        : opts.status === "done"
          ? "Уровень уже закрыт."
          : "Уровень ещё закрыт.";
    return {
      title: `Уровень ${level.level} · ${level.title}`,
      bullets: [
        `Задание: ${level.task}`,
        statusLine,
        reward
          ? `Награда: ${reward.amount?.toLocaleString("ru-RU") ?? "5 000"} B$ на личный баланс.`
          : "Награда: 5 000 B$ на личный баланс.",
      ],
      howTitle: "Как считается",
      how: [
        "Заполни анкету профиля (регистрация на сайте).",
        "Уже зарегистрирован — уровень закрывается сразу, открывается ур. 2.",
      ],
    };
  }

  const statusLine =
    opts.status === "current"
      ? "Сейчас это твой активный уровень."
      : opts.status === "done"
        ? "Уровень уже закрыт."
        : "Уровень ещё закрыт: сначала закрой предыдущие по порядку.";

  const rewardLine = reward
    ? reward.kind === "bbc"
      ? `Награда: ${reward.amount?.toLocaleString("ru-RU") ?? "10 000"} BBC на личный баланс.`
      : reward.kind === "bd"
        ? `Награда: ${reward.amount?.toLocaleString("ru-RU") ?? "1 000"} B$ (черничные доллары) на личный баланс.`
        : reward.kind === "bg"
          ? "Награда: случайный фон профиля из каталога."
          : reward.kind === "customize"
            ? `Награда: нашивка «${reward.name}» в кастомизацию.`
            : reward.kind === "medal"
              ? `Награда: статуэтка «${reward.name}» на полку профиля.`
              : `Награда: ${reward.name}.`
    : "Награды нет — просто открывает следующий уровень.";

  const bullets = [
    `Задание: ${level.task}`,
    `Прогресс: ${opts.progressCurrent}/${opts.progressTarget} ${level.unit}`,
    statusLine,
    rewardLine,
    "Где играть: PB1 и PB2 (зачёт живой). TR1–TR5 — в продукте; feed в скорер подключаем отдельно. Матч ≥80%. SEED не считается.",
  ];

  const how = [...howCounted(level), ...nuancesFor(level)];

  return {
    title: `Уровень ${level.level} · ${level.title}`,
    bullets,
    howTitle: "Как считается",
    how,
  };
}

function howCounted(level: BpLevel): string[] {
  const u = level.unit.toLowerCase();
  const task = level.task.toLowerCase();

  if (u.includes("матч") && task.includes("сыграть")) {
    return [
      "Считаются отдельные матчи при открытом этом уровне.",
      "Один матч дважды не копится.",
      "Зашёл на пару минут и вышел — не зачёт (≥80% раунда).",
    ];
  }
  if (u.includes("побед")) {
    return [
      "Победа = твоя команда выиграла раунд.",
      TEAM_SWAP,
      task.includes("подряд")
        ? "Подряд: поражение или незачёт обнуляет серию."
        : "Нужно число побед из задания.",
    ];
  }
  if (u.includes("нок")) {
    return [
      "Нок = противник ушёл в «раненого» от твоего урона (до добивания).",
      task.includes("накопительно")
        ? "Накопительно: сумма ноков, пока уровень открыт."
        : "В одном матче: всё число за одну катку.",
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
      "Ревайв = успешное поднятие союзника.",
      task.includes("накопительно")
        ? "Накопительно: сумма ревов, пока уровень открыт."
        : "В одном матче: закрой число ревов за одну катку.",
    ];
  }
  if (u.includes("пехоток")) {
    return [
      "Пехотка = лёгкая техника: logi, транспорт, лёгкие вооружённые.",
      "Не считаются: MRAP, БТР/БМП, танки.",
      "Накопительно на уровне.",
    ];
  }
  if (u.includes("сопл")) {
    return [
      "Сопля = только logi с припасами.",
      "Не пехотка / MRAP / БТР.",
      "Килл техники должен быть за тобой в логе.",
    ];
  }
  if (u.includes("бтр")) {
    return [
      "БТР / БМП = APC / IFV.",
      "MRAP и танк сюда не входят.",
    ];
  }
  if (u.includes("танк")) {
    return [
      "Танк = основной боевой танк (MBT).",
      "БТР/БМП и лёгкая техника не считаются танком.",
    ];
  }
  if (u.includes("карт")) {
    return [
      "Зимние: Belaya, Mestia, Goose Bay.",
      "Лесные: Gorodok, Fool’s Road, Black Coast, Harju; Yehorivka — поля с перелесками.",
      "В пуле уровня: Narva, Yehorivka, Gorodok, Mestia, Black Coast, Belaya · любой режим · ≥80%.",
    ];
  }
  if (u.includes("mvp")) {
    return [
      "MVP с итогов матча на наших серверах.",
      "Подойдёт MVP Убийца или MVP Медик — любой один.",
    ];
  }
  return [
    "Прогресс из логов матчей на серверах клана.",
    "Матч в зачёт при ≥80% времени в раунде.",
  ];
}

function nuancesFor(level: BpLevel): string[] {
  const out: string[] = [];
  const task = level.task.toLowerCase();

  if (task.includes("≤2 смерт") || task.includes("≤3 смерт")) {
    out.push(
      "Смерти — только твои (give up / bleedout / респаун после смерти)."
    );
  }
  if (task.includes("победа команды") || task.includes("и победа")) {
    out.push(
      "Нужны и цифры задания, и победа команды в том же матче.",
      TEAM_SWAP
    );
  }
  if (task.includes("разниц") && task.includes("тикет")) {
    out.push(
      "Разница тикетов = ваши минус вражеские в конце раунда (строго больше порога).",
      TEAM_SWAP
    );
  }
  if (level.level === 25) {
    out.push("Финал: статуэтка на полку профиля — поставь в слот кастомизации.");
  }
  return out;
}
