/** Squad-style map badges: team disc + black glyph + outline.
 *  Team 1 = red, Team 2 = blue (never swap).
 */
export const TEAM_BADGE = {
  1: { fill: "rgba(198, 72, 72, 0.92)", stroke: "rgba(20, 12, 12, 0.95)" },
  2: { fill: "rgba(62, 118, 196, 0.92)", stroke: "rgba(10, 14, 24, 0.95)" },
  0: { fill: "rgba(120, 120, 128, 0.88)", stroke: "rgba(12, 16, 24, 0.92)" },
} as const;

const INK = "#0c0c0e";
const INK_SOFT = "rgba(12,12,14,0.92)";

export function teamBadgeStyle(teamId?: number | null) {
  if (teamId === 1 || teamId === 2) return TEAM_BADGE[teamId];
  return TEAM_BADGE[0];
}

/** Distinct soft colors per squad id (1..n). */
const SQUAD_PALETTE = [
  { fill: "rgba(220, 90, 70, 0.94)", stroke: "rgba(40, 14, 12, 0.95)" }, // 1
  { fill: "rgba(70, 130, 210, 0.94)", stroke: "rgba(12, 20, 40, 0.95)" }, // 2
  { fill: "rgba(70, 170, 110, 0.94)", stroke: "rgba(12, 32, 20, 0.95)" }, // 3
  { fill: "rgba(210, 150, 50, 0.94)", stroke: "rgba(40, 28, 8, 0.95)" }, // 4
  { fill: "rgba(160, 90, 200, 0.94)", stroke: "rgba(28, 14, 40, 0.95)" }, // 5
  { fill: "rgba(50, 175, 185, 0.94)", stroke: "rgba(10, 32, 36, 0.95)" }, // 6
  { fill: "rgba(210, 100, 140, 0.94)", stroke: "rgba(40, 16, 28, 0.95)" }, // 7
  { fill: "rgba(130, 150, 70, 0.94)", stroke: "rgba(24, 28, 12, 0.95)" }, // 8
  { fill: "rgba(100, 120, 200, 0.94)", stroke: "rgba(16, 20, 40, 0.95)" }, // 9
] as const;

export function squadBadgeStyle(squadId?: number | null) {
  if (squadId == null || !Number.isFinite(squadId)) {
    return { fill: "rgba(120, 120, 128, 0.9)", stroke: "rgba(12, 16, 24, 0.92)" };
  }
  const i = (Math.max(1, Math.floor(squadId)) - 1) % SQUAD_PALETTE.length;
  return SQUAD_PALETTE[i];
}

