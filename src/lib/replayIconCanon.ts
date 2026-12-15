/**
 * Canon: Squad map role / vehicle icons for TR1 replays.
 * Source legend: docs/squad-icon-legend-canon.png
 * Asset pack: public/replay-icons/{roles,vic,world}/ (from squadreader icons).
 *
 * Ask Alex before inventing new roles/vehicle glyphs not listed here.
 */

export type ReplayMapKit =
  | "sl"
  | "cmd"
  | "medic"
  | "rifle"
  | "ar"
  | "lat"
  | "hat"
  | "mg"
  | "grenadier"
  | "marksman"
  | "sniper"
  | "engineer"
  | "sapper"
  | "crew"
  | "crew_sl"
  | "pilot"
  | "pilot_sl"
  | "raider"
  | "scout"
  | "recruit";

/** Legend name (EN) → our kit key. */
export const LEGEND_KIT_NAME: Record<ReplayMapKit, string> = {
  sl: "Squad Leader",
  cmd: "Squad Leader", // side CMD uses SL chevron + gold ★ on squad digit
  medic: "Medic",
  rifle: "Rifleman",
  ar: "Auto Rifleman",
  lat: "Light Anti-Tank",
  hat: "Heavy Anti-Tank",
  mg: "Machine Gunner",
  grenadier: "Grenadier",
  marksman: "Marksman",
  sniper: "Sniper", // legend shares marksman-style precision optic; no separate PNG
  engineer: "Engineer",
  sapper: "Sapper", // legend blast; no dedicated PNG yet → engineer fallback + note
  crew: "Crewman",
  crew_sl: "Lead Crewman",
  pilot: "Pilot",
  pilot_sl: "Lead Pilot",
  raider: "Raider",
  scout: "Scout",
  recruit: "Rifleman",
};

export const ROLE_ICON_SRC: Record<ReplayMapKit, string> = {
  sl: "/replay-icons/roles/T_role_squadleader.png",
  cmd: "/replay-icons/roles/T_role_squadleader.png",
  medic: "/replay-icons/roles/T_role_medic.png",
  rifle: "/replay-icons/roles/T_role_rifleman.png",
  ar: "/replay-icons/roles/T_role_automaticrifleman.png",
  lat: "/replay-icons/roles/T_role_lightantitank.png",
  hat: "/replay-icons/roles/T_role_heavyantitank.png",
  mg: "/replay-icons/roles/T_role_machinegunner.png",
  grenadier: "/replay-icons/roles/T_role_grenadier.png",
  marksman: "/replay-icons/roles/T_role_designatedmarksman.png",
  sniper: "/replay-icons/roles/T_role_designatedmarksman.png",
  engineer: "/replay-icons/roles/T_role_engineer.png",
  sapper: "/replay-icons/roles/T_role_engineer.png", // TODO: confirm dedicated sapper art with Alex
  crew: "/replay-icons/roles/T_role_crewman.png",
  crew_sl: "/replay-icons/roles/T_role_crewman_squadleader.png",
  pilot: "/replay-icons/roles/T_role_pilot_squadleader.png", // closest; plain pilot PNG missing
  pilot_sl: "/replay-icons/roles/T_role_pilot_squadleader.png",
  raider: "/replay-icons/roles/T_role_raider.png",
  scout: "/replay-icons/roles/T_role_scout.png",
  recruit: "/replay-icons/roles/T_role_recruit.png",
};

export type VicIconKind =
  | "tank"
  | "ifv"
  | "btr"
  | "mrap"
  | "truck"
  | "truck_aa"
  | "heli"
  | "aa"
  | "jeep"
  | "jeep_at";

export const VIC_ICON_SRC: Record<VicIconKind, string> = {
  tank: "/replay-icons/vic/map_tank.png",
  ifv: "/replay-icons/vic/map_ifv.png",
  btr: "/replay-icons/vic/map_apc.png",
  mrap: "/replay-icons/vic/map_jeep_transport.png",
  truck: "/replay-icons/vic/map_truck_logistics.png",
  truck_aa: "/replay-icons/vic/map_truck_antiair.png",
  heli: "/replay-icons/vic/map_transporthelo.png",
  aa: "/replay-icons/vic/map_antiair.png",
  jeep: "/replay-icons/vic/map_jeep.png",
  jeep_at: "/replay-icons/vic/map_jeep_antitank.png",
};

