"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type {
  ReplayPayload,
  ReplayPlayer,
  ReplayStatus,
  ReplayVehicle,
  ReplayVehicleComponent,
  ReplayWorldObj,
} from "@/lib/replayTypes";
import { formatDuration, formatRecordedAt } from "@/lib/replayFormat";
import { resolveReplayMap, worldToMapPixel } from "@/lib/replayMaps";
import {
  resolveReplayCapzones,
  type ReplayCapGeom,
  type ReplayCapzone,
} from "@/lib/replayCapzones";
import {
  pickCapAt,
  simulateCapTimeline,
  type CapLiveState,
} from "@/lib/replayCapSim";
import {
  drawMapMarkerPin,
  drawPlayerBadge,
  drawVehicleBadge,
  drawWorldBadge,
  kitShortLabel,
  teamBadgeStyle,
  vehicleKind,
  vehicleTypeRu,
  worldShortLabel,
} from "@/lib/replayMapIcons";
import {
  LEGEND_KIT_NAME,
  mapKitFromRole,
  ROLE_ICON_SRC,
  VIC_ICON_SRC,
  vicIconKindFromClass,
  type ReplayMapKit,
} from "@/lib/replayIconCanon";

type Props = { data: ReplayPayload };

function useReplayIconImages() {
  const [imgs, setImgs] = useState<Map<string, HTMLImageElement>>(
    () => new Map()
  );
  useEffect(() => {
    const urls = new Set<string>([
      ...Object.values(ROLE_ICON_SRC),
      ...Object.values(VIC_ICON_SRC),
    ]);
    let cancelled = false;
    const next = new Map<string, HTMLImageElement>();
    let left = urls.size;
    if (!left) return;
    for (const src of urls) {
      const im = new Image();
      im.decoding = "async";
      im.onload = () => {
        next.set(src, im);
        left -= 1;
        if (!cancelled && left <= 0) setImgs(new Map(next));
      };
      im.onerror = () => {
        left -= 1;
        if (!cancelled && left <= 0) setImgs(new Map(next));
      };
      im.src = src;
    }
    return () => {
      cancelled = true;
    };
  }, []);
  return imgs;
}

function drawCanonIcon(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | undefined,
  x: number,
  y: number,
  size: number
) {
  if (!img || !img.complete || img.naturalWidth < 1) return false;
  ctx.drawImage(img, x - size / 2, y - size / 2, size, size);
  return true;
}

/** Side commander (not squad SL). */
function playerIsCmd(pl?: ReplayPlayer | null): boolean {
  if (!pl) return false;
  if (pl.is_cmd) return true;
  const role = (pl.role || "").toLowerCase();
  // BP_Commander / …_Commander_… — not SquadLeader
  return /\bcommander\b/.test(role) && !/squad/.test(role);
}

/** Squad leader — flag, kit, or role (SL / SLCrewman / Lead Pilot). */
function playerIsSl(pl?: ReplayPlayer | null): boolean {
  if (!pl || playerIsCmd(pl)) return false;
  if (pl.is_sl) return true;
  const role = (pl.role || "").trim();
  const low = role.toLowerCase();
  if (/slcrewman|crewman.*squadleader|lead.?crew/i.test(low)) return true;
  if (/pilot/i.test(low) && /(^|_)sl(_|$)|squadleader|lead/i.test(low))
    return true;
  if (/(^|_)sl(_|$)/i.test(role) || /squadleader/i.test(low)) return true;
  const kit = String(pl.kit || "").toLowerCase();
  return kit === "sl" || kit === "crew_sl" || kit === "pilot_sl";
}

function resolveMapKit(p?: ReplayPlayer | null): ReplayMapKit {
  if (!p) return "rifle";
  return mapKitFromRole(p.role || (typeof p.kit === "string" ? p.kit : null), {
    isSl: playerIsSl(p),
    isCmd: playerIsCmd(p),
    kit: typeof p.kit === "string" ? p.kit : null,
  });
}

/** Seat ring offsets around hull center (map px). */
function seatOffset(i: number, n: number, r: number): { dx: number; dy: number } {
  if (n <= 1) return { dx: 0, dy: -r * 0.15 };
  // Prefer top arc for seats 1–2 (default look), then ring out.
  const start = -Math.PI / 2;
  const span = Math.min(Math.PI * 1.65, Math.PI * 0.35 * Math.max(1, n - 1));
  const a = start - span / 2 + (n === 1 ? 0 : (i / (n - 1)) * span);
  const rad = r * (1.55 + Math.min(0.55, n * 0.04));
  return { dx: Math.cos(a) * rad, dy: Math.sin(a) * rad };
}

const GAP_MS = 3000;
/** Squad rally spawn wave interval after place. */
const RALLY_WAVE_MS = 60_000;
/** HAB ActivatedTimeStamp window ≈ 30s until spawn ready. */
const HAB_UNLOCK_MS = 30_000;
/** Slow support-fab style shot ripples. */

function rallyNextWaveMs(t0: number, t: number): number {
  const age = Math.max(0, t - (t0 || 0));
  const mod = age % RALLY_WAVE_MS;
  // exactly on a wave boundary → next wave in 60s
  return mod === 0 && age > 0 ? RALLY_WAVE_MS : RALLY_WAVE_MS - mod;
}

/**
 * Map Squad faction / role prefix → Team 1 (red) / Team 2 (blue).
 * Mutaha AAS often has team_id/faction swapped vs kit role prefix + ammo BP —
 * prefer role/class tags so pehs and crates share a color.
 */
function teamIdFromFactionTag(s?: string | null): number | null {
  const raw = (s || "").trim().toUpperCase();
  if (!raw) return null;
  // Normalize PLANMC / PLAN_* → PLA
  const tag = raw.startsWith("PLAN") ? "PLA" : raw;
  // Team 1 (red) — RU / MEA / IMF family
  if (
    tag === "RGF" ||
    tag === "RUS" ||
    tag === "VDV" ||
    tag === "MEA" ||
    tag === "IMF" ||
    tag === "CRF"
  )
    return 1;
  // Team 2 (blue) — western / PLA / INS
  if (
    tag === "BAF" ||
    tag === "USA" ||
    tag === "USMC" ||
    tag === "ADF" ||
    tag === "CAF" ||
    tag === "PLA" ||
    tag === "WPMC" ||
    tag === "TLF" ||
    tag === "INS"
  )
    return 2;
  return null;
}

/** Role prefix (RGF_LAT_01 → RGF) or stored faction — kit side of truth. */
function playerFactionTag(pl?: ReplayPlayer | null): string | null {
  if (!pl) return null;
  const rolePref = ((pl.role || "").split("_")[0] || "").trim().toUpperCase();
  if (rolePref) return rolePref.startsWith("PLAN") ? "PLA" : rolePref;
  const fac = (pl.faction || "").trim().toUpperCase();
  return fac || null;
}

/** Team 1 red / Team 2 blue. Role/kit faction first — matches ammo BP colors. */
function resolvePlayerTeamId(pl?: ReplayPlayer | null): number | null {
  if (!pl) return null;
  const fromRole = teamIdFromFactionTag(playerFactionTag(pl));
  if (fromRole != null) return fromRole;
  const fromFac = teamIdFromFactionTag(pl.faction);
  if (fromFac != null) return fromFac;
  if (pl.team_id === 1 || pl.team_id === 2) return pl.team_id;
  if (pl.team_id === 0) return 1;
  return pl.team_id ?? null;
}

function resolveWorldTeamId(
  team: number | null | undefined,
  className?: string | null
): number | null {
  // Class/BP faction first (ammo/repair encode side in the name) — same map as pehs.
  // Stored team only when class has no faction hint (rallies / generic).
  const fromCls = teamIdFromFactionTag(worldFactionHint(className));
  if (fromCls != null) return fromCls;
  const tid = team == null ? null : Number(team);
  if (tid === 1 || tid === 2) return tid;
  const cls = (className || "").toUpperCase();
  const isT1 =
    /\bRGF\b|_RGF|RGF_|_RUS|RUS_|VDV|_MEA|MEA_|_IMF|IMF_/.test(cls) ||
    /AMMOCRATE_.*RGF|AMMOCRATE_.*RUS|REPAIR_.*RGF|REPAIR_.*RUS/.test(cls);
  const isT2 =
    /\bPLA\b|PLA_|PLAN|_BAF|BAF_|USMC|_USA|USA_|_US_|_CAF|CAF_|_ADF|ADF_/.test(
      cls
    ) ||
    /AMMOCRATE_.*PLA|AMMOCRATE_.*BAF|AMMOCRATE_.*US|AMMOCRATE_.*CAF|AMMOCRATE_.*ADF|REPAIR_.*PLA|REPAIR_.*BAF|REPAIR_.*US/.test(
      cls
    );
  if (isT1 && !isT2) return 1;
  if (isT2 && !isT1) return 2;
  if (isT1) return 1;
  if (isT2) return 2;
  return null;
}

function worldFactionHint(className?: string | null): string | null {
  const cls = (className || "").toUpperCase();
  if (cls.includes("RGF") || cls.includes("RUS") || cls.includes("VDV")) return "RGF";
  if (cls.includes("BAF")) return "BAF";
  if (cls.includes("USMC")) return "USMC";
  if (cls.includes("USA") || cls.includes("US_")) return "USA";
  if (cls.includes("CAF")) return "CAF";
  if (cls.includes("ADF")) return "ADF";
  if (cls.includes("MEA")) return "MEA";
  if (cls.includes("IMF")) return "IMF";
  if (cls.includes("PLA") || cls.includes("PLAN")) return "PLA";
  return null;
}

function worldTeamLabel(
  team: number | null | undefined,
  className?: string | null,
  factionByTeam?: Map<number, string>
): string {
  const tid = resolveWorldTeamId(team, className);
  const fac =
    worldFactionHint(className) ||
    (tid != null ? factionByTeam?.get(tid) : undefined) ||
    null;
  if (tid == null) return fac || "—";
  return fac ? `Team ${tid} · ${fac}` : `Team ${tid}`;
}

/** Rally was mis-tagged as radio; FOBRadio was mis-tagged as hab. */
function resolveWorldKind(
  kind: string,
  className?: string | null
): string {
  const cls = (className || "").toLowerCase();
  if (cls.includes("rally")) return "rally";
  if (cls.includes("radio")) return "radio";
  if (
    cls.includes("hab") ||
    cls.includes("bunker") ||
    cls.includes("hescobunker") ||
    cls.includes("forwardbase")
  )
    return "hab";
  if (cls.includes("ammo")) return "ammo";
  if (cls.includes("repair")) return "repair";
  if (cls.includes("mortar") || cls.includes("2b14") || cls.includes("podnos"))
    return "mortar";
  return kind;
}