function paintDisc(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  style: { fill: string; stroke: string },
  opts?: { alpha?: number; halo?: boolean }
) {
  const a = opts?.alpha ?? 1;
  ctx.save();
  ctx.globalAlpha = a;
  if (opts?.halo !== false) {
    ctx.beginPath();
    ctx.fillStyle = "rgba(0,0,0,0.28)";
    ctx.arc(x, y, r + 2.2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.beginPath();
  ctx.fillStyle = style.fill;
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = Math.max(1.6, r * 0.14);
  ctx.strokeStyle = style.stroke;
  ctx.stroke();
  ctx.beginPath();
  ctx.strokeStyle = "rgba(255,255,255,0.22)";
  ctx.lineWidth = Math.max(1, r * 0.07);
  ctx.arc(x, y, r - ctx.lineWidth * 0.5, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function disc(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  teamId?: number | null,
  opts?: { alpha?: number; halo?: boolean }
) {
  paintDisc(ctx, x, y, r, teamBadgeStyle(teamId), opts);
}

function strokeInk(ctx: CanvasRenderingContext2D, r: number) {
  ctx.strokeStyle = INK;
  ctx.fillStyle = INK;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = Math.max(1.4, r * 0.16);
}

/** Squad Leader — triple chevron up */
function glyphSl(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  strokeInk(ctx, r);
  const w = r * 0.55;
  for (let i = 0; i < 3; i++) {
    const yy = y + r * 0.28 - i * r * 0.28;
    ctx.beginPath();
    ctx.moveTo(x - w, yy);
    ctx.lineTo(x, yy - r * 0.28);
    ctx.lineTo(x + w, yy);
    ctx.stroke();
  }
}

/** Medic — cross in shield */
function glyphMedic(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  strokeInk(ctx, r);
  ctx.beginPath();
  ctx.moveTo(x, y - r * 0.62);
  ctx.quadraticCurveTo(x + r * 0.58, y - r * 0.35, x + r * 0.52, y + r * 0.1);
  ctx.quadraticCurveTo(x + r * 0.2, y + r * 0.58, x, y + r * 0.7);
  ctx.quadraticCurveTo(x - r * 0.2, y + r * 0.58, x - r * 0.52, y + r * 0.1);
  ctx.quadraticCurveTo(x - r * 0.58, y - r * 0.35, x, y - r * 0.62);
  ctx.closePath();
  ctx.stroke();
  const arm = r * 0.18;
  const len = r * 0.42;
  ctx.fillRect(x - arm * 0.55, y - len * 0.55, arm * 1.1, len);
  ctx.fillRect(x - len * 0.55, y - arm * 0.55, len, arm * 1.1);
}

/** Rifleman — diagonal rifle */
function glyphRifle(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  strokeInk(ctx, r);
  ctx.beginPath();
  ctx.moveTo(x - r * 0.55, y + r * 0.35);
  ctx.lineTo(x + r * 0.55, y - r * 0.35);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x + r * 0.2, y - r * 0.12);
  ctx.lineTo(x + r * 0.42, y - r * 0.42);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x - r * 0.42, y + r * 0.28, Math.max(1.2, r * 0.1), 0, Math.PI * 2);
  ctx.fill();
}

/** Auto Rifleman — crossed rifles */
function glyphAr(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  strokeInk(ctx, r);
  ctx.beginPath();
  ctx.moveTo(x - r * 0.5, y + r * 0.4);
  ctx.lineTo(x + r * 0.5, y - r * 0.4);
  ctx.moveTo(x - r * 0.5, y - r * 0.4);
  ctx.lineTo(x + r * 0.5, y + r * 0.4);
  ctx.stroke();
}

/** LAT / HAT — rocket */
function glyphAt(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, heavy = false) {
  strokeInk(ctx, r);
  const L = heavy ? r * 0.72 : r * 0.62;
  ctx.beginPath();
  ctx.moveTo(x - L, y);
  ctx.lineTo(x + L * 0.35, y);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x + L * 0.35, y);
  ctx.lineTo(x + L * 0.05, y - r * 0.22);
  ctx.lineTo(x + L, y);
  ctx.lineTo(x + L * 0.05, y + r * 0.22);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(x - L, y - r * 0.18);
  ctx.lineTo(x - L - r * 0.12, y);
  ctx.lineTo(x - L, y + r * 0.18);
  ctx.stroke();
}

/** Marksman / sniper — crosshair */
function glyphMarksman(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  strokeInk(ctx, r);
  ctx.beginPath();
  ctx.arc(x, y, r * 0.42, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x - r * 0.7, y);
  ctx.lineTo(x - r * 0.2, y);
  ctx.moveTo(x + r * 0.2, y);
  ctx.lineTo(x + r * 0.7, y);
  ctx.moveTo(x, y - r * 0.7);
  ctx.lineTo(x, y - r * 0.2);
  ctx.moveTo(x, y + r * 0.2);
  ctx.lineTo(x, y + r * 0.7);
  ctx.stroke();
}

/** MG — bipod gun */
function glyphMg(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  strokeInk(ctx, r);
  ctx.beginPath();
  ctx.moveTo(x - r * 0.55, y + r * 0.15);
  ctx.lineTo(x + r * 0.55, y - r * 0.25);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x - r * 0.15, y + r * 0.05);
  ctx.lineTo(x - r * 0.45, y + r * 0.55);
  ctx.moveTo(x + r * 0.05, y - r * 0.05);
  ctx.lineTo(x + r * 0.35, y + r * 0.5);
  ctx.stroke();
}

/** Grenadier */
function glyphGrenade(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  strokeInk(ctx, r);
  ctx.beginPath();
  ctx.ellipse(x, y + r * 0.08, r * 0.32, r * 0.4, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x - r * 0.12, y - r * 0.28);
  ctx.lineTo(x + r * 0.12, y - r * 0.28);
  ctx.lineTo(x + r * 0.08, y - r * 0.48);
  ctx.lineTo(x - r * 0.08, y - r * 0.48);
  ctx.closePath();
  ctx.stroke();
}

/** Engineer — shovel */
function glyphEngineer(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  strokeInk(ctx, r);
  ctx.beginPath();
  ctx.moveTo(x, y + r * 0.55);
  ctx.lineTo(x, y - r * 0.15);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x - r * 0.28, y - r * 0.15);
  ctx.quadraticCurveTo(x, y - r * 0.7, x + r * 0.28, y - r * 0.15);
  ctx.closePath();
  ctx.stroke();
}

