import { prisma } from "@/lib/prisma";
import { runPanelka } from "@/lib/panelkaRcon";

const STEAM_RE = /^7656\d{13}$/;

/** Роли с авто-камерой: фул (все сервера панели). */
export const STAFF_CAMERA_FULL_ROLES = [
  "SUPER_ADMIN",
  "DEPUTY",
  "HR",
  "PUBLIC_ADMIN",
  "PUBLIC_MOD",
] as const;

/** Роль с авто-камерой только на TR1–TR5. */
export const STAFF_CAMERA_TRAIN_ROLES = ["TRAINING_MOD"] as const;

export const ROLE_CAMERA_NOTE_PREFIX = "role-camera:";

export type CameraScope = "train" | "public" | "full";

export function staffCameraScopeForRole(
  role: string | null | undefined
): CameraScope | null {
  const r = String(role || "").trim().toUpperCase();
  if ((STAFF_CAMERA_FULL_ROLES as readonly string[]).includes(r)) return "full";
  if ((STAFF_CAMERA_TRAIN_ROLES as readonly string[]).includes(r)) return "train";
  return null;
}

export function roleCameraNote(role: string): string {
  return `${ROLE_CAMERA_NOTE_PREFIX}${String(role || "").trim().toUpperCase()}`;
}

export function isRoleCameraNote(note: string | null | undefined): boolean {
  return String(note || "").trim().startsWith(ROLE_CAMERA_NOTE_PREFIX);
}

export type CameraRow = {
  steamId: string;
  nick: string | null;
  byNick: string;
  grantedAt: string | null;
  note: string | null;
  scope: CameraScope;
  source: "cfg";
  panelka?: boolean;
};

export function normalizeCameraScope(raw: unknown): CameraScope | null {
  const s = String(raw || "")
    .trim()
    .toLowerCase();
  if (s === "train" || s === "tr" || s === "training" || s === "tren") return "train";
  if (s === "public" || s === "pub" || s === "pb") return "public";
  if (s === "full" || s === "all" || s === "both" || s === "ful" || s === "фул") return "full";
  return null;
}

export function cameraScopeLabel(scope?: string | null): string {
  if (scope === "full") return "Фул TR+PB";
  if (scope === "train") return "Трен. TR1–TR5";
  return "Паблик PB1/PB2";
}

async function resolveNicks(steamIds: string[]): Promise<Map<string, string>> {
  const ids = [...new Set(steamIds.filter((s) => STEAM_RE.test(s)))];
  const map = new Map<string, string>();
  if (!ids.length) return map;
  const users = await prisma.user.findMany({
    where: { steamId: { in: ids } },
    select: { steamId: true, nick: true, steamName: true },
  });
  for (const u of users) {
    const nick = (u.nick || u.steamName || "").trim();
    if (nick) map.set(u.steamId, nick);
  }
  const missing = ids.filter((id) => !map.has(id));
  if (missing.length) {
    const sessions = await prisma.squadServerSession.findMany({
      where: { steamId: { in: missing }, nickAtJoin: { not: null } },
      select: { steamId: true, nickAtJoin: true, joinedAt: true },
      orderBy: { joinedAt: "desc" },
      take: 800,
    });
    for (const s of sessions) {
      if (map.has(s.steamId)) continue;
      const nick = (s.nickAtJoin || "").trim();
      if (nick) map.set(s.steamId, nick);
    }
  }
  return map;
}

export async function listPublicCameras(): Promise<CameraRow[]> {
  const cfg = (await runPanelka(["cameras-list"], 25000)) as {
    ok?: boolean;
    cameras?: {
      steamId: string;
      byNick?: string;
      grantedAt?: string;
      note?: string;
      name?: string;
      scope?: string;
      panelka?: boolean;
    }[];
    error?: string;
  };
  if (!cfg?.ok) throw new Error(cfg?.error || "не удалось прочитать камеры");
  const list = cfg.cameras || [];
  const nickMap = await resolveNicks(list.map((c) => c.steamId));
  return list.map((c) => ({
    steamId: c.steamId,
    nick:
      (c.name || "").replace(/_/g, " ").trim() ||
      nickMap.get(c.steamId) ||
      null,
    byNick: (c.byNick || "").replace(/_/g, " ") || "—",
    grantedAt: c.grantedAt || null,
    note: (c.note || "").trim() || null,
    scope: normalizeCameraScope(c.scope) || "public",
    source: "cfg" as const,
    panelka: Boolean(c.panelka),
  }));
}

