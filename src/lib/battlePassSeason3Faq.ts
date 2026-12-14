/**
 * FAQ уровня BP S3 — только блок «Как считается» (читабельно, с подсветкой).
 */
import type { BpLevel, BpReward } from "@/lib/battlePass";

const TEAM_SWAP =
  "Смена команды после 5-й минуты матча → этот матч не в зачёт (антиабуз).";

export type S3FaqPart = { t: string; hl?: boolean };
export type S3FaqLine = { parts: S3FaqPart[] };

export type S3FaqBlock = {
  title: string;
  lines: S3FaqLine[];
};

function line(...parts: S3FaqPart[]): S3FaqLine {
  return { parts };
}
function t(s: string): S3FaqPart {
  return { t: s };
}
function hl(s: string): S3FaqPart {
  return { t: s, hl: true };
}

/** Только «Как считается» (+ нюансы подсчёта). Остальное — в шапке FAQ / превью справа. */
export function buildS3LevelFaq(
  level: BpLevel,
  _reward: BpReward | undefined,
  _opts: {
    status: "current" | "done" | "locked";
    progressCurrent: number;
    progressTarget: number;
  }
): S3FaqBlock[] {
  return [
    {
      title: "Как считается",
      lines: [...howCounted(level), ...nuancesFor(level)],
    },
  ];
}

function howCounted(level: BpLevel): S3FaqLine[] {
  const u = level.unit.toLowerCase();
  const task = level.task.toLowerCase();

  if (u.includes("матч") && task.includes("сыграть")) {
    return [
      line(
        t("Считаются отдельные матчи на "),
        hl("PB1 / PB2 / TR1–TR5"),
        t(", закрытые пока уровень открыт.")
      ),
      line(t("Один и тот же матч "), hl("дважды не копится"), t(".")),
      line(
        t("Матч в зачёт только при "),
        hl("≥80% времени"),
        t(" в раунде. SEED не считается.")
      ),
    ];
  }
  if (u.includes("побед")) {
    const out: S3FaqLine[] = [
      line(
        t("Победа = твоя команда выиграла раунд по "),
        hl("тикетам"),
        t(" / условиям режима.")
      ),
      line(hl(TEAM_SWAP)),
    ];
    if (task.includes("подряд")) {
      out.push(
        line(
          t("Подряд: "),
          hl("поражение или незачёт"),
          t(" сбрасывает серию в ноль.")
        )
      );
    } else {
      out.push(line(t("Нужна "), hl("одна победа"), t(" (или число из задания).")));
    }
    return out;
  }
  if (u.includes("нок")) {
    return [
      line(
        t("Нок = противник ушёл в «раненого» от "),
        hl("твоего урона"),
        t(" (до добивания).")
      ),
      line(
        t("Число ноков нужно набрать "),
        hl("в одном матче"),
        t(", не накопительно по сезону.")
      ),
      line(
        t("Серверы: "),
        hl("PB1 / PB2 / TR1–TR5"),
        t(" · матч "),
        hl("≥80%"),
        t(".")
      ),
    ];
  }
  if (u.includes("убийств")) {
    const out: S3FaqLine[] = [
      line(
        t("Убийство = "),
        hl("финальный килл (не нок)"),
        t(". Считается из лога матча.")
      ),
    ];
    if (task.includes("накопительно")) {
      out.push(
        line(
          hl("Накопительно"),
          t(": сумма киллов со всех зачтённых матчей, пока уровень открыт.")
        )
      );
    } else {
      out.push(
        line(
          t("В одном матче: всё число нужно закрыть "),
          hl("за одну катку"),
          t(".")
        )
      );
    }
    out.push(
      line(
        t("Серверы: "),
        hl("PB1 / PB2 / TR1–TR5"),
        t(" · матч "),
        hl("≥80%"),
        t(".")
      )
    );
    return out;
  }
  if (u.includes("ревайв")) {
    const out: S3FaqLine[] = [
      line(
        t("Ревайв = "),
        hl("успешное поднятие"),
        t(" союзника медиком / китом с ревом.")
      ),
    ];
    if (task.includes("накопительно")) {
      out.push(
        line(
          hl("Накопительно"),
          t(": сумма ревов, пока уровень открыт.")
        )
      );
    } else {
      out.push(
        line(
          t("В одном матче: закрой число ревов "),
          hl("за одну катку"),
          t(".")
        )
      );
    }
    out.push(
      line(
        t("Серверы: "),
        hl("PB1 / PB2 / TR1–TR5"),
        t(" · матч "),
        hl("≥80%"),
        t(".")
      )
    );
    return out;
  }
  if (u.includes("пехоток")) {
    return [
      line(
        t("Пехотка = "),
        hl("лёгкая техника"),
        t(": logi, транспорт, лёгкие вооружённые.")
      ),
      line(
        t("Не считаются: "),
        hl("MRAP, БТР/БМП, танки"),
        t(".")
      ),
      line(
        hl("Накопительно"),
        t(" на уровне · любая фракция противника.")
      ),
    ];
  }
  if (u.includes("сопл")) {
    return [
      line(
        t("Сопля = "),
        hl("logi-грузовик с припасами"),
        t(" (логистика).")
      ),
      line(
        t("Не путать с пехоткой/MRAP/БТР: "),
        hl("только logi"),
        t(".")
      ),
      line(
        t("Засчитывается, если килл техники "),
        hl("за тобой в логе"),
        t(".")
      ),
    ];
  }
  if (u.includes("бтр")) {
    return [
      line(
        t("БТР / БМП = техника класса "),
        hl("APC / IFV"),
        t(".")
      ),
      line(
        hl("MRAP и танк"),
        t(" сюда не входят.")
      ),
    ];
  }
  if (u.includes("танк")) {
    return [
      line(
        t("Танк = "),
        hl("основной боевой танк (MBT)"),
        t(".")
      ),
      line(
        t("БТР/БМП и лёгкая техника "),
        hl("не засчитываются"),
        t(" как танк.")
      ),
    ];
  }
  if (u.includes("карт")) {
    return [
      line(
        t("Нужны карты из пула уровня (см. ниже). Любой режим · "),
        hl("≥80%"),
        t(".")
      ),
      line(
        hl("Накопительно"),
        t(": две разные катки на подходящих картах.")
      ),
      line(
        t("Серверы: "),
        hl("PB1 / PB2 / TR1–TR5"),
        t(".")
      ),
    ];
  }
  if (u.includes("mvp")) {
    return [
      line(
        t("MVP из итогов матча на наших серверах (как на сайте).")
      ),
      line(
        t("Подходит "),
        hl("MVP Убийца"),
        t(" или "),
        hl("MVP Медик"),
        t(" — любой один.")
      ),
    ];
  }
  return [
    line(
      t("Прогресс из логов матчей на "),
      hl("PB1 / PB2 / TR1–TR5"),
      t(".")
    ),
    line(
      t("Матч в зачёт при "),
      hl("≥80% времени"),
      t(" в раунде.")
    ),
  ];
}

