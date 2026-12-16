import { prisma } from "@/lib/prisma";
import { runPanelka } from "@/lib/panelkaRcon";
import {
  clanVipServersScope,
  clanVipServersScopeUiLabel,
  type ClanVipServersScope,
} from "@/lib/clanVipScope";

export {
  clanVipServersScope,
  clanVipServersScopeUiLabel,
};
export type VipServersScope = ClanVipServersScope;

const STEAM_RE = /^7656\d{13}$/;

/** Site roles that keep forever QueuePriority while assigned. */
export const STAFF_QUEUE_ROLES = ["PUBLIC_ADMIN", "PUBLIC_MOD"] as const;
export type StaffQueueRole = (typeof STAFF_QUEUE_ROLES)[number];
export const ROLE_QUEUE_NOTE_PREFIX = "role-queue:";

export function isStaffQueueRole(role: string | null | undefined): role is StaffQueueRole {
  return STAFF_QUEUE_ROLES.includes(String(role || "") as StaffQueueRole);
}

export function roleQueueNote(role: StaffQueueRole): string {
  return `${ROLE_QUEUE_NOTE_PREFIX}${role}`;
}

/** Canon 11.12.2026: VIP default = PB1 only. Empty/unknown → pb1. */
export function parseVipServersScope(raw: unknown): VipServersScope {
  const s = String(raw || "")
    .trim()
    .toLowerCase();
  if (s === "pb2" || s === "2" || s === "tpub2" || s === "pub2") return "pb2";
  if (
    s === "both" ||
    s === "all" ||
    s === "pb1+pb2" ||
    s === "pb1pb2"
  ) {
    return "both";
  }
  // pb1 / 1 / tpub1 / empty / anything else
  return "pb1";
}

/** Resolve scope for a steamId from clan memberships (BB/HIVE → both). */
export async function resolveVipServersScopeForSteam(
  steamId: string
): Promise<VipServersScope> {
  if (!STEAM_RE.test(steamId)) return "pb1";
  const memberships = await prisma.clanMember.findMany({
    where: { user: { steamId } },
    select: { clan: { select: { tag: true } } },
    take: 20,
  });
  for (const m of memberships) {
    if (clanVipServersScope(m.clan.tag) === "both") return "both";
  }
  return "pb1";
}

export function vipServersScopeLabel(
  scope: VipServersScope | string | null | undefined
): string {
  const s = parseVipServersScope(scope);
  if (s === "pb1") return "PB1";
  if (s === "pb2") return "PB2";
  return "PB1+PB2";
}

export type VipRow = {
  steamId: string;
  nick: string | null;
  startsAt: string | null;
  endsAt: string | null;
  forever: boolean;
  /** Human term for UI — never lie with «навсегда» if unknown */
  termLabel: string;
  byNick: string;
  grantedAt: string | null;
  note: string | null;
  /** Where VIP was activated: PB1 / PB2 / both */
  serversScope: VipServersScope;
  serversScopeLabel: string;
  source: "db" | "cfg";
  active: boolean;
};

export type BanRow = {
  /** Primary id for unban (prefer Steam). */
  id: string;
  steamId: string;
  eosId: string;
  /** All cfg ids to strip on unban (steam + paired eos). */
  unbanIds: string[];
  forever: boolean;
  endsAt: string | null;
  duration: string | null;
  termLabel: string;
  comment: string;
  nick: string | null;
  byNick: string | null;
  bannedAt: string | null;
  /** Order in Bans.cfg (higher = newer append). */
  lineNo: number;
  line: string;
};

