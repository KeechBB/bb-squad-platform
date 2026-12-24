"use client";

import { useEffect, useRef } from "react";
import type { HomeSeason } from "@/lib/homeSeason";

type Palette = {
  skyTop: string;
  skyMid: string;
  skyBot: string;
  bloom: string;
  beam: string;
  floor: string;
  grid: string;
  vine: string;
  leaf: string;
  berry: string;
  berryHi: string;
  particle: string;
  accent: string;
};

const PALETTES: Record<HomeSeason, Palette> = {
  winter: {
    skyTop: "#0a1220",
    skyMid: "#1a1440",
    skyBot: "#0b1824",
    bloom: "rgba(186, 230, 253, 0.34)",
    beam: "rgba(196, 181, 253, 0.32)",
    floor: "rgba(10, 16, 32, 0.88)",
    grid: "rgba(186, 230, 253, 0.38)",
    vine: "#243140",
    leaf: "#7dd3fc",
    berry: "#4c1d95",
    berryHi: "#ede9fe",
    particle: "rgba(241, 245, 249, 0.95)",
    accent: "#c4b5fd",
  },
  spring: {
    skyTop: "#14081c",
    skyMid: "#3b1460",
    skyBot: "#142018",
    bloom: "rgba(244, 114, 182, 0.34)",
    beam: "rgba(251, 207, 232, 0.28)",
    floor: "rgba(18, 10, 28, 0.86)",
    grid: "rgba(216, 180, 254, 0.36)",
    vine: "#245033",
    leaf: "#86efac",
    berry: "#7e22ce",
    berryHi: "#f5d0fe",
    particle: "rgba(251, 207, 232, 0.95)",
    accent: "#f0abfc",
  },
  summer: {
    skyTop: "#12061f",
    skyMid: "#3b1570",
    skyBot: "#1a0a22",
    bloom: "rgba(192, 132, 252, 0.42)",
    beam: "rgba(216, 180, 254, 0.34)",
    floor: "rgba(16, 8, 28, 0.86)",
    grid: "rgba(196, 181, 253, 0.4)",
    vine: "#1f4d2a",
    leaf: "#4ade80",
    berry: "#581c87",
    berryHi: "#f3e8ff",
    particle: "rgba(253, 224, 71, 0.92)",
    accent: "#c084fc",
  },
  autumn: {
    skyTop: "#1a0a12",
    skyMid: "#4a1830",
    skyBot: "#1c0c10",
    bloom: "rgba(251, 146, 60, 0.32)",
    beam: "rgba(253, 186, 116, 0.28)",
    floor: "rgba(24, 10, 14, 0.86)",
    grid: "rgba(253, 186, 116, 0.36)",
    vine: "#4a2a1c",
    leaf: "#fb923c",
    berry: "#701a75",
    berryHi: "#fbcfe8",
    particle: "rgba(251, 146, 60, 0.95)",
    accent: "#fdba74",
  },
};

type Berry = {
  side: -1 | 1;
  along: number;
  ox: number;
  oy: number;
  r: number;
  pop: number;
  born: number;
};

type Particle = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  spin: number;
};

type Vine = {
  side: -1 | 1;
  phase: number;
  amp: number;
};

function rand(seed: number) {
  const x = Math.sin(seed * 999.13) * 10000;
  return x - Math.floor(x);
}

function makeGarden(season: HomeSeason, w: number, h: number) {
  const vines: Vine[] = [];
  const berries: Berry[] = [];
  const particles: Particle[] = [];
  const berryCount = season === "summer" ? 24 : season === "spring" ? 18 : 20;
  for (let i = 0; i < 5; i++) {
    vines.push({ side: -1, phase: i * 0.9, amp: 10 + i * 2 });
    vines.push({ side: 1, phase: i * 1.1 + 0.4, amp: 10 + i * 2 });
  }
  for (let i = 0; i < berryCount; i++) {
    const side: -1 | 1 = i % 2 === 0 ? -1 : 1;
    berries.push({
      side,
      along: 0.08 + rand(i + 3) * 0.84,
      ox: (rand(i + 11) - 0.5) * 36,
      oy: (rand(i + 19) - 0.5) * 18,
      r: 11 + rand(i + 27) * 8,
      pop: 1,
      born: 0,
    });
  }
  const pCount = season === "winter" ? 90 : 64;
  for (let i = 0; i < pCount; i++) {
    particles.push({
      x: rand(i + 40) * w,
      y: rand(i + 80) * h,
      vx: (rand(i + 90) - 0.5) * (season === "autumn" ? 0.7 : 0.25),
      vy: season === "summer" ? -0.15 - rand(i) * 0.25 : 0.25 + rand(i + 5) * 0.7,
      r: season === "autumn" ? 3.2 : 1.2 + rand(i + 7) * 1.8,
      spin: rand(i + 13) * Math.PI,
    });
  }
  return { vines, berries, particles };
}