function nuancesFor(level: BpLevel): S3FaqLine[] {
  const out: S3FaqLine[] = [];
  const task = level.task.toLowerCase();

  if (task.includes("зимн") || task.includes("лесн") || level.level === 12) {
    out.push(
      line(
        t("Зимние: "),
        hl("Belaya, Mestia, Goose Bay"),
        t(".")
      ),
      line(
        t("Лесные: "),
        hl("Gorodok, Fool’s Road, Black Coast, Harju"),
        t("; Yehorivka — поля с перелесками.")
      ),
      line(
        t("В пуле уровня: "),
        hl("Narva, Yehorivka, Gorodok, Mestia, Black Coast, Belaya"),
        t(".")
      )
    );
  }
  if (task.includes("≤2 смерт") || task.includes("≤3 смерт")) {
    out.push(
      line(
        t("Смерти — "),
        hl("твои смерти"),
        t(" в матче (give up / bleedout / респаун).")
      ),
      line(t("Ноки союзников на тебя не влияют."))
    );
  }
  if (task.includes("победа команды") || task.includes("и победа")) {
    out.push(
      line(
        t("Нужно и число из задания, и "),
        hl("победа команды"),
        t(" в этом же матче.")
      ),
      line(hl(TEAM_SWAP))
    );
  }
  if (task.includes("разниц") && task.includes("тикет")) {
    out.push(
      line(
        t("Разница тикетов = ваши минус вражеские в конце. Нужна "),
        hl("строго больше порога"),
        t(" из задания.")
      ),
      line(t("Пример: 300:150 → разница "), hl("150"), t(".")),
      line(hl(TEAM_SWAP))
    );
  }
  if (task.includes("подряд") && !uIncludesWin(level)) {
    out.push(
      line(
        hl("Любой проигрыш или незачёт"),
        t(" обнуляет серию побед.")
      )
    );
  }
  if (level.level === 1) {
    out.push(
      line(
        t("Первый уровень — просто "),
        hl("полноценный матч"),
        t(" (≥80%, не SEED).")
      )
    );
  }
  if (level.level === 25) {
    out.push(
      line(
        t("Финал: статуэтка уходит на "),
        hl("полку профиля"),
        t(" — поставь в слот кастомизации.")
      )
    );
  }
  return out;
}

function uIncludesWin(level: BpLevel): boolean {
  return level.unit.toLowerCase().includes("побед");
}
