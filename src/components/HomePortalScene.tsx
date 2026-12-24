"use client";

import { useEffect, useRef } from "react";
import type { HomeSeason } from "@/lib/homeSeason";

type Palette = {
  skyTop: string;
  skyMid: string;
  skyBot: string;
  glow: string;
  vine: string;
  vineHi: string;
  leaf: string;
  berry: string;
  berryHi: string;
  dust: string;
};

const PALETTES: Record<HomeSeason, Palette> = {
  winter: {
    skyTop: "#18243c",
    skyMid: "#241848",
    skyBot: "#121826",
    glow: "rgba(167, 139, 250, 0.4)",
    vine: "#2a3b4c",
    vineHi: "#9ad7f2",
    leaf: "#7dd3fc",
    berry: "#5b21b6",
    berryHi: "#ede9fe",
    dust: "rgba(226, 232, 240, 0.7)",
  },
  spring: {
    skyTop: "#1a1028",
    skyMid: "#3a1858",
    skyBot: "#121820",
    glow: "rgba(244, 114, 182, 0.26)",
    vine: "#245c38",
    vineHi: "#86efac",
    leaf: "#86efac",
    berry: "#7e22ce",
    berryHi: "#f5d0fe",
    dust: "rgba(251, 207, 232, 0.75)",
  },
  summer: {
    skyTop: "#160c28",
    skyMid: "#34145e",
    skyBot: "#120816",
    glow: "rgba(192, 132, 252, 0.32)",
    vine: "#1f5a32",
    vineHi: "#4ade80",
    leaf: "#4ade80",
    berry: "#6b21a8",
    berryHi: "#f3e8ff",
    dust: "rgba(253, 224, 71, 0.7)",
  },
  autumn: {
    skyTop: "#1c1016",
    skyMid: "#3e1830",
    skyBot: "#140c10",
    glow: "rgba(251, 146, 60, 0.24)",
    vine: "#5a3424",
    vineHi: "#fdba74",
    leaf: "#fb923c",
    berry: "#86198f",
    berryHi: "#fbcfe8",
    dust: "rgba(251, 146, 60, 0.72)",
  },
};

type Berry = {
  side: -1 | 1;
  t: number;
  r: number;
  pop: number;
  born: number;
};

type Dust = { x: number; y: number; vy: number; r: number };

function curve(side: -1 | 1, w: number, h: number) {
  const x = side < 0 ? 46 : w - 46;
  return {
    p0: { x, y: -20 },
    p1: { x: x + side * -34, y: h * 0.32 },
    p2: { x: x + side * 22, y: h * 0.68 },
    p3: { x: x + side * -10, y: h + 20 },
  };
}

function bez(
  p0: { x: number; y: number },
  p1: { x: number; y: number },
  p2: { x: number; y: number },
  p3: { x: number; y: number },
  t: number
) {
  const u = 1 - t;
  return {
    x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
    y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
  };
}