export async function grantPublicCamera(opts: {
  steamId: string;
  nick?: string;
  byNick: string;
  bySteamId?: string;
  note?: string;
  scope: CameraScope;
}): Promise<{ ok: true; reply?: string } | { ok: false; error: string }> {
  if (!STEAM_RE.test(opts.steamId)) {
    return { ok: false, error: "укажи Steam ID" };
  }
  if (opts.scope !== "train" && opts.scope !== "public" && opts.scope !== "full") {
    return { ok: false, error: "выбери: фул / тренировочные / паблик" };
  }
  const res = (await runPanelka(["camera-add", opts.steamId], 45000, {
    byNick: opts.byNick,
    bySteamId: opts.bySteamId || "",
    name: (opts.nick || "").slice(0, 48),
    note: (opts.note || "").slice(0, 120),
    granted: new Date().toISOString().slice(0, 19),
    scope: opts.scope,
  })) as {
    ok?: boolean;
    error?: string;
    reply?: string;
    alreadyStaff?: boolean;
  };
  if (res?.ok === false) {
    return { ok: false, error: res.error || "не выдалось" };
  }
  // Admin/Moderator в Admins.cfg уже даёт freecam — Cameraman не пишется.
  if (res?.alreadyStaff) {
    return { ok: true, reply: res.reply || "уже есть права камеры" };
  }
  try {
    const { verifyPanelkaCfgs } = await import("@/lib/panelkaCfgVerify");
    const check = await verifyPanelkaCfgs({
      focusSteamId: opts.steamId,
      kind: "camera",
    });
    if (!check.ok) {
      console.error("[panelka] camera cfg verify failed", check);
      // Не валим выдачу: cfg уже записан, verify иногда отстаёт / смотрит не тот файл.
      return {
        ok: true,
        reply:
          res?.reply ||
          "камера записана (проверка cfg предупредила)",
      };
    }
  } catch (err) {
    console.error("[panelka] camera cfg verify error", err);
    return {
      ok: true,
      reply: res?.reply || "камера записана (проверка cfg упала)",
    };
  }
  return { ok: true, reply: res?.reply };
}

export async function revokePublicCamera(opts: {
  steamId: string;
  scope?: CameraScope | "";
}): Promise<{ ok: true; reply?: string } | { ok: false; error: string }> {
  if (!STEAM_RE.test(opts.steamId)) {
    return { ok: false, error: "укажи Steam ID" };
  }
  const res = (await runPanelka(["camera-remove", opts.steamId], 40000, {
    scope: opts.scope || "",
  })) as {
    ok?: boolean;
    error?: string;
    reply?: string;
  };
  if (res?.ok === false) {
    return { ok: false, error: res.error || "не снялось" };
  }
  return { ok: true, reply: res?.reply };
}

/**
 * При выдаче роли штаба — камера в Admins.cfg по умолчанию.
 * PUBLIC_ADMIN / PUBLIC_MOD / Keech / зам / HR → фул (все сервера).
 * TRAINING_MOD → только TR1–TR5.
 * Снятие роли → убрать только выдачи с меткой role-camera:*.
 */
export async function syncStaffCameraForUser(opts: {
  steamId: string;
  role: string;
  nick?: string | null;
  byNick?: string;
  bySteamId?: string;
}): Promise<
  | { ok: true; action: "granted" | "revoked" | "noop"; scope?: CameraScope }
  | { ok: false; error: string }
> {
  if (!STEAM_RE.test(opts.steamId)) {
    return { ok: false, error: "плохой Steam ID" };
  }
  const byNick = String(opts.byNick || "role-sync").trim().slice(0, 32) || "role-sync";
  const want = staffCameraScopeForRole(opts.role);

  // Always drop previous role-tagged cameras first (role change / demotion).
  let hadRoleCamera = false;
  try {
    const cameras = await listPublicCameras();
    const mine = cameras.filter(
      (c) => c.steamId === opts.steamId && isRoleCameraNote(c.note)
    );
    hadRoleCamera = mine.length > 0;
    for (const row of mine) {
      const res = await revokePublicCamera({
        steamId: opts.steamId,
        scope: row.scope === "full" ? "full" : row.scope,
      });
      if (!res.ok) return res;
    }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "не прочитал список камер",
    };
  }

  if (!want) {
    return { ok: true, action: hadRoleCamera ? "revoked" : "noop" };
  }

  const grant = await grantPublicCamera({
    steamId: opts.steamId,
    nick: opts.nick || undefined,
    byNick,
    bySteamId: opts.bySteamId,
    note: roleCameraNote(opts.role),
    scope: want,
  });
  if (!grant.ok) return grant;
  return { ok: true, action: "granted", scope: want };
}

/** One-shot / heal: камеры всем ролям штаба по правилам выше. */
export async function syncAllStaffCameras(opts?: {
  byNick?: string;
}): Promise<{
  ok: boolean;
  granted: number;
  revoked: number;
  failed: { steamId: string; nick: string; error: string }[];
  total: number;
}> {
  const roles = [...STAFF_CAMERA_FULL_ROLES, ...STAFF_CAMERA_TRAIN_ROLES];
  const staff = await prisma.user.findMany({
    where: { role: { in: [...roles] } },
    select: { steamId: true, nick: true, steamName: true, role: true },
    orderBy: [{ role: "asc" }, { nick: "asc" }],
  });
  const failed: { steamId: string; nick: string; error: string }[] = [];
  let granted = 0;
  let revoked = 0;
  for (const u of staff) {
    const nick = (u.nick || u.steamName || "").trim() || u.steamId;
    const res = await syncStaffCameraForUser({
      steamId: u.steamId,
      role: u.role,
      nick,
      byNick: opts?.byNick || "role-sync",
    });
    if (!res.ok) {
      failed.push({ steamId: u.steamId, nick, error: res.error });
      continue;
    }
    if (res.action === "granted") granted += 1;
    if (res.action === "revoked") revoked += 1;
  }
  return {
    ok: failed.length === 0,
    granted,
    revoked,
    failed,
    total: staff.length,
  };
}
