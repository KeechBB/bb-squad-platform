import { prisma } from "@/lib/prisma";
import { isBuiltinSuperAdmin, isBuiltinDeputy } from "@/lib/admin";
import type { ClanRole } from "@/lib/clan";

export type PcSurveyPayload = {
  cpu: string;
  gpu: string;
  fpsApprox: string;
  ramAmount: string;
  ramType: string;
  joinedClanYm: string;
  squadHours: string;
};

const MAX = 120;

export function cleanPcField(v: unknown, max = MAX): string {
  return String(v ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

export function parsePcSurveyBody(body: Record<string, unknown>): {
  ok: true;
  data: PcSurveyPayload;
} | { ok: false; error: string } {
  const cpu = cleanPcField(body.cpu);
  const gpu = cleanPcField(body.gpu);
  const fpsApprox = cleanPcField(body.fpsApprox, 40);
  const ramAmount = cleanPcField(body.ramAmount, 40);
  const ramType = cleanPcField(body.ramType, 40);
  const joinedClanYm = cleanPcField(body.joinedClanYm, 20);
  const squadHours = cleanPcField(body.squadHours, 40);

  if (!cpu) return { ok: false, error: "Укажи процессор" };
  if (!gpu) return { ok: false, error: "Укажи видеокарту" };
  if (!fpsApprox) return { ok: false, error: "Укажи примерно FPS в игре" };
  if (!ramAmount) return { ok: false, error: "Укажи объём ОЗУ" };
  if (!ramType) return { ok: false, error: "Укажи тип памяти (DDR4/DDR5…)" };
  if (!joinedClanYm) return { ok: false, error: "Укажи месяц и год вступления" };
  if (!squadHours) return { ok: false, error: "Укажи часы в Squad" };

  return {
    ok: true,
    data: { cpu, gpu, fpsApprox, ramAmount, ramType, joinedClanYm, squadHours },
  };
}

/** BB clan member (any role) may fill the survey. */
export async function findBbMembership(userId: string) {
  return prisma.clanMember.findFirst({
    where: {
      userId,
      clan: { tag: "BB", isExternal: false },
    },
    select: {
      id: true,
      role: true,
      joinedAt: true,
      clanId: true,
      user: {
        select: {
          id: true,
          nick: true,
          name: true,
          steamName: true,
          steamId: true,
        },
      },
    },
  });
}

export function canExportPcSurvey(
  steamId: string | null | undefined,
  clanRole: ClanRole | null | undefined,
  appRole?: string | null,
): boolean {
  if (isBuiltinSuperAdmin(steamId) || isBuiltinDeputy(steamId)) return true;
  if (appRole === "ADMIN" || appRole === "SUPER_ADMIN" || appRole === "DEPUTY" || appRole === "HR") {
    return true;
  }
  return clanRole === "LEADER" || clanRole === "DEPUTY" || clanRole === "MAIN";
}

export function joinedYmFromDate(d: Date | null | undefined): string {
  if (!d) return "";
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  return `${m}.${y}`;
}

export function csvEscape(v: string): string {
  if (/[",\n\r]/.test(v)) return `"${v.replace(/"/g, '""')}"`;
  return v;
}

export type PcSurveyRow = {
  nick: string;
  name: string;
  steamId: string;
  clanRole: string;
  filled: boolean;
  cpu: string;
  gpu: string;
  fpsApprox: string;
  ramAmount: string;
  ramType: string;
  joinedClanYm: string;
  squadHours: string;
  updatedAt: string;
};

/** All BB members + survey answers (empty if not filled). */
export async function loadPcSurveyRoster(): Promise<PcSurveyRow[]> {
  const members = await prisma.clanMember.findMany({
    where: { clan: { tag: "BB", isExternal: false } },
    orderBy: [{ role: "asc" }, { joinedAt: "asc" }],
    select: {
      role: true,
      joinedAt: true,
      user: {
        select: {
          id: true,
          nick: true,
          name: true,
          steamName: true,
          steamId: true,
          pcSurvey: true,
        },
      },
    },
  });

  return members.map((m) => {
    const s = m.user.pcSurvey;
    return {
      nick: m.user.nick || m.user.steamName || "—",
      name: m.user.name || "",
      steamId: m.user.steamId || "",
      clanRole: m.role,
      filled: Boolean(s),
      cpu: s?.cpu || "",
      gpu: s?.gpu || "",
      fpsApprox: s?.fpsApprox || "",
      ramAmount: s?.ramAmount || "",
      ramType: s?.ramType || "",
      joinedClanYm: s?.joinedClanYm || joinedYmFromDate(m.joinedAt),
      squadHours: s?.squadHours || "",
      updatedAt: s?.updatedAt ? s.updatedAt.toISOString() : "",
    };
  });
}

export function rowsToCsv(rows: PcSurveyRow[]): string {
  const header = [
    "Ник",
    "Имя",
    "SteamID",
    "Роль",
    "Заполнил",
    "Процессор",
    "Видеокарта",
    "FPS",
    "ОЗУ",
    "Тип памяти",
    "Вступление",
    "Часы SQ",
    "Обновлено",
  ];
  const lines = [
    header.join(","),
    ...rows.map((r) =>
      [
        r.nick,
        r.name,
        r.steamId,
        r.clanRole,
        r.filled ? "да" : "нет",
        r.cpu,
        r.gpu,
        r.fpsApprox,
        r.ramAmount,
        r.ramType,
        r.joinedClanYm,
        r.squadHours,
        r.updatedAt,
      ]
        .map(csvEscape)
        .join(","),
    ),
  ];
  // BOM so Excel opens UTF-8 correctly
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}