function fmtMsk(iso: string | null | undefined): string {
  if (!iso) return "";
  try {
    const d = new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    return d.toLocaleString("ru-RU", {
      timeZone: "Europe/Moscow",
      day: "2-digit",
      month: "2-digit",
      year: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return String(iso);
  }
}

function vipTermLabel(opts: {
  forever: boolean;
  endsAt: string | null;
  untilRaw?: string;
}): string {
  if (opts.forever) return "навсегда";
  if (opts.endsAt) return `до ${fmtMsk(opts.endsAt)}`;
  if (opts.untilRaw && opts.untilRaw !== "forever") return `до ${opts.untilRaw}`;
  return "срок не указан";
}

function banTermLabel(opts: {
  forever: boolean;
  endsAt: string | null;
  duration: string | null;
  comment: string;
}): string {
  if (opts.endsAt) return `до ${fmtMsk(opts.endsAt)}`;
  if (opts.duration && opts.duration !== "0") return `срок ${opts.duration}`;
  if (opts.forever) return "навсегда";
  const c = opts.comment.toLowerCase();
  if (c.includes("навсегда") || /\bforever\b/.test(c)) return "навсегда";
  return "срок не указан";
}

function clean(raw: string, limit: number): string {
  return String(raw || "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, limit);
}

/** Squad AdminBan comment: `[Keech] reason` or `[Навсегда] …` — not bb-ban meta. */
const COMMENT_BRACKET_RE = /^\[([^\]]{1,48})\]\s*(.*)$/i;
const NOT_BY_BRACKET_RE =
  /^(навсегда|forever|perm|permanent|0|\d+\s*[mhd]|срок)$/i;

export function parseBanComment(comment: string): {
  byNick: string;
  reason: string;
  foreverHint: boolean;
} {
  const raw = clean(comment, 240);
  const m = COMMENT_BRACKET_RE.exec(raw);
  if (!m) return { byNick: "", reason: raw, foreverHint: false };
  const tag = m[1].trim();
  const rest = clean(m[2] || "", 200);
  if (NOT_BY_BRACKET_RE.test(tag) || /навсегда|forever/i.test(tag)) {
    return {
      byNick: "",
      reason: rest || raw,
      foreverHint: true,
    };
  }
  return { byNick: tag, reason: rest || raw, foreverHint: false };
}

function staffStampIso(date: string, clock: string): string | null {
  const d = String(date || "").trim();
  const c = String(clock || "").trim() || "00:00:00";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
  const t = new Date(`${d}T${c}+03:00`);
  return Number.isNaN(t.getTime()) ? null : t.toISOString();
}

type StaffBanHit = {
  steamId: string;
  name: string;
  reason: string;
  duration: string;
  byNick: string;
  bannedAt: string | null;
};

async function loadStaffBanHits(): Promise<StaffBanHit[]> {
  try {
    const data = (await runPanelka(["staff-log"], 25000, { limit: 600 })) as {
      ok?: boolean;
      entries?: {
        kind?: string;
        date?: string;
        clock?: string;
        steamId?: string;
        name?: string;
        reason?: string;
        duration?: string;
        byNick?: string;
      }[];
    };
    if (!data?.ok || !Array.isArray(data.entries)) return [];
    const out: StaffBanHit[] = [];
    for (const e of data.entries) {
      if (e.kind !== "ban") continue;
      const reason = clean(String(e.reason || ""), 200);
      const parsed = parseBanComment(reason);
      out.push({
        steamId: STEAM_RE.test(String(e.steamId || ""))
          ? String(e.steamId)
          : "",
        name: clean(String(e.name || ""), 64),
        reason: parsed.reason || reason,
        duration: clean(String(e.duration || ""), 16),
        byNick: clean(String(e.byNick || parsed.byNick || ""), 32),
        bannedAt: staffStampIso(String(e.date || ""), String(e.clock || "")),
      });
    }
    return out;
  } catch {
    return [];
  }
}

function normReason(s: string): string {
  return clean(s, 200).toLowerCase();
}

function durationToMs(dur: string | null | undefined): number | null {
  const m = /^(\d+)\s*([mhd])$/i.exec(String(dur || "").trim());
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n < 1) return null;
  if (m[2].toLowerCase() === "m") return n * 60_000;
  if (m[2].toLowerCase() === "h") return n * 3_600_000;
  return n * 86_400_000;
}

/** Infer ban start from cfg endsAt + duration (Squad stores unix end in ttl). */
function inferBanStartMs(
  endsAt: string | null | undefined,
  duration: string | null | undefined
): number | null {
  if (!endsAt) return null;
  const end = Date.parse(endsAt);
  if (!Number.isFinite(end)) return null;
  const ms = durationToMs(duration);
  if (ms) return end - ms;
  // Timed cfg rows without dur often are 1d panel bans.
  if (/^\d{4}-\d{2}-\d{2}T/.test(endsAt)) return end - 86_400_000;
  return null;
}

function staffKey(h: StaffBanHit): string {
  return `${h.steamId}|${h.bannedAt || ""}|${normReason(h.reason)}`;
}

function reasonsMatch(a: string, b: string): boolean {
  const x = normReason(a);
  const y = normReason(b);
  if (!x || !y) return false;
  return x === y || x.includes(y) || y.includes(x);
}

function pickStaffForBan(
  opts: {
    steamId: string;
    byNick: string;
    reason: string;
    endsAt: string;
    duration: string;
  },
  staffHits: StaffBanHit[],
  used: Set<string>
): StaffBanHit | undefined {
  if (opts.steamId) {
    const hit = staffHits.find(
      (h) => h.steamId === opts.steamId && !used.has(staffKey(h))
    );
    if (hit) return hit;
  }
  const by = opts.byNick.toLowerCase();
  const candidates = staffHits.filter((h) => {
    if (used.has(staffKey(h))) return false;
    if (by && h.byNick && h.byNick.toLowerCase() !== by) return false;
    return reasonsMatch(opts.reason, h.reason);
  });
  if (!candidates.length) return undefined;
  const inferred = inferBanStartMs(
    opts.endsAt || null,
    opts.duration || candidates[0]?.duration || null
  );
  if (inferred != null) {
    let best: StaffBanHit | undefined;
    let bestDelta = Infinity;
    for (const h of candidates) {
      if (!h.bannedAt) continue;
      const t = Date.parse(h.bannedAt);
      if (!Number.isFinite(t)) continue;
      const delta = Math.abs(t - inferred);
      if (delta < bestDelta) {
        bestDelta = delta;
        best = h;
      }
    }
    // Same reason+who within 15 min of cfg start → correct player (not a later twin ban).
    if (best && bestDelta <= 15 * 60_000) return best;
  }
  return candidates[0];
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

/**
 * Active VIP for one Steam ID (DB + last paid plan). No full cfg scan —
 * for /vip status card. Scope prefers paid order planId, then note text.
 */
export async function getActivePublicVipForSteam(
  steamId: string
): Promise<VipRow | null> {
  if (!STEAM_RE.test(steamId)) return null;
  await expireVipsNow().catch(() => 0);

  const db = await prisma.panelkaVipGrant.findFirst({
    where: { steamId, active: true },
    orderBy: { createdAt: "desc" },
  });
  if (!db) return null;
  if (!db.forever && db.endsAt && db.endsAt.getTime() <= Date.now()) {
    return null;
  }

  let serversScope: VipServersScope = "pb1";
  const paid = await prisma.vipPurchaseOrder.findFirst({
    where: { steamId, status: "PAID" },
    orderBy: [{ paidAt: "desc" }, { createdAt: "desc" }],
    select: { planId: true },
  });
  const paidPlan = String(paid?.planId || "")
    .trim()
    .toLowerCase();
  if (paidPlan === "pb1" || paidPlan === "pb2" || paidPlan === "both") {
    serversScope = paidPlan;
  } else {
    const n = String(db.note || "").toLowerCase();
    if (
      n.includes("банан") ||
      n.includes("pb1+pb2") ||
      n.includes("оба") ||
      n.includes("both")
    ) {
      serversScope = "both";
    } else if (n.includes("киви") || /\bpb2\b/.test(n)) {
      serversScope = "pb2";
    } else if (n.includes("яблоко") || /\bpb1\b/.test(n)) {
      serversScope = "pb1";
    }
  }

  const endsAt = db.endsAt?.toISOString() || null;
  return {
    steamId,
    nick: db.nick,
    startsAt: db.startsAt.toISOString(),
    endsAt,
    forever: db.forever,
    termLabel: vipTermLabel({ forever: db.forever, endsAt }),
    byNick: db.byNick,
    grantedAt: db.createdAt.toISOString(),
    note: db.note,
    serversScope,
    serversScopeLabel: vipServersScopeLabel(serversScope),
    source: "db",
    active: true,
  };
}

/** Drop expired VIP lines from cfg + mark DB inactive. */
export async function expireVipsNow(): Promise<number> {
  const now = new Date();
  const expired = await prisma.panelkaVipGrant.findMany({
    where: { active: true, forever: false, endsAt: { lte: now } },
    select: { id: true, steamId: true },
  });
  let n = 0;
  for (const row of expired) {
    try {
      await runPanelka(["vip-remove", row.steamId], 25000);
    } catch {
      /* cfg may already be clean */
    }
    await prisma.panelkaVipGrant.update({
      where: { id: row.id },
      data: {
        active: false,
        revokedAt: now,
        revokedByNick: "auto-expire",
      },
    });
    n += 1;
  }
  return n;
}

export async function listPublicVips(): Promise<VipRow[]> {
  await expireVipsNow().catch(() => 0);
  // Heal: active DB grants must exist as QueuePriority in Admins.cfg
  await syncMissingVipsToCfg().catch(() => 0);
  const cfg = (await runPanelka(["vips-list"], 25000)) as {
    ok?: boolean;
    vips?: {
      steamId: string;
      until?: string;
      byNick?: string;
      grantedAt?: string;
      note?: string;
      comment?: string;
      scope?: string;
      scopeLabel?: string;
    }[];
    error?: string;
  };
  if (!cfg?.ok) throw new Error(cfg?.error || "не удалось прочитать VIP");
  const cfgList = cfg.vips || [];
  const dbActive = await prisma.panelkaVipGrant.findMany({
    where: { active: true },
    orderBy: { createdAt: "desc" },
  });
  const bySteam = new Map(dbActive.map((r) => [r.steamId, r]));
  const nickMap = await resolveNicks([
    ...cfgList.map((v) => v.steamId),
    ...dbActive.map((v) => v.steamId),
  ]);

  const rows: VipRow[] = [];
  const seen = new Set<string>();
  for (const v of cfgList) {
    seen.add(v.steamId);
    const db = bySteam.get(v.steamId);
    const untilRaw = (v.until || "").trim();
    const endsAt =
      db?.endsAt?.toISOString() ||
      (untilRaw && untilRaw !== "forever" ? untilRaw : null);
    // Only «навсегда» when DB/cfg explicitly says so — bare QueuePriority ≠ forever
    const forever = db
      ? db.forever
      : untilRaw === "forever" || /навсегда|forever/i.test(v.comment || "");
    const serversScope = parseVipServersScope(v.scope);
    rows.push({
      steamId: v.steamId,
      nick: db?.nick || nickMap.get(v.steamId) || null,
      startsAt: db?.startsAt?.toISOString() || v.grantedAt || null,
      endsAt,
      forever,
      termLabel: vipTermLabel({ forever, endsAt, untilRaw }),
      byNick: db?.byNick || v.byNick || "—",
      grantedAt: db?.createdAt?.toISOString() || v.grantedAt || null,
      note: db?.note || (v.note || "").trim() || null,
      serversScope,
      serversScopeLabel: v.scopeLabel || vipServersScopeLabel(serversScope),
      source: db ? "db" : "cfg",
      active: true,
    });
  }
  // DB active but missing from cfg (desync) — still show
  for (const db of dbActive) {
    if (seen.has(db.steamId)) continue;
    const endsAt = db.endsAt?.toISOString() || null;
    rows.push({
      steamId: db.steamId,
      nick: db.nick || nickMap.get(db.steamId) || null,
      startsAt: db.startsAt.toISOString(),
      endsAt,
      forever: db.forever,
      termLabel: vipTermLabel({ forever: db.forever, endsAt }),
      byNick: db.byNick,
      grantedAt: db.createdAt.toISOString(),
      note: db.note,
      serversScope: "pb1",
      serversScopeLabel: vipServersScopeLabel("pb1"),
      source: "db",
      active: true,
    });
  }
  rows.sort((a, b) => String(b.grantedAt || "").localeCompare(String(a.grantedAt || "")));
  return rows;
}

/** Write QueuePriority into Admins.cfg and confirm the line is really there. */
async function writeVipToAdminsCfg(opts: {
  steamId: string;
  byNick: string;
  until: string;
  granted: string;
  note: string;
  scope?: VipServersScope;
}): Promise<{ ok: true; reply?: string } | { ok: false; error: string }> {
  const payload = {
    byNick: opts.byNick,
    until: opts.until,
    granted: opts.granted,
    note: opts.note,
    scope: opts.scope || "pb1",
  };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const cfg = (await runPanelka(["vip-add", opts.steamId], 45000, payload)) as {
      ok?: boolean;
      steamId?: string;
      error?: string;
      reply?: string;
    };
    // Require steamId echo — plain {ok:true} from noise must not count as written
    if (!cfg?.ok || cfg.steamId !== opts.steamId) {
      if (attempt === 1) {
        return {
          ok: false,
          error: cfg?.error || "не удалось записать Admins.cfg",
        };
      }
      continue;
    }
    const check = (await runPanelka(["vips-list"], 25000)) as {
      ok?: boolean;
      vips?: { steamId?: string }[];
      error?: string;
    };
    const present =
      check?.ok &&
      Array.isArray(check.vips) &&
      check.vips.some((v) => v.steamId === opts.steamId);
    if (present) return { ok: true, reply: cfg.reply };
    if (attempt === 1) {
      return {
        ok: false,
        error: "Admins.cfg не принял VIP — строка QueuePriority не появилась",
      };
    }
  }
  return { ok: false, error: "не удалось записать Admins.cfg" };
}

/** Push active DB grants that are missing from Admins.cfg (heal desync). */
export async function syncMissingVipsToCfg(): Promise<number> {
  const cfg = (await runPanelka(["vips-list"], 25000)) as {
    ok?: boolean;
    vips?: { steamId?: string }[];
  };
  if (!cfg?.ok) return 0;
  const inCfg = new Set(
    (cfg.vips || []).map((v) => v.steamId).filter((s): s is string => Boolean(s))
  );
  const dbActive = await prisma.panelkaVipGrant.findMany({
    where: { active: true },
    orderBy: { createdAt: "desc" },
  });
  let n = 0;
  for (const row of dbActive) {
    if (inCfg.has(row.steamId)) continue;
    const until = row.forever
      ? "forever"
      : row.endsAt
        ? row.endsAt.toISOString().slice(0, 10)
        : "forever";
    const granted = row.startsAt.toISOString().slice(0, 19);
    const scope = await resolveVipServersScopeForSteam(row.steamId);
    const res = await writeVipToAdminsCfg({
      steamId: row.steamId,
      byNick: row.byNick || "resync",
      until,
      granted,
      note: clean(row.note || "db-resync", 120),
      scope,
    });
    if (res.ok) {
      inCfg.add(row.steamId);
      n += 1;
    }
  }
  return n;
}

/**
 * Выдача / перевыдача VIP без дырки в cfg и без урезания оплаченного срока:
 * — активный грант обновляется на месте (не revoke→create);
 * — forever сохраняется; иначе endsAt = max(старый, новый);
 * — startsAt не сдвигается вперёд у уже активного.
 */
export async function grantPublicVip(opts: {
  steamId: string;
  nick?: string;
  startsAt: Date;
  endsAt: Date | null;
  forever: boolean;
  byNick: string;
  bySteamId?: string;
  byUserId?: string | null;
  note?: string;
  /** PB1 / PB2 / both — which live servers reload after write */
  serversScope?: VipServersScope | string;
}): Promise<{ ok: true; reply?: string } | { ok: false; error: string }> {
  if (!STEAM_RE.test(opts.steamId)) return { ok: false, error: "плохой Steam ID" };
  if (!opts.forever && (!opts.endsAt || opts.endsAt.getTime() <= opts.startsAt.getTime())) {
    return { ok: false, error: "дата «до» должна быть позже «от»" };
  }

  const existing = await prisma.panelkaVipGrant.findFirst({
    where: { steamId: opts.steamId, active: true },
    orderBy: { createdAt: "desc" },
  });

  const forever = Boolean(opts.forever || existing?.forever);
  let startsAt = opts.startsAt;
  let endsAt: Date | null = forever ? null : opts.endsAt;
  if (existing) {
    if (existing.startsAt.getTime() < startsAt.getTime()) {
      startsAt = existing.startsAt;
    }
    if (!forever) {
      const prevEnd = existing.endsAt?.getTime() ?? 0;
      const nextEnd = endsAt?.getTime() ?? 0;
      if (prevEnd > nextEnd) {
        endsAt = existing.endsAt;
      }
    }
  }

  if (!forever && (!endsAt || endsAt.getTime() <= Date.now())) {
    return { ok: false, error: "дата «до» должна быть в будущем" };
  }

  const byNick = clean(opts.byNick, 32) || "штаб";
  const nick = clean(opts.nick || existing?.nick || "", 48) || null;
  const note =
    clean(opts.note || "", 200) ||
    clean(existing?.note || "", 200) ||
    null;
  const until = forever ? "forever" : endsAt!.toISOString().slice(0, 10);
  const granted = startsAt.toISOString().slice(0, 19);

  const serversScope = parseVipServersScope(opts.serversScope);
  // Сначала cfg — VIP не пропадает ни на секунду при перевыдаче
  const written = await writeVipToAdminsCfg({
    steamId: opts.steamId,
    byNick,
    until,
    granted,
    note: clean(note || "", 120),
    scope: serversScope,
  });
  if (!written.ok) return written;

  if (existing) {
    await prisma.panelkaVipGrant.update({
      where: { id: existing.id },
      data: {
        nick,
        startsAt,
        endsAt: forever ? null : endsAt,
        forever,
        byNick,
        bySteamId: opts.bySteamId || existing.bySteamId,
        byUserId: opts.byUserId || existing.byUserId,
        note,
        active: true,
        revokedAt: null,
        revokedByNick: null,
      },
    });
  } else {
    await prisma.panelkaVipGrant.create({
      data: {
        steamId: opts.steamId,
        nick,
        startsAt,
        endsAt: forever ? null : endsAt,
        forever,
        byNick,
        bySteamId: opts.bySteamId || null,
        byUserId: opts.byUserId || null,
        note,
        active: true,
      },
    });
  }

  // Проверка cfg — мягкая: VIP уже в Admins.cfg / БД, ошибка verify не должна
  // заставлять штаб жать «снять» / выдавать заново и рвать оплаченный срок.
  try {
    const { verifyPanelkaCfgs } = await import("@/lib/panelkaCfgVerify");
    const check = await verifyPanelkaCfgs({ focusSteamId: opts.steamId, kind: "vip" });
    if (!check.ok) {
      console.error("[panelka] VIP cfg verify soft-fail (grant kept)", check);
    }
  } catch (err) {
    console.error("[panelka] VIP cfg verify error (grant kept)", err);
  }
  return {
    ok: true,
    reply:
      written.reply ||
      `випка выдана — ${vipServersScopeLabel(serversScope)}`,
  };
}

/**
 * While user has PUBLIC_ADMIN / PUBLIC_MOD — forever QueuePriority in Admins.cfg.
 * On demotion from those roles — revoke only grants tagged role-queue:*.
 */
export async function syncStaffQueuePriorityForUser(opts: {
  steamId: string;
  role: string;
  nick?: string | null;
  byNick?: string;
}): Promise<{ ok: true; action: "granted" | "revoked" | "noop" } | { ok: false; error: string }> {
  if (!STEAM_RE.test(opts.steamId)) {
    return { ok: false, error: "плохой Steam ID" };
  }
  const byNick = clean(opts.byNick || "role-sync", 32) || "role-sync";
  if (isStaffQueueRole(opts.role)) {
    const serversScope = await resolveVipServersScopeForSteam(opts.steamId);
    const res = await grantPublicVip({
      steamId: opts.steamId,
      nick: opts.nick || undefined,
      startsAt: new Date(),
      endsAt: null,
      forever: true,
      byNick,
      note: roleQueueNote(opts.role),
      serversScope,
    });
    if (!res.ok) return res;
    return { ok: true, action: "granted" };
  }

  const active = await prisma.panelkaVipGrant.findFirst({
    where: { steamId: opts.steamId, active: true },
    orderBy: { createdAt: "desc" },
  });
  if (active?.note && active.note.startsWith(ROLE_QUEUE_NOTE_PREFIX)) {
    const res = await revokePublicVip({ steamId: opts.steamId, byNick });
    if (!res.ok) return res;
    return { ok: true, action: "revoked" };
  }
  return { ok: true, action: "noop" };
}

/** One-shot / heal: all PUBLIC_ADMIN + PUBLIC_MOD get forever QueuePriority. */
export async function syncAllStaffQueuePriority(opts?: {
  byNick?: string;
}): Promise<{
  ok: boolean;
  granted: number;
  failed: { steamId: string; nick: string; error: string }[];
  total: number;
}> {
  const staff = await prisma.user.findMany({
    where: { role: { in: [...STAFF_QUEUE_ROLES] } },
    select: { steamId: true, nick: true, steamName: true, role: true },
    orderBy: [{ role: "asc" }, { nick: "asc" }],
  });
  const failed: { steamId: string; nick: string; error: string }[] = [];
  let granted = 0;
  for (const u of staff) {
    const nick = (u.nick || u.steamName || "").trim() || u.steamId;
    const res = await syncStaffQueuePriorityForUser({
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
  }
  return {
    ok: failed.length === 0,
    granted,
    failed,
    total: staff.length,
  };
}

export async function revokePublicVip(opts: {
  steamId: string;
  byNick: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!STEAM_RE.test(opts.steamId)) return { ok: false, error: "плохой Steam ID" };
  const cfg = (await runPanelka(["vip-remove", opts.steamId], 25000)) as {
    ok?: boolean;
    error?: string;
  };
  if (!cfg?.ok && !String(cfg?.error || "").includes("нет")) {
    return { ok: false, error: cfg?.error || "не удалось снять VIP" };
  }
  await prisma.panelkaVipGrant.updateMany({
    where: { steamId: opts.steamId, active: true },
    data: {
      active: false,
      revokedAt: new Date(),
      revokedByNick: clean(opts.byNick, 32) || "штаб",
    },
  });
  return { ok: true };
}

export async function listServerBans(): Promise<BanRow[]> {
  const cfg = (await runPanelka(["bans-list"], 45000)) as {
    ok?: boolean;
    bans?: {
      id: string;
      steamId?: string;
      eosId?: string;
      forever?: boolean;
      endsAt?: string;
      duration?: string;
      byNick?: string;
      bannedAt?: string;
      comment?: string;
      lineNo?: number;
      line?: string;
    }[];
    error?: string;
  };
  if (!cfg?.ok) throw new Error(cfg?.error || "не удалось прочитать Bans.cfg");
  const bans = cfg.bans || [];

  // Collapse Steam + next EOS twin into one player row so Steam ID is always visible.
  type Raw = (typeof bans)[number];
  const merged: {
    id: string;
    steamId: string;
    eosId: string;
    unbanIds: string[];
    forever: boolean;
    endsAt: string;
    duration: string;
    byNick: string;
    bannedAt: string;
    comment: string;
    lineNo: number;
    line: string;
  }[] = [];
  for (let i = 0; i < bans.length; i += 1) {
    const cur = bans[i] as Raw;
    const steamId = cur.steamId || (STEAM_RE.test(cur.id) ? cur.id : "");
    const eosId = cur.eosId || (!steamId && cur.id.length === 32 ? cur.id : "");
    const next = bans[i + 1] as Raw | undefined;
    const nextSteam = next?.steamId || (next && STEAM_RE.test(next.id) ? next.id : "");
    const nextEos =
      next?.eosId || (next && !nextSteam && next.id.length === 32 ? next.id : "");
    if (steamId && nextEos && !nextSteam) {
      merged.push({
        id: steamId,
        steamId,
        eosId: nextEos,
        unbanIds: [steamId, nextEos],
        forever: Boolean(cur.forever),
        endsAt: cur.endsAt || "",
        duration: cur.duration || next?.duration || "",
        byNick: cur.byNick || next?.byNick || "",
        bannedAt: cur.bannedAt || next?.bannedAt || "",
        comment: cur.comment || next?.comment || "",
        lineNo: Math.max(cur.lineNo || 0, next?.lineNo || 0),
        line: cur.line || "",
      });
      i += 1;
      continue;
    }
    if (eosId && !steamId && nextSteam) {
      // eos then steam (rare) — still one row
      merged.push({
        id: nextSteam,
        steamId: nextSteam,
        eosId,
        unbanIds: [eosId, nextSteam],
        forever: Boolean(cur.forever ?? next?.forever),
        endsAt: cur.endsAt || next?.endsAt || "",
        duration: cur.duration || next?.duration || "",
        byNick: cur.byNick || next?.byNick || "",
        bannedAt: cur.bannedAt || next?.bannedAt || "",
        comment: cur.comment || next?.comment || "",
        lineNo: Math.max(cur.lineNo || 0, next?.lineNo || 0),
        line: next?.line || cur.line || "",
      });
      i += 1;
      continue;
    }
    merged.push({
      id: steamId || cur.id,
      steamId,
      eosId,
      unbanIds: [cur.id],
      forever: Boolean(cur.forever),
      endsAt: cur.endsAt || "",
      duration: cur.duration || "",
      byNick: cur.byNick || "",
      bannedAt: cur.bannedAt || "",
      comment: cur.comment || "",
      lineNo: cur.lineNo || 0,
      line: cur.line || "",
    });
  }

  const staffHits = await loadStaffBanHits();
  const staffByReasonBy: StaffBanHit[] = [...staffHits];

  const audits = await prisma.panelkaBanAudit.findMany({
    where: { action: "ban" },
    orderBy: { createdAt: "desc" },
    take: 3000,
  });
  const auditByTarget = new Map<string, (typeof audits)[number]>();
  for (const a of audits) {
    if (!auditByTarget.has(a.targetId)) auditByTarget.set(a.targetId, a);
    if (a.steamId && !auditByTarget.has(a.steamId)) {
      auditByTarget.set(a.steamId, a);
    }
  }

  const usedStaff = new Set<string>();
  // First pass: attach correct staff (by steam, else reason+who+time from cfg endsAt).
  const enriched = merged.map((b) => {
    const parsed = parseBanComment(b.comment);
    const byNick0 = b.byNick || parsed.byNick || "";
    const reason0 = parsed.reason || b.comment || "";
    const staff = pickStaffForBan(
      {
        steamId: b.steamId,
        byNick: byNick0,
        reason: reason0,
        endsAt: b.endsAt,
        duration: b.duration,
      },
      staffByReasonBy,
      usedStaff
    );
    if (staff) usedStaff.add(staffKey(staff));
    if (staff?.steamId && !b.steamId) {
      b.steamId = staff.steamId;
      if (!b.unbanIds.includes(staff.steamId)) b.unbanIds.push(staff.steamId);
      if (!b.id || b.id === b.eosId) b.id = staff.steamId;
    }
    return { b, parsed, staff };
  });

  const steamIds = enriched
    .map((x) => x.b.steamId)
    .filter((s) => STEAM_RE.test(s));
  const nickMap = await resolveNicks(steamIds);

  const rows: BanRow[] = enriched.map(({ b, parsed, staff }) => {
    const audit =
      auditByTarget.get(b.id) ||
      (b.steamId ? auditByTarget.get(b.steamId) : undefined) ||
      (b.eosId ? auditByTarget.get(b.eosId) : undefined);

    const steamId = b.steamId || staff?.steamId || "";
    const endsAt = b.endsAt || audit?.endsAt?.toISOString() || null;
    const duration =
      (b.duration || staff?.duration || audit?.duration || "").trim() || null;
    const forever = Boolean(
      audit?.forever ?? b.forever ?? parsed.foreverHint
    );
    const reasonText =
      clean(parsed.reason || "", 200) ||
      clean(staff?.reason || "", 200) ||
      clean(audit?.reason || "", 200) ||
      clean(b.comment || "", 200);
    const inferredIso = (() => {
      const ms = inferBanStartMs(endsAt, duration || staff?.duration || null);
      return ms != null ? new Date(ms).toISOString() : null;
    })();
    const bannedAt =
      audit?.createdAt?.toISOString() ||
      staff?.bannedAt ||
      inferredIso ||
      (b.bannedAt
        ? b.bannedAt.includes("T")
          ? b.bannedAt
          : `${b.bannedAt}T00:00:00`
        : null);
    const byNick =
      b.byNick ||
      parsed.byNick ||
      staff?.byNick ||
      audit?.byNick ||
      null;
    const nick =
      (steamId ? nickMap.get(steamId) : null) ||
      staff?.name ||
      null;

    return {
      id: steamId || b.id,
      steamId,
      eosId: b.eosId,
      unbanIds: b.unbanIds,
      forever,
      endsAt,
      duration,
      termLabel: banTermLabel({
        forever,
        endsAt,
        duration,
        comment: reasonText,
      }),
      comment: reasonText,
      nick,
      byNick,
      bannedAt,
      lineNo: b.lineNo || 0,
      line: b.line || "",
    };
  });

  // Staff bans that never landed in Bans.cfg (RCON flake) — still show in table.
  // Skip if штаб already wrote an unban audit after that ban stamp.
  const unbanAudits = await prisma.panelkaBanAudit.findMany({
    where: { action: "unban" },
    orderBy: { createdAt: "desc" },
    take: 3000,
    select: { steamId: true, targetId: true, createdAt: true },
  });
  const unbanAfter = new Map<string, number>();
  for (const u of unbanAudits) {
    const ms = u.createdAt.getTime();
    for (const key of [u.steamId, u.targetId]) {
      if (!key || !STEAM_RE.test(key)) continue;
      const prev = unbanAfter.get(key);
      if (prev == null || ms > prev) unbanAfter.set(key, ms);
    }
  }

  const presentSteam = new Set(
    rows.map((r) => r.steamId).filter((s) => STEAM_RE.test(s))
  );
  for (const h of staffByReasonBy) {
    if (!h.steamId || presentSteam.has(h.steamId)) continue;
    if (usedStaff.has(staffKey(h))) continue;
    const age = h.bannedAt ? Date.now() - Date.parse(h.bannedAt) : Infinity;
    if (!Number.isFinite(age) || age > 7 * 86_400_000) continue;
    const banMs = h.bannedAt ? Date.parse(h.bannedAt) : 0;
    const clearedAt = unbanAfter.get(h.steamId);
    if (clearedAt != null && clearedAt >= banMs) continue;
    presentSteam.add(h.steamId);
    rows.push({
      id: h.steamId,
      steamId: h.steamId,
      eosId: "",
      unbanIds: [h.steamId],
      forever: h.duration === "0",
      endsAt: null,
      duration: h.duration || null,
      termLabel:
        h.duration && h.duration !== "0"
          ? `срок ${h.duration}`
          : h.duration === "0"
            ? "навсегда"
            : "срок не указан",
      comment: `${h.reason} · нет строки в Bans.cfg (проверь бан)`.slice(0, 200),
      nick: h.name || nickMap.get(h.steamId) || null,
      byNick: h.byNick || null,
      bannedAt: h.bannedAt,
      lineNo: 0,
      line: "",
    });
  }

  // Newest first: bannedAt desc, then Bans.cfg line order (append = newer).
  rows.sort((a, b) => {
    const at = a.bannedAt ? Date.parse(a.bannedAt) : 0;
    const bt = b.bannedAt ? Date.parse(b.bannedAt) : 0;
    if (at !== bt) return bt - at;
    return (b.lineNo || 0) - (a.lineNo || 0);
  });
  return rows;
}

export async function unbanServerTarget(opts: {
  targetId: string;
  unbanIds?: string[];
  byNick: string;
  bySteamId?: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const ids = [
    ...new Set(
      (opts.unbanIds?.length ? opts.unbanIds : [opts.targetId])
        .map((x) => clean(x, 64))
        .filter((x) => x.length >= 10)
    ),
  ];
  if (!ids.length) return { ok: false, error: "плохой id" };
  let anyOk = false;
  let lastErr = "";
  for (const id of ids) {
    const cfg = (await runPanelka(["ban-remove", id], 25000)) as {
      ok?: boolean;
      error?: string;
    };
    if (cfg?.ok) anyOk = true;
    else lastErr = cfg?.error || lastErr;
  }
  if (!anyOk) return { ok: false, error: lastErr || "не удалось снять бан" };
  const primary = ids.find((id) => STEAM_RE.test(id)) || ids[0];
  await prisma.panelkaBanAudit.create({
    data: {
      targetId: primary,
      steamId: STEAM_RE.test(primary) ? primary : null,
      action: "unban",
      byNick: clean(opts.byNick, 32) || "штаб",
      bySteamId: opts.bySteamId || null,
    },
  });
  return { ok: true };
}

/** Convert date range to Squad AdminBan duration token. */
export function durationFromRange(startsAt: Date, endsAt: Date | null, forever: boolean): string {
  if (forever || !endsAt) return "0";
  const ms = endsAt.getTime() - Date.now();
  if (ms <= 0) return "1h";
  const hours = Math.max(1, Math.ceil(ms / 3_600_000));
  if (hours % 24 === 0 && hours >= 24) return `${hours / 24}d`;
  if (hours >= 48) return `${Math.ceil(hours / 24)}d`;
  return `${hours}h`;
}

export async function recordBanAudit(opts: {
  steamId: string;
  reason: string;
  duration: string;
  endsAt: Date | null;
  forever: boolean;
  byNick: string;
  bySteamId?: string;
}): Promise<void> {
  await prisma.panelkaBanAudit.create({
    data: {
      targetId: opts.steamId,
      steamId: opts.steamId,
      action: "ban",
      reason: clean(opts.reason, 200),
      duration: opts.duration,
      endsAt: opts.endsAt,
      forever: opts.forever,
      byNick: clean(opts.byNick, 32) || "штаб",
      bySteamId: opts.bySteamId || null,
    },
  });
}

export type ActiveBanInfo = {
  reason: string;
  byNick: string | null;
  duration: string | null;
  forever: boolean;
  endsAt: string | null;
  termLabel: string;
  bannedAt: string | null;
};

/**
 * Active ban for player card — PanelkaBanAudit only (fast).
 * Panel-issued bans always write audit; do not call bans-list here.
 */
export async function getActiveBanForSteam(
  steamId: string
): Promise<ActiveBanInfo | null> {
  if (!STEAM_RE.test(steamId)) return null;
  const now = Date.now();

  const audits = await prisma.panelkaBanAudit.findMany({
    where: {
      OR: [{ steamId }, { targetId: steamId }],
    },
    orderBy: { createdAt: "desc" },
    take: 40,
  });
  const latestBan = audits.find((r) => r.action === "ban");
  if (!latestBan) return null;
  const cleared = audits.find(
    (r) =>
      r.action === "unban" &&
      r.createdAt.getTime() >= latestBan.createdAt.getTime()
  );
  if (cleared) return null;

  const forever = Boolean(latestBan.forever);
  const endsAtIso = latestBan.endsAt ? latestBan.endsAt.toISOString() : null;
  const active =
    forever ||
    (latestBan.endsAt != null
      ? latestBan.endsAt.getTime() > now
      : Boolean(latestBan.duration));
  if (!active) return null;

  const reason = clean(latestBan.reason || "", 200);
  return {
    reason,
    byNick: latestBan.byNick || null,
    duration: latestBan.duration || null,
    forever,
    endsAt: endsAtIso,
    termLabel: banTermLabel({
      forever,
      endsAt: endsAtIso,
      duration: latestBan.duration || null,
      comment: reason,
    }),
    bannedAt: latestBan.createdAt.toISOString(),
  };
}
