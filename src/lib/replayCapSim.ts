/**
 * Live capture-zone simulation for replay viewer.
 * Engine CapturePercent/OwningTeam aren't decoded in sqrj — we infer from
 * alive players inside static cap geometry (AAS-style rates).
 */
import type { ReplayCapGeom, ReplayCapzone } from "@/lib/replayCapzones";

export type CapOwner = 0 | 1 | 2; // 0 = neutral (white)

export type CapLiveState = {
  name: string;
  cluster: string;
  owner: CapOwner;
  /** 0..100 — progress of current owner (100 = fully held). */
  pct: number;
  team1: number;
  team2: number;
  /** Who is currently pushing the bar (0 = stalled / empty). */
  pushing: CapOwner;
  contested: boolean;
  /** Seconds to reach white (neutral) at current rate; null if not neutralizing. */
  secToWhite: number | null;
  /** Seconds to finish full capture for the pushing team; null if not capturing. */
  secToCapture: number | null;
  status: "held" | "capturing" | "neutralizing" | "contested" | "empty" | "main";
};

type CapSimInternal = {
  name: string;
  cluster: string;
  isMain: boolean;
  owner: CapOwner;
  pct: number; // 0..100 toward current owner; 0 + owner0 = neutral
};

function isMainCap(cap: ReplayCapzone): boolean {
  return (
    /^main$/i.test(cap.name) ||
    cap.cluster === "00" ||
    cap.cluster === "Z" ||
    /^main\b/i.test(cap.name)
  );
}

/** Point-in-geometry (world UU). */
export function pointInCapGeom(
  x: number,
  y: number,
  cap: ReplayCapzone,
  geom: ReplayCapGeom
): boolean {
  const cx = cap.x + (geom.dx || 0);
  const cy = cap.y + (geom.dy || 0);
  if (geom.type === "sphere") {
    const dx = x - cx;
    const dy = y - cy;
    return dx * dx + dy * dy <= geom.radius * geom.radius;
  }
  if (geom.type === "box") {
    const rad = ((-(geom.rot || 0)) * Math.PI) / 180;
    const dx = x - cx;
    const dy = y - cy;
    const lx = dx * Math.cos(rad) - dy * Math.sin(rad);
    const ly = dx * Math.sin(rad) + dy * Math.cos(rad);
    return Math.abs(lx) <= geom.extX && Math.abs(ly) <= geom.extY;
  }
  // capsule along local X
  const rad = ((-(geom.rot || 0)) * Math.PI) / 180;
  const dx = x - cx;
  const dy = y - cy;
  const lx = dx * Math.cos(rad) - dy * Math.sin(rad);
  const ly = dx * Math.sin(rad) + dy * Math.cos(rad);
  const half = (geom.length || 0) / 2;
  const clamped = Math.max(-half, Math.min(half, lx));
  const ddx = lx - clamped;
  return ddx * ddx + ly * ly <= geom.radius * geom.radius;
}

export function pointInCap(x: number, y: number, cap: ReplayCapzone): boolean {
  const geoms = cap.geometry?.length
    ? cap.geometry
    : ([{ type: "sphere", dx: 0, dy: 0, radius: 4500 }] as ReplayCapGeom[]);
  return geoms.some((g) => pointInCapGeom(x, y, cap, g));
}

/**
 * Full initial-capture seconds by uncontested body count (v8.1 anchors).
 * Recapture / neutralize use the same curve with multipliers.
 */
function fullCaptureSec(nRaw: number, initial: boolean): number {
  const n = Math.max(1, Math.min(27, Math.floor(nRaw)));
  const pts: Array<[number, number]> = [
    [1, 165],
    [3, 120],
    [5, 100],
    [9, 77],
    [18, 46],
    [27, 35],
  ];
  let sec = pts[pts.length - 1][1];
  for (let i = 0; i < pts.length - 1; i++) {
    const [aN, aT] = pts[i];
    const [bN, bT] = pts[i + 1];
    if (n <= bN) {
      const u = (n - aN) / Math.max(1, bN - aN);
      sec = aT + (bT - aT) * u;
      break;
    }
  }
  if (n <= pts[0][0]) sec = pts[0][1];
  // Owned-flag flips are slower than virgin neutral caps
  if (!initial) sec *= 1.45;
  return sec;
}