function drawCapGeometry(
  ctx: CanvasRenderingContext2D,
  cap: ReplayCapzone,
  geom: ReplayCapGeom,
  map: NonNullable<ReturnType<typeof resolveReplayMap>>,
  mw: number,
  mh: number,
  inv: number,
  isMain: boolean,
  owner?: 0 | 1 | 2 | null,
  selected?: boolean
) {
  const cx = cap.x + (geom.dx || 0);
  const cy = cap.y + (geom.dy || 0);
  const { mx, my } = worldToMapPixel(cx, cy, map, mw, mh);
  let fill = isMain
    ? "rgba(251, 191, 36, 0.10)"
    : "rgba(148, 163, 184, 0.10)";
  let stroke = isMain
    ? "rgba(251, 191, 36, 0.85)"
    : "rgba(226, 232, 240, 0.78)";
  if (!isMain && owner === 1) {
    fill = selected ? "rgba(198, 72, 72, 0.22)" : "rgba(198, 72, 72, 0.12)";
    stroke = "rgba(248, 113, 113, 0.92)";
  } else if (!isMain && owner === 2) {
    fill = selected ? "rgba(62, 118, 196, 0.22)" : "rgba(62, 118, 196, 0.12)";
    stroke = "rgba(125, 180, 255, 0.92)";
  } else if (!isMain && owner === 0) {
    fill = selected ? "rgba(226, 232, 240, 0.16)" : "rgba(226, 232, 240, 0.08)";
    stroke = "rgba(248, 250, 252, 0.88)";
  }
  if (selected) stroke = "rgba(250, 204, 21, 0.95)";
  ctx.save();
  ctx.fillStyle = fill;
  ctx.strokeStyle = stroke;
  ctx.lineWidth = Math.max(selected ? 2.4 : 1.5, (selected ? 3.2 : 2.2) * inv);
  ctx.setLineDash(isMain ? [] : [Math.max(4, 6 * inv), Math.max(3, 4 * inv)]);

  if (geom.type === "sphere") {
    const edge = worldToMapPixel(cx + geom.radius, cy, map, mw, mh);
    const pr = Math.max(4, Math.abs(edge.mx - mx));
    ctx.beginPath();
    ctx.arc(mx, my, pr, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (geom.type === "box") {
    const ex = worldToMapPixel(cx + geom.extX, cy, map, mw, mh);
    const ey = worldToMapPixel(cx, cy + geom.extY, map, mw, mh);
    const hx = Math.max(3, Math.abs(ex.mx - mx));
    const hy = Math.max(3, Math.abs(ey.my - my));
    ctx.translate(mx, my);
    ctx.rotate(((geom.rot || 0) * Math.PI) / 180);
    ctx.beginPath();
    ctx.rect(-hx, -hy, hx * 2, hy * 2);
    ctx.fill();
    ctx.stroke();
  } else if (geom.type === "capsule") {
    const er = worldToMapPixel(cx + geom.radius, cy, map, mw, mh);
    const el = worldToMapPixel(cx + (geom.length || 0) / 2, cy, map, mw, mh);
    const rr = Math.max(3, Math.abs(er.mx - mx));
    const half = Math.max(0, Math.abs(el.mx - mx));
    ctx.translate(mx, my);
    ctx.rotate(((geom.rot || 0) * Math.PI) / 180);
    const left = -half;
    const right = half;
    ctx.beginPath();
    ctx.moveTo(left, -rr);
    ctx.lineTo(right, -rr);
    ctx.arc(right, 0, rr, -Math.PI / 2, Math.PI / 2);
    ctx.lineTo(left, rr);
    ctx.arc(left, 0, rr, Math.PI / 2, -Math.PI / 2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

function seatOccAt(
  seat: { occ: Array<{ t: number; name: string | null }> },
  t: number
): string | null {
  const row = valueAt(seat.occ, t);
  return row?.name ?? null;
}

function vehicleCrewAt(vt: ReplayVehicle, t: number): string[] {
  const names: string[] = [];
  for (const seat of vt.seats || []) {
    const who = seatOccAt(seat, t);
    if (who && !names.includes(who)) names.push(who);
  }
  return names;
}

function vehicleOccupied(vt: ReplayVehicle, t: number): boolean {
  return vehicleCrewAt(vt, t).length > 0;
}

/** Max segment length to time-lerp hull. Longer → hold / fall back to live crew.
 *  With ~200ms hull samples this is only a safety net for demorec holes. */
const VEHICLE_LERP_MAX_MS = 4000;
/** Peh sample age still treated as live cabin/chassis proxy. */
const CREW_POS_FRESH_MS = 4000;

function hullSegmentAt(
  samples: { t: number; x: number; y: number }[],
  t: number
): {
  a: { t: number; x: number; y: number };
  b: { t: number; x: number; y: number } | null;
  dt: number;
} | null {
  if (!samples.length) return null;
  if (samples[0].t > t) return null;
  let i = 0;
  while (i + 1 < samples.length && samples[i + 1].t <= t) i += 1;
  const a = samples[i];
  const b = samples[i + 1] || null;
  const dt = b ? b.t - a.t : 0;
  return { a, b, dt };
}

function vehiclePosAt(
  vt: ReplayVehicle,
  t: number,
  posOf?: (name: string) => { x: number; y: number } | null,
  sampleAgeOf?: (name: string) => number | null
): { x: number; y: number } | null {
  const samples = vt.samples || [];
  const t0 = vt.t0 ?? samples[0]?.t;
  if (t0 == null || t < t0) return null;

  const crew = vehicleCrewAt(vt, t);
  const lastSampleT = samples.length ? samples[samples.length - 1].t : null;
  // Destroyed only after t1 — and not if demorec still moved the hull later.
  const destroyed =
    vt.t1 != null &&
    t >= vt.t1 &&
    !(lastSampleT != null && lastSampleT > vt.t1 + 2000);

  /** Hull track. Crewed → always time-lerp (CTM/logi pad→exit). Empty → no long chords. */
  const fromSamples = (allowLongLerp: boolean): { x: number; y: number } | null => {
    const seg = hullSegmentAt(samples, t);
    if (!seg) return null;
    const { a, b, dt } = seg;
    if (!b || dt <= 0 || t <= a.t) return { x: a.x, y: a.y };
    if (!allowLongLerp && dt > VEHICLE_LERP_MAX_MS) return { x: a.x, y: a.y };
    const u = Math.max(0, Math.min(1, (t - a.t) / dt));
    return {
      x: a.x + (b.x - a.x) * u,
      y: a.y + (b.y - a.y) * u,
    };
  };

  const fromCrew = (): { x: number; y: number } | null => {
    if (!crew.length || !posOf) return null;
    const driverSeat = findVehicleSeat(vt, "driver");
    const prefer = [
      driverSeat ? seatOccAt(driverSeat, t) : null,
      ...crew,
    ].filter((n): n is string => !!n);
    for (const name of prefer) {
      const p = posOf(name);
      if (p) return p;
    }
    return null;
  };

  /** Live peh only if still updating AND near the hull (not a frozen main pad). */
  const liveCrewNearHull = (
    hullPos: { x: number; y: number } | null
  ): { x: number; y: number } | null => {
    if (!crew.length || !posOf || !sampleAgeOf) return null;
    const driverSeat = findVehicleSeat(vt, "driver");
    const prefer = [
      driverSeat ? seatOccAt(driverSeat, t) : null,
      ...crew,
    ].filter((n): n is string => !!n);
    for (const name of prefer) {
      const age = sampleAgeOf(name);
      if (age == null || age > CREW_POS_FRESH_MS) continue;
      const p = posOf(name);
      if (!p) continue;
      if (hullPos && dist2d(p, hullPos) > 25_000) continue; // >250 m from hull → pad ghost
      return p;
    }
    return null;
  };

  // Occupied: never vanish, never snap to frozen cabin ghosts on main.
  if (crew.length > 0) {
    const hullLerp = fromSamples(true);
    if (hullLerp && samples.length >= 2) return hullLerp;
    const hullHold = fromSamples(false);
    const live = liveCrewNearHull(hullHold || hullLerp);
    if (live) return live;
    return hullHold || hullLerp || fromCrew();
  }

  // Empty hull on main: stay until explode (t1), not when samples go quiet.
  if (destroyed) return null;
  return fromSamples(false);
}

/** Vehicle currently seating this peh (for focus / hide). */
function vehicleSeatingPlayer(
  name: string,
  t: number,
  vehicles: ReplayVehicle[]
): ReplayVehicle | null {
  for (const vt of vehicles) {
    if ((vt.seats || []).some((s) => seatOccAt(s, t) === name)) return vt;
  }
  return null;
}

/**
 * Hide infantry while demorec lists them in a seat.
 * Cabin peh freezes on the main — showing it splits the crew across the map.
 */
function playerSeatedInVehicle(
  name: string,
  t: number,
  vehicles: ReplayVehicle[],
  _posOf?: (name: string) => { x: number; y: number } | null,
  _sampleAgeOf?: (name: string) => number | null
): boolean {
  for (const vt of vehicles) {
    if ((vt.seats || []).some((s) => seatOccAt(s, t) === name)) return true;
  }
  return false;
}

/** Age (ms) of last position sample ≤ t, or null. */
function sampleAgeAt(
  samples: { t: number; x: number; y: number }[] | undefined,
  t: number
): number | null {
  if (!samples?.length) return null;
  let best: number | null = null;
  for (const s of samples) {
    if (s.t > t) break;
    best = s.t;
  }
  return best == null ? null : t - best;
}

/** ~80 m teleport after nok/dead → new life (status/HP often lag behind). */
const RESPAWN_TELEPORT_UU = 8000;

function dist2d(
  a: { x: number; y: number },
  b: { x: number; y: number }
): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}

/** True when samples jumped far from the freeze point → treat as respawned. */
function respawnBreaksFreeze(
  samples: { t: number; x: number; y: number }[],
  freezeT: number,
  t: number
): boolean {
  const frozen = sampleAt(samples, freezeT);
  const cur = sampleAt(samples, t);
  if (!frozen || !cur) return false;
  return dist2d(frozen, cur) >= RESPAWN_TELEPORT_UU;
}

/** Driver (= механик) / Gunner / Commander — by seat label/id. */
function findVehicleSeat(
  vt: ReplayVehicle,
  kind: "driver" | "gunner" | "commander"
) {
  const seats = vt.seats || [];
  if (kind === "driver") {
    return (
      seats.find(
        (s) => /driver/i.test(s.label || "") || /driver/i.test(s.id || "")
      ) || null
    );
  }
  if (kind === "commander") {
    return (
      seats.find(
        (s) =>
          /commander/i.test(s.label || "") ||
          /commander/i.test(s.id || "") ||
          /cupola/i.test(s.id || "") ||
          /citv/i.test(s.id || "")
      ) || null
    );
  }
  const exact = seats.find((s) => /^gunner$/i.test((s.label || "").trim()));
  if (exact) return exact;
  const turret = seats.find(
    (s) => /turret/i.test(s.id || "") && !/rws/i.test(s.id || "")
  );
  if (turret) return turret;
  return (
    seats.find((s) => {
      const lab = (s.label || "").trim();
      return (
        /^gunner$/i.test(lab) || (/gunner/i.test(lab) && !/[LR]$/i.test(lab))
      );
    }) || null
  );
}

/** Estimated main-base respawn after wreck (ms). Demo has no claim timer. */
function vehicleRespawnMs(className?: string | null): number {
  const kind = vehicleKind(className);
  if (kind === "tank") return 600_000;
  if (kind === "heli") return 360_000;
  if (kind === "ifv" || kind === "btr") return 360_000;
  if (kind === "aa") return 300_000;
  return 180_000;
}

function moduleHpAt(
  c: ReplayVehicleComponent,
  t: number
): { hp: number; max: number; pct: number } {
  const max = Math.max(1, c.max_hp || 100);
  const row = valueAt(c.health, t);
  const hp = row?.hp != null ? Math.max(0, row.hp) : max;
  const pct = Math.max(0, Math.min(100, (hp / max) * 100));
  return { hp, max, pct };
}

function moduleFillColor(pct: number, known: boolean): string {
  if (!known) return "rgba(148, 163, 184, 0.35)";
  if (pct <= 0) return "rgba(185, 28, 28, 0.92)";
  if (pct < 25) return "rgba(239, 68, 68, 0.88)";
  if (pct < 55) return "rgba(245, 158, 11, 0.85)";
  if (pct < 85) return "rgba(132, 204, 22, 0.75)";
  return "rgba(34, 197, 94, 0.78)";
}

type ModuleLive = {
  id: string;
  slot: string;
  idx: number;
  label: string;
  pct: number;
  hp: number;
  max: number;
  known: boolean;
};

function liveModulesAt(vt: ReplayVehicle, t: number): ModuleLive[] {
  const out: ModuleLive[] = [];
  for (const c of vt.components || []) {
    const slot = (c.slot || "other").trim() || "other";
    const { hp, max, pct } = moduleHpAt(c, t);
    const known = (c.health || []).length > 0;
    out.push({
      id: c.id,
      slot,
      idx: c.idx ?? 0,
      label: (c.label || c.name || slot).trim(),
      pct: known ? pct : -1,
      hp,
      max,
      known,
    });
  }
  out.sort(
    (a, b) =>
      a.slot.localeCompare(b.slot) || a.idx - b.idx || a.label.localeCompare(b.label)
  );
  return out;
}

function VehicleModulesSchematic({
  vt,
  t,
}: {
  vt: ReplayVehicle;
  t: number;
}) {
  const mods = liveModulesAt(vt, t);
  const bySlot = (slot: string) => mods.filter((m) => m.slot === slot);
  const one = (slot: string) => bySlot(slot)[0] || null;
  const kind = vehicleKind(vt.class_name);
  const isHeli = kind === "heli";
  const tracked =
    kind === "tank" || kind === "ifv" || bySlot("trackL").length + bySlot("trackR").length > 0;
  const wheelsL = bySlot("wheelL");
  const wheelsR = bySlot("wheelR");
  const trackL = one("trackL");
  const trackR = one("trackR");
  const engine = one("engine");
  const ammo = one("ammo");
  const turret = one("turret");
  const rotorMain = one("rotorMain");
  const rotorTail = one("rotorTail");
  const hullHp = valueAt(vt.health, t)?.hp;
  const hullMax = (() => {
    let m = 0;
    for (const row of vt.health || []) {
      if (row.hp > m) m = row.hp;
    }
    return m > 0 ? m : null;
  })();
  const hullPct =
    hullHp != null && hullMax
      ? Math.max(0, Math.min(100, (hullHp / hullMax) * 100))
      : hullHp != null
        ? hullHp <= 0
          ? 0
          : 100
        : null;

  const chip = (m: ModuleLive | null, fallback: string) => {
    if (!m) {
      return (
        <div className="replay-mod-chip is-unknown" title="Нет данных в демо">
          <span className="nm">{fallback}</span>
          <span className="pc">—</span>
        </div>
      );
    }
    const pctLabel = m.known ? `${Math.round(m.pct)}%` : "—";
    return (
      <div
        className={`replay-mod-chip${m.known && m.pct <= 0 ? " is-dead" : ""}`}
        style={{
          background: moduleFillColor(m.known ? m.pct : -1, m.known),
        }}
        title={`${m.label}: ${m.known ? `${Math.round(m.hp)}/${Math.round(m.max)}` : "нет HP в демо"}`}
      >
        <span className="nm">{m.label}</span>
        <span className="pc">{pctLabel}</span>
      </div>
    );
  };

  return (
    <div className="replay-mod-schematic">
      <svg viewBox="0 0 280 360" className="replay-mod-svg" aria-hidden>
        {/* Hull */}
        <rect
          x="70"
          y="70"
          width="140"
          height={isHeli ? 160 : 220}
          rx="18"
          fill={
            hullPct == null
              ? "rgba(100,116,139,0.35)"
              : moduleFillColor(hullPct, true)
          }
          stroke="rgba(15, 23, 42, 0.92)"
          strokeWidth="3"
        />
        <text x="140" y="185" textAnchor="middle" className="replay-mod-svg-lab">
          Корпус
          {hullPct != null ? ` ${Math.round(hullPct)}%` : ""}
        </text>

        {isHeli ? (
          <>
            <ellipse
              cx="140"
              cy="55"
              rx="70"
              ry="18"
              fill={moduleFillColor(rotorMain?.known ? rotorMain.pct : -1, !!rotorMain?.known)}
              stroke="rgba(15, 23, 42, 0.9)"
              strokeWidth="2.5"
            />
            <rect
              x="200"
              y="120"
              width="60"
              height="14"
              rx="4"
              fill={moduleFillColor(rotorTail?.known ? rotorTail.pct : -1, !!rotorTail?.known)}
              stroke="rgba(15, 23, 42, 0.9)"
              strokeWidth="2.5"
            />
          </>
        ) : (
          <>
            {/* Turret */}
            <circle
              cx="140"
              cy="120"
              r="36"
              fill={moduleFillColor(turret?.known ? turret.pct : -1, !!turret?.known)}
              stroke="rgba(15, 23, 42, 0.92)"
              strokeWidth="3"
            />
            <line
              x1="140"
              y1="120"
              x2="140"
              y2="55"
              stroke="rgba(15, 23, 42, 0.88)"
              strokeWidth="7"
              strokeLinecap="round"
            />
            {/* Tracks / wheels */}
            {tracked ? (
              <>
                <rect
                  x="28"
                  y="90"
                  width="28"
                  height="180"
                  rx="10"
                  fill={moduleFillColor(trackL?.known ? trackL.pct : -1, !!trackL?.known)}
                  stroke="rgba(15, 23, 42, 0.88)"
                  strokeWidth="2.5"
                />
                <rect
                  x="224"
                  y="90"
                  width="28"
                  height="180"
                  rx="10"
                  fill={moduleFillColor(trackR?.known ? trackR.pct : -1, !!trackR?.known)}
                  stroke="rgba(15, 23, 42, 0.88)"
                  strokeWidth="2.5"
                />
              </>
            ) : (
              <>
                {(wheelsL.length ? wheelsL : [null, null, null, null]).map((w, i) => (
                  <circle
                    key={`L${i}`}
                    cx="42"
                    cy={100 + i * 48}
                    r="16"
                    fill={moduleFillColor(w?.known ? w.pct : -1, !!w?.known)}
                    stroke="rgba(15, 23, 42, 0.88)"
                    strokeWidth="2.5"
                  />
                ))}
                {(wheelsR.length ? wheelsR : [null, null, null, null]).map((w, i) => (
                  <circle
                    key={`R${i}`}
                    cx="238"
                    cy={100 + i * 48}
                    r="16"
                    fill={moduleFillColor(w?.known ? w.pct : -1, !!w?.known)}
                    stroke="rgba(15, 23, 42, 0.88)"
                    strokeWidth="2.5"
                  />
                ))}
              </>
            )}
            {/* Engine rear */}
            <rect
              x="95"
              y="255"
              width="90"
              height="28"
              rx="6"
              fill={moduleFillColor(engine?.known ? engine.pct : -1, !!engine?.known)}
              stroke="rgba(15, 23, 42, 0.9)"
              strokeWidth="2.5"
            />
            {/* Ammo */}
            <rect
              x="110"
              y="175"
              width="60"
              height="36"
              rx="6"
              fill={moduleFillColor(ammo?.known ? ammo.pct : -1, !!ammo?.known)}
              stroke="rgba(15, 23, 42, 0.9)"
              strokeWidth="2.5"
            />
          </>
        )}
      </svg>

      <div className="replay-mod-list">
        {tracked ? (
          <>
            {chip(trackL, "Левая гусеница")}
            {chip(trackR, "Правая гусеница")}
          </>
        ) : (
          <>
            {[...wheelsL, ...wheelsR].map((w) => chip(w, w.label))}
            {!wheelsL.length && !wheelsR.length && chip(null, "Колёса")}
          </>
        )}
        {chip(engine, "Двигатель")}
        {chip(ammo, "Боеукладка")}
        {chip(turret, "Башня")}
        {isHeli && (
          <>
            {chip(rotorMain, "Несущий винт")}
            {chip(rotorTail, "Хвостовой винт")}
          </>
        )}
        {mods
          .filter((m) => m.slot === "other")
          .map((m) => (
            <div key={m.id}>{chip(m, m.label)}</div>
          ))}
      </div>
      <p className="replay-muted replay-rail-hint">
        Зелёный → жёлтый → красный по % HP модуля. Серое = модуль не пришёл в
        демо (часто башня). 0% = выбит.
      </p>
    </div>
  );
}

function drawLookCone(
  ctx: CanvasRenderingContext2D,
  mx: number,
  my: number,
  yawDeg: number,
  len: number,
  inv: number,
  colors: { fill: string; stroke: string; line: string }
) {
  const rad = (yawDeg * Math.PI) / 180;
  const spread = (32 * Math.PI) / 180;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(mx, my);
  ctx.arc(mx, my, len, rad - spread, rad + spread);
  ctx.closePath();
  ctx.fillStyle = colors.fill;
  ctx.fill();
  ctx.strokeStyle = colors.stroke;
  ctx.lineWidth = Math.max(1.4, 1.8 * inv);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(mx, my);
  ctx.lineTo(mx + Math.cos(rad) * len, my + Math.sin(rad) * len);
  ctx.strokeStyle = colors.line;
  ctx.lineWidth = Math.max(1.2, 1.5 * inv);
  ctx.stroke();
  ctx.restore();
}

const DRIVER_LOOK_CONE = {
  fill: "rgba(250, 220, 100, 0.22)",
  stroke: "rgba(250, 220, 100, 0.7)",
  line: "rgba(255, 240, 160, 0.9)",
};
const GUNNER_LOOK_CONE = {
  fill: "rgba(251, 146, 60, 0.24)",
  stroke: "rgba(251, 146, 60, 0.78)",
  line: "rgba(255, 190, 120, 0.95)",
};
const COMMANDER_LOOK_CONE = {
  fill: "rgba(167, 139, 250, 0.22)",
  stroke: "rgba(167, 139, 250, 0.75)",
  line: "rgba(196, 181, 253, 0.95)",
};
/** Squad highlight when a peh is selected — soft green look cones. */
const SQUAD_LOOK_CONE = {
  fill: "rgba(74, 222, 128, 0.2)",
  stroke: "rgba(74, 222, 128, 0.72)",
  line: "rgba(187, 247, 208, 0.92)",
};

function sampleAt(
  samples: { t: number; x: number; y: number }[],
  t: number
): { x: number; y: number } | null {
  if (!samples.length) return null;
  const first = samples[0];
  const last = samples[samples.length - 1];
  if (t < first.t || t > last.t) return null;
  if (t === first.t) return { x: first.x, y: first.y };
  if (t === last.t) return { x: last.x, y: last.y };
  let lo = 0;
  let hi = samples.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].t <= t) lo = mid;
    else hi = mid;
  }
  const a = samples[lo];
  const b = samples[hi];
  if (b.t - a.t > GAP_MS) return { x: a.x, y: a.y };
  const u = (t - a.t) / Math.max(1, b.t - a.t);
  return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
}

function valueAt<T extends { t: number }>(
  arr: T[] | undefined,
  t: number
): T | null {
  if (!arr?.length) return null;
  let best: T | null = null;
  for (const s of arr) {
    if (s.t > t) break;
    best = s;
  }
  return best;
}

/** Interpolated yaw (deg) with wrap — smooth realtime look direction. */
function yawAt(
  arr: Array<{ t: number; yaw: number }> | undefined,
  t: number
): number | null {
  if (!arr?.length) return null;
  if (t <= arr[0].t) return arr[0].yaw;
  const last = arr[arr.length - 1];
  if (t >= last.t) return last.yaw;
  let lo = 0;
  let hi = arr.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (arr[mid].t <= t) lo = mid;
    else hi = mid;
  }
  const a = arr[lo];
  const b = arr[hi];
  if (b.t - a.t > GAP_MS) return a.yaw;
  const u = (t - a.t) / Math.max(1, b.t - a.t);
  const d = ((b.yaw - a.yaw + 540) % 360) - 180;
  return (a.yaw + d * u + 360) % 360;
}

/** Last facing sample time ≤ t (to detect freeze-in-cabin). */
function yawSampleT(
  arr: Array<{ t: number; yaw: number }> | undefined,
  t: number
): number | null {
  if (!arr?.length) return null;
  let best: number | null = null;
  for (const s of arr) {
    if (s.t > t) break;
    best = s.t;
  }
  return best;
}

/**
 * Hull heading from movement (UE deg: 0=+X/east, 90=+Y/south).
 * Seated peh facing freezes in demorec — driver/gunner cones must use this.
 */
