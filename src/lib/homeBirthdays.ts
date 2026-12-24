import { prisma } from "@/lib/prisma";
import { mskYmd } from "@/lib/eventDay";

export type HomeBirthday = {
  nick: string;
  when: string;
  days: number;
};

const MONTHS = [
  "января",
  "февраля",
  "марта",
  "апреля",
  "мая",
  "июня",
  "июля",
  "августа",
  "сентября",
  "октября",
  "ноября",
  "декабря",
];

function ymdParts(ymd: string) {
  const [y, m, d] = ymd.split("-").map(Number);
  return { y, m, d };
}

function addDays(ymd: string, days: number): string {
  const { y, m, d } = ymdParts(ymd);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function birthMonthDay(birth: Date): { m: number; d: number } {
  // В базе дата лежит полуночью, без сдвига пояса.
  return { m: birth.getUTCMonth() + 1, d: birth.getUTCDate() };
}

function whenLabel(days: number, month: number, day: number): string {
  if (days === 0) return "сегодня";
  if (days === 1) return "завтра";
  return `${day} ${MONTHS[month - 1]}`;
}

/** Дни рождения участников BlackBerry на ближайшие 7 дней, включая сегодня. */
export async function listHomeBirthdays(): Promise<HomeBirthday[]> {
  const today = mskYmd();
  const rows = await prisma.clanMember.findMany({
    where: {
      clan: { tag: "BB", isExternal: false },
      user: { birthDate: { not: null } },
    },
    select: {
      user: { select: { nick: true, steamName: true, birthDate: true } },
    },
  });

  const out: HomeBirthday[] = [];
  for (const row of rows) {
    const birth = row.user.birthDate;
    const nick = (row.user.nick || row.user.steamName || "").trim();
    if (!birth || !nick) continue;
    const { m, d } = birthMonthDay(birth);
    for (let days = 0; days < 7; days++) {
      const ymd = addDays(today, days);
      const parts = ymdParts(ymd);
      const leap =
        (parts.y % 4 === 0 && parts.y % 100 !== 0) || parts.y % 400 === 0;
      const leapFallback =
        !leap && m === 2 && d === 29 && parts.m === 2 && parts.d === 28;
      if ((parts.m === m && parts.d === d) || leapFallback) {
        out.push({
          nick,
          days,
          when: whenLabel(days, parts.m, parts.d),
        });
        break;
      }
    }
  }
  out.sort((a, b) => a.days - b.days || a.nick.localeCompare(b.nick, "ru"));
  return out;
}