function advantage(
  t1: number,
  t2: number
): { team: CapOwner; adv: number; contested: boolean; empty: boolean } {
  if (t1 <= 0 && t2 <= 0) return { team: 0, adv: 0, contested: false, empty: true };
  if (t1 > 0 && t2 > 0 && t1 === t2)
    return { team: 0, adv: 0, contested: true, empty: false };
  if (t1 > t2) return { team: 1, adv: t1 - t2, contested: t2 > 0, empty: false };
  return { team: 2, adv: t2 - t1, contested: t1 > 0, empty: false };
}

function canPush(
  owner: CapOwner,
  pushTeam: CapOwner,
  adv: number,
  bodies: number
): boolean {
  if (pushTeam === 0) return false;
  if (owner === 0) return bodies >= 1; // initial / white
  if (owner === pushTeam) return bodies >= 1; // reinforce
  // Flip owned flag: need ≥3 friendlies and numerical advantage (adv already)
  return bodies >= 3 && adv >= 1;
}

type PlayerSample = {
  name: string;
  teamId: number | null;
  x: number;
  y: number;
  alive: boolean;
};

/**
 * Simulate one step. Mutates `state`.
 * counts: current bodies in zone by team.
 */
function stepCap(
  state: CapSimInternal,
  t1: number,
  t2: number,
  dtMs: number
): void {
  if (state.isMain) return;
  const { team: pushTeam, adv, contested, empty } = advantage(t1, t2);
  if (empty || contested || pushTeam === 0) return;

  const bodies = pushTeam === 1 ? t1 : t2;
  if (!canPush(state.owner, pushTeam, adv, bodies)) return;

  const initial = state.owner === 0;
  const fullSec = fullCaptureSec(Math.max(adv, bodies), initial);
  // Half-bar for neutralize when flipping an owned flag
  const neutralizing = state.owner !== 0 && state.owner !== pushTeam;
  const barSec = neutralizing ? fullSec * 0.5 : fullSec;
  const rate = 100 / Math.max(1, barSec * 1000); // % per ms
  const delta = rate * dtMs;

  if (neutralizing) {
    state.pct = Math.max(0, state.pct - delta);
    if (state.pct <= 0.001) {
      state.pct = 0;
      state.owner = 0;
    }
    return;
  }

  // Capturing toward pushTeam from white, or reinforcing own
  if (state.owner === 0) {
    state.owner = pushTeam;
    state.pct = Math.min(100, state.pct + delta);
  } else if (state.owner === pushTeam) {
    state.pct = Math.min(100, state.pct + delta);
  }
}

function liveFromState(
  state: CapSimInternal,
  t1: number,
  t2: number
): CapLiveState {
  const { team: pushTeam, adv, contested, empty } = advantage(t1, t2);
  if (state.isMain) {
    return {
      name: state.name,
      cluster: state.cluster,
      owner: state.owner,
      pct: 100,
      team1: t1,
      team2: t2,
      pushing: 0,
      contested: false,
      secToWhite: null,
      secToCapture: null,
      status: "main",
    };
  }

  let status: CapLiveState["status"] = "held";
  let secToWhite: number | null = null;
  let secToCapture: number | null = null;
  const bodies = pushTeam === 1 ? t1 : pushTeam === 2 ? t2 : 0;
  const can = canPush(state.owner, pushTeam, adv, bodies);

  if (empty) status = state.pct >= 99.5 && state.owner !== 0 ? "held" : "empty";
  else if (contested) status = "contested";
  else if (can && state.owner !== 0 && state.owner !== pushTeam) {
    status = "neutralizing";
    const fullSec = fullCaptureSec(Math.max(adv, bodies), false);
    const barSec = fullSec * 0.5;
    secToWhite = (state.pct / 100) * barSec;
    // After white, still need a full bar for the new owner
    const capSec = fullCaptureSec(Math.max(adv, bodies), true);
    secToCapture = secToWhite + capSec;
  } else if (can && (state.owner === 0 || state.owner === pushTeam) && state.pct < 99.5) {
    status = "capturing";
    const fullSec = fullCaptureSec(Math.max(adv, bodies), state.owner === 0);
    secToCapture = ((100 - state.pct) / 100) * fullSec;
    secToWhite = null;
  } else if (state.owner !== 0 && state.pct >= 99.5) {
    status = "held";
  } else if (empty) {
    status = "empty";
  }

  return {
    name: state.name,
    cluster: state.cluster,
    owner: state.owner,
    pct: Math.round(state.pct * 10) / 10,
    team1: t1,
    team2: t2,
    pushing: contested || empty ? 0 : pushTeam,
    contested,
    secToWhite: secToWhite != null ? Math.max(0, secToWhite) : null,
    secToCapture: secToCapture != null ? Math.max(0, secToCapture) : null,
    status,
  };
}