function vinePoint(
  vine: Vine,
  along: number,
  w: number,
  h: number,
  t: number,
  mx: number,
  my: number,
  live: boolean
) {
  const edge = vine.side < 0 ? 28 : w - 28;
  const y = along * h;
  const sway = live ? Math.sin(t * 0.0011 + vine.phase + along * 4.2) * vine.amp : 0;
  const inward = Math.sin(along * Math.PI) * 46;
  let x = edge + vine.side * -inward + vine.side * -sway;
  if (live) {
    const dx = mx - x;
    const dy = my - y;
    const dist = Math.hypot(dx, dy);
    if (dist < 220) {
      const pull = (1 - dist / 220) * 18;
      x += Math.sign(dx || 1) * pull * 0.35;
    }
  }
  return { x, y };
}

export function HomePortalScene({ season }: { season: HomeSeason }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const seasonRef = useRef(season);
  seasonRef.current = season;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let w = 0;
    let h = 0;
    let dpr = 1;
    let garden = makeGarden(seasonRef.current, 1, 1);
    let activeSeason = seasonRef.current;
    let raf = 0;
    let running = true;
    const mouse = { x: -999, y: -999, down: false };
    const ripples: { x: number; y: number; born: number }[] = [];

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      w = Math.max(1, Math.floor(rect.width));
      h = Math.max(1, Math.floor(rect.height));
      dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      garden = makeGarden(seasonRef.current, w, h);
      activeSeason = seasonRef.current;
    };

    const berryPos = (berry: Berry, t: number) => {
      const vine: Vine = {
        side: berry.side,
        phase: berry.side < 0 ? 0.4 : 1.1,
        amp: 14,
      };
      const p = vinePoint(vine, berry.along, w, h, t, mouse.x, mouse.y, !reduced);
      return { x: p.x + berry.ox * berry.side * -1, y: p.y + berry.oy };
    };

    const drawBerry = (
      x: number,
      y: number,
      r: number,
      pal: Palette,
      glow: number,
      scale: number
    ) => {
      if (scale <= 0.02) return;
      const rr = r * scale;
      const drupe = (dx: number, dy: number, size: number) => {
        ctx.save();
        ctx.translate(x + dx, y + dy);
        ctx.shadowColor = pal.accent;
        ctx.shadowBlur = 6 + glow * 16;
        const g = ctx.createRadialGradient(-size * 0.3, -size * 0.35, size * 0.1, 0, 0, size);
        g.addColorStop(0, pal.berryHi);
        g.addColorStop(0.38, pal.berry);
        g.addColorStop(1, "#09040f");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(0, 0, size, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.fillStyle = "rgba(255,255,255,0.5)";
        ctx.beginPath();
        ctx.arc(-size * 0.28, -size * 0.32, size * 0.18, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      };
      drupe(0, 0, rr);
      drupe(-rr * 0.62, -rr * 0.18, rr * 0.72);
      drupe(rr * 0.58, -rr * 0.12, rr * 0.7);
      drupe(-rr * 0.28, rr * 0.52, rr * 0.66);
      drupe(rr * 0.34, rr * 0.48, rr * 0.64);
      drupe(rr * 0.04, -rr * 0.62, rr * 0.58);
    };

    const frame = (now: number) => {
      if (!running) return;
      if (seasonRef.current !== activeSeason) {
        garden = makeGarden(seasonRef.current, w, h);
        activeSeason = seasonRef.current;
      }
      const pal = PALETTES[activeSeason];
      const t = reduced ? 0 : now;

      ctx.clearRect(0, 0, w, h);

      const sky = ctx.createLinearGradient(0, 0, 0, h);
      sky.addColorStop(0, pal.skyTop);
      sky.addColorStop(0.48, pal.skyMid);
      sky.addColorStop(1, pal.skyBot);
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h);

      const bloom = ctx.createRadialGradient(w * 0.5, h * 0.34, 10, w * 0.5, h * 0.46, w * 0.52);
      bloom.addColorStop(0, pal.bloom);
      bloom.addColorStop(1, "transparent");
      ctx.fillStyle = bloom;
      ctx.fillRect(0, 0, w, h);

      const sweep = reduced ? 0.5 : (Math.sin(t * 0.00035) + 1) / 2;
      for (const side of [-1, 1] as const) {
        const originX = side < 0 ? w * 0.08 : w * 0.92;
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        const beam = ctx.createLinearGradient(originX, 0, w * 0.5, h * 0.7);
        beam.addColorStop(0, pal.beam);
        beam.addColorStop(1, "transparent");
        ctx.fillStyle = beam;
        ctx.beginPath();
        ctx.moveTo(originX, -20);
        ctx.lineTo(originX + side * -1 * (80 + sweep * 70), -20);
        ctx.lineTo(w * 0.5 + side * (40 + sweep * 30), h * 0.78);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      const horizon = h * 0.62;
      for (const side of [-1, 1] as const) {
        const x0 = side < 0 ? 0 : w;
        const pylon = ctx.createLinearGradient(x0, 0, x0 + side * -1 * w * 0.16, 0);
        pylon.addColorStop(0, "rgba(0,0,0,0.55)");
        pylon.addColorStop(1, "transparent");
        ctx.fillStyle = pylon;
        ctx.fillRect(side < 0 ? 0 : w * 0.84, 0, w * 0.16, h);
        ctx.fillStyle = pal.accent;
        ctx.globalAlpha = 0.55;
        for (let i = 0; i < 4; i++) {
          const lx = side < 0 ? 18 + i * 10 : w - 22 - i * 10;
          ctx.fillRect(lx, h * 0.08, 3, 10);
        }
        ctx.globalAlpha = 1;
      }

      ctx.beginPath();
      ctx.moveTo(w * 0.16, horizon);
      ctx.lineTo(w * 0.84, horizon);
      ctx.lineTo(w * 1.08, h + 8);
      ctx.lineTo(-w * 0.08, h + 8);
      ctx.closePath();
      ctx.fillStyle = pal.floor;
      ctx.fill();

      ctx.strokeStyle = pal.grid;
      ctx.lineWidth = 1;
      for (let i = 0; i <= 10; i++) {
        const p = i / 10;
        const y = horizon + (h - horizon) * p * p;
        ctx.globalAlpha = 0.25 + p * 0.55;
        ctx.beginPath();
        ctx.moveTo(w * (0.16 - p * 0.22), y);
        ctx.lineTo(w * (0.84 + p * 0.22), y);
        ctx.stroke();
      }
      for (let i = -6; i <= 6; i++) {
        ctx.globalAlpha = 0.35;
        ctx.beginPath();
        ctx.moveTo(w * 0.5 + i * w * 0.045, horizon);
        ctx.lineTo(w * 0.5 + i * w * 0.12, h);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;

      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      for (const vine of garden.vines) {
        const trace = () => {
          ctx.beginPath();
          for (let s = 0; s <= 28; s++) {
            const along = s / 28;
            const p = vinePoint(vine, along, w, h, t, mouse.x, mouse.y, !reduced);
            if (s === 0) ctx.moveTo(p.x, p.y);
            else ctx.lineTo(p.x, p.y);
          }
        };
        trace();
        ctx.strokeStyle = pal.vine;
        ctx.lineWidth = 7.5;
        ctx.stroke();
        trace();
        ctx.strokeStyle = pal.leaf;
        ctx.globalAlpha = 0.35;
        ctx.lineWidth = 1.6;
        ctx.stroke();
        ctx.globalAlpha = 1;
        for (let s = 2; s < 28; s += 3) {
          const along = s / 28;
          const p = vinePoint(vine, along, w, h, t, mouse.x, mouse.y, !reduced);
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(vine.side * (0.8 + Math.sin(t * 0.002 + s) * 0.18));
          ctx.fillStyle = pal.leaf;
          ctx.globalAlpha = 0.9;
          ctx.beginPath();
          ctx.ellipse(vine.side * -12, 0, 13, 5, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }
      ctx.globalAlpha = 1;

      let hoverBerry = false;
      for (const berry of garden.berries) {
        if (berry.pop < 1 && now - berry.born > 1400) berry.pop = Math.min(1, berry.pop + 0.04);
        if (berry.pop <= 0) continue;
        const p = berryPos(berry, t);
        const dist = Math.hypot(mouse.x - p.x, mouse.y - p.y);
        const near = dist < berry.r * 1.8 + 10;
        if (near) hoverBerry = true;
        const glow = near ? 1 : Math.max(0, 1 - dist / 180) * 0.45;
        const scale = berry.pop * (near ? 1.18 : 1);
        drawBerry(p.x, p.y, berry.r, pal, glow, scale);
      }

      for (const particle of garden.particles) {
        if (!reduced) {
          particle.x += particle.vx + Math.sin(t * 0.001 + particle.spin) * 0.15;
          particle.y += particle.vy;
          if (particle.y > h + 12) particle.y = -12;
          if (particle.y < -12) particle.y = h + 12;
          if (particle.x < -12) particle.x = w + 12;
          if (particle.x > w + 12) particle.x = -12;
        }
        ctx.save();
        ctx.translate(particle.x, particle.y);
        ctx.rotate(particle.spin + t * 0.0004);
        ctx.fillStyle = pal.particle;
        if (activeSeason === "autumn") {
          ctx.beginPath();
          ctx.ellipse(0, 0, particle.r * 1.6, particle.r * 0.7, 0.6, 0, Math.PI * 2);
          ctx.fill();
        } else if (activeSeason === "spring") {
          ctx.beginPath();
          ctx.ellipse(0, 0, particle.r * 1.3, particle.r * 0.7, 0.4, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.arc(0, 0, particle.r, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      for (let i = ripples.length - 1; i >= 0; i--) {
        const ripple = ripples[i];
        const age = (now - ripple.born) / 520;
        if (age >= 1) {
          ripples.splice(i, 1);
          continue;
        }
        ctx.strokeStyle = pal.accent;
        ctx.globalAlpha = 1 - age;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(ripple.x, ripple.y, 8 + age * 34, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      const veil = ctx.createRadialGradient(w * 0.5, h * 0.42, w * 0.16, w * 0.5, h * 0.5, w * 0.7);
      veil.addColorStop(0, "rgba(5, 3, 10, 0.08)");
      veil.addColorStop(1, "rgba(5, 3, 10, 0.22)");
      ctx.fillStyle = veil;
      ctx.fillRect(0, 0, w, h);

      canvas.style.cursor = hoverBerry ? "pointer" : "default";
      raf = window.requestAnimationFrame(frame);
    };

    const localPoint = (ev: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      return { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
    };

    const onMove = (ev: PointerEvent) => {
      const p = localPoint(ev);
      mouse.x = p.x;
      mouse.y = p.y;
    };
    const onLeave = () => {
      mouse.x = -999;
      mouse.y = -999;
    };
    const onDown = (ev: PointerEvent) => {
      const p = localPoint(ev);
      mouse.x = p.x;
      mouse.y = p.y;
      const now = performance.now();
      for (const berry of garden.berries) {
        if (berry.pop < 0.8) continue;
        const bp = berryPos(berry, now);
        if (Math.hypot(p.x - bp.x, p.y - bp.y) <= berry.r * 1.8 + 6) {
          berry.pop = 0;
          berry.born = now;
          ripples.push({ x: bp.x, y: bp.y, born: now });
          break;
        }
      }
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerleave", onLeave);
    canvas.addEventListener("pointerdown", onDown);
    raf = window.requestAnimationFrame(frame);

    return () => {
      running = false;
      window.cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerleave", onLeave);
      canvas.removeEventListener("pointerdown", onDown);
    };
  }, []);

  return <canvas ref={canvasRef} className="hp-scene" aria-hidden="true" />;
}