function makeGarden(w: number, h: number) {
  const berries: Berry[] = [];
  for (const side of [-1, 1] as const) {
    for (let i = 0; i < 6; i++) {
      berries.push({
        side,
        t: 0.1 + i * 0.14,
        r: 16,
        pop: 1,
        born: 0,
      });
    }
  }
  const dust: Dust[] = Array.from({ length: 28 }, (_, i) => ({
    x: ((i * 97) % 1000) / 1000 * w,
    y: ((i * 53) % 1000) / 1000 * h,
    vy: 0.18 + (i % 5) * 0.05,
    r: 1.1 + (i % 3) * 0.4,
  }));
  return { berries, dust };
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
    let w = 1;
    let h = 1;
    let garden = makeGarden(1, 1);
    let raf = 0;
    let running = true;
    const mouse = { x: -999, y: -999 };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      w = Math.max(1, Math.floor(rect.width));
      h = Math.max(1, Math.floor(rect.height));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      garden = makeGarden(w, h);
    };

    const berryPoint = (berry: Berry) => {
      const c = curve(berry.side, w, h);
      const p = bez(c.p0, c.p1, c.p2, c.p3, berry.t);
      return { x: p.x + berry.side * -18, y: p.y };
    };

    const drawCluster = (x: number, y: number, r: number, pal: Palette, glow: number, scale: number) => {
      if (scale <= 0.02) return;
      const rr = r * scale;
      const dots = [
        [0, 0, 1],
        [-0.62, -0.16, 0.7],
        [0.58, -0.1, 0.68],
        [-0.22, 0.52, 0.64],
        [0.32, 0.48, 0.62],
      ] as const;
      for (const [dx, dy, s] of dots) {
        const size = rr * s;
        ctx.save();
        ctx.translate(x + dx * rr, y + dy * rr);
        ctx.shadowColor = pal.berryHi;
        ctx.shadowBlur = glow * 14;
        const g = ctx.createRadialGradient(-size * 0.28, -size * 0.3, size * 0.12, 0, 0, size);
        g.addColorStop(0, pal.berryHi);
        g.addColorStop(0.4, pal.berry);
        g.addColorStop(1, "#0b0612");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(0, 0, size, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    };

    const frame = (now: number) => {
      if (!running) return;
      const pal = PALETTES[seasonRef.current];

      const sky = ctx.createLinearGradient(0, 0, 0, h);
      sky.addColorStop(0, pal.skyTop);
      sky.addColorStop(0.5, pal.skyMid);
      sky.addColorStop(1, pal.skyBot);
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h);

      const glow = ctx.createRadialGradient(w * 0.5, h * 0.28, 20, w * 0.5, h * 0.4, w * 0.48);
      glow.addColorStop(0, pal.glow);
      glow.addColorStop(1, "transparent");
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, w, h);

      for (const side of [-1, 1] as const) {
        const c = curve(side, w, h);
        ctx.beginPath();
        ctx.moveTo(c.p0.x, c.p0.y);
        ctx.bezierCurveTo(c.p1.x, c.p1.y, c.p2.x, c.p2.y, c.p3.x, c.p3.y);
        ctx.strokeStyle = pal.vine;
        ctx.lineWidth = 11;
        ctx.lineCap = "round";
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(c.p0.x, c.p0.y);
        ctx.bezierCurveTo(c.p1.x, c.p1.y, c.p2.x, c.p2.y, c.p3.x, c.p3.y);
        ctx.strokeStyle = pal.vineHi;
        ctx.globalAlpha = 0.28;
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.globalAlpha = 1;

        for (let i = 1; i <= 7; i++) {
          const p = bez(c.p0, c.p1, c.p2, c.p3, i / 8);
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(side * 0.9);
          ctx.fillStyle = pal.leaf;
          ctx.globalAlpha = 0.85;
          ctx.beginPath();
          ctx.ellipse(side * -14, 0, 12, 4.5, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }

      let hover = false;
      for (const berry of garden.berries) {
        if (berry.pop < 1 && now - berry.born > 1200) berry.pop = Math.min(1, berry.pop + 0.05);
        if (berry.pop <= 0) continue;
        const p = berryPoint(berry);
        const dist = Math.hypot(mouse.x - p.x, mouse.y - p.y);
        const near = dist < 28;
        if (near) hover = true;
        drawCluster(p.x, p.y, berry.r, pal, near ? 1 : 0.15, berry.pop * (near ? 1.12 : 1));
      }

      for (const bit of garden.dust) {
        if (!reduced) {
          bit.y += bit.vy;
          if (bit.y > h + 8) bit.y = -8;
        }
        ctx.fillStyle = pal.dust;
        ctx.beginPath();
        ctx.arc(bit.x, bit.y, bit.r, 0, Math.PI * 2);
        ctx.fill();
      }

      canvas.style.cursor = hover ? "pointer" : "default";
      raf = window.requestAnimationFrame(frame);
    };

    const local = (ev: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      return { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
    };

    const onMove = (ev: PointerEvent) => {
      const p = local(ev);
      mouse.x = p.x;
      mouse.y = p.y;
    };
    const onLeave = () => {
      mouse.x = -999;
      mouse.y = -999;
    };
    const onDown = (ev: PointerEvent) => {
      const p = local(ev);
      const now = performance.now();
      for (const berry of garden.berries) {
        if (berry.pop < 0.8) continue;
        const bp = berryPoint(berry);
        if (Math.hypot(p.x - bp.x, p.y - bp.y) <= 28) {
          berry.pop = 0;
          berry.born = now;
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