/**
 * Single O(T) walk — returns one CapLiveState[] per step (index = t/stepMs).
 * `playersAt` returns living players with team + pos at a given time.
 */
export function simulateCapTimeline(
  caps: ReplayCapzone[],
  durationMs: number,
  playersAt: (t: number) => PlayerSample[],
  stepMs = 1000
): CapLiveState[][] {
  const states: CapSimInternal[] = caps.map((c) => ({
    name: c.name,
    cluster: c.cluster,
    isMain: isMainCap(c),
    owner: 0 as CapOwner,
    pct: 0,
  }));
  const frames: CapLiveState[][] = [];
  const end = Math.max(0, durationMs);

  for (let t = 0; t <= end; t += stepMs) {
    const people = playersAt(t);
    const counts: Array<{ t1: number; t2: number }> = caps.map(() => ({
      t1: 0,
      t2: 0,
    }));
    for (let i = 0; i < caps.length; i++) {
      const cap = caps[i];
      for (const p of people) {
        if (!p.alive) continue;
        if (!pointInCap(p.x, p.y, cap)) continue;
        if (p.teamId === 1) counts[i].t1++;
        else if (p.teamId === 2) counts[i].t2++;
      }
    }

    // Snapshot BEFORE stepping so frame[t] matches "state at time t"
    frames.push(
      caps.map((cap, i) =>
        liveFromState(states[i], counts[i].t1, counts[i].t2)
      )
    );

    const dt = Math.min(stepMs, end - t || stepMs);
    if (dt > 0 && t < end) {
      for (let i = 0; i < caps.length; i++) {
        stepCap(states[i], counts[i].t1, counts[i].t2, dt);
      }
    }
  }
  return frames;
}

/** One-shot state at tMs (replays from 0 — prefer simulateCapTimeline for UI). */
export function simulateCapsAt(
  caps: ReplayCapzone[],
  tMs: number,
  playersAt: (t: number) => PlayerSample[],
  stepMs = 1000
): CapLiveState[] {
  const frames = simulateCapTimeline(caps, tMs, playersAt, stepMs);
  return frames[frames.length - 1] || [];
}

/** Pick deepest / smallest-area cap containing world point (skip huge mains unless only hit). */
export function pickCapAt(
  caps: ReplayCapzone[],
  x: number,
  y: number
): ReplayCapzone | null {
  let best: { cap: ReplayCapzone; area: number } | null = null;
  for (const cap of caps) {
    if (!pointInCap(x, y, cap)) continue;
    const g = cap.geometry?.[0];
    let area = 1e15;
    if (g?.type === "sphere") area = Math.PI * g.radius * g.radius;
    else if (g?.type === "box") area = 4 * g.extX * g.extY;
    else if (g?.type === "capsule")
      area = Math.PI * g.radius * g.radius + (g.length || 0) * 2 * g.radius;
    if (isMainCap(cap)) area *= 100; // prefer mid flags over mains
    if (!best || area < best.area) best = { cap, area };
  }
  return best?.cap ?? null;
}