/** Crew — steering wheel */
function glyphCrew(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  strokeInk(ctx, r);
  ctx.beginPath();
  ctx.arc(x, y, r * 0.5, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y, r * 0.14, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(x, y - r * 0.5);
  ctx.lineTo(x, y - r * 0.14);
  ctx.moveTo(x - r * 0.42, y + r * 0.25);
  ctx.lineTo(x - r * 0.1, y + r * 0.05);
  ctx.moveTo(x + r * 0.42, y + r * 0.25);
  ctx.lineTo(x + r * 0.1, y + r * 0.05);
  ctx.stroke();
}

/** CMD — star */
function glyphCmd(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  strokeInk(ctx, r);
  const spikes = 5;
  const outer = r * 0.62;
  const inner = r * 0.28;
  ctx.beginPath();
  for (let i = 0; i < spikes * 2; i++) {
    const rad = (i * Math.PI) / spikes - Math.PI / 2;
    const rr = i % 2 === 0 ? outer : inner;
    const px = x + Math.cos(rad) * rr;
    const py = y + Math.sin(rad) * rr;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.stroke();
  ctx.fillStyle = INK_SOFT;
  ctx.fill();
}

/** Pilot — wings */
function glyphPilot(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  strokeInk(ctx, r);
  ctx.beginPath();
  ctx.moveTo(x - r * 0.7, y);
  ctx.quadraticCurveTo(x - r * 0.2, y - r * 0.45, x, y - r * 0.1);
  ctx.quadraticCurveTo(x + r * 0.2, y - r * 0.45, x + r * 0.7, y);
  ctx.quadraticCurveTo(x + r * 0.15, y + r * 0.15, x, y + r * 0.05);
  ctx.quadraticCurveTo(x - r * 0.15, y + r * 0.15, x - r * 0.7, y);
  ctx.stroke();
}

/** Sapper — blast / burst */
function glyphSapper(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  strokeInk(ctx, r);
  const rays = 8;
  for (let i = 0; i < rays; i++) {
    const a = (i * Math.PI * 2) / rays;
    ctx.beginPath();
    ctx.moveTo(x + Math.cos(a) * r * 0.18, y + Math.sin(a) * r * 0.18);
    ctx.lineTo(x + Math.cos(a) * r * 0.62, y + Math.sin(a) * r * 0.62);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(x, y, r * 0.16, 0, Math.PI * 2);
  ctx.fill();
}

/** NOK — lying / downed: simple X */
function glyphNok(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  strokeInk(ctx, r);
  ctx.lineWidth = Math.max(2, r * 0.22);
  ctx.beginPath();
  ctx.moveTo(x - r * 0.42, y - r * 0.42);
  ctx.lineTo(x + r * 0.42, y + r * 0.42);
  ctx.moveTo(x + r * 0.42, y - r * 0.42);
  ctx.lineTo(x - r * 0.42, y + r * 0.42);
  ctx.stroke();
}

/** FOB / radio — castle tower (legend) */
function glyphFob(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  strokeInk(ctx, r);
  const top = y - r * 0.55;
  const bot = y + r * 0.5;
  const left = x - r * 0.38;
  const right = x + r * 0.38;
  ctx.beginPath();
  ctx.moveTo(left, bot);
  ctx.lineTo(left, top + r * 0.18);
  // battlements
  const step = (right - left) / 4;
  for (let i = 0; i < 4; i++) {
    const x0 = left + i * step;
    ctx.lineTo(x0, top + r * 0.18);
    ctx.lineTo(x0, top);
    ctx.lineTo(x0 + step * 0.55, top);
    ctx.lineTo(x0 + step * 0.55, top + r * 0.18);
  }
  ctx.lineTo(right, top + r * 0.18);
  ctx.lineTo(right, bot);
  ctx.closePath();
  ctx.stroke();
  // door
  ctx.beginPath();
  ctx.rect(x - r * 0.12, y + r * 0.05, r * 0.24, r * 0.45);
  ctx.stroke();
}

/** HAB — trapezoid bunker (legend) */
function glyphHab(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  strokeInk(ctx, r);
  ctx.beginPath();
  ctx.moveTo(x - r * 0.58, y + r * 0.4);
  ctx.lineTo(x - r * 0.32, y - r * 0.4);
  ctx.lineTo(x + r * 0.32, y - r * 0.4);
  ctx.lineTo(x + r * 0.58, y + r * 0.4);
  ctx.closePath();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x - r * 0.18, y - r * 0.05);
  ctx.lineTo(x + r * 0.18, y - r * 0.05);
  ctx.stroke();
}

/** Rally Point — flag (legend) */
function glyphRally(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  strokeInk(ctx, r);
  ctx.beginPath();
  ctx.moveTo(x - r * 0.2, y + r * 0.55);
  ctx.lineTo(x - r * 0.2, y - r * 0.55);
  ctx.lineTo(x + r * 0.55, y - r * 0.28);
  ctx.lineTo(x - r * 0.2, y - r * 0.05);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
}

const KIT_GLYPH: Record<string, (ctx: CanvasRenderingContext2D, x: number, y: number, r: number) => void> = {
  sl: glyphSl,
  cmd: glyphCmd,
  medic: glyphMedic,
  rifle: glyphRifle,
  ar: glyphAr,
  lat: (c, x, y, r) => glyphAt(c, x, y, r, false),
  hat: (c, x, y, r) => glyphAt(c, x, y, r, true),
  marksman: glyphMarksman,
  sniper: glyphMarksman,
  mg: glyphMg,
  grenadier: glyphGrenade,
  engineer: glyphEngineer,
  sapper: glyphSapper,
  crew: glyphCrew,
  pilot: glyphPilot,
};

/** Look-direction beak on badge rim. yawDeg: UE/world, 0=+X, +90=+Y (screen down). */
export function drawFacingBeak(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  yawDeg: number,
  opts?: { teamId?: number | null; alpha?: number }
) {
  const rad = (yawDeg * Math.PI) / 180;
  const tip = r + Math.max(5, r * 0.55);
  const base = r * 0.92;
  const half = Math.max(3.2, r * 0.38);
  const tx = x + Math.cos(rad) * tip;
  const ty = y + Math.sin(rad) * tip;
  const bx = x + Math.cos(rad) * base;
  const by = y + Math.sin(rad) * base;
  const px = -Math.sin(rad) * half;
  const py = Math.cos(rad) * half;
  const style = teamBadgeStyle(opts?.teamId);
  ctx.save();
  ctx.globalAlpha = opts?.alpha ?? 1;
  ctx.beginPath();
  ctx.moveTo(tx, ty);
  ctx.lineTo(bx + px, by + py);
  ctx.lineTo(bx - px, by - py);
  ctx.closePath();
  ctx.fillStyle = style.fill.replace(/[\d.]+\)$/, "1)");
  ctx.fill();
  ctx.lineWidth = Math.max(1.2, r * 0.1);
  ctx.strokeStyle = "rgba(255,255,255,0.92)";
  ctx.stroke();
  ctx.lineWidth = Math.max(1.4, r * 0.12);
  ctx.strokeStyle = style.stroke;
  ctx.stroke();
  ctx.restore();
}

export function drawPlayerBadge(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  opts: {
    teamId?: number | null;
    kit?: string | null;
    status?: "alive" | "dead" | "nok" | "wounded" | string;
    /** Bleeding while still up — soft red breath halo. */
    bleeding?: boolean;
    /** 0..1 breath intensity (sine); prefer over hard blink. */
    bleedPulse?: number;
    /** @deprecated hard on/off — use bleedPulse */
    blinkOn?: boolean;
    /** World/UE yaw degrees — beak on every living player. */
    yawDeg?: number | null;
  }
) {
  const status = opts.status || "alive";
  // alive = bright role; nok = duller role; мёртвый/giveup = X only
  let alpha = 1;
  if (status === "dead") alpha = 0.28;
  else if (status === "nok" || status === "wounded") alpha = 0.48;

  const bleedingUp =
    !!opts.bleeding && status !== "dead" && status !== "nok" && status !== "wounded";
  const pulse =
    typeof opts.bleedPulse === "number"
      ? Math.max(0, Math.min(1, opts.bleedPulse))
      : opts.blinkOn
        ? 1
        : 0;

  // Facing beak under the disc so the tip sticks out past the rim
  if (
    opts.yawDeg != null &&
    Number.isFinite(opts.yawDeg) &&
    status !== "dead"
  ) {
    drawFacingBeak(ctx, x, y, r, opts.yawDeg, {
      teamId: opts.teamId,
      alpha: status === "nok" || status === "wounded" ? 0.55 : 0.98,
    });
  }

  // Soft breathing halo — never swap the whole badge (epilepsy).
  if (bleedingUp && pulse > 0.02) {
    const glowR = r + 2.2 + 3.2 * pulse;
    ctx.save();
    const grad = ctx.createRadialGradient(x, y, r * 0.55, x, y, glowR);
    grad.addColorStop(0, `rgba(220, 60, 60, ${0.12 + 0.22 * pulse})`);
    grad.addColorStop(0.65, `rgba(200, 40, 40, ${0.1 + 0.2 * pulse})`);
    grad.addColorStop(1, "rgba(200, 40, 40, 0)");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x, y, glowR, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.strokeStyle = `rgba(255, 140, 140, ${0.2 + 0.35 * pulse})`;
    ctx.lineWidth = Math.max(1.1, r * 0.12);
    ctx.arc(x, y, r + 1.6 + 1.4 * pulse, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
  disc(ctx, x, y, r, opts.teamId, { alpha });
  ctx.save();
  ctx.globalAlpha = Math.min(1, alpha + 0.12);
  if (status === "dead") {
    glyphNok(ctx, x, y, r);
  } else {
    const glyph = KIT_GLYPH[opts.kit || "rifle"] || glyphRifle;
    glyph(ctx, x, y, r);
  }
  ctx.restore();
}

export type VehicleGlyph =
  | "tank"
  | "ifv"
  | "btr"
  | "mrap"
  | "truck"
  | "heli"
  | "jeep"
  | "aa";

export function vehicleKind(className?: string | null): VehicleGlyph {
  const c = (className || "").toLowerCase();
  if (
    c.includes("heli") ||
    c.includes("uh-") ||
    c.includes("mi8") ||
    c.includes("z8") ||
    c.includes("sa330") ||
    c.includes("loach")
  )
    return "heli";
  if (
    c.includes("t72") ||
    c.includes("t90") ||
    c.includes("t62") ||
    c.includes("ztd") ||
    c.includes("m1a") ||
    c.includes("challenger") ||
    c.includes("fv4034") ||
    c.includes("tank")
  )
    return "tank";
  if (c.includes("btr")) return "btr";
  if (
    c.includes("bmp") ||
    c.includes("zbl") ||
    c.includes("bradley") ||
    c.includes("warrior") ||
    c.includes("lav")
  )
    return "ifv";
  if (
    c.includes("tigr") ||
    c.includes("tiger") ||
    c.includes("mrap") ||
    c.includes("matv") ||
    c.includes("tapv") ||
    c.includes("lppv")
  )
    return "mrap";
  if (c.includes("aa") || c.includes("shilka") || c.includes("tunguska") || c.includes("gepard"))
    return "aa";
  if (
    c.includes("truck") ||
    c.includes("logi") ||
    c.includes("ural") ||
    c.includes("kamaz") ||
    c.includes("ctm") ||
    c.includes("util")
  )
    return "truck";
  return "jeep";
}

export function vehicleTypeRu(className?: string | null): string {
  const kind = vehicleKind(className);
  if (kind === "tank") return "Танк";
  if (kind === "btr") return "БТР";
  if (kind === "ifv") return "БМП";
  if (kind === "mrap") return "МРАП";
  if (kind === "truck") return "Грузовик";
  if (kind === "heli") return "Вертолёт";
  if (kind === "aa") return "ЗСУ";
  return "Техника";
}

export function drawVehicleBadge(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  opts: { teamId?: number | null; className?: string | null }
) {
  disc(ctx, x, y, r, opts.teamId, { alpha: 0.9 });
  strokeInk(ctx, r);
  const kind = vehicleKind(opts.className);
  ctx.beginPath();
  if (kind === "tank") {
    ctx.rect(x - r * 0.55, y - r * 0.28, r * 1.1, r * 0.56);
    ctx.moveTo(x + r * 0.15, y);
    ctx.lineTo(x + r * 0.95, y);
  } else if (kind === "ifv") {
    ctx.rect(x - r * 0.5, y - r * 0.26, r * 1.05, r * 0.52);
    ctx.moveTo(x + r * 0.1, y - r * 0.05);
    ctx.lineTo(x + r * 0.72, y - r * 0.05);
  } else if (kind === "btr") {
    ctx.rect(x - r * 0.48, y - r * 0.3, r * 0.96, r * 0.6);
    ctx.moveTo(x + r * 0.12, y);
    ctx.lineTo(x + r * 0.42, y);
  } else if (kind === "mrap") {
    ctx.rect(x - r * 0.42, y - r * 0.24, r * 0.84, r * 0.48);
    ctx.moveTo(x + r * 0.05, y - r * 0.24);
    ctx.arc(x + r * 0.05, y - r * 0.24, r * 0.16, Math.PI, 0);
  } else if (kind === "heli") {
    ctx.ellipse(x, y, r * 0.28, r * 0.18, 0, 0, Math.PI * 2);
    ctx.moveTo(x - r * 0.7, y);
    ctx.lineTo(x + r * 0.7, y);
    ctx.moveTo(x, y - r * 0.15);
    ctx.lineTo(x, y - r * 0.45);
  } else if (kind === "aa") {
    ctx.rect(x - r * 0.45, y - r * 0.2, r * 0.9, r * 0.4);
    ctx.moveTo(x - r * 0.1, y - r * 0.2);
    ctx.lineTo(x - r * 0.1, y - r * 0.55);
    ctx.moveTo(x + r * 0.1, y - r * 0.2);
    ctx.lineTo(x + r * 0.1, y - r * 0.55);
  } else if (kind === "truck") {
    ctx.rect(x - r * 0.55, y - r * 0.22, r * 0.75, r * 0.44);
    ctx.rect(x + r * 0.15, y - r * 0.18, r * 0.35, r * 0.36);
  } else {
    ctx.rect(x - r * 0.45, y - r * 0.22, r * 0.9, r * 0.44);
  }
  ctx.stroke();
}

function teamRadiusColors(teamId?: number | null) {
  if (teamId === 1) {
    return {
      fillOuter: "rgba(220, 70, 70, 0.14)",
      strokeOuter: "rgba(255, 120, 120, 0.92)",
      fillInner: "rgba(220, 70, 70, 0.10)",
      strokeInner: "rgba(255, 170, 170, 0.85)",
    };
  }
  if (teamId === 2) {
    return {
      fillOuter: "rgba(70, 130, 230, 0.14)",
      strokeOuter: "rgba(130, 180, 255, 0.92)",
      fillInner: "rgba(70, 130, 230, 0.10)",
      strokeInner: "rgba(170, 205, 255, 0.85)",
    };
  }
  return {
    fillOuter: "rgba(140, 200, 160, 0.12)",
    strokeOuter: "rgba(160, 230, 190, 0.88)",
    fillInner: "rgba(140, 200, 160, 0.08)",
    strokeInner: "rgba(180, 235, 200, 0.8)",
  };
}

function yellowHabDisc(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  variant: "ok" | "blocked" = "ok"
) {
  ctx.save();
  ctx.beginPath();
  ctx.fillStyle = "rgba(0,0,0,0.28)";
  ctx.arc(x, y, r + 2.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.fillStyle =
    variant === "blocked"
      ? "rgba(210, 55, 55, 0.95)"
      : "rgba(230, 180, 48, 0.94)";
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = Math.max(1.6, r * 0.14);
  ctx.strokeStyle =
    variant === "blocked" ? "rgba(40, 10, 10, 0.95)" : "rgba(40, 28, 8, 0.95)";
  ctx.stroke();
  ctx.beginPath();
  ctx.strokeStyle =
    variant === "blocked"
      ? "rgba(255, 160, 160, 0.4)"
      : "rgba(255,255,255,0.28)";
  ctx.lineWidth = Math.max(1, r * 0.07);
  ctx.arc(x, y, r - ctx.lineWidth * 0.5, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

/** Progress ring around HAB while unlocking (0..1). */
export function drawHabUnlockRing(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  progress: number
) {
  const p = Math.max(0, Math.min(1, progress));
  const rr = r + Math.max(4, r * 0.45);
  ctx.save();
  // track
  ctx.beginPath();
  ctx.strokeStyle = "rgba(0,0,0,0.45)";
  ctx.lineWidth = Math.max(2.5, r * 0.28);
  ctx.arc(x, y, rr, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.strokeStyle = "rgba(250, 220, 100, 0.35)";
  ctx.lineWidth = Math.max(2.2, r * 0.24);
  ctx.arc(x, y, rr, 0, Math.PI * 2);
  ctx.stroke();
  // progress (from top, clockwise)
  ctx.beginPath();
  ctx.strokeStyle = "rgba(250, 204, 70, 0.98)";
  ctx.lineWidth = Math.max(2.6, r * 0.28);
  ctx.lineCap = "round";
  const start = -Math.PI / 2;
  ctx.arc(x, y, rr, start, start + p * Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

export function drawWorldBadge(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  opts: {
    kind: string;
    teamId?: number | null;
    squadId?: number | null;
    radiusPx?: number;
    /** HAB: blocked by siege / spawn disabled. */
    habBlocked?: boolean;
    /** HAB unlock progress 0..1 while coming out of block / activating. */
    habUnlockProgress?: number | null;
  }
) {
  const kind = opts.kind;
  const colors = teamRadiusColors(opts.teamId);

  // FOB (radio): outer claim ring + inner build radius (HAB/стройка)
  // radiusPx = 150m construction; outer drawn at 300m for context.
  if (kind === "radio" && opts.radiusPx && opts.radiusPx > 4) {
    const buildR = opts.radiusPx;
    const outerR = buildR * 2;
    ctx.save();
    // Outer FOB ring (dashed)
    ctx.beginPath();
    ctx.fillStyle = colors.fillOuter;
    ctx.strokeStyle = colors.strokeOuter;
    ctx.lineWidth = Math.max(1.8, r * 0.12);
    ctx.setLineDash([10, 7]);
    ctx.arc(x, y, outerR, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // Inner build ring — where you can place HAB / build (solid)
    ctx.beginPath();
    ctx.fillStyle = colors.fillInner;
    ctx.strokeStyle = colors.strokeInner;
    ctx.lineWidth = Math.max(2.6, r * 0.2);
    ctx.setLineDash([]);
    ctx.arc(x, y, buildR, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  if (kind === "hab") {
    const blocked = !!opts.habBlocked;
    const unlock =
      opts.habUnlockProgress != null &&
      opts.habUnlockProgress >= 0 &&
      opts.habUnlockProgress < 1;
    if (unlock) {
      drawHabUnlockRing(ctx, x, y, r, opts.habUnlockProgress ?? 0);
    }
    yellowHabDisc(ctx, x, y, r, blocked && !unlock ? "blocked" : "ok");
    glyphHab(ctx, x, y, r);
    return;
  }

  // Rally = team color + 30m burn radius; squad digit above
  if (kind === "rally") {
    const teamStyle = teamBadgeStyle(opts.teamId);
    if (opts.radiusPx && opts.radiusPx > 3) {
      ctx.save();
      ctx.beginPath();
      ctx.fillStyle =
        opts.teamId === 1
          ? "rgba(198, 72, 72, 0.10)"
          : opts.teamId === 2
            ? "rgba(62, 118, 196, 0.10)"
            : "rgba(148, 163, 184, 0.10)";
      ctx.strokeStyle =
        opts.teamId === 1
          ? "rgba(248, 113, 113, 0.88)"
          : opts.teamId === 2
            ? "rgba(125, 180, 255, 0.88)"
            : "rgba(203, 213, 225, 0.85)";
      ctx.lineWidth = Math.max(1.6, r * 0.14);
      ctx.setLineDash([7, 5]);
      ctx.arc(x, y, opts.radiusPx, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }
    paintDisc(ctx, x, y, r, teamStyle, { alpha: 0.95 });
    glyphRally(ctx, x, y, r);
    if (opts.squadId != null) {
      const fontPx = Math.max(11, r * 1.05);
      ctx.save();
      ctx.font = `800 ${fontPx}px Manrope, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";
      ctx.lineWidth = Math.max(2.8, r * 0.24);
      ctx.strokeStyle = "rgba(0,0,0,0.85)";
      ctx.fillStyle = teamStyle.fill.replace(/[\d.]+\)$/, "1)");
      const label = String(opts.squadId);
      ctx.strokeText(label, x, y - r - 2);
      ctx.fillText(label, x, y - r - 2);
      ctx.restore();
    }
    return;
  }

  disc(ctx, x, y, r, opts.teamId, { alpha: 0.94 });
  if (kind === "radio") {
    glyphFob(ctx, x, y, r);
  } else if (kind === "ammo") {
    // Crate + three rounds — reads as ammo box; disc already carries team color.
    strokeInk(ctx, r);
    ctx.beginPath();
    ctx.rect(x - r * 0.42, y - r * 0.22, r * 0.84, r * 0.52);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x - r * 0.28, y + r * 0.08);
    ctx.lineTo(x - r * 0.12, y - r * 0.42);
    ctx.moveTo(x - r * 0.02, y + r * 0.12);
    ctx.lineTo(x + r * 0.14, y - r * 0.42);
    ctx.moveTo(x + r * 0.24, y + r * 0.08);
    ctx.lineTo(x + r * 0.4, y - r * 0.32);
    ctx.stroke();
  } else if (kind === "repair") {
    strokeInk(ctx, r);
    ctx.beginPath();
    ctx.moveTo(x - r * 0.4, y + r * 0.35);
    ctx.lineTo(x + r * 0.35, y - r * 0.4);
    ctx.moveTo(x - r * 0.35, y - r * 0.35);
    ctx.lineTo(x + r * 0.4, y + r * 0.4);
    ctx.stroke();
  } else if (kind === "mortar") {
    glyphMortar(ctx, x, y, r);
  } else {
    strokeInk(ctx, r);
    ctx.beginPath();
    ctx.arc(x, y, r * 0.28, 0, Math.PI * 2);
    ctx.stroke();
  }
}

/** Short abbreviations only — never full role names on the map. */
export function kitShortLabel(kit?: string | null) {
  switch (kit) {
    case "medic":
      return "MED";
    case "lat":
      return "LAT";
    case "hat":
      return "HAT";
    case "ar":
      return "AR";
    case "mg":
      return "MG";
    case "grenadier":
      return "GL";
    case "marksman":
      return "MRK";
    case "sniper":
      return "SNP";
    case "engineer":
      return "ENG";
    case "sapper":
      return "SAP";
    case "crew":
    case "crew_sl":
      return "CRW";
    case "sl":
      return "SL";
    case "cmd":
      return "CMD";
    case "pilot":
    case "pilot_sl":
      return "PLT";
    case "raider":
      return "RDR";
    case "scout":
      return "SCT";
    case "rifle":
    case "recruit":
      return "RFL";
    default:
      return "RFL";
  }
}

/** Player map marker — hollow diamond + team stroke (not solid peh disc). */
export function drawMapMarkerPin(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  opts: {
    teamId?: number | null;
    pulse?: number; // 0..1 phase
  }
) {
  const teamId = opts.teamId === 1 || opts.teamId === 2 ? opts.teamId : 0;
  const stroke =
    teamId === 1
      ? "rgba(248, 120, 110, 0.98)"
      : teamId === 2
        ? "rgba(130, 185, 255, 0.98)"
        : "rgba(210, 215, 225, 0.95)";
  const fill =
    teamId === 1
      ? "rgba(198, 72, 72, 0.16)"
      : teamId === 2
        ? "rgba(62, 118, 196, 0.16)"
        : "rgba(148, 163, 184, 0.14)";
  const ink =
    teamId === 1
      ? "rgba(255, 190, 180, 0.95)"
      : teamId === 2
        ? "rgba(190, 220, 255, 0.95)"
        : "rgba(230, 235, 245, 0.92)";
  const pulse = opts.pulse ?? 0;
  const pulseR = r * (1.55 + 0.55 * pulse);

  ctx.save();
  // Soft team pulse ring (dashed) — reads as map ping, not infantry badge
  ctx.beginPath();
  ctx.strokeStyle =
    teamId === 1
      ? `rgba(248, 113, 113, ${0.55 - pulse * 0.4})`
      : teamId === 2
        ? `rgba(125, 180, 255, ${0.55 - pulse * 0.4})`
        : `rgba(203, 213, 225, ${0.45 - pulse * 0.3})`;
  ctx.lineWidth = Math.max(1.2, r * 0.12);
  ctx.setLineDash([5, 5]);
  ctx.arc(x, y, pulseR, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  // Drop shadow
  ctx.beginPath();
  ctx.fillStyle = "rgba(0,0,0,0.28)";
  diamondPath(ctx, x + 1.2, y + 1.6, r * 1.05);
  ctx.fill();

  // Hollow diamond body
  ctx.beginPath();
  diamondPath(ctx, x, y, r);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = Math.max(2.2, r * 0.28);
  ctx.strokeStyle = stroke;
  ctx.stroke();

  // Inner cutout — keeps it from looking like a solid peh disc
  ctx.beginPath();
  diamondPath(ctx, x, y, r * 0.42);
  ctx.fillStyle = "rgba(8, 10, 14, 0.55)";
  ctx.fill();
  ctx.lineWidth = Math.max(1.1, r * 0.1);
  ctx.strokeStyle = ink;
  ctx.stroke();

  // Team digit
  if (teamId === 1 || teamId === 2) {
    const fontPx = Math.max(9, r * 0.85);
    ctx.font = `800 ${fontPx}px Manrope, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineWidth = Math.max(2.4, r * 0.2);
    ctx.strokeStyle = "rgba(0,0,0,0.85)";
    ctx.fillStyle = ink;
    ctx.strokeText(String(teamId), x, y + 0.5);
    ctx.fillText(String(teamId), x, y + 0.5);
  }
  ctx.restore();
}

function diamondPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number
) {
  ctx.moveTo(x, y - r);
  ctx.lineTo(x + r * 0.72, y);
  ctx.lineTo(x, y + r);
  ctx.lineTo(x - r * 0.72, y);
  ctx.closePath();
}

export function worldShortLabel(kind?: string | null) {
  switch (kind) {
    case "hab":
      return "HAB";
    case "radio":
      return "FOB";
    case "rally":
      return "RP";
    case "ammo":
      return "AMMO";
    case "repair":
      return "REP";
    case "mortar":
      return "МИН";
    case "marker":
      return "Метка";
    default:
      return (kind || "?").slice(0, 4).toUpperCase();
  }
}

function glyphMortar(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  strokeInk(ctx, r);
  ctx.beginPath();
  // base plate
  ctx.moveTo(x - r * 0.55, y + r * 0.35);
  ctx.lineTo(x + r * 0.55, y + r * 0.35);
  // tube
  ctx.moveTo(x - r * 0.1, y + r * 0.3);
  ctx.lineTo(x + r * 0.45, y - r * 0.55);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x + r * 0.45, y - r * 0.55, r * 0.12, 0, Math.PI * 2);
  ctx.stroke();
}