function vehicleHullYawAt(
  samples: { t: number; x: number; y: number }[] | undefined,
  t: number
): number | null {
  if (!samples?.length) return null;
  let i = 0;
  while (i + 1 < samples.length && samples[i + 1].t <= t) i += 1;
  // Walk back for a segment with real motion (skip pad jitter).
  for (let j = i; j >= 1; j--) {
    const a = samples[j - 1];
    const b = samples[j];
    if (b.t - a.t > 30_000) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    if (Math.hypot(dx, dy) < 400) continue; // ~4 m
    return ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
  }
  // Look ahead slightly if still on the pad but about to move.
  for (let j = i; j + 1 < samples.length && j < i + 8; j++) {
    const a = samples[j];
    const b = samples[j + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    if (Math.hypot(dx, dy) < 400) continue;
    return ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
  }
  return null;
}

/** Facing is "live" only if demorec still updates it (not frozen in seat). */
const CREW_FACING_FRESH_MS = 4000;

function crewLookYaw(
  pl: ReplayPlayer | undefined,
  t: number,
  hullYaw: number | null,
  seat: "driver" | "gunner" | "commander" | "other"
): number | null {
  const faceT = yawSampleT(pl?.facing, t);
  const faceYaw = yawAt(pl?.facing, t);
  const fresh =
    faceT != null && faceYaw != null && t - faceT <= CREW_FACING_FRESH_MS;
  // Driver always follows hull — cabin facing in demo is stale/wrong.
  if (seat === "driver") return hullYaw ?? (fresh ? faceYaw : null);
  // Gunner/commander: live view if updating, else hull (no turret track in demo).
  if (fresh) return faceYaw;
  return hullYaw ?? faceYaw;
}

/** Health for UI: ignore corpse/bleed samples left over from a previous life. */
function healthAt(p: ReplayPlayer | undefined, t: number): number | null {
  const row = valueAt(p?.health, t);
  if (!row) return null;
  const arr = p?.status;
  if (!arr?.length) return row.hp;
  let cur: string | null = null;
  let aliveSince: number | null = null;
  for (const s of arr) {
    if (s.t > t) break;
    if (s.status === "alive") {
      if (cur !== "alive") aliveSince = s.t;
      cur = "alive";
    } else {
      cur = String(s.status);
      aliveSince = null;
    }
  }
  // Fresh alive but HP sample is older than this life → unknown (not "0")
  if (cur === "alive" && aliveSince != null && row.t < aliveSince) return null;
  if (cur === "alive" && row.hp <= 0) return null;
  return row.hp;
}

function statusAt(
  p: ReplayPlayer | undefined,
  t: number,
  hp: number | null
): ReplayStatus {
  const stRow = valueAt(p?.status, t);
  const st = stRow?.status;
  let base: ReplayStatus = "alive";
  if (st === "nok" || st === "wounded") base = "nok";
  else if (st === "dead") base = "dead";
  else if (st === "alive") base = "alive";

  const hpRow = valueAt(p?.health, t);
  const hpVal = hp ?? healthAt(p, t);

  // Harden false "alive" with a fresh HP sample (see healthAt).
  // Do NOT promote nok→dead from bleed HP alone (that painted NOK as X).
  if (base === "alive" && hpVal != null) {
    if (hpVal <= -250) return "dead";
    if (hpVal <= 0) return "nok";
  }

  // Revive landed in HP before status timeline caught up → treat as alive.
  if (
    (base === "nok" || base === "dead") &&
    hpVal != null &&
    hpVal > 0 &&
    hpRow &&
    stRow &&
    hpRow.t >= stRow.t
  ) {
    return "alive";
  }
  return base;
}

/** Start of current nok/dead streak — only Живой moves on the map. */
function freezeSinceMs(p: ReplayPlayer | undefined, t: number): number | null {
  // Must use the same status as the badge (incl. HP harden), or NOK runs.
  const hp = healthAt(p, t);
  const st = statusAt(p, t, hp);
  if (st !== "dead" && st !== "nok") return null;

  const arr = p?.status;
  let start: number | null = null;
  if (arr?.length) {
    for (const s of arr) {
      if (s.t > t) break;
      if (s.status === "dead" || s.status === "nok" || s.status === "wounded") {
        if (start == null) start = s.t;
      } else {
        start = null;
      }
    }
  }
  // Status timeline lag: HP already says down, but no nok/dead event yet.
  if (start == null && hp != null && hp <= 0) {
    const hpRow = valueAt(p?.health, t);
    start = hpRow?.t ?? t;
  }
  return start;
}

function samplePlayerPos(
  samples: { t: number; x: number; y: number }[],
  pl: ReplayPlayer | undefined,
  t: number
): { x: number; y: number } | null {
  const freezeT = freezeSinceMs(pl, t);
  if (freezeT != null && respawnBreaksFreeze(samples, freezeT, t)) {
    return sampleAt(samples, t);
  }
  return sampleAt(samples, freezeT != null ? freezeT : t);
}

/** Map badge status — unstick ghost corpses after HAB teleport. */
function mapStatusAt(
  p: ReplayPlayer | undefined,
  t: number,
  hp: number | null,
  samples: { t: number; x: number; y: number }[]
): ReplayStatus {
  const st = statusAt(p, t, hp);
  if (st !== "dead" && st !== "nok") return st;
  const freezeT = freezeSinceMs(p, t);
  if (freezeT != null && respawnBreaksFreeze(samples, freezeT, t)) {
    return "alive";
  }
  return st;
}

function displayHp(hp: number | null, status: ReplayStatus): string {
  if (status === "dead" || status === "nok") return "0";
  if (hp == null || hp <= 0) return "—";
  return String(Math.max(0, Math.round(hp)));
}

function isBleedingAt(p: ReplayPlayer | undefined, t: number): boolean {
  const v = valueAt(p?.bleeding, t)?.v;
  return v === true;
}

type HabVisual = {
  blocked: boolean;
  unlocking: boolean;
  unlockProgress: number | null;
};

function habVisualAt(obj: ReplayWorldObj, t: number): HabVisual {
  const sieged = valueAt(obj.sieged, t)?.v === true;
  const enabled = valueAt(obj.spawn_enabled, t)?.v;
  const unlockOn = valueAt(obj.unlocking, t)?.v === true;

  let unlockProgress: number | null = null;
  if (unlockOn) {
    // Find start of current unlocking streak
    let start = t;
    const arr = obj.unlocking || [];
    for (let i = arr.length - 1; i >= 0; i--) {
      if (arr[i].t > t) continue;
      if (arr[i].v) start = arr[i].t;
      else break;
    }
    // Prefer real end (next v=false), else HAB_UNLOCK_MS
    let end = start + HAB_UNLOCK_MS;
    for (const s of arr) {
      if (s.t <= start) continue;
      if (!s.v) {
        end = s.t;
        break;
      }
    }
    const dur = Math.max(1, end - start);
    unlockProgress = Math.max(0, Math.min(0.999, (t - start) / dur));
  }

  const unlocking =
    unlockOn && unlockProgress != null && unlockProgress < 1;
  const blocked = !unlocking && (sieged || enabled === false);
  return { blocked, unlocking, unlockProgress };
}

function KfPulseIcon() {
  return (
    <svg
      className="kf-icon kf-pulse"
      viewBox="0 0 22 14"
      width="16"
      height="12"
      aria-hidden
    >
      <polyline
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinejoin="round"
        strokeLinecap="round"
        points="1,7 5,7 7,2.5 9.5,11.5 12,4.5 14,7 21,7"
      />
    </svg>
  );
}

function KfSkullIcon() {
  return (
    <svg
      className="kf-icon kf-skull"
      viewBox="0 0 16 16"
      width="14"
      height="14"
      aria-hidden
    >
      <path
        fill="currentColor"
        d="M8 1.1C4.7 1.1 2.3 3.4 2.3 6.4c0 1.9.9 3.3 2.1 4.2v1.4c0 .7.5 1.2 1.2 1.2h.6v1.1c0 .4.3.7.7.7h2.2c.4 0 .7-.3.7-.7v-1.1h.6c.7 0 1.2-.5 1.2-1.2V10.6c1.2-.9 2.1-2.3 2.1-4.2C13.7 3.4 11.3 1.1 8 1.1zm-2.2 5.4a1.25 1.25 0 1 1 0 2.5 1.25 1.25 0 0 1 0-2.5zm4.4 0a1.25 1.25 0 1 1 0 2.5 1.25 1.25 0 0 1 0-2.5zM6.5 11.3h3v.85h-3v-.85z"
      />
    </svg>
  );
}

/** Green medkit / field dressing mark for revive rows. */
function KfMedkitIcon() {
  return (
    <svg
      className="kf-icon kf-medkit"
      viewBox="0 0 16 16"
      width="14"
      height="14"
      aria-hidden
    >
      <rect
        x="1.5"
        y="3.5"
        width="13"
        height="10"
        rx="1.6"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
      />
      <path
        fill="currentColor"
        d="M7.15 5.2h1.7v2.1h2.1v1.7h-2.1v2.1h-1.7v-2.1h-2.1V7.3h2.1V5.2z"
      />
    </svg>
  );
}

export function ReplayViewer({ data }: Props) {
  const map = useMemo(
    () => resolveReplayMap(data.mapKey, data.layer),
    [data.mapKey, data.layer]
  );
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(4);
  const [showTrails, setShowTrails] = useState(false);
  const [showCaps, setShowCaps] = useState(true);
  const [showNames, setShowNames] = useState(true);
  const [showVehicles, setShowVehicles] = useState(true);
  const [showWorld, setShowWorld] = useState(true);
  const [showMarkers, setShowMarkers] = useState(true);
  const [showFx, setShowFx] = useState(true);
  const [hidden, setHidden] = useState<Record<string, boolean>>({});
  const [mapImg, setMapImg] = useState<HTMLImageElement | null>(null);
  const [zoom, setZoom] = useState(0.2);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [hover, setHover] = useState<{
    kind: "player" | "world" | "vehicle";
    id: string;
    sx: number;
    sy: number;
  } | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [selectedVehicle, setSelectedVehicle] = useState<string | null>(null);
  const [selectedWorld, setSelectedWorld] = useState<string | null>(null);
  /** Vehicle spawn board: pick team → list hulls + respawn ETA. */
  const [vicBoardOpen, setVicBoardOpen] = useState(false);
  const [vicBoardTeam, setVicBoardTeam] = useState<1 | 2 | null>(null);
  const [vicModulesOpen, setVicModulesOpen] = useState(false);
  useEffect(() => {
    if (!selectedVehicle) {
      setVicModulesOpen(false);
      setModPanelReady(false);
    }
  }, [selectedVehicle]);

  useEffect(() => {
    if (!vicModulesOpen) {
      setModPanelReady(false);
      return;
    }
    // Center modules card once when opened.
    const wrap = wrapRef.current;
    const w = wrap?.clientWidth || 640;
    const h = wrap?.clientHeight || 480;
    setModPanelPos({
      x: Math.max(12, (w - 420) / 2),
      y: Math.max(12, (h - 520) / 2),
    });
    setModPanelReady(true);
  }, [vicModulesOpen]);

  const onPanelDragStart =
    (which: "veh" | "mod") => (e: React.PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
      const pos = which === "veh" ? vehPanelPos : modPanelPos;
      panelDragRef.current = {
        which,
        sx: e.clientX,
        sy: e.clientY,
        ox: pos.x,
        oy: pos.y,
      };
    };
  const onPanelDragMove = (e: React.PointerEvent) => {
    const d = panelDragRef.current;
    if (!d) return;
    const next = {
      x: d.ox + (e.clientX - d.sx),
      y: d.oy + (e.clientY - d.sy),
    };
    if (d.which === "veh") setVehPanelPos(next);
    else setModPanelPos(next);
  };
  const onPanelDragEnd = () => {
    panelDragRef.current = null;
  };
  const [selectedCap, setSelectedCap] = useState<string | null>(null);
  const [showDead, setShowDead] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [kfPage, setKfPage] = useState(0);
  const iconImgs = useReplayIconImages();
  const [vehPanelPos, setVehPanelPos] = useState({ x: 12, y: 12 });
  const [modPanelPos, setModPanelPos] = useState({ x: 0, y: 0 });
  const [modPanelReady, setModPanelReady] = useState(false);
  const panelDragRef = useRef<{
    which: "veh" | "mod";
    sx: number;
    sy: number;
    ox: number;
    oy: number;
  } | null>(null);
  const dragRef = useRef<{
    active: boolean;
    sx: number;
    sy: number;
    px: number;
    py: number;
    moved: boolean;
  } | null>(null);
  const viewRef = useRef({ zoom, pan });
  viewRef.current = { zoom, pan };
  const fittedRef = useRef(false);
  const markersRef = useRef<
    Array<{
      kind: "player" | "world" | "vehicle";
      id: string;
      mx: number;
      my: number;
      r: number;
    }>
  >([]);
  const duration = data.duration_ms || 1;

  const tracks = useMemo(() => data.tracks?.players || [], [data.tracks?.players]);
  const vehicles = useMemo(
    () => data.tracks?.vehicles || [],
    [data.tracks?.vehicles]
  );
  const world = useMemo(() => data.world || [], [data.world]);
  const projectiles = useMemo(
    () => data.fx?.projectiles || [],
    [data.fx?.projectiles]
  );
  const mortarShots = useMemo(
    () => data.fx?.mortars || [],
    [data.fx?.mortars]
  );
  const hits = useMemo(() => data.fx?.hits || [], [data.fx?.hits]);
  const shots = useMemo(() => data.fx?.shots || [], [data.fx?.shots]);
  // Killfeed: NOK + revives + rally/FOB burns + vehicle HP pens.
  const feed = useMemo(() => {
    type FeedRow = NonNullable<
      NonNullable<ReplayPayload["events"]>["feed"]
    >[number];
    const raw = data.events?.feed || [];
    const hasExplicitIncap = raw.some((e) => e.incap === true);
    const rows: FeedRow[] = raw.filter((e) => {
      if (e.revive || e.world) return true;
      if (hasExplicitIncap) return e.incap === true;
      return e.incap !== false;
    });

    // Rally / FOB burns from world.t1 (no separate enrich needed).
    for (const obj of data.world || []) {
      const kind = resolveWorldKind(obj.kind, obj.class_name);
      if (obj.t1 == null) continue;
      const team =
        obj.team === 1 || obj.team === 2
          ? obj.team
          : resolveWorldTeamId(obj.team, obj.class_name);
      if (kind === "rally") {
        const sq = obj.squad_id != null ? String(obj.squad_id) : "?";
        const who = (obj.placed_by || "").trim() || null;
        rows.push({
          t: obj.t1,
          killer: who,
          victim: `Rally ${sq}`,
          weapon: "RALLY",
          incap: false,
          revive: false,
          world: "rally",
          team,
          squad_id: obj.squad_id ?? null,
          label: `Rally ${sq}`,
        });
      } else if (kind === "radio") {
        rows.push({
          t: obj.t1,
          killer: null,
          victim:
            team === 1 || team === 2 ? `FOB Team ${team}` : "FOB",
          weapon: "FOB",
          incap: false,
          revive: false,
          world: "fob",
          team,
          label: "FOB",
        });
      }
    }

    // Vehicle HP drops = penetrated hits (demo has no explicit non-pen flag).
    for (const vt of data.tracks?.vehicles || []) {
      const hp = vt.health || [];
      for (let i = 1; i < hp.length; i++) {
        const prev = hp[i - 1];
        const cur = hp[i];
        const dmg = (prev.hp || 0) - (cur.hp || 0);
        if (dmg < 5) continue;
        const label =
          (vt.label || "").trim() ||
          vehicleTypeRu(vt.class_name) ||
          "Техника";
        rows.push({
          t: cur.t,
          killer: null,
          victim: label,
          damage: Math.round(dmg),
          weapon: "PEN",
          incap: false,
          revive: false,
          world: "vic_pen",
          team: vt.team_id ?? null,
          label,
        });
      }
    }

    rows.sort((a, b) => a.t - b.t);
    const slim: FeedRow[] = [];
    for (const e of rows) {
      const prev = slim[slim.length - 1];
      if (
        prev &&
        prev.t === e.t &&
        prev.victim === e.victim &&
        (prev.killer || "") === (e.killer || "") &&
        !!prev.revive === !!e.revive &&
        (prev.world || "") === (e.world || "")
      ) {
        continue;
      }
      slim.push(e);
    }
    return slim;
  }, [data.events?.feed, data.world, data.tracks?.vehicles]);
  const [animTick, setAnimTick] = useState(0);
  useEffect(() => {
    // ~8 fps overlay breath — smooth enough, not epileptic
    const id = window.setInterval(() => setAnimTick((n) => n + 1), 320);
    return () => window.clearInterval(id);
  }, []);
  const caps = useMemo(
    () => resolveReplayCapzones(data.layer),
    [data.layer]
  );
  const playerByName = useMemo(() => {
    const m = new Map<string, ReplayPlayer>();
    for (const p of data.players || []) {
      if (p.name) m.set(p.name, p);
    }
    return m;
  }, [data.players]);
  const factionByTeam = useMemo(() => {
    const m = new Map<number, string>();
    for (const p of data.players || []) {
      const tid = resolvePlayerTeamId(p);
      if (tid !== 1 && tid !== 2) continue;
      if (m.has(tid)) continue;
      const fac = playerFactionTag(p);
      if (fac) m.set(tid, fac);
    }
    // teams meta fallback (may be swapped vs kits — only fill gaps)
    for (const tm of data.teams || []) {
      const fac = (tm.faction || "").trim().toUpperCase();
      if (!fac) continue;
      const tid = teamIdFromFactionTag(fac);
      if (tid && !m.has(tid)) m.set(tid, fac);
    }
    return m;
  }, [data.players, data.teams]);

  const ticketsLive = useMemo(() => {
    const teamMetaTickets = (tid: 1 | 2): number | null => {
      for (const tm of data.teams || []) {
        const id = tm.id;
        if (id !== tid && !(tid === 1 && id === 0)) continue;
        const v = tm.tickets;
        if (typeof v === "number" && Number.isFinite(v)) return v;
      }
      return null;
    };
    const at = (tid: 1 | 2): number | null => {
      const series = data.tickets?.[String(tid) as "1" | "2"];
      if (series?.length) {
        let best: number | null = null;
        for (const row of series) {
          if (row.t > t) break;
          best = row.v;
        }
        // Before first sample — show opening tickets (not a dash).
        if (best == null) return series[0].v;
        return best;
      }
      return teamMetaTickets(tid);
    };
    return { t1: at(1), t2: at(2) };
  }, [data.tickets, data.teams, t]);

  const KF_PAGE = 50;
  const feedUntilT = useMemo(() => {
    const out: typeof feed = [];
    for (const e of feed) {
      if (e.t > t) break;
      out.push(e);
    }
    return out;
  }, [feed, t]);
  const kfPages = Math.max(1, Math.ceil(feedUntilT.length / KF_PAGE) || 1);
  const kfPageSafe = Math.min(kfPage, kfPages - 1);
  const feedPage = useMemo(() => {
    // newest first within the page window
    const reversed = feedUntilT.slice().reverse();
    const start = kfPageSafe * KF_PAGE;
    return reversed.slice(start, start + KF_PAGE);
  }, [feedUntilT, kfPageSafe]);

  const selectedPlayerCard = useMemo(() => {
    if (!selected) return null;
    const pl = playerByName.get(selected);
    const hp = healthAt(pl, t);
    const status = statusAt(pl, t, hp);
    const bleeding = isBleedingAt(pl, t);
    const mags = valueAt(pl?.mags, t)?.mags ?? null;
    const teamId = resolvePlayerTeamId(pl);
    const fac =
      (pl?.faction || "").trim() ||
      ((pl?.role || "").split("_")[0] || "").toUpperCase() ||
      (teamId != null ? factionByTeam.get(teamId) : null) ||
      "—";
    let nokGiven = 0;
    let nokTaken = 0;
    let resGiven = 0;
    let lastWeapon: string | null = null;
    for (const e of feed) {
      if (e.t > t) break;
      if (e.revive) {
        if (e.killer === selected) resGiven += 1;
        continue;
      }
      if (e.world) continue;
      if (e.killer === selected) {
        nokGiven += 1;
        if (e.weapon) lastWeapon = e.weapon;
      }
      if (e.victim === selected) nokTaken += 1;
    }
    const kills = pl?.kills ?? nokGiven;
    const deaths = pl?.deaths ?? nokTaken;
    const noks = pl?.noks ?? nokGiven;
    const roleShort = (pl?.role || "").replace(/_/g, " ") || "—";
    const kit = pl?.kit ? kitShortLabel(String(pl.kit)) : "—";
    return {
      name: selected,
      teamId,
      fac,
      status,
      hp,
      bleeding,
      mags,
      squadId: pl?.squad_id ?? null,
      isSl: playerIsSl(pl),
      isCmd: playerIsCmd(pl),
      slName: pl?.squad_leader_name || null,
      roleShort,
      kit,
      nokGiven,
      nokTaken,
      kills,
      deaths,
      noks,
      resGiven,
      lastWeapon,
    };
  }, [selected, playerByName, t, feed, factionByTeam]);

  const squadRoster = useMemo(() => {
    if (!selected) return [] as Array<{
      name: string;
      kit: string;
      status: ReplayStatus;
      isSl: boolean;
      isCmd: boolean;
      onMap: boolean;
    }>;
    const sel = playerByName.get(selected);
    const sq = sel?.squad_id;
    if (sq == null) return [];
    const teamId = resolvePlayerTeamId(sel);
    const rows: Array<{
      name: string;
      kit: string;
      status: ReplayStatus;
      isSl: boolean;
      isCmd: boolean;
      onMap: boolean;
      rank: number;
    }> = [];
    for (const p of data.players || []) {
      const name = (p.name || "").trim();
      if (!name) continue;
      if (p.squad_id !== sq) continue;
      if (teamId != null && resolvePlayerTeamId(p) !== teamId) continue;
      const hp = healthAt(p, t);
      const track = tracks.find((tr) => tr.key === name);
      const samples = track?.samples || [];
      const status = mapStatusAt(p, t, hp, samples);
      const pos = track ? samplePlayerPos(samples, p, t) : null;
      rows.push({
        name,
        kit: playerIsCmd(p)
          ? "CMD"
          : playerIsSl(p)
            ? "SL"
            : p.kit
              ? kitShortLabel(String(p.kit))
              : "—",
        status,
        isSl: playerIsSl(p),
        isCmd: playerIsCmd(p),
        onMap: !!pos,
        rank: playerIsCmd(p) ? 0 : playerIsSl(p) ? 1 : 2,
      });
    }
    rows.sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
    return rows.map(({ rank: _r, ...rest }) => rest);
  }, [selected, playerByName, data.players, tracks, t]);

  /** Precompute capture ownership every 1s for the whole match (O(T)). */
  const capTimeline = useMemo(() => {
    if (!caps.length || !tracks.length) return [] as CapLiveState[][];
    const duration = Math.max(0, data.duration_ms || 0);
    const playersAt = (tt: number) => {
      const out: Array<{
        name: string;
        teamId: number | null;
        x: number;
        y: number;
        alive: boolean;
      }> = [];
      for (const tr of tracks) {
        const pl = playerByName.get(tr.key);
        const st = statusAt(pl, tt, null);
        if (st === "dead") continue;
        const pos = samplePlayerPos(tr.samples, pl, tt);
        if (!pos) continue;
        out.push({
          name: tr.key,
          teamId: resolvePlayerTeamId(pl),
          x: pos.x,
          y: pos.y,
          alive: st === "alive",
        });
      }
      return out;
    };
    return simulateCapTimeline(caps, duration, playersAt, 1000);
  }, [caps, tracks, playerByName, data.duration_ms]);

  const capsLive = useMemo(() => {
    if (!capTimeline.length) return [] as CapLiveState[];
    const idx = Math.min(
      capTimeline.length - 1,
      Math.max(0, Math.floor(t / 1000))
    );
    return capTimeline[idx] || [];
  }, [capTimeline, t]);

  const selectedCapLive = useMemo(
    () => capsLive.find((c) => c.name === selectedCap) || null,
    [capsLive, selectedCap]
  );
  useEffect(() => {
    if (!map) return;
    fittedRef.current = false;
    const img = new Image();
    img.onload = () => setMapImg(img);
    img.src = map.image;
  }, [map]);

  const viewportSize = useCallback(() => {
    const wrap = wrapRef.current;
    if (!wrap) return { vw: 960, vh: 640 };
    return {
      vw: Math.max(wrap.clientWidth, 320),
      vh: Math.max(wrap.clientHeight, 320),
    };
  }, []);

  const fitMap = useCallback(() => {
    const img = mapImg;
    if (!img) return;
    const { vw, vh } = viewportSize();
    const z = Math.min(vw / img.naturalWidth, vh / img.naturalHeight);
    const pw = img.naturalWidth * z;
    const ph = img.naturalHeight * z;
    setZoom(z);
    setPan({ x: (vw - pw) / 2, y: (vh - ph) / 2 });
    fittedRef.current = true;
  }, [mapImg, viewportSize]);

  useEffect(() => {
    if (mapImg && !fittedRef.current) {
      requestAnimationFrame(() => fitMap());
    }
  }, [mapImg, fitMap]);

  useEffect(() => {
    const onResize = () => {
      fittedRef.current = false;
      fitMap();
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [fitMap]);

  const zoomBy = useCallback(
    (factor: number, cx?: number, cy?: number) => {
      const { vw, vh } = viewportSize();
      const { zoom: z0, pan: p0 } = viewRef.current;
      const x = cx ?? vw / 2;
      const y = cy ?? vh / 2;
      const z1 = Math.min(8, Math.max(0.05, z0 * factor));
      const mx = (x - p0.x) / z0;
      const my = (y - p0.y) / z0;
      setZoom(z1);
      setPan({ x: x - mx * z1, y: y - my * z1 });
    },
    [viewportSize]
  );

  /** Select peh + center map so he is visible (yellow radius drawn in paint). */
  const focusPlayer = useCallback(
    (name: string) => {
      setSelected(name);
      setSelectedVehicle(null);
      setSelectedCap(null);
      if (!map) return;
      const pl = playerByName.get(name);
      const track = tracks.find((tr) => tr.key === name);
      if (!track) return;
      // Seated peh freezes in cabin demorec — center on the hull, not the pad ghost.
      const posOf = (n: string) => {
        const p = playerByName.get(n);
        const tr = tracks.find((x) => x.key === n);
        if (!tr) return null;
        return samplePlayerPos(tr.samples, p, t);
      };
      const ageOf = (n: string) => {
        const tr = tracks.find((x) => x.key === n);
        return sampleAgeAt(tr?.samples, t);
      };
      const seatedVt = vehicleSeatingPlayer(name, t, vehicles);
      const pos =
        (seatedVt ? vehiclePosAt(seatedVt, t, posOf, ageOf) : null) ||
        samplePlayerPos(track.samples, pl, t);
      if (!pos) return;
      const mw = mapImg?.naturalWidth || 1;
      const mh = mapImg?.naturalHeight || 1;
      const { mx, my } = worldToMapPixel(pos.x, pos.y, map, mw, mh);
      const { vw, vh } = viewportSize();
      const z = viewRef.current.zoom;
      setPan({ x: vw / 2 - mx * z, y: vh / 2 - my * z });
      if (seatedVt) setSelectedVehicle(seatedVt.key);
    },
    [map, mapImg, playerByName, tracks, vehicles, t, viewportSize]
  );

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap || !map) return;
    const { vw: cssW, vh: cssH } = viewportSize();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(cssW * dpr);
    canvas.height = Math.floor(cssH * dpr);
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#0a0812";
    ctx.fillRect(0, 0, cssW, cssH);

    const { zoom: z, pan: p } = viewRef.current;
    const mw = mapImg?.naturalWidth || 1;
    const mh = mapImg?.naturalHeight || 1;

    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.scale(z, z);
    if (mapImg) {
      ctx.imageSmoothingEnabled = z < 1;
      ctx.drawImage(mapImg, 0, 0);
    } else {
      ctx.fillStyle = "#12101c";
      ctx.fillRect(0, 0, mw, mh);
    }
    const inv = 1 / z;

    if (showCaps && caps.length) {
      const liveByName = new Map(capsLive.map((c) => [c.name, c]));
      for (const cap of caps) {
        const isMain =
          /^main$/i.test(cap.name) ||
          cap.cluster === "00" ||
          cap.cluster === "Z";
        const live = liveByName.get(cap.name);
        const owner = (live?.owner ?? 0) as 0 | 1 | 2;
        const isSel = selectedCap === cap.name;
        const { mx, my } = worldToMapPixel(cap.x, cap.y, map, mw, mh);
        const geoms = cap.geometry?.length
          ? cap.geometry
          : ([
              {
                type: "sphere",
                dx: 0,
                dy: 0,
                radius: isMain ? 9000 : 5000,
              },
            ] as ReplayCapGeom[]);

        for (const g of geoms) {
          drawCapGeometry(
            ctx,
            cap,
            g,
            map,
            mw,
            mh,
            inv,
            isMain,
            owner,
            isSel
          );
        }

        // Anchor badge — team color when owned
        const r = Math.max(isMain ? 9 : 6, (isMain ? 12 : 8) * inv);
        ctx.beginPath();
        ctx.fillStyle = isMain
          ? "rgba(251, 191, 36, 0.9)"
          : owner === 1
            ? "rgba(198, 72, 72, 0.92)"
            : owner === 2
              ? "rgba(62, 118, 196, 0.92)"
              : "rgba(226, 232, 240, 0.88)";
        ctx.strokeStyle = isSel
          ? "rgba(250, 204, 21, 0.98)"
          : "rgba(255,255,255,0.95)";
        ctx.lineWidth = Math.max(isSel ? 2.2 : 1.4, (isSel ? 2.6 : 1.8) * inv);
        if (isMain) {
          ctx.rect(mx - r, my - r, r * 2, r * 2);
        } else {
          ctx.arc(mx, my, r, 0, Math.PI * 2);
        }
        ctx.fill();
        ctx.stroke();

        // % inside badge for mid flags
        if (!isMain && live && live.pct > 0) {
          const fontPx = Math.max(9, 10 * inv);
          ctx.font = `800 ${fontPx}px Manrope, sans-serif`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillStyle =
            owner === 0 ? "rgba(30,30,36,0.95)" : "rgba(255,255,255,0.96)";
          ctx.fillText(`${Math.round(live.pct)}`, mx, my + 0.5);
          ctx.textBaseline = "alphabetic";
          ctx.textAlign = "start";
        }

        // Trigger / flag name
        const label = (cap.name || "").trim();
        if (label) {
          const fontPx = Math.max(11, 13 * inv);
          ctx.font = `700 ${fontPx}px Manrope, sans-serif`;
          ctx.textAlign = "center";
          ctx.lineWidth = Math.max(2.5, 3.2 * inv);
          ctx.strokeStyle = "rgba(0,0,0,0.78)";
          ctx.fillStyle = isMain
            ? "rgba(255, 230, 150, 0.96)"
            : isSel
              ? "rgba(250, 204, 21, 0.98)"
              : "rgba(248, 250, 252, 0.96)";
          const ty = my - r - Math.max(4, 5 * inv);
          ctx.strokeText(label, mx, ty);
          ctx.fillText(label, mx, ty);
          ctx.textAlign = "start";
        }
      }
    }

    const markers: Array<{
      kind: "player" | "world" | "vehicle";
      id: string;
      mx: number;
      my: number;
      r: number;
    }> = [];

    if (showWorld) {
      for (let wi = 0; wi < world.length; wi++) {
        const obj = world[wi];
        // Only living deployables: hide the instant they are destroyed (t >= t1)
        if ((obj.t0 || 0) > t) continue;
        if (obj.t1 != null && t >= obj.t1) continue;
        const kind = resolveWorldKind(obj.kind, obj.class_name);
        if (
          kind !== "hab" &&
          kind !== "radio" &&
          kind !== "rally" &&
          kind !== "ammo" &&
          kind !== "repair" &&
          kind !== "mortar"
        )
          continue;
        const teamId = resolveWorldTeamId(obj.team, obj.class_name);
        const { mx, my } = worldToMapPixel(obj.x, obj.y, map, mw, mh);
        const radiusM =
          kind === "radio"
            ? obj.radius_m || 150
            : kind === "rally"
              ? obj.radius_m || 30
              : kind === "hab"
                ? 0
                : 0;
        const radiusUu = radiusM * 100;
        const { mx: mx2 } =
          radiusM > 0
            ? worldToMapPixel(obj.x + radiusUu, obj.y, map, mw, mh)
            : { mx };
        const pr = radiusM > 0 ? Math.max(6, Math.abs(mx2 - mx)) : 0;
        const badgeR = Math.max(
          kind === "rally" ? 8 : 9,
          (kind === "rally" ? 11 : 12) * inv
        );
        const habVis = kind === "hab" ? habVisualAt(obj, t) : null;
        drawWorldBadge(ctx, mx, my, badgeR, {
          kind,
          teamId,
          squadId: obj.squad_id ?? null,
          radiusPx: pr,
          habBlocked: habVis?.blocked && !habVis.unlocking,
          habUnlockProgress: habVis?.unlocking
            ? habVis.unlockProgress
            : null,
        });
        if (
          kind === "hab" ||
          kind === "radio" ||
          kind === "rally" ||
          kind === "ammo" ||
          kind === "mortar"
        ) {
          markers.push({
            kind: "world",
            id: `w:${wi}`,
            mx,
            my,
            r: badgeR,
          });
        }
        if (kind === "ammo" && selectedWorld === `w:${wi}`) {
          ctx.save();
          ctx.beginPath();
          ctx.strokeStyle = "rgba(255, 240, 120, 0.95)";
          ctx.lineWidth = Math.max(2.2, 3 * inv);
          ctx.arc(mx, my, badgeR + Math.max(2.5, 3.5 * inv), 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
      }
    }

    if (showMarkers) {
      const pulse = (animTick % 10) / 10;
      for (let wi = 0; wi < world.length; wi++) {
        const obj = world[wi];
        if ((obj.kind || "") !== "marker") continue;
        if ((obj.t0 || 0) > t) continue;
        if (obj.t1 != null && t >= obj.t1) continue;
        const teamId =
          obj.team === 1 || obj.team === 2
            ? obj.team
            : resolveWorldTeamId(obj.team, obj.class_name);
        const { mx, my } = worldToMapPixel(obj.x, obj.y, map, mw, mh);
        const badgeR = Math.max(10, 13 * inv);
        drawMapMarkerPin(ctx, mx, my, badgeR, { teamId, pulse });
        markers.push({
          kind: "world",
          id: `w:${wi}`,
          mx,
          my,
          r: badgeR,
        });
      }
    }

    const posOfPlayer = (name: string) => {
      const pl = playerByName.get(name);
      const tr = tracks.find((x) => x.key === name);
      if (!tr) return null;
      return samplePlayerPos(tr.samples, pl, t);
    };
    const sampleAgeOfPlayer = (name: string) => {
      const tr = tracks.find((x) => x.key === name);
      return sampleAgeAt(tr?.samples, t);
    };

    if (showVehicles) {
      for (const vt of vehicles) {
        const pos = vehiclePosAt(vt, t, posOfPlayer, sampleAgeOfPlayer);
        if (!pos) continue;
        const { mx, my } = worldToMapPixel(pos.x, pos.y, map, mw, mh);
        const badgeR = Math.max(12, 15 * inv);
        const seats = vt.seats || [];
        const crew = vehicleCrewAt(vt, t);
        const vehSelected = selectedVehicle === vt.key;
        // Keep faction color even when empty (spawn pads / parked hulls).
        const occTeam =
          vt.team_id === 1 || vt.team_id === 2
            ? vt.team_id
            : crew.length > 0
              ? resolvePlayerTeamId(playerByName.get(crew[0]))
              : null;

        if (vehSelected) {
          const glowR = Math.max(32, 52 * inv);
          ctx.save();
          const grad = ctx.createRadialGradient(
            mx,
            my,
            Math.max(2, badgeR * 0.35),
            mx,
            my,
            glowR
          );
          grad.addColorStop(0, "rgba(255, 236, 90, 0.38)");
          grad.addColorStop(0.5, "rgba(250, 204, 21, 0.18)");
          grad.addColorStop(1, "rgba(250, 204, 21, 0)");
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(mx, my, glowR, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();

          // Driver (yellow) + gunner (orange) by seat role — not raw seat index.
          // Peh facing freezes in cabin → hull course + fresh facing only.
          const hullYaw = vehicleHullYawAt(vt.samples, t);
          const coneLen = Math.max(52, 120 * inv);
          const driverSeat = findVehicleSeat(vt, "driver");
          const gunnerSeat = findVehicleSeat(vt, "gunner");
          const lookSeats: Array<{
            seat: NonNullable<ReturnType<typeof findVehicleSeat>> | (typeof seats)[0];
            kind: "driver" | "gunner";
            style: typeof DRIVER_LOOK_CONE;
            lenMul: number;
          }> = [];
          if (driverSeat) {
            lookSeats.push({
              seat: driverSeat,
              kind: "driver",
              style: DRIVER_LOOK_CONE,
              lenMul: 1,
            });
          }
          if (gunnerSeat && gunnerSeat !== driverSeat) {
            lookSeats.push({
              seat: gunnerSeat,
              kind: "gunner",
              style: GUNNER_LOOK_CONE,
              lenMul: 1.28,
            });
          }
          // No labeled driver (CTM etc.): first two occupied seats as proxy.
          if (!lookSeats.length) {
            for (let si = 0; si < Math.min(2, seats.length); si++) {
              lookSeats.push({
                seat: seats[si],
                kind: si === 0 ? "driver" : "gunner",
                style: si === 0 ? DRIVER_LOOK_CONE : GUNNER_LOOK_CONE,
                lenMul: si === 0 ? 1 : 1.28,
              });
            }
          }
          for (const ls of lookSeats) {
            const who = seatOccAt(ls.seat, t);
            if (!who) continue;
            const yaw = crewLookYaw(
              playerByName.get(who),
              t,
              hullYaw,
              ls.kind
            );
            if (yaw == null) continue;
            drawLookCone(
              ctx,
              mx,
              my,
              yaw,
              coneLen * ls.lenMul,
              inv,
              ls.style
            );
          }
        } else if (selected) {
          // Clicked peh inside this hull → show their look from the vehicle.
          const seatedHere = seats.some((s) => seatOccAt(s, t) === selected);
          if (seatedHere) {
            const hullYaw = vehicleHullYawAt(vt.samples, t);
            const driverSeat = findVehicleSeat(vt, "driver");
            const gunnerSeat = findVehicleSeat(vt, "gunner");
            const whoDriver = driverSeat ? seatOccAt(driverSeat, t) : null;
            const whoGunner = gunnerSeat ? seatOccAt(gunnerSeat, t) : null;
            const kind =
              selected === whoDriver
                ? "driver"
                : selected === whoGunner
                  ? "gunner"
                  : "other";
            const yaw = crewLookYaw(
              playerByName.get(selected),
              t,
              hullYaw,
              kind
            );
            if (yaw != null) {
              drawLookCone(
                ctx,
                mx,
                my,
                yaw,
                Math.max(52, 120 * inv),
                inv,
                kind === "gunner" ? GUNNER_LOOK_CONE : DRIVER_LOOK_CONE
              );
            }
          }
        }

        const vicKind = vicIconKindFromClass(vt.class_name);
        const vicImg = iconImgs.get(VIC_ICON_SRC[vicKind]);
        const hullYawForIcon = vehicleHullYawAt(vt.samples, t);
        // Soft team disc under white Squad silhouette.
        {
          const style = teamBadgeStyle(occTeam);
          ctx.save();
          ctx.beginPath();
          ctx.fillStyle = style.fill.replace(/[\d.]+\)$/, "0.82)");
          ctx.arc(mx, my, badgeR, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = "rgba(0,0,0,0.55)";
          ctx.lineWidth = Math.max(1.4, 2 * inv);
          ctx.stroke();
          ctx.restore();
        }
        {
          const iconSize = badgeR * 1.85;
          let drew = false;
          if (vicImg && vicImg.complete && vicImg.naturalWidth > 0) {
            ctx.save();
            ctx.translate(mx, my);
            // Icon faces "up" (-Y); UE yaw 0 = +X → rotate yaw+90°.
            if (hullYawForIcon != null) {
              ctx.rotate(((hullYawForIcon + 90) * Math.PI) / 180);
            }
            ctx.drawImage(
              vicImg,
              -iconSize / 2,
              -iconSize / 2,
              iconSize,
              iconSize
            );
            ctx.restore();
            drew = true;
          }
          if (!drew) {
            drawVehicleBadge(ctx, mx, my, badgeR, {
              teamId: occTeam,
              className: vt.class_name,
            });
          }
        }

        // Seat chips: empty = hollow, occupied = peh role icon (clickable).
        const seatR = Math.max(5.5, 7.2 * inv);
        for (let si = 0; si < seats.length; si++) {
          const seat = seats[si];
          const who = seatOccAt(seat, t);
          const off = seatOffset(si, seats.length, badgeR);
          const sx = mx + off.dx;
          const sy = my + off.dy;
          if (who) {
            const pl = playerByName.get(who);
            const pTeam = resolvePlayerTeamId(pl) ?? occTeam;
            const mapKit = resolveMapKit(pl);
            const roleImg = iconImgs.get(ROLE_ICON_SRC[mapKit]);
            const pStyle = teamBadgeStyle(pTeam);
            ctx.save();
            ctx.beginPath();
            ctx.fillStyle = pStyle.fill.replace(/[\d.]+\)$/, "0.95)");
            ctx.arc(sx, sy, seatR, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle =
              selected === who
                ? "rgba(134, 239, 172, 0.95)"
                : "rgba(0,0,0,0.65)";
            ctx.lineWidth = Math.max(1.2, 1.6 * inv);
            ctx.stroke();
            ctx.restore();
            drawCanonIcon(ctx, roleImg, sx, sy, seatR * 1.7);
            markers.push({
              kind: "player",
              id: who,
              mx: sx,
              my: sy,
              r: seatR + 2,
            });
          } else {
            ctx.save();
            ctx.beginPath();
            ctx.fillStyle = "rgba(15, 18, 28, 0.55)";
            ctx.arc(sx, sy, seatR * 0.92, 0, Math.PI * 2);
            ctx.fill();
            ctx.setLineDash([Math.max(2, 3 * inv), Math.max(2, 2.5 * inv)]);
            ctx.strokeStyle = "rgba(226, 232, 240, 0.55)";
            ctx.lineWidth = Math.max(1.1, 1.4 * inv);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.restore();
          }
        }

        if (crew.length > 0) {
          const fontPx = Math.max(11, 13 * inv);
          ctx.save();
          ctx.font = `800 ${fontPx}px Manrope, sans-serif`;
          ctx.textAlign = "center";
          ctx.textBaseline = "bottom";
          ctx.lineWidth = Math.max(2.6, 3.2 * inv);
          ctx.strokeStyle = "rgba(0,0,0,0.85)";
          ctx.fillStyle =
            occTeam === 1
              ? "rgba(255, 180, 170, 0.98)"
              : occTeam === 2
                ? "rgba(180, 210, 255, 0.98)"
                : "rgba(240, 240, 245, 0.98)";
          const label = `${crew.length}/${Math.max(crew.length, seats.length || crew.length)}`;
          const ty = my - badgeR - Math.max(4, 6 * inv);
          ctx.strokeText(label, mx, ty);
          ctx.fillText(label, mx, ty);
          ctx.restore();
        }
        if (vehSelected) {
          ctx.save();
          ctx.beginPath();
          ctx.strokeStyle = "rgba(255, 240, 120, 0.95)";
          ctx.lineWidth = Math.max(2.2, 3 * inv);
          ctx.arc(mx, my, badgeR + Math.max(2.5, 3.5 * inv), 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
        markers.push({
          kind: "vehicle",
          id: vt.key,
          mx,
          my,
          r: badgeR,
        });

        // Penetrating hits = HP drops (demo has no ricochet / non-pen flag).
        const PEN_FLASH_MS = 900;
        const hp = vt.health || [];
        for (let i = 1; i < hp.length; i++) {
          const prev = hp[i - 1];
          const cur = hp[i];
          const dmg = (prev.hp || 0) - (cur.hp || 0);
          if (dmg < 5) continue;
          if (cur.t > t || t - cur.t > PEN_FLASH_MS) continue;
          const u = (t - cur.t) / PEN_FLASH_MS;
          const a = 1 - u;
          const rr = badgeR + Math.max(8, 14 * inv) * (0.55 + u * 1.35);
          ctx.save();
          ctx.globalAlpha = Math.max(0, 0.9 * a);
          ctx.beginPath();
          ctx.strokeStyle = "rgba(248, 113, 113, 0.95)";
          ctx.lineWidth = Math.max(2.2, 3.2 * inv);
          ctx.arc(mx, my, rr, 0, Math.PI * 2);
          ctx.stroke();
          ctx.beginPath();
          ctx.fillStyle = `rgba(239, 68, 68, ${0.22 * a})`;
          ctx.arc(mx, my, rr * 0.72, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }
    }

    if (showFx) {
      // Mortar inbound (purple) + impact boom (yellow pulse)
      for (const m of mortarShots) {
        const fireT = m.fire_t;
        const impactT = m.impact_t;
        if (t < fireT || t > impactT + 1800) continue;
        const impact = worldToMapPixel(m.x, m.y, map, mw, mh);
        const radiusM = m.radius_m || 20;
        const { mx: edgeMx } = worldToMapPixel(
          m.x + radiusM * 100,
          m.y,
          map,
          mw,
          mh
        );
        const radiusPx = Math.max(10, Math.abs(edgeMx - impact.mx));
        const tube =
          m.mx != null && m.my != null
            ? worldToMapPixel(m.mx, m.my, map, mw, mh)
            : null;

        if (t < impactT) {
          const left = impactT - t;
          const progress = 1 - left / Math.max(1, impactT - fireT);
          ctx.save();
          if (tube) {
            ctx.beginPath();
            ctx.strokeStyle = `rgba(168, 85, 247, ${0.35 + 0.35 * progress})`;
            ctx.lineWidth = Math.max(1.4, 2 * inv);
            ctx.setLineDash([6 * inv, 5 * inv]);
            ctx.moveTo(tube.mx, tube.my);
            ctx.lineTo(impact.mx, impact.my);
            ctx.stroke();
            ctx.setLineDash([]);
            // muzzle flash while just fired
            if (t - fireT < 400) {
              const a = 1 - (t - fireT) / 400;
              ctx.beginPath();
              ctx.fillStyle = `rgba(196, 120, 255, ${0.55 * a})`;
              ctx.arc(tube.mx, tube.my, Math.max(6, 10 * inv) * (1 + (1 - a)), 0, Math.PI * 2);
              ctx.fill();
            }
          }
          ctx.beginPath();
          ctx.fillStyle = `rgba(140, 60, 220, ${0.16 + 0.14 * progress})`;
          ctx.strokeStyle = `rgba(192, 132, 252, ${0.55 + 0.3 * progress})`;
          ctx.lineWidth = Math.max(1.8, 2.4 * inv);
          ctx.arc(impact.mx, impact.my, radiusPx, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          // countdown
          const sec = Math.max(0, left / 1000);
          const fontPx = Math.max(11, 13 * inv);
          ctx.font = `800 ${fontPx}px Manrope, sans-serif`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.lineWidth = Math.max(2.5, 3.2 * inv);
          ctx.strokeStyle = "rgba(0,0,0,0.75)";
          ctx.fillStyle = "rgba(233, 213, 255, 0.98)";
          const label = sec >= 1 ? `${sec.toFixed(1)}с` : `${Math.ceil(sec * 10) / 10}с`;
          ctx.strokeText(label, impact.mx, impact.my);
          ctx.fillText(label, impact.mx, impact.my);
          ctx.textAlign = "start";
          ctx.textBaseline = "alphabetic";
          ctx.restore();
        } else {
          // yellow explosion pulse after impact
          const age = (t - impactT) / 1800;
          const ease = 1 - Math.pow(1 - Math.min(1, age), 2);
          ctx.save();
          for (let i = 0; i < 3; i++) {
            const local = age - i * 0.12;
            if (local < 0 || local > 1) continue;
            const rr = radiusPx * (0.55 + local * 1.65);
            const alpha = 0.7 * (1 - local) * (1 - local * 0.3);
            ctx.beginPath();
            ctx.globalAlpha = Math.max(0, alpha);
            const grad = ctx.createRadialGradient(
              impact.mx,
              impact.my,
              rr * 0.12,
              impact.mx,
              impact.my,
              rr
            );
            grad.addColorStop(0, "rgba(255, 236, 120, 0.7)");
            grad.addColorStop(0.45, "rgba(250, 204, 21, 0.35)");
            grad.addColorStop(1, "rgba(234, 179, 8, 0)");
            ctx.fillStyle = grad;
            ctx.arc(impact.mx, impact.my, rr, 0, Math.PI * 2);
            ctx.fill();
            ctx.beginPath();
            ctx.strokeStyle = `rgba(253, 224, 71, ${0.75 * (1 - local)})`;
            ctx.lineWidth = Math.max(1.6, 2.2 * inv);
            ctx.arc(impact.mx, impact.my, rr, 0, Math.PI * 2);
            ctx.stroke();
          }
          // core flash
          ctx.globalAlpha = Math.max(0, 0.85 * (1 - ease));
          ctx.beginPath();
          ctx.fillStyle = "rgba(255, 250, 200, 0.95)";
          ctx.arc(
            impact.mx,
            impact.my,
            Math.max(4, 7 * inv) * (1 + ease * 0.8),
            0,
            Math.PI * 2
          );
          ctx.fill();
          ctx.restore();
        }
      }

      for (const fx of projectiles) {
        if (fx.t > t || t - fx.t > 2500) continue;
        const age = (t - fx.t) / 2500;
        const { mx, my } = worldToMapPixel(fx.x, fx.y, map, mw, mh);
        const alpha = 1 - age;
        ctx.beginPath();
        if (fx.kind === "smoke") {
          ctx.fillStyle = `rgba(226,232,240,${0.35 * alpha})`;
          ctx.arc(mx, my, Math.max(8, 18 * inv) * (0.6 + age), 0, Math.PI * 2);
          ctx.fill();
        } else if (fx.kind === "mortar" || fx.kind === "grenade") {
          ctx.fillStyle = `rgba(251,146,60,${0.85 * alpha})`;
          ctx.arc(mx, my, Math.max(4, 7 * inv) * (1 + age * 1.8), 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = `rgba(255,255,255,${0.7 * alpha})`;
          ctx.lineWidth = Math.max(1, 1.5 * inv);
          ctx.stroke();
        } else {
          ctx.strokeStyle = `rgba(250,204,21,${0.9 * alpha})`;
          ctx.lineWidth = Math.max(2, 3 * inv);
          ctx.beginPath();
          ctx.moveTo(mx - 6 * inv, my);
          ctx.lineTo(mx + 10 * inv, my);
          ctx.stroke();
        }
      }

      const trackPos = new Map<string, { x: number; y: number }>();
      for (const tr of tracks) {
        const plTr = playerByName.get(tr.key);
        const p = samplePlayerPos(tr.samples, plTr, t);
        if (p) trackPos.set(tr.key, p);
      }

      // Miss / fire pulses → aim tracers along facing (no more yellow rings).
      const MISS_TRACER_MS = 480;
      const fireSrc = shots.length
        ? shots
        : hits
            .filter((h) => h.killer)
            .map((h) => ({ t: h.t, name: h.killer as string }));
      for (const sh of fireSrc) {
        if (sh.t > t || t - sh.t > MISS_TRACER_MS) continue;
        const shooter = playerByName.get(sh.name);
        const shHp = healthAt(shooter, sh.t);
        const shSt = statusAt(shooter, sh.t, shHp);
        // No fire from downed / dead icons (status lag used to let NOK spray).
        if (shSt === "nok" || shSt === "dead") continue;
        const from = trackPos.get(sh.name);
        if (!from) continue;
        const yaw = yawAt(shooter?.facing, sh.t);
        if (yaw == null) continue;
        const a = worldToMapPixel(from.x, from.y, map, mw, mh);
        const u = Math.min(1, (t - sh.t) / MISS_TRACER_MS);
        const fade = 1 - u * 0.55;
        const len = Math.max(70, 160 * inv);
        const rad = (yaw * Math.PI) / 180;
        const tipX = a.mx + Math.cos(rad) * len * (0.35 + 0.65 * (1 - u * 0.35));
        const tipY = a.my + Math.sin(rad) * len * (0.35 + 0.65 * (1 - u * 0.35));
        ctx.save();
        ctx.lineCap = "round";
        ctx.setLineDash([Math.max(4, 6 * inv), Math.max(3, 4 * inv)]);
        ctx.globalAlpha = 0.4 * fade;
        ctx.strokeStyle = "rgba(255, 210, 90, 1)";
        ctx.lineWidth = Math.max(3.2, 5 * inv);
        ctx.beginPath();
        ctx.moveTo(a.mx, a.my);
        ctx.lineTo(tipX, tipY);
        ctx.stroke();
        ctx.globalAlpha = 0.88 * fade;
        ctx.strokeStyle = "rgba(255, 248, 200, 1)";
        ctx.lineWidth = Math.max(1.6, 2.4 * inv);
        ctx.beginPath();
        ctx.moveTo(a.mx, a.my);
        ctx.lineTo(tipX, tipY);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }

      // Fast dashed tracers killer → target (hits only) — bright
      const TRACER_MS = 420;
      for (const hit of hits) {
        if (hit.t > t || t - hit.t > TRACER_MS) continue;
        if (!hit.killer) continue;
        const killerPl = playerByName.get(hit.killer);
        const kHp = healthAt(killerPl, hit.t);
        const kSt = statusAt(killerPl, hit.t, kHp);
        if (kSt === "nok" || kSt === "dead") continue;
        const from = trackPos.get(hit.killer);
        const to = trackPos.get(hit.victim);
        if (!from || !to) continue;
        const a = worldToMapPixel(from.x, from.y, map, mw, mh);
        const b = worldToMapPixel(to.x, to.y, map, mw, mh);
        const u = Math.min(1, (t - hit.t) / TRACER_MS);
        const hx = a.mx + (b.mx - a.mx) * u;
        const hy = a.my + (b.my - a.my) * u;
        const fade = 1 - u * 0.25;
        ctx.save();
        ctx.lineCap = "round";
        ctx.setLineDash([Math.max(5, 7 * inv), Math.max(3, 4.5 * inv)]);
        // outer glow
        ctx.globalAlpha = 0.55 * fade;
        ctx.strokeStyle = "rgba(255, 200, 40, 1)";
        ctx.lineWidth = Math.max(4.5, 7 * inv);
        ctx.beginPath();
        ctx.moveTo(a.mx, a.my);
        ctx.lineTo(hx, hy);
        ctx.stroke();
        // bright core
        ctx.globalAlpha = 0.98 * fade;
        ctx.strokeStyle = "rgba(255, 255, 210, 1)";
        ctx.lineWidth = Math.max(2.2, 3.4 * inv);
        ctx.beginPath();
        ctx.moveTo(a.mx, a.my);
        ctx.lineTo(hx, hy);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }
    }

    const selPl = selected ? playerByName.get(selected) : null;
    const selSq = selPl?.squad_id ?? null;
    const selTeam = resolvePlayerTeamId(selPl);

    tracks.forEach((track) => {
      if (hidden[track.key]) return;
      const pl = playerByName.get(track.key);
      const samples = track.samples;
      const teamId = resolvePlayerTeamId(pl);
      const teamStyle = teamBadgeStyle(teamId);
      const pos = samplePlayerPos(samples, pl, t);
      if (!pos) return;
      if (
        playerSeatedInVehicle(
          track.key,
          t,
          vehicles,
          posOfPlayer,
          sampleAgeOfPlayer
        )
      )
        return;
      const hp = healthAt(pl, t);
      const status = mapStatusAt(pl, t, hp, samples);
      if (status === "dead" && !showDead) return;

      if (showTrails && samples.length > 1 && status === "alive") {
        ctx.strokeStyle = teamStyle.fill.replace(/[\d.]+\)$/, "0.45)");
        ctx.globalAlpha = 0.55;
        ctx.lineWidth = Math.max(1.5, 2 * inv);
        ctx.beginPath();
        let prev: (typeof samples)[0] | null = null;
        for (const s of samples) {
          if (s.t > t) break;
          const { mx, my } = worldToMapPixel(s.x, s.y, map, mw, mh);
          if (!prev || s.t - prev.t > GAP_MS) ctx.moveTo(mx, my);
          else ctx.lineTo(mx, my);
          prev = s;
        }
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      const { mx, my } = worldToMapPixel(pos.x, pos.y, map, mw, mh);
      const r =
        Math.max(4.5, 6.5 * inv) *
        (playerIsCmd(pl) || playerIsSl(pl) ? 1.12 : 1);
      const isSelected = selected === track.key;
      const inSelSquad =
        selected != null &&
        selSq != null &&
        pl?.squad_id === selSq &&
        (selTeam == null || resolvePlayerTeamId(pl) === selTeam);

      // Selected peh → whole squad soft green halo (no yellow select disk).
      if (inSelSquad) {
        const glowR = Math.max(18, 28 * inv);
        ctx.save();
        const grad = ctx.createRadialGradient(
          mx,
          my,
          Math.max(2, r * 0.3),
          mx,
          my,
          glowR
        );
        grad.addColorStop(0, "rgba(74, 222, 128, 0.34)");
        grad.addColorStop(0.55, "rgba(34, 197, 94, 0.16)");
        grad.addColorStop(1, "rgba(34, 197, 94, 0)");
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(mx, my, glowR, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Look yaw: UE/world 0°=+X/east, +90°=+Y/south (=screen down with flipY=false).
      // Canvas +angles are clockwise from +X → rad = yaw (matches movement atan2).
      // Freeze yaw on corpse — new-pawn facing used to spin the death icon.
      const freezeT = freezeSinceMs(pl, t);
      const frozenCorpse =
        (status === "dead" || status === "nok") &&
        freezeT != null &&
        !respawnBreaksFreeze(samples, freezeT, t);
      const yaw = yawAt(pl?.facing, frozenCorpse ? freezeT! : t);
      if (inSelSquad && yaw != null && !frozenCorpse) {
        drawLookCone(
          ctx,
          mx,
          my,
          yaw,
          Math.max(48, 110 * inv),
          inv,
          isSelected ? DRIVER_LOOK_CONE : SQUAD_LOOK_CONE
        );
      }

      const bleeding =
        status === "alive" && isBleedingAt(pl, t);
      // ~2.4s full breath cycle via wall clock (smooth sine, not hard blink)
      const bleedPulse = bleeding
        ? 0.5 +
          0.5 *
            Math.sin((performance.now() / 1000) * ((2 * Math.PI) / 2.4))
        : 0;
      const mapKit = resolveMapKit(pl);
      const roleImg = iconImgs.get(ROLE_ICON_SRC[mapKit]);
      drawPlayerBadge(ctx, mx, my, r, {
        teamId,
        kit: mapKit,
        status,
        bleeding,
        bleedPulse,
        yawDeg: yaw,
      });
      // Canon Squad legend PNG over glyph when asset loaded.
      if (status !== "dead" && roleImg) {
        const style = teamBadgeStyle(teamId);
        let alpha = 1;
        if (status === "nok" || status === "wounded") alpha = 0.48;
        ctx.save();
        ctx.globalAlpha = Math.min(1, alpha + 0.15);
        ctx.beginPath();
        ctx.fillStyle = style.fill.replace(/[\d.]+\)$/, String(0.92 * alpha));
        ctx.arc(mx, my, r * 0.92, 0, Math.PI * 2);
        ctx.fill();
        drawCanonIcon(ctx, roleImg, mx, my, r * 1.65);
        ctx.restore();
      }

      // Side CMD — soft blue rim (on top of team disc / under select green).
      if (playerIsCmd(pl) && status !== "dead") {
        ctx.save();
        ctx.beginPath();
        ctx.strokeStyle = "rgba(96, 165, 250, 0.95)";
        ctx.lineWidth = Math.max(2.4, 3.2 * inv);
        ctx.arc(mx, my, r + Math.max(2.4, 3.4 * inv), 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.strokeStyle = "rgba(191, 219, 254, 0.55)";
        ctx.lineWidth = Math.max(1.2, 1.6 * inv);
        ctx.arc(mx, my, r + Math.max(4.2, 5.5 * inv), 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Thin green rim only on the clicked peh (squad already has green fill).
      if (isSelected) {
        ctx.save();
        ctx.beginPath();
        ctx.strokeStyle = "rgba(134, 239, 172, 0.95)";
        ctx.lineWidth = Math.max(2, 2.8 * inv);
        ctx.arc(mx, my, r + Math.max(2.2, 3 * inv), 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Squad number above the badge: CMD → gold ★, SL → gold "SL"
      if (pl?.squad_id != null) {
        const sqFont = Math.max(12, 14 * inv);
        const baseY = my - r - Math.max(3, 4 * inv);
        const sq = String(pl.squad_id);
        const isCmd = playerIsCmd(pl);
        const isSl = playerIsSl(pl);
        ctx.save();
        ctx.textAlign = "center";
        ctx.textBaseline = "bottom";
        ctx.lineWidth = Math.max(2.8, 3.4 * inv);
        ctx.strokeStyle = "rgba(0,0,0,0.88)";
        ctx.fillStyle = teamStyle.fill.replace(/[\d.]+\)$/, "1)");
        ctx.font = `800 ${sqFont}px Manrope, sans-serif`;
        if (isCmd) {
          const star = "★";
          const gap = Math.max(2, sqFont * 0.14);
          const sqW = ctx.measureText(sq).width;
          ctx.font = `800 ${Math.max(13, sqFont * 1.05)}px Manrope, sans-serif`;
          const starW = ctx.measureText(star).width;
          const total = sqW + gap + starW;
          const left = mx - total / 2;
          ctx.font = `800 ${sqFont}px Manrope, sans-serif`;
          ctx.textAlign = "left";
          ctx.strokeText(sq, left, baseY);
          ctx.fillText(sq, left, baseY);
          ctx.font = `800 ${Math.max(13, sqFont * 1.05)}px Manrope, sans-serif`;
          ctx.strokeStyle = "rgba(0,0,0,0.8)";
          ctx.fillStyle = "rgba(250, 204, 21, 0.98)";
          ctx.strokeText(star, left + sqW + gap, baseY);
          ctx.fillText(star, left + sqW + gap, baseY);
        } else if (isSl) {
          // "6" + gold SL — same layout as CMD star so it can't be missed
          const tag = "SL";
          const gap = Math.max(3, sqFont * 0.18);
          const sqW = ctx.measureText(sq).width;
          ctx.font = `900 ${Math.max(12, sqFont * 0.95)}px Manrope, sans-serif`;
          const tagW = ctx.measureText(tag).width;
          const total = sqW + gap + tagW;
          const left = mx - total / 2;
          ctx.font = `800 ${sqFont}px Manrope, sans-serif`;
          ctx.textAlign = "left";
          ctx.strokeText(sq, left, baseY);
          ctx.fillText(sq, left, baseY);
          ctx.font = `900 ${Math.max(12, sqFont * 0.95)}px Manrope, sans-serif`;
          ctx.strokeStyle = "rgba(0,0,0,0.85)";
          ctx.fillStyle = "rgba(250, 204, 21, 0.98)";
          ctx.strokeText(tag, left + sqW + gap, baseY);
          ctx.fillText(tag, left + sqW + gap, baseY);
        } else {
          ctx.strokeText(sq, mx, baseY);
          ctx.fillText(sq, mx, baseY);
        }
        ctx.restore();
      }

      if (showNames) {
        const label = track.key;
        const fontPx = Math.max(11, 13 * inv);
        ctx.font = `700 ${fontPx}px Manrope, sans-serif`;
        ctx.fillStyle = "rgba(248,250,252,0.95)";
        ctx.strokeStyle = "rgba(0,0,0,0.75)";
        ctx.lineWidth = Math.max(2.5, 3.5 * inv);
        ctx.strokeText(label, mx + r + 5, my + fontPx * 0.35);
        ctx.fillText(label, mx + r + 5, my + fontPx * 0.35);
      }

      markers.push({ kind: "player", id: track.key, mx, my, r });
    });

    markersRef.current = markers;
    ctx.restore();
  }, [
    map,
    mapImg,
    tracks,
    vehicles,
    world,
    projectiles,
    mortarShots,
    caps,
    t,
    showTrails,
    showCaps,
    showNames,
    showVehicles,
    showWorld,
    showMarkers,
    showFx,
    showDead,
    selected,
    selectedVehicle,
    selectedWorld,
    selectedCap,
    capsLive,
    hits,
    shots,
    animTick,
    hidden,
    zoom,
    pan,
    playerByName,
    viewportSize,
    iconImgs,
  ]);

  useEffect(() => {
    draw();
  }, [draw]);

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = now - last;
      last = now;
      setT((prev) => {
        const next = prev + dt * speed;
        if (next >= duration) {
          setPlaying(false);
          return duration;
        }
        return next;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, duration]);

  const onWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas || !mapImg) return;
    const rect = canvas.getBoundingClientRect();
    zoomBy(
      e.deltaY < 0 ? 1.15 : 1 / 1.15,
      e.clientX - rect.left,
      e.clientY - rect.top
    );
  };

  const pickHover = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const { zoom: z, pan: p } = viewRef.current;
    let best: {
      kind: "player" | "world" | "vehicle";
      id: string;
      d: number;
      sx: number;
      sy: number;
    } | null = null;
    for (const m of markersRef.current) {
      const x = m.mx * z + p.x;
      const y = m.my * z + p.y;
      const d = Math.hypot(x - sx, y - sy);
      const hit = Math.max(14, m.r * z + 10);
      if (d <= hit && (!best || d < best.d)) {
        best = { kind: m.kind, id: m.id, d, sx: x, sy: y };
      }
    }
    setHover(
      best ? { kind: best.kind, id: best.id, sx: best.sx, sy: best.sy } : null
    );
  };

  const onPointerDown = (e: React.PointerEvent) => {
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    dragRef.current = {
      active: true,
      sx: e.clientX,
      sy: e.clientY,
      px: viewRef.current.pan.x,
      py: viewRef.current.pan.y,
      moved: false,
    };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (d?.active) {
      if (Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 3) d.moved = true;
      setPan({
        x: d.px + (e.clientX - d.sx),
        y: d.py + (e.clientY - d.sy),
      });
      return;
    }
    pickHover(e.clientX, e.clientY);
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (d) {
      d.active = false;
      if (!d.moved) {
        // click → player (FOV) first, else cap trigger under cursor
        const canvas = canvasRef.current;
        const mapDef = map;
        const img = mapImg;
        if (canvas && mapDef) {
          const rect = canvas.getBoundingClientRect();
          const sx = e.clientX - rect.left;
          const sy = e.clientY - rect.top;
          const { zoom: z, pan: p } = viewRef.current;
          let best: { id: string; dist: number } | null = null;
          for (const m of markersRef.current) {
            if (m.kind !== "player") continue;
            const x = m.mx * z + p.x;
            const y = m.my * z + p.y;
            const dist = Math.hypot(x - sx, y - sy);
            const hit = Math.max(14, m.r * z + 10);
            if (dist <= hit && (!best || dist < best.dist)) {
              best = { id: m.id, dist };
            }
          }
          let bestVeh: { id: string; dist: number } | null = null;
          if (showVehicles) {
            for (const m of markersRef.current) {
              if (m.kind !== "vehicle") continue;
              const x = m.mx * z + p.x;
              const y = m.my * z + p.y;
              const dist = Math.hypot(x - sx, y - sy);
              const hit = Math.max(16, m.r * z + 12);
              if (dist <= hit && (!bestVeh || dist < bestVeh.dist)) {
                bestVeh = { id: m.id, dist };
              }
            }
          }
          let bestAmmo: { id: string; dist: number } | null = null;
          if (showWorld) {
            for (const m of markersRef.current) {
              if (m.kind !== "world") continue;
              const idx = Number(m.id.replace(/^w:/, ""));
              const obj = Number.isFinite(idx) ? world[idx] : null;
              if (!obj || resolveWorldKind(obj.kind, obj.class_name) !== "ammo")
                continue;
              const x = m.mx * z + p.x;
              const y = m.my * z + p.y;
              const dist = Math.hypot(x - sx, y - sy);
              const hit = Math.max(14, m.r * z + 10);
              if (dist <= hit && (!bestAmmo || dist < bestAmmo.dist)) {
                bestAmmo = { id: m.id, dist };
              }
            }
          }
          if (best) {
            setSelected((prev) => (prev === best!.id ? null : best!.id));
            setSelectedVehicle(null);
            setSelectedWorld(null);
            setSelectedCap(null);
          } else if (bestVeh) {
            setSelectedVehicle((prev) =>
              prev === bestVeh!.id ? null : bestVeh!.id
            );
            setSelected(null);
            setSelectedWorld(null);
            setSelectedCap(null);
          } else if (bestAmmo) {
            setSelectedWorld((prev) =>
              prev === bestAmmo!.id ? null : bestAmmo!.id
            );
            setSelected(null);
            setSelectedVehicle(null);
            setSelectedCap(null);
          } else if (showCaps && caps.length && img) {
            // screen → world
            const mx = (sx - p.x) / z;
            const my = (sy - p.y) / z;
            const mw = img.naturalWidth || 1;
            const mh = img.naturalHeight || 1;
            const u = mx / mw;
            const vRaw = my / mh;
            const v = mapDef.flipY === false ? vRaw : 1 - vRaw;
            const wx = mapDef.minX + u * (mapDef.maxX - mapDef.minX);
            const wy = mapDef.minY + v * (mapDef.maxY - mapDef.minY);
            const hit = pickCapAt(caps, wx, wy);
            setSelected(null);
            setSelectedVehicle(null);
            setSelectedWorld(null);
            setSelectedCap((prev) =>
              hit ? (prev === hit.name ? null : hit.name) : null
            );
          } else {
            setSelected(null);
            setSelectedVehicle(null);
            setSelectedWorld(null);
            setSelectedCap(null);
          }
        }
      }
    }
  };

  const hoverPlayer =
    hover?.kind === "player" ? playerByName.get(hover.id) : null;
  const hoverVehicle: ReplayVehicle | null =
    hover?.kind === "vehicle"
      ? vehicles.find((v) => v.key === hover.id) || null
      : null;
  const hoverWorld: ReplayWorldObj | null =
    hover?.kind === "world"
      ? (() => {
          const idx = Number(hover.id.replace(/^w:/, ""));
          return Number.isFinite(idx) ? world[idx] || null : null;
        })()
      : null;
  const hoverWorldKind = hoverWorld
    ? resolveWorldKind(hoverWorld.kind, hoverWorld.class_name)
    : null;
  const hoverHp = hoverPlayer ? healthAt(hoverPlayer, t) : null;
  const hoverMags = hoverPlayer ? valueAt(hoverPlayer.mags, t)?.mags : null;
  const hoverSamples =
    hover?.kind === "player"
      ? tracks.find((tr) => tr.key === hover.id)?.samples || []
      : [];
  const hoverStatus = hoverPlayer
    ? mapStatusAt(hoverPlayer, t, hoverHp ?? null, hoverSamples)
    : "alive";
  const hoverFobHp = hoverWorld
    ? valueAt(hoverWorld.health, t)?.hp ?? null
    : null;
  const hoverWorldAmmo = hoverWorld
    ? valueAt(hoverWorld.ammo, t)?.ammo ?? null
    : null;
  const hoverVehHp = hoverVehicle
    ? valueAt(hoverVehicle.health, t)?.hp ?? null
    : null;
  const selectedVeh =
    vehicles.find((v) => v.key === selectedVehicle) || null;
  const selectedAmmo: ReplayWorldObj | null = (() => {
    if (!selectedWorld) return null;
    const idx = Number(selectedWorld.replace(/^w:/, ""));
    const obj = Number.isFinite(idx) ? world[idx] || null : null;
    if (!obj || resolveWorldKind(obj.kind, obj.class_name) !== "ammo") return null;
    return obj;
  })();
  const selectedAmmoCount = selectedAmmo
    ? valueAt(selectedAmmo.ammo, t)?.ammo ?? null
    : null;

  if (!map) {
    return (
      <p className="replay-missing-map">
        Нет калибровки карты для слоя <code>{data.layer}</code>.
      </p>
    );
  }

  return (
    <div className="replay-stage">
      <div className="replay-stage-map">
        <div className="replay-canvas-wrap" ref={wrapRef}>
          <canvas
            ref={canvasRef}
            className="replay-canvas replay-canvas-pan"
            onWheel={onWheel}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onPointerLeave={() => setHover(null)}
          />
          {hover && hoverPlayer && (
            <div
              className="replay-tooltip"
              style={{
                left: Math.min(
                  (wrapRef.current?.clientWidth || 400) - 220,
                  Math.max(8, hover.sx + 14)
                ),
                top: Math.max(8, hover.sy - 10),
              }}
            >
              <div className="replay-tooltip-title">
                {playerIsCmd(hoverPlayer)
                  ? "CMD · "
                  : playerIsSl(hoverPlayer)
                    ? "SL · "
                    : ""}
                {hover.id}
              </div>
              <div className="replay-tooltip-line">
                {(() => {
                  const mk = resolveMapKit(hoverPlayer);
                  return `${LEGEND_KIT_NAME[mk]} (${kitShortLabel(mk)})`;
                })()}
                {hoverPlayer.squad_id != null
                  ? ` · SQ${hoverPlayer.squad_id}`
                  : ""}
              </div>
              <div className="replay-tooltip-line">
                {(() => {
                  const tid = resolvePlayerTeamId(hoverPlayer);
                  const fac =
                    playerFactionTag(hoverPlayer) ||
                    (tid != null ? factionByTeam.get(tid) : null) ||
                    null;
                  if (tid == null && !fac) return "Команда: —";
                  if (tid == null) return `Фракция: ${fac}`;
                  return fac
                    ? `Team ${tid} · ${fac}`
                    : `Team ${tid}`;
                })()}
              </div>
              <div className="replay-tooltip-line">
                HP: {displayHp(hoverHp ?? null, hoverStatus)}
                {" · "}
                Маг: {hoverMags != null ? hoverMags : "—"}
              </div>
              <div className="replay-tooltip-line">
                K/D/Nok: {hoverPlayer.kills ?? 0}/{hoverPlayer.deaths ?? 0}/
                {hoverPlayer.noks ?? 0}
              </div>
              <div className="replay-tooltip-line">
                Статус:{" "}
                {hoverStatus === "alive"
                  ? isBleedingAt(hoverPlayer, t)
                    ? "живой · истекает кровью"
                    : "живой"
                  : hoverStatus === "dead"
                    ? "мёртвый (ожидает деплой)"
                    : "ранен (нок)"}
              </div>
            </div>
          )}
          {hover && hoverWorld && hoverWorldKind && (
            <div
              className="replay-tooltip"
              style={{
                left: Math.min(
                  (wrapRef.current?.clientWidth || 400) - 220,
                  Math.max(8, hover.sx + 14)
                ),
                top: Math.max(8, hover.sy - 10),
              }}
            >
              <div className="replay-tooltip-title">
                {worldShortLabel(hoverWorldKind)}
              </div>
              {hoverWorldKind === "radio" && (
                <div className="replay-tooltip-line">
                  HP:{" "}
                  {hoverFobHp != null ? Math.round(hoverFobHp) : "—"}
                </div>
              )}
              {hoverWorldKind === "ammo" && (
                <>
                  <div className="replay-tooltip-line">
                    Команда:{" "}
                    {worldTeamLabel(
                      hoverWorld.team,
                      hoverWorld.class_name,
                      factionByTeam
                    )}
                  </div>
                  <div className="replay-tooltip-line">
                    Патроны:{" "}
                    {hoverWorldAmmo != null ? Math.round(hoverWorldAmmo) : "—"}
                  </div>
                </>
              )}
              {hoverWorldKind === "mortar" && (
                <>
                  <div className="replay-tooltip-line">
                    Команда:{" "}
                    {worldTeamLabel(
                      hoverWorld.team,
                      hoverWorld.class_name,
                      factionByTeam
                    )}
                  </div>
                  <div className="replay-tooltip-line">Миномёт 2Б14</div>
                </>
              )}
              {hoverWorldKind === "hab" && (
                <>
                  <div className="replay-tooltip-line">
                    Патроны:{" "}
                    {hoverWorldAmmo != null
                      ? Math.round(hoverWorldAmmo)
                      : "—"}
                  </div>
                  <div className="replay-tooltip-line">
                    Стройка:{" "}
                    {valueAt(hoverWorld.construction, t)?.cp != null
                      ? Math.round(valueAt(hoverWorld.construction, t)!.cp)
                      : "—"}
                  </div>
                  <div className="replay-tooltip-line">
                    Поставил: {hoverWorld.placed_by || "—"}
                  </div>
                  <div className="replay-tooltip-line">
                    Статус:{" "}
                    {(() => {
                      const hv = habVisualAt(hoverWorld, t);
                      if (hv.unlocking && hv.unlockProgress != null)
                        return `разблок ${(hv.unlockProgress * 100).toFixed(0)}%`;
                      if (hv.blocked) return "заблокирован";
                      return "активен";
                    })()}
                  </div>
                </>
              )}
              {hoverWorldKind === "rally" && (
                <>
                  <div className="replay-tooltip-line">
                    Команда:{" "}
                    {worldTeamLabel(
                      hoverWorld.team,
                      hoverWorld.class_name,
                      factionByTeam
                    )}
                  </div>
                  <div className="replay-tooltip-line">
                    Отряд:{" "}
                    {hoverWorld.squad_id != null
                      ? `SQ${hoverWorld.squad_id}`
                      : "—"}
                  </div>
                  <div className="replay-tooltip-line">
                    Живёт:{" "}
                    {formatDuration(
                      Math.max(0, t - (hoverWorld.t0 || 0))
                    )}
                  </div>
                  <div className="replay-tooltip-line">
                    До волны:{" "}
                    {formatDuration(
                      rallyNextWaveMs(hoverWorld.t0 || 0, t)
                    )}
                  </div>
                  <div className="replay-tooltip-line">
                    Сгорание: {hoverWorld.radius_m || 30} м
                  </div>
                </>
              )}
              {hoverWorldKind === "marker" && (
                <>
                  <div className="replay-tooltip-line">
                    Команда:{" "}
                    {worldTeamLabel(
                      hoverWorld.team,
                      hoverWorld.class_name,
                      factionByTeam
                    )}
                  </div>
                  <div className="replay-tooltip-line">
                    Поставил: {hoverWorld.placed_by || "—"}
                  </div>
                  <div className="replay-tooltip-line">
                    Отряд:{" "}
                    {hoverWorld.squad_id != null
                      ? `SQ${hoverWorld.squad_id}`
                      : "—"}
                  </div>
                  <div className="replay-tooltip-line">
                    На карте:{" "}
                    {formatDuration(
                      Math.max(0, t - (hoverWorld.t0 || 0))
                    )}
                  </div>
                </>
              )}
            </div>
          )}
          {selectedCapLive && (
            <div className="replay-cap-panel" role="dialog" aria-label="Флаг">
              <div className="replay-cap-panel-head">
                <strong>{selectedCapLive.name}</strong>
                <button
                  type="button"
                  className="replay-cap-panel-close"
                  onClick={() => setSelectedCap(null)}
                >
                  ×
                </button>
              </div>
              <div className="replay-cap-panel-row">
                <span>Флаг</span>
                <span>
                  {selectedCapLive.status === "main"
                    ? "Main / база"
                    : selectedCapLive.owner === 1
                      ? `Team 1${
                          factionByTeam.get(1)
                            ? ` · ${factionByTeam.get(1)}`
                            : ""
                        }`
                      : selectedCapLive.owner === 2
                        ? `Team 2${
                            factionByTeam.get(2)
                              ? ` · ${factionByTeam.get(2)}`
                              : ""
                          }`
                        : "Нейтрал (белый)"}
                </span>
              </div>
              <div className="replay-cap-panel-row">
                <span>Статус</span>
                <span>
                  {selectedCapLive.status === "held"
                    ? "удержан"
                    : selectedCapLive.status === "capturing"
                      ? "захват"
                      : selectedCapLive.status === "neutralizing"
                        ? "забел"
                        : selectedCapLive.status === "contested"
                          ? "контест"
                          : selectedCapLive.status === "empty"
                            ? "пусто"
                            : selectedCapLive.status === "main"
                              ? "main"
                              : selectedCapLive.status}
                </span>
              </div>
              <div className="replay-cap-panel-row">
                <span>%</span>
                <span>{selectedCapLive.pct.toFixed(0)}%</span>
              </div>
              <div className="replay-cap-panel-bar">
                <div
                  className="replay-cap-panel-bar-fill"
                  style={{
                    width: `${Math.max(0, Math.min(100, selectedCapLive.pct))}%`,
                    background:
                      selectedCapLive.owner === 1
                        ? "rgba(198, 72, 72, 0.95)"
                        : selectedCapLive.owner === 2
                          ? "rgba(62, 118, 196, 0.95)"
                          : "rgba(226, 232, 240, 0.85)",
                  }}
                />
              </div>
              <div className="replay-cap-panel-row">
                <span>В триггере</span>
                <span>
                  <span style={{ color: "rgba(248,113,113,0.95)" }}>
                    T1 {selectedCapLive.team1}
                  </span>
                  {" · "}
                  <span style={{ color: "rgba(125,180,255,0.95)" }}>
                    T2 {selectedCapLive.team2}
                  </span>
                </span>
              </div>
              <div className="replay-cap-panel-row">
                <span>До забела</span>
                <span>
                  {selectedCapLive.secToWhite != null
                    ? `${Math.ceil(selectedCapLive.secToWhite)} с`
                    : "—"}
                </span>
              </div>
              <div className="replay-cap-panel-row">
                <span>До захвата</span>
                <span>
                  {selectedCapLive.secToCapture != null
                    ? `${Math.ceil(selectedCapLive.secToCapture)} с`
                    : "—"}
                </span>
              </div>
              {selectedCapLive.pushing !== 0 && (
                <div className="replay-cap-panel-row">
                  <span>Тянут</span>
                  <span>Team {selectedCapLive.pushing}</span>
                </div>
              )}
            </div>
          )}
          {selectedVeh && (
            <div
              className="replay-cap-panel replay-cap-panel-draggable"
              role="dialog"
              aria-label="Экипаж"
              style={{
                left: vehPanelPos.x,
                top: vehPanelPos.y,
                right: "auto",
              }}
              onPointerMove={onPanelDragMove}
              onPointerUp={onPanelDragEnd}
              onPointerCancel={onPanelDragEnd}
            >
              <div
                className="replay-cap-panel-head replay-cap-panel-drag"
                onPointerDown={onPanelDragStart("veh")}
              >
                <strong>
                  {vehicleTypeRu(selectedVeh.class_name)}
                  {selectedVeh.label ? ` · ${selectedVeh.label}` : ""}
                </strong>
                <button
                  type="button"
                  className="replay-cap-panel-close"
                  onClick={() => {
                    setSelectedVehicle(null);
                    setVicModulesOpen(false);
                  }}
                >
                  ×
                </button>
              </div>
              <div className="replay-cap-panel-row">
                <span>Команда</span>
                <span>
                  {vehicleOccupied(selectedVeh, t)
                    ? selectedVeh.team_id === 1
                      ? `Team 1${factionByTeam.get(1) ? ` · ${factionByTeam.get(1)}` : ""}`
                      : selectedVeh.team_id === 2
                        ? `Team 2${factionByTeam.get(2) ? ` · ${factionByTeam.get(2)}` : ""}`
                        : "—"
                    : "пусто · серая"}
                </span>
              </div>
              <div className="replay-cap-panel-row">
                <span>HP</span>
                <span>
                  {valueAt(selectedVeh.health, t)?.hp != null
                    ? Math.max(0, Math.round(valueAt(selectedVeh.health, t)!.hp))
                    : "—"}
                </span>
              </div>
              <div className="replay-cap-panel-row">
                <span>Модули</span>
                <button
                  type="button"
                  className="replay-btn"
                  onClick={() => setVicModulesOpen(true)}
                >
                  Схема
                  {(selectedVeh.components || []).length
                    ? ` · ${selectedVeh.components!.length}`
                    : ""}
                </button>
              </div>
              {(selectedVeh.seats || []).length ? (
                (selectedVeh.seats || []).map((seat, si) => {
                  const who = seatOccAt(seat, t);
                  const pl = who ? playerByName.get(who) : null;
                  const kit = pl ? resolveMapKit(pl) : null;
                  return (
                    <button
                      key={seat.id}
                      type="button"
                      className={`replay-cap-panel-row replay-cap-seat${
                        who ? " is-occ" : ""
                      }${selected === who ? " is-sel" : ""}`}
                      onClick={() => {
                        if (!who) return;
                        setSelected(who);
                      }}
                      disabled={!who}
                    >
                      <span>
                        {si + 1}. {seat.label}
                        {kit ? ` · ${kitShortLabel(kit)}` : ""}
                      </span>
                      <span>{who || "пусто"}</span>
                    </button>
                  );
                })
              ) : (
                <div className="replay-cap-panel-row">
                  <span>Экипаж</span>
                  <span>пусто</span>
                </div>
              )}
            </div>
          )}
          {selectedVeh && vicModulesOpen && (
            <div
              className="replay-mod-modal replay-mod-modal-free"
              role="dialog"
              aria-label="Модули техники"
              onClick={(e) => {
                if (e.target === e.currentTarget) setVicModulesOpen(false);
              }}
            >
              <div
                className="replay-mod-modal-card"
                style={
                  modPanelReady
                    ? {
                        position: "absolute",
                        left: modPanelPos.x,
                        top: modPanelPos.y,
                        margin: 0,
                      }
                    : undefined
                }
                onPointerMove={onPanelDragMove}
                onPointerUp={onPanelDragEnd}
                onPointerCancel={onPanelDragEnd}
                onClick={(e) => e.stopPropagation()}
              >
                <div
                  className="replay-cap-panel-head replay-cap-panel-drag"
                  onPointerDown={onPanelDragStart("mod")}
                >
                  <strong>
                    Модули · {vehicleTypeRu(selectedVeh.class_name)}
                    {selectedVeh.label ? ` · ${selectedVeh.label}` : ""}
                  </strong>
                  <button
                    type="button"
                    className="replay-cap-panel-close"
                    onClick={() => setVicModulesOpen(false)}
                  >
                    ×
                  </button>
                </div>
                <VehicleModulesSchematic vt={selectedVeh} t={t} />
              </div>
            </div>
          )}
          {selectedAmmo && (
            <div className="replay-cap-panel" role="dialog" aria-label="Патроны">
              <div className="replay-cap-panel-head">
                <strong>Патроны</strong>
                <button
                  type="button"
                  className="replay-cap-panel-close"
                  onClick={() => setSelectedWorld(null)}
                >
                  ×
                </button>
              </div>
              <div className="replay-cap-panel-row">
                <span>Команда</span>
                <span>
                  {worldTeamLabel(
                    selectedAmmo.team,
                    selectedAmmo.class_name,
                    factionByTeam
                  )}
                </span>
              </div>
              <div className="replay-cap-panel-row">
                <span>Патроны</span>
                <span>
                  {selectedAmmoCount != null ? Math.round(selectedAmmoCount) : "—"}
                </span>
              </div>
            </div>
          )}
          {hover && hoverVehicle && (
            <div
              className="replay-tooltip"
              style={{
                left: Math.min(
                  (wrapRef.current?.clientWidth || 400) - 240,
                  Math.max(8, hover.sx + 14)
                ),
                top: Math.max(8, hover.sy - 10),
              }}
            >
              <div className="replay-tooltip-title">
                {hoverVehicle.label ||
                  hoverVehicle.class_name ||
                  "Техника"}
              </div>
              <div className="replay-tooltip-line">
                HP:{" "}
                {hoverVehHp != null
                  ? Math.max(0, Math.round(hoverVehHp))
                  : "—"}
              </div>
              {(hoverVehicle.seats || []).map((seat) => {
                const who = seatOccAt(seat, t);
                return (
                  <div
                    key={seat.id}
                    className="replay-tooltip-line"
                  >
                    {seat.label}: {who || "—"}
                  </div>
                );
              })}
              {!(hoverVehicle.seats || []).length && (
                <div className="replay-tooltip-line">Слоты: —</div>
              )}
            </div>
          )}
        </div>
        <div className="replay-transport">
          <button
            type="button"
            className="replay-btn"
            onClick={() => setPlaying((p) => !p)}
          >
            {playing ? "Пауза" : "Плей"}
          </button>
          <input
            className="replay-scrub"
            type="range"
            min={0}
            max={duration}
            step={100}
            value={t}
            onChange={(e) => {
              setPlaying(false);
              setT(Number(e.target.value));
            }}
          />
          <span className="replay-time">
            {formatDuration(t)} / {formatDuration(duration)}
          </span>
          <label className="replay-speed">
            ×
            <select
              value={speed}
              onChange={(e) => setSpeed(Number(e.target.value))}
            >
              {[1, 2, 4, 8, 16].map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      <aside className="replay-rail">
        <Link href="/replays" className="replay-back">
          ← Реплеи
        </Link>
        <h1 className="replay-rail-title">{data.title || data.layer}</h1>
        <p className="replay-rail-meta">
          {(() => {
            const when = formatRecordedAt(data.recordedAt, data.id);
            return when ? `${when} · ` : "";
          })()}
          {data.server || "TR1"} · {data.layer}
        </p>

        <div className="replay-scoreboard" aria-label="Счёт матча">
          <div className="replay-score-side is-t1">
            <span className="replay-score-flag" aria-hidden>
              <span className="replay-score-flag-bar" />
              <span className="replay-score-flag-bar" />
              <span className="replay-score-flag-bar" />
            </span>
            <span className="replay-score-fac">
              {factionByTeam.get(1) || "Team 1"}
            </span>
            <span className="replay-score-tik">
              {ticketsLive.t1 != null ? ticketsLive.t1 : "—"}
            </span>
          </div>
          <span className="replay-score-vs">VS</span>
          <div className="replay-score-side is-t2">
            <span className="replay-score-tik">
              {ticketsLive.t2 != null ? ticketsLive.t2 : "—"}
            </span>
            <span className="replay-score-fac">
              {factionByTeam.get(2) || "Team 2"}
            </span>
            <span className="replay-score-flag" aria-hidden>
              <span className="replay-score-flag-bar" />
              <span className="replay-score-flag-bar" />
              <span className="replay-score-flag-bar" />
            </span>
          </div>
        </div>

        <div
          className={`replay-player-card${selectedPlayerCard ? " is-filled" : ""}`}
        >
          {!selectedPlayerCard ? (
            <p className="replay-player-card-empty">
              Кликни пеха на карте — карточка игрока
            </p>
          ) : (
            <>
              <div className="replay-player-card-head">
                <span
                  className={`replay-player-card-dot team-${selectedPlayerCard.teamId === 2 ? "2" : selectedPlayerCard.teamId === 1 ? "1" : "0"}`}
                />
                <strong className="replay-player-card-name">
                  {selectedPlayerCard.name}
                </strong>
                <button
                  type="button"
                  className="replay-player-card-close"
                  onClick={() => setSelected(null)}
                  aria-label="Закрыть"
                >
                  ×
                </button>
              </div>
              <div className="replay-player-card-meta">
                <span>{selectedPlayerCard.fac}</span>
                <span>·</span>
                <span>{selectedPlayerCard.kit}</span>
                {selectedPlayerCard.squadId != null && (
                  <>
                    <span>·</span>
                    <span>
                      Sq {selectedPlayerCard.squadId}
                      {selectedPlayerCard.isSl
                        ? " · SL"
                        : selectedPlayerCard.isCmd
                          ? " · CMD"
                          : ""}
                    </span>
                  </>
                )}
              </div>
              <div className="replay-player-card-grid">
                <div>
                  <span className="lbl">Статус</span>
                  <strong>
                    {selectedPlayerCard.status === "dead"
                      ? "Мёртв"
                      : selectedPlayerCard.status === "nok"
                        ? "Нок"
                        : selectedPlayerCard.bleeding
                          ? "Жив · bleed"
                          : "Жив"}
                  </strong>
                </div>
                <div>
                  <span className="lbl">HP</span>
                  <strong>
                    {displayHp(selectedPlayerCard.hp, selectedPlayerCard.status)}
                  </strong>
                </div>
                <div>
                  <span className="lbl">NOK сейчас</span>
                  <strong>
                    {selectedPlayerCard.nokGiven}/
                    {selectedPlayerCard.nokTaken}
                  </strong>
                </div>
                <div>
                  <span className="lbl">K / D</span>
                  <strong>
                    {selectedPlayerCard.kills}/{selectedPlayerCard.deaths}
                  </strong>
                </div>
                <div>
                  <span className="lbl">Рес</span>
                  <strong title="Поднял бинтом / аптечкой">
                    {selectedPlayerCard.resGiven}
                  </strong>
                </div>
                <div>
                  <span className="lbl">Магазины</span>
                  <strong>
                    {selectedPlayerCard.mags != null
                      ? selectedPlayerCard.mags
                      : "—"}
                  </strong>
                </div>
              </div>
              <div className="replay-player-card-foot">
                <span title={selectedPlayerCard.roleShort}>
                  {selectedPlayerCard.roleShort}
                </span>
                {selectedPlayerCard.lastWeapon ? (
                  <span title="Последнее оружие нока">
                    {selectedPlayerCard.lastWeapon}
                  </span>
                ) : null}
              </div>
            </>
          )}
        </div>

        <div className="replay-squad-roster" aria-label="Состав отряда">
          <div className="replay-rail-head">
            <strong>
              Отряд
              {selectedPlayerCard?.squadId != null
                ? ` ${selectedPlayerCard.squadId}`
                : ""}
            </strong>
            <span className="replay-muted">
              {selected ? squadRoster.length : "—"}
            </span>
          </div>
          <div className="replay-squad-list">
            {!selected ? (
              <p className="replay-muted replay-rail-hint">
                Выбери пеха — покажем сквад
              </p>
            ) : !squadRoster.length ? (
              <p className="replay-muted replay-rail-hint">Нет данных отряда</p>
            ) : (
              squadRoster.map((m) => (
                <button
                  key={m.name}
                  type="button"
                  className={`replay-squad-row${
                    m.name === selected ? " is-active" : ""
                  }${m.status !== "alive" ? " is-down" : ""}${
                    !m.onMap ? " is-offmap" : ""
                  }`}
                  onClick={() => focusPlayer(m.name)}
                  title={
                    m.onMap
                      ? "Показать на карте"
                      : "Нет позиции в этот момент"
                  }
                >
                  <span
                    className={`replay-squad-st st-${m.status === "dead" ? "dead" : m.status === "nok" ? "nok" : "alive"}`}
                  />
                  <span className="replay-squad-name">{m.name}</span>
                  <span className="replay-squad-kit">{m.kit}</span>
                </button>
              ))
            )}
          </div>
        </div>

        <div className="replay-settings">
          <div className="replay-settings-row">
          <button
            type="button"
            className={`replay-settings-toggle${settingsOpen ? " is-open" : ""}`}
            onClick={() => setSettingsOpen((v) => !v)}
            aria-expanded={settingsOpen}
          >
            <span>Настройки</span>
            <span className="replay-settings-chevron" aria-hidden>
              {settingsOpen ? "▴" : "▾"}
            </span>
          </button>
          <button
            type="button"
            className={`replay-settings-toggle${vicBoardOpen ? " is-open" : ""}`}
            onClick={() => {
              setVicBoardOpen((v) => !v);
              if (vicBoardOpen) setVicBoardTeam(null);
            }}
            aria-expanded={vicBoardOpen}
            title="Спавн / статус техники по командам"
          >
            <span>Техника</span>
            <span className="replay-settings-chevron" aria-hidden>
              {vicBoardOpen ? "▴" : "▾"}
            </span>
          </button>
          </div>
          {vicBoardOpen && (
            <div className="replay-vic-board">
              {vicBoardTeam == null ? (
                <div className="replay-vic-board-teams">
                  <button
                    type="button"
                    className="replay-vic-board-team is-t1"
                    onClick={() => setVicBoardTeam(1)}
                  >
                    <span className="flag">Team 1</span>
                    <span className="fac">{factionByTeam.get(1) || "—"}</span>
                  </button>
                  <button
                    type="button"
                    className="replay-vic-board-team is-t2"
                    onClick={() => setVicBoardTeam(2)}
                  >
                    <span className="flag">Team 2</span>
                    <span className="fac">{factionByTeam.get(2) || "—"}</span>
                  </button>
                </div>
              ) : (
                <>
                  <div className="replay-vic-board-head">
                    <button
                      type="button"
                      className="replay-btn"
                      onClick={() => setVicBoardTeam(null)}
                    >
                      ←
                    </button>
                    <strong className={vicBoardTeam === 1 ? "is-t1" : "is-t2"}>
                      Team {vicBoardTeam}
                      {factionByTeam.get(vicBoardTeam)
                        ? ` · ${factionByTeam.get(vicBoardTeam)}`
                        : ""}
                    </strong>
                  </div>
                  <div className="replay-vic-board-list">
                    {vehicles
                      .filter((vt) => {
                        const crew = vehicleCrewAt(vt, t);
                        const tid =
                          vt.team_id ??
                          (crew[0]
                            ? resolvePlayerTeamId(playerByName.get(crew[0]))
                            : null);
                        return tid === vicBoardTeam;
                      })
                      .map((vt) => {
                        const label =
                          (vt.label || "").trim() ||
                          vehicleTypeRu(vt.class_name) ||
                          "Техника";
                        const t0 = vt.t0 ?? 0;
                        const t1 = vt.t1 ?? null;
                        const hpRow = valueAt(vt.health, t);
                        let status: string;
                        let detail: string;
                        if (t < t0) {
                          status = "ожидание";
                          detail = `спавн через ${formatDuration(t0 - t)}`;
                        } else if (t1 != null && t >= t1) {
                          const eta = t1 + vehicleRespawnMs(vt.class_name) - t;
                          status = "мертва";
                          detail =
                            eta > 0
                              ? `до спавна ~${formatDuration(eta)}`
                              : "ожидает слот";
                        } else {
                          status = "жива";
                          detail =
                            hpRow?.hp != null
                              ? `HP ${Math.round(hpRow.hp)}`
                              : "на карте";
                        }
                        return (
                          <button
                            key={vt.key}
                            type="button"
                            className={`replay-vic-board-row st-${status === "жива" ? "live" : status === "мертва" ? "dead" : "wait"}`}
                            onClick={() => {
                              setSelectedVehicle(vt.key);
                              setSelected(null);
                            }}
                          >
                            <span className="name">{label}</span>
                            <span className="st">{status}</span>
                            <span className="eta">{detail}</span>
                          </button>
                        );
                      })}
                    {!vehicles.some((vt) => {
                      const crew = vehicleCrewAt(vt, t);
                      const tid =
                        vt.team_id ??
                        (crew[0]
                          ? resolvePlayerTeamId(playerByName.get(crew[0]))
                          : null);
                      return tid === vicBoardTeam;
                    }) && (
                      <p className="replay-muted replay-rail-hint">
                        Нет техники у этой команды…
                      </p>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
          {settingsOpen && (
            <div className="replay-settings-body">
              <div className="replay-rail-row">
                <button type="button" className="replay-btn" onClick={fitMap}>
                  Вписать
                </button>
                <button
                  type="button"
                  className="replay-btn"
                  onClick={() => zoomBy(1.35)}
                >
                  Zoom+
                </button>
                <button
                  type="button"
                  className="replay-btn"
                  onClick={() => zoomBy(1 / 1.35)}
                >
                  Zoom−
                </button>
              </div>
              <p className="replay-muted replay-rail-hint">
                клик по игроку = отряд + взгляды · клик в триггер = флаг · колесо =
                зум · drag = пан
                {selected
                  ? ` · отряд: ${selected}${
                      yawAt(playerByName.get(selected)?.facing, t) == null
                        ? " (нет yaw)"
                        : ""
                    }`
                  : selectedCap
                    ? ` · флаг: ${selectedCap}`
                    : ""}
              </p>
              <div className="replay-rail-toggles">
                <label className="replay-check">
                  <input
                    type="checkbox"
                    checked={showNames}
                    onChange={(e) => setShowNames(e.target.checked)}
                  />
                  Ники
                </label>
                <label className="replay-check">
                  <input
                    type="checkbox"
                    checked={showWorld}
                    onChange={(e) => setShowWorld(e.target.checked)}
                  />
                  HAB/FOB/RP
                </label>
                <label className="replay-check">
                  <input
                    type="checkbox"
                    checked={showMarkers}
                    onChange={(e) => setShowMarkers(e.target.checked)}
                  />
                  Метки
                </label>
                <label className="replay-check">
                  <input
                    type="checkbox"
                    checked={showFx}
                    onChange={(e) => setShowFx(e.target.checked)}
                  />
                  FX/трассеры
                </label>
                <label className="replay-check">
                  <input
                    type="checkbox"
                    checked={showVehicles}
                    onChange={(e) => setShowVehicles(e.target.checked)}
                  />
                  Техника
                </label>
                <label className="replay-check">
                  <input
                    type="checkbox"
                    checked={showCaps}
                    onChange={(e) => setShowCaps(e.target.checked)}
                  />
                  Caps
                </label>
                <label className="replay-check">
                  <input
                    type="checkbox"
                    checked={showTrails}
                    onChange={(e) => setShowTrails(e.target.checked)}
                  />
                  Следы
                </label>
                <label className="replay-check">
                  <input
                    type="checkbox"
                    checked={showDead}
                    onChange={(e) => setShowDead(e.target.checked)}
                  />
                  Мёртвые
                </label>
              </div>
            </div>
          )}
        </div>

        <div className="replay-rail-block replay-killfeed-wrap">
          <div className="replay-rail-head">
            <strong>Killfeed</strong>
            <span className="replay-muted">
              {formatDuration(t)} · {feedUntilT.length}
            </span>
          </div>
          <div className="replay-killfeed">
            {feedPage.map((e, i) => {
              const killerPl = e.killer
                ? playerByName.get(e.killer)
                : undefined;
              const victimPl = e.victim
                ? playerByName.get(e.victim)
                : undefined;
              const killerTeam = resolvePlayerTeamId(killerPl);
              const victimTeam = resolvePlayerTeamId(victimPl);
              const isRevive = !!e.revive;
              const worldKind = e.world || null;
              const worldTeam =
                e.team === 1 || e.team === 2
                  ? e.team
                  : killerTeam ?? victimTeam;
              const rowCls = isRevive
                ? "replay-killfeed-row is-revive"
                : worldKind === "rally"
                  ? "replay-killfeed-row is-rally"
                  : worldKind === "fob"
                    ? "replay-killfeed-row is-fob"
                    : worldKind === "vic_pen"
                      ? "replay-killfeed-row is-pen"
                      : "replay-killfeed-row is-nok";
              const title =
                isRevive
                  ? "Рес"
                  : worldKind === "rally"
                    ? "Раллик сгорел"
                    : worldKind === "fob"
                      ? "FOB сгорела"
                      : worldKind === "vic_pen"
                        ? "Пробитие техники"
                        : "Нок";
              return (
              <div
                key={`${e.t}-${e.killer}-${e.victim}-${worldKind || (isRevive ? "r" : "n")}-${i}`}
                className={rowCls}
                title={title}
              >
                <span className="kf-time">{formatDuration(e.t)}</span>
                {worldKind === "fob" ? (
                  <>
                    <span
                      className={
                        worldTeam === 1
                          ? "kf-killer is-t1"
                          : worldTeam === 2
                            ? "kf-killer is-t2"
                            : "kf-killer"
                      }
                    >
                      {e.victim || "FOB"}
                    </span>
                    <span className="kf-state is-burn" aria-label="сгорела">
                      🔥
                    </span>
                    <span className="kf-victim">Сгорела</span>
                  </>
                ) : worldKind === "rally" ? (
                  <>
                    <span
                      className={
                        worldTeam === 1
                          ? "kf-killer is-t1"
                          : worldTeam === 2
                            ? "kf-killer is-t2"
                            : "kf-killer"
                      }
                    >
                      {e.killer || e.label || "Rally"}
                    </span>
                    <span className="kf-state is-burn" aria-label="раллик">
                      RP
                    </span>
                    <span
                      className={
                        worldTeam === 1
                          ? "kf-victim is-t1"
                          : worldTeam === 2
                            ? "kf-victim is-t2"
                            : "kf-victim"
                      }
                    >
                      {e.victim || e.label || "Rally"}
                    </span>
                  </>
                ) : worldKind === "vic_pen" ? (
                  <>
                    <span
                      className={
                        worldTeam === 1
                          ? "kf-killer is-t1"
                          : worldTeam === 2
                            ? "kf-killer is-t2"
                            : "kf-killer"
                      }
                    >
                      {e.victim || e.label || "Техника"}
                    </span>
                    <span className="kf-state is-pen" aria-label="пробитие">
                      PEN
                    </span>
                    <span className="kf-victim is-pen">
                      −{e.damage != null ? e.damage : "?"} HP
                    </span>
                  </>
                ) : (
                  <>
                    <span
                      className={
                        killerTeam === 1
                          ? "kf-killer is-t1"
                          : killerTeam === 2
                            ? "kf-killer is-t2"
                            : "kf-killer"
                      }
                    >
                      {e.killer || "—"}
                    </span>
                    <span
                      className={isRevive ? "kf-state is-revive" : "kf-state"}
                      aria-label={isRevive ? "рес" : "нок"}
                    >
                      {isRevive ? <KfMedkitIcon /> : <KfPulseIcon />}
                    </span>
                    <span
                      className={
                        victimTeam === 1
                          ? "kf-victim is-t1"
                          : victimTeam === 2
                            ? "kf-victim is-t2"
                            : "kf-victim"
                      }
                    >
                      {e.victim || "—"}
                    </span>
                  </>
                )}
              </div>
              );
            })}
            {!feedPage.length && (
              <p className="replay-muted replay-rail-hint">Пока пусто…</p>
            )}
          </div>
          <div className="replay-killfeed-pager">
            <button
              type="button"
              className="replay-btn"
              disabled={kfPageSafe <= 0}
              onClick={() => setKfPage((p) => Math.max(0, p - 1))}
            >
              ←
            </button>
            <span className="replay-muted">
              {kfPageSafe + 1}/{kfPages}
              <span className="replay-killfeed-pager-note"> · по 50</span>
            </span>
            <button
              type="button"
              className="replay-btn"
              disabled={kfPageSafe >= kfPages - 1}
              onClick={() =>
                setKfPage((p) => Math.min(kfPages - 1, p + 1))
              }
            >
              →
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
}