/** Map deploy role string (RGF_LAT_01, PLANMC_SL_02, …) → map kit. */
export function mapKitFromRole(
  role?: string | null,
  opts?: { isSl?: boolean; isCmd?: boolean; kit?: string | null }
): ReplayMapKit {
  if (opts?.isCmd) return "cmd";
  const raw = (role || opts?.kit || "").trim();
  const s = raw.toLowerCase();

  if (/slcrewman|crewman.*sl|lead.?crew/i.test(raw)) return "crew_sl";
  if (/pilot.*sl|slpilot|lead.?pilot/i.test(raw)) return "pilot_sl";
  if (opts?.isSl || /(^|_)sl(_|$)/i.test(raw) || /squadleader/i.test(s))
    return "sl";
  if (/medic|corpsman/i.test(s)) return "medic";
  if (/(^|_)hat(_|$)|heavyantitank|heavy.?anti.?tank/i.test(raw)) return "hat";
  if (/(^|_)lat(_|$)|lightantitank|light.?anti.?tank/i.test(raw)) return "lat";
  if (/automaticrifleman|(^|_)ar(_|$)|autorifle/i.test(raw)) return "ar";
  if (
    (/machinegunner|(^|_)mg(_|$)/i.test(raw) || /gunner/i.test(s)) &&
    !/crew/i.test(s)
  )
    return "mg";
  if (/grenadier|(^|_)gl(_|$)/i.test(raw)) return "grenadier";
  if (/sniper/i.test(s)) return "sniper";
  if (/marksman|designatedmarksman|(^|_)dmr(_|$)/i.test(raw)) return "marksman";
  if (/sapper/i.test(s)) return "sapper";
  if (/engineer/i.test(s)) return "engineer";
  if (/raider/i.test(s)) return "raider";
  if (/scout/i.test(s)) return "scout";
  if (/crewman|crew_man/i.test(s)) return "crew";
  if (/pilot/i.test(s)) return "pilot";
  if (/recruit/i.test(s)) return "recruit";
  if (/rifleman|rifle/i.test(s)) return "rifle";

  // Already-normalized short kits from enrich
  const k = (opts?.kit || "").toLowerCase();
  if (k === "sl" || k === "cmd" || k === "medic" || k === "rifle" || k === "ar")
    return k as ReplayMapKit;
  if (k === "lat" || k === "hat" || k === "mg" || k === "grenadier")
    return k as ReplayMapKit;
  if (k === "marksman" || k === "sniper" || k === "engineer" || k === "sapper")
    return k as ReplayMapKit;
  if (k === "crew" || k === "pilot" || k === "raider" || k === "scout")
    return k as ReplayMapKit;

  return "rifle";
}

export function vicIconKindFromClass(className?: string | null): VicIconKind {
  const c = (className || "").toLowerCase();
  if (c.includes("heli") || c.includes("mi8") || c.includes("z8") || c.includes("uh-"))
    return "heli";
  if (
    c.includes("t72") ||
    c.includes("t90") ||
    c.includes("t62") ||
    c.includes("ztd") ||
    c.includes("m1a") ||
    c.includes("challenger") ||
    c.includes("fv4034")
  )
    return "tank";
  if (c.includes("btr")) return "btr";
  if (
    c.includes("bmp") ||
    c.includes("zbl") ||
    c.includes("bradley") ||
    c.includes("warrior")
  )
    return "ifv";
  if (c.includes("aa") || c.includes("shilka") || c.includes("tunguska"))
    return c.includes("truck") || c.includes("ural") || c.includes("ctm")
      ? "truck_aa"
      : "aa";
  if (
    c.includes("tigr") ||
    c.includes("mrap") ||
    c.includes("matv") ||
    c.includes("tapv") ||
    c.includes("lppv")
  )
    return "mrap";
  if (
    c.includes("truck") ||
    c.includes("logi") ||
    c.includes("ural") ||
    c.includes("kamaz") ||
    c.includes("ctm")
  )
    return "truck";
  if (c.includes("tow") || c.includes("spg") || c.includes("kornet"))
    return "jeep_at";
  return "jeep";
}
