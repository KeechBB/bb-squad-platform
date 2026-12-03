"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { RectAreaLightUniformsLib } from "three/examples/jsm/lights/RectAreaLightUniformsLib.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { SSAOPass } from "three/examples/jsm/postprocessing/SSAOPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import type { FactionBaseModuleKey } from "@/lib/factionBase";

export type SceneModule = {
  key: FactionBaseModuleKey;
  level: number;
  maxLevel: number;
};

type Props = {
  modules: SceneModule[];
  hoverKey: string | null;
  activeKey: string | null;
  onHover: (key: string | null, clientX: number, clientY: number) => void;
  onPick: (key: string) => void;
};

/** Семь отсеков слева направо вдоль разреза казармы. */
const BAY: Record<FactionBaseModuleKey, number> = {
  farm: 0,
  wire: 1,
  stash: 2,
  vault: 3,
  hq: 4,
  buy: 5,
  sell: 6,
};

const BAY_W = 3.6;
const ROOM_D = 5.2;
const ROOM_H = 3.4;
const FLOOR_Y = 0;

type Runtime = {
  buildings: THREE.Group;
  rebuild: () => void;
  paintLit: () => void;
};

function tierOf(level: number, maxLevel: number): 0 | 1 | 2 | 3 {
  const l = Math.max(0, Math.round(level));
  if (l <= 0) return 0;
  if (maxLevel <= 3) return (l >= 3 ? 3 : l) as 1 | 2 | 3;
  if (maxLevel <= 5) {
    if (l <= 2) return 1;
    if (l <= 4) return 2;
    return 3;
  }
  if (l <= 3) return 1;
  if (l <= 7) return 2;
  return 3;
}

function bayCenterX(index: number) {
  return (index - 3) * BAY_W;
}

function makeCanvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

function canvasTex(
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  w = 512,
  h = 512,
  repeatX = 2,
  repeatY = 2,
  srgb = true,
) {
  const c = makeCanvas(w, h);
  const ctx = c.getContext("2d")!;
  draw(ctx, w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 8;
  return tex;
}

function normalFromHeight(src: HTMLCanvasElement, repeatX: number, repeatY: number, strength = 2.4) {
  const w = src.width;
  const h = src.height;
  const sctx = src.getContext("2d")!;
  const data = sctx.getImageData(0, 0, w, h).data;
  const sample = (x: number, y: number) => {
    const xx = (x + w) % w;
    const yy = (y + h) % h;
    return data[(yy * w + xx) * 4] / 255;
  };
  const out = makeCanvas(w, h);
  const octx = out.getContext("2d")!;
  const img = octx.createImageData(w, h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const dx = (sample(x + 1, y) - sample(x - 1, y)) * strength;
      const dy = (sample(x, y + 1) - sample(x, y - 1)) * strength;
      const i = (y * w + x) * 4;
      img.data[i] = Math.max(0, Math.min(255, (dx * 0.5 + 0.5) * 255));
      img.data[i + 1] = Math.max(0, Math.min(255, (-dy * 0.5 + 0.5) * 255));
      img.data[i + 2] = 255;
      img.data[i + 3] = 255;
    }
  }
  octx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(out);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 8;
  return tex;
}

function pbr(
  colorDraw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  heightDraw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  roughDraw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  w: number,
  h: number,
  repeatX: number,
  repeatY: number,
  normalStrength = 2.2,
) {
  const map = canvasTex(colorDraw, w, h, repeatX, repeatY, true);
  const height = makeCanvas(w, h);
  heightDraw(height.getContext("2d")!, w, h);
  const normalMap = normalFromHeight(height, repeatX, repeatY, normalStrength);
  const roughnessMap = canvasTex(roughDraw, w, h, repeatX, repeatY, false);
  map.userData.normalMap = normalMap;
  map.userData.roughnessMap = roughnessMap;
  return map;
}

function makeTextures() {
  const wall = pbr(
    (ctx, w, h) => {
      ctx.fillStyle = "#cfc6b6";
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 2200; i += 1) {
        const n = 150 + Math.random() * 70;
        ctx.fillStyle = `rgba(${n},${n - 10},${n - 22},${0.05 + Math.random() * 0.1})`;
        ctx.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 4, 1 + Math.random() * 3);
      }
      for (let i = 0; i < 70; i += 1) {
        ctx.fillStyle = `rgba(90,78,64,${0.18 + Math.random() * 0.25})`;
        ctx.beginPath();
        ctx.ellipse(Math.random() * w, Math.random() * h, 6 + Math.random() * 22, 3 + Math.random() * 8, Math.random(), 0, Math.PI * 2);
        ctx.fill();
      }
    },
    (ctx, w, h) => {
      ctx.fillStyle = "#808080";
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 180; i += 1) {
        ctx.fillStyle = Math.random() > 0.5 ? "#b4b4b4" : "#5a5a5a";
        ctx.beginPath();
        ctx.ellipse(Math.random() * w, Math.random() * h, 4 + Math.random() * 16, 2 + Math.random() * 6, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    },
    (ctx, w, h) => {
      ctx.fillStyle = "#c8c8c8";
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 80; i += 1) {
        ctx.fillStyle = "#6a6a6a";
        ctx.beginPath();
        ctx.ellipse(Math.random() * w, Math.random() * h, 8 + Math.random() * 20, 4 + Math.random() * 8, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    },
    512,
    512,
    3,
    2,
    1.6,
  );

  const floor = pbr(
    (ctx, w, h) => {
      ctx.fillStyle = "#4a4036";
      ctx.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 48) {
        for (let x = 0; x < w; x += 14) {
          const shade = 62 + ((x * 3 + y) % 11) * 3;
          ctx.fillStyle = `rgb(${shade + 18},${shade},${shade - 16})`;
          ctx.fillRect(x, y, 13, 46);
          ctx.strokeStyle = "rgba(20,14,8,0.55)";
          ctx.strokeRect(x + 0.5, y + 0.5, 12, 45);
          if ((x + y) % 5 === 0) {
            ctx.fillStyle = "rgba(20,16,12,0.25)";
            ctx.fillRect(x + 2, y + 8, 8, 2);
          }
        }
      }
    },
    (ctx, w, h) => {
      ctx.fillStyle = "#777";
      ctx.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 48) {
        ctx.fillStyle = "#222";
        ctx.fillRect(0, y, w, 2);
        for (let x = 0; x < w; x += 14) {
          ctx.fillStyle = "#333";
          ctx.fillRect(x, y, 1, 48);
          ctx.fillStyle = "#9a9a9a";
          ctx.fillRect(x + 2, y + 4, 8, 36);
        }
      }
    },
    (ctx, w, h) => {
      ctx.fillStyle = "#a0a0a0";
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 40; i += 1) {
        ctx.fillStyle = "#4a4a4a";
        ctx.beginPath();
        ctx.ellipse(Math.random() * w, Math.random() * h, 10 + Math.random() * 30, 6 + Math.random() * 10, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    },
    512,
    512,
    7,
    5,
    3.2,
  );

  const wood = pbr(
    (ctx, w, h) => {
      const g = ctx.createLinearGradient(0, 0, w, 0);
      g.addColorStop(0, "#6b4226");
      g.addColorStop(0.5, "#8d5a32");
      g.addColorStop(1, "#5c381c");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      for (let x = 0; x < w; x += 1) {
        const n = Math.sin(x * 0.11) * 10 + Math.sin(x * 0.37) * 5;
        ctx.strokeStyle = `rgba(40,22,10,${0.05 + (x % 13) * 0.008})`;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x + n * 0.15, h);
        ctx.stroke();
      }
      ctx.strokeStyle = "rgba(30,16,8,0.45)";
      for (let y = 40; y < h; y += 52) ctx.beginPath(), ctx.moveTo(0, y), ctx.lineTo(w, y + 2), ctx.stroke();
    },
    (ctx, w, h) => {
      ctx.fillStyle = "#888";
      ctx.fillRect(0, 0, w, h);
      for (let x = 0; x < w; x += 2) {
        const v = 110 + Math.sin(x * 0.2) * 40;
        ctx.fillStyle = `rgb(${v},${v},${v})`;
        ctx.fillRect(x, 0, 1, h);
      }
      ctx.fillStyle = "#333";
      for (let y = 40; y < h; y += 52) ctx.fillRect(0, y, w, 3);
    },
    (ctx, w, h) => {
      ctx.fillStyle = "#b5b5b5";
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "#707070";
      for (let y = 40; y < h; y += 52) ctx.fillRect(0, y, w, 4);
    },
    256,
    256,
    1,
    1,
    2.4,
  );

  const metal = pbr(
    (ctx, w, h) => {
      const g = ctx.createLinearGradient(0, 0, w, 0);
      g.addColorStop(0, "#5c636c");
      g.addColorStop(0.35, "#aeb6c0");
      g.addColorStop(0.7, "#6d7580");
      g.addColorStop(1, "#3f4650");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 8) {
        ctx.fillStyle = y % 16 === 0 ? "rgba(255,255,255,0.07)" : "rgba(0,0,0,0.08)";
        ctx.fillRect(0, y, w, 4);
      }
      for (let i = 0; i < 30; i += 1) {
        ctx.strokeStyle = "rgba(90,50,30,0.35)";
        ctx.beginPath();
        const x = Math.random() * w;
        ctx.moveTo(x, Math.random() * h);
        ctx.lineTo(x + Math.random() * 40 - 20, Math.random() * h);
        ctx.stroke();
      }
    },
    (ctx, w, h) => {
      ctx.fillStyle = "#808080";
      ctx.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 8) {
        ctx.fillStyle = y % 16 === 0 ? "#d0d0d0" : "#606060";
        ctx.fillRect(0, y, w, 2);
      }
    },
    (ctx, w, h) => {
      ctx.fillStyle = "#8a8a8a";
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 50; i += 1) {
        ctx.fillStyle = Math.random() > 0.5 ? "#e8e8e8" : "#404040";
        ctx.fillRect(Math.random() * w, Math.random() * h, 8 + Math.random() * 30, 1);
      }
    },
    256,
    256,
    2,
    1,
    1.8,
  );

  const fabric = pbr(
    (ctx, w, h) => {
      ctx.fillStyle = "#3d4a34";
      ctx.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 3) {
        ctx.fillStyle = y % 6 === 0 ? "rgba(255,255,255,0.04)" : "rgba(0,0,0,0.05)";
        ctx.fillRect(0, y, w, 1);
      }
      ctx.fillStyle = "rgba(20,24,16,0.35)";
      ctx.beginPath();
      ctx.ellipse(w * 0.5, h * 0.55, w * 0.28, h * 0.12, 0, 0, Math.PI * 2);
      ctx.fill();
    },
    (ctx, w, h) => {
      ctx.fillStyle = "#777";
      ctx.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 4) {
        ctx.fillStyle = y % 8 === 0 ? "#b0b0b0" : "#666";
        ctx.fillRect(0, y, w, 1);
      }
      ctx.fillStyle = "#444";
      ctx.beginPath();
      ctx.ellipse(w * 0.5, h * 0.55, w * 0.28, h * 0.1, 0, 0, Math.PI * 2);
      ctx.fill();
    },
    (ctx, w, h) => {
      ctx.fillStyle = "#d2d2d2";
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "#9a9a9a";
      ctx.beginPath();
      ctx.ellipse(w * 0.5, h * 0.55, w * 0.22, h * 0.08, 0, 0, Math.PI * 2);
      ctx.fill();
    },
    256,
    256,
    1,
    1,
    1.5,
  );

  // Сиденье: центр затёрт (гладкий, светлее), края и царапины шершавые.
  const chair = pbr(
    (ctx, w, h) => {
      const g = ctx.createRadialGradient(w * 0.5, h * 0.48, 8, w * 0.5, h * 0.5, w * 0.48);
      g.addColorStop(0, "#8a8172");
      g.addColorStop(0.45, "#4e5646");
      g.addColorStop(1, "#2a3126");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = "rgba(20,16,12,0.55)";
      for (let i = 0; i < 18; i += 1) {
        ctx.beginPath();
        ctx.moveTo(Math.random() * w, Math.random() * h);
        ctx.lineTo(Math.random() * w, Math.random() * h);
        ctx.stroke();
      }
    },
    (ctx, w, h) => {
      const g = ctx.createRadialGradient(w * 0.5, h * 0.5, 4, w * 0.5, h * 0.5, w * 0.5);
      g.addColorStop(0, "#3a3a3a");
      g.addColorStop(1, "#c8c8c8");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = "#111";
      ctx.lineWidth = 2;
      for (let i = 0; i < 14; i += 1) {
        ctx.beginPath();
        ctx.moveTo(20 + Math.random() * (w - 40), 20 + Math.random() * (h - 40));
        ctx.lineTo(20 + Math.random() * (w - 40), 20 + Math.random() * (h - 40));
        ctx.stroke();
      }
    },
    (ctx, w, h) => {
      const g = ctx.createRadialGradient(w * 0.5, h * 0.48, 6, w * 0.5, h * 0.5, w * 0.5);
      g.addColorStop(0, "#2e2e2e");
      g.addColorStop(0.55, "#8e8e8e");
      g.addColorStop(1, "#f0f0f0");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1;
      for (let i = 0; i < 22; i += 1) {
        ctx.beginPath();
        ctx.moveTo(Math.random() * w, Math.random() * h);
        ctx.lineTo(Math.random() * w, Math.random() * h);
        ctx.stroke();
      }
    },
    256,
    256,
    1,
    1,
    3.4,
  );

  return { wall, floor, wood, metal, fabric, chair };
}

type TexBag = ReturnType<typeof makeTextures>;

function mat(
  color: number,
  opts?: {
    map?: THREE.Texture | null;
    metal?: number;
    rough?: number;
    opacity?: number;
    emissive?: number;
    emissiveIntensity?: number;
  },
) {
  const map = opts?.map || null;
  const normalMap = (map?.userData?.normalMap as THREE.Texture | undefined) || null;
  const roughnessMap = (map?.userData?.roughnessMap as THREE.Texture | undefined) || null;
  return new THREE.MeshPhysicalMaterial({
    color,
    map,
    normalMap,
    roughnessMap,
    normalScale: new THREE.Vector2(normalMap ? 1 : 0, normalMap ? 1 : 0),
    metalness: opts?.metal ?? 0.12,
    roughness: opts?.rough ?? 0.78,
    transparent: (opts?.opacity ?? 1) < 1,
    opacity: opts?.opacity ?? 1,
    emissive: opts?.emissive ?? 0x000000,
    emissiveIntensity: opts?.emissiveIntensity ?? 0,
    envMapIntensity: 0.9,
  });
}

function mesh(
  geo: THREE.BufferGeometry,
  material: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
  opts?: { rotX?: number; rotY?: number; rotZ?: number; noShadow?: boolean },
) {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  if (opts?.rotX) m.rotation.x = opts.rotX;
  if (opts?.rotY) m.rotation.y = opts.rotY;
  if (opts?.rotZ) m.rotation.z = opts.rotZ;
  if (!opts?.noShadow) {
    m.castShadow = true;
    m.receiveShadow = true;
  }
  const line = new THREE.LineSegments(
    new THREE.EdgesGeometry(geo, 35),
    new THREE.LineBasicMaterial({ color: 0xf5e8ff, transparent: true, opacity: 0.85 }),
  );
  line.visible = false;
  line.userData.outline = true;
  m.add(line);
  return m;
}

function tagKey(root: THREE.Object3D, key: string) {
  root.userData.key = key;
  root.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (m.isMesh) m.userData.key = key;
  });
}

function emptyBay(g: THREE.Group, tex: TexBag) {
  // floor tape rectangle
  const tape = mat(0xfbbf24, { rough: 0.55, emissive: 0xb45309, emissiveIntensity: 0.15 });
  g.add(mesh(new THREE.BoxGeometry(BAY_W - 0.5, 0.02, 0.06), tape, 0, 0.02, -ROOM_D / 2 + 0.4));
  g.add(mesh(new THREE.BoxGeometry(BAY_W - 0.5, 0.02, 0.06), tape, 0, 0.02, ROOM_D / 2 - 0.9));
  g.add(mesh(new THREE.BoxGeometry(0.06, 0.02, ROOM_D - 1.2), tape, -(BAY_W / 2 - 0.35), 0.02, -0.25));
  g.add(mesh(new THREE.BoxGeometry(0.06, 0.02, ROOM_D - 1.2), tape, BAY_W / 2 - 0.35, 0.02, -0.25));
  // wall outlet
  g.add(mesh(new THREE.BoxGeometry(0.18, 0.28, 0.04), mat(0xe5e5e5, { rough: 0.5 }), 0, 0.9, -ROOM_D / 2 + 0.06));
  g.add(
    mesh(
      new THREE.BoxGeometry(1.2, 0.35, 0.02),
      mat(0x44403c, { rough: 0.9 }),
      0,
      2.4,
      -ROOM_D / 2 + 0.05,
    ),
  );
  void tex;
}

function bunk(g: THREE.Group, tex: TexBag, x: number, z: number, double = true) {
  const frame = mat(0x57534e, { map: tex.metal, metal: 0.45, rough: 0.5 });
  const levels = double ? [0.35, 1.35] : [0.35];
  for (const y of levels) {
    g.add(mesh(new THREE.BoxGeometry(2.0, 0.08, 0.9), frame, x, y, z));
    g.add(mesh(new THREE.BoxGeometry(1.95, 0.12, 0.85), mat(0xffffff, { map: tex.fabric, rough: 0.92 }), x, y + 0.1, z));
    g.add(mesh(new THREE.BoxGeometry(1.6, 0.08, 0.7), mat(0xffffff, { map: tex.fabric, rough: 0.88 }), x + 0.1, y + 0.18, z));
    g.add(mesh(new THREE.BoxGeometry(0.35, 0.14, 0.5), mat(0xe7e5e4, { rough: 0.95 }), x - 0.7, y + 0.2, z));
  }
  for (const sx of [-0.95, 0.95]) {
    for (const sz of [-0.4, 0.4]) {
      g.add(mesh(new THREE.CylinderGeometry(0.04, 0.04, double ? 1.7 : 0.7, 8), frame, x + sx, double ? 0.85 : 0.35, z + sz));
    }
  }
  if (double) g.add(mesh(new THREE.BoxGeometry(0.06, 0.9, 0.06), frame, x + 0.95, 0.9, z));
}

function locker(g: THREE.Group, tex: TexBag, x: number, z: number, h = 2.0) {
  g.add(mesh(new THREE.BoxGeometry(0.55, h, 0.5), mat(0x4b5563, { map: tex.metal, metal: 0.55, rough: 0.4 }), x, h / 2, z));
  g.add(mesh(new THREE.BoxGeometry(0.04, 0.12, 0.04), mat(0xd4d4d8, { metal: 0.8 }), x + 0.22, h * 0.55, z + 0.26));
  g.add(mesh(new THREE.BoxGeometry(0.5, 0.04, 0.02), mat(0x1f2937), x, h * 0.5, z + 0.26));
}

function desk(g: THREE.Group, tex: TexBag, x: number, z: number, w = 1.6) {
  g.add(mesh(new THREE.BoxGeometry(w, 0.08, 0.7), mat(0x7c5a3a, { map: tex.wood, rough: 0.7 }), x, 0.75, z));
  for (const sx of [-w / 2 + 0.08, w / 2 - 0.08]) {
    for (const sz of [-0.28, 0.28]) {
      g.add(mesh(new THREE.BoxGeometry(0.08, 0.75, 0.08), mat(0x57534e, { map: tex.wood }), x + sx, 0.375, z + sz));
    }
  }
}

function chair(g: THREE.Group, tex: TexBag, x: number, z: number) {
  const paint = mat(0xffffff, { map: tex.chair, metal: 0.08, rough: 1 });
  const steel = mat(0xffffff, { map: tex.metal, metal: 0.72, rough: 0.38 });
  g.add(mesh(new RoundedBoxGeometry(0.46, 0.07, 0.46, 2, 0.015), paint, x, 0.46, z));
  g.add(mesh(new RoundedBoxGeometry(0.44, 0.5, 0.06, 2, 0.012), paint, x, 0.72, z - 0.2));
  for (const [sx, sz] of [
    [-0.16, -0.16],
    [0.16, -0.16],
    [-0.16, 0.16],
    [0.16, 0.16],
  ] as const) {
    g.add(mesh(new THREE.CylinderGeometry(0.028, 0.032, 0.46, 10), steel, x + sx, 0.22, z + sz));
  }
}

function crate(g: THREE.Group, tex: TexBag, x: number, y: number, z: number, s = 0.55) {
  g.add(mesh(new THREE.BoxGeometry(s, s, s), mat(0x92400e, { map: tex.wood, rough: 0.85 }), x, y + s / 2, z));
}

function monitor(g: THREE.Group, x: number, y: number, z: number, on = true) {
  g.add(mesh(new THREE.BoxGeometry(0.55, 0.4, 0.06), mat(0x111827, { metal: 0.4 }), x, y, z));
  g.add(
    mesh(
      new THREE.BoxGeometry(0.48, 0.32, 0.02),
      mat(on ? 0x38bdf8 : 0x0f172a, {
        metal: 0.1,
        rough: 0.2,
        emissive: on ? 0x0284c7 : 0x000000,
        emissiveIntensity: on ? 0.55 : 0,
      }),
      x,
      y,
      z + 0.04,
    ),
  );
  g.add(mesh(new THREE.BoxGeometry(0.2, 0.18, 0.12), mat(0x1f2937), x, y - 0.28, z));
}

function radioStack(g: THREE.Group, tex: TexBag, x: number, z: number) {
  g.add(mesh(new THREE.BoxGeometry(0.7, 0.35, 0.45), mat(0x365314, { map: tex.metal, metal: 0.4 }), x, 0.95, z));
  g.add(mesh(new THREE.BoxGeometry(0.15, 0.5, 0.15), mat(0x111827, { metal: 0.5 }), x + 0.2, 1.35, z));
  g.add(
    mesh(
      new THREE.BoxGeometry(0.08, 0.08, 0.08),
      mat(0x22c55e, { emissive: 0x16a34a, emissiveIntensity: 0.8 }),
      x - 0.22,
      1.05,
      z + 0.2,
    ),
  );
}

function weaponRack(g: THREE.Group, tex: TexBag, x: number, z: number, count: number) {
  g.add(mesh(new THREE.BoxGeometry(1.8, 2.1, 0.35), mat(0x1c1917, { map: tex.metal, metal: 0.35 }), x, 1.05, z));
  g.add(mesh(new THREE.BoxGeometry(1.7, 1.9, 0.02), mat(0x64748b, { metal: 0.7, opacity: 0.35, rough: 0.2 }), x, 1.05, z + 0.2));
  for (let i = 0; i < count; i += 1) {
    const px = x - 0.6 + i * 0.4;
    g.add(mesh(new THREE.BoxGeometry(0.08, 0.9, 0.08), mat(0x292524, { metal: 0.5 }), px, 1.0, z + 0.05));
    g.add(mesh(new THREE.BoxGeometry(0.12, 0.25, 0.18), mat(0x44403c, { metal: 0.4 }), px, 0.55, z + 0.05));
  }
}

function safe(g: THREE.Group, tex: TexBag, x: number, z: number, big = false) {
  const w = big ? 1.1 : 0.75;
  const h = big ? 1.4 : 0.95;
  g.add(mesh(new THREE.BoxGeometry(w, h, 0.7), mat(0x1f2937, { map: tex.metal, metal: 0.65, rough: 0.35 }), x, h / 2, z));
  g.add(
    mesh(
      new THREE.CylinderGeometry(0.12, 0.12, 0.08, 16),
      mat(0xd4d4d8, { metal: 0.85 }),
      x + w * 0.15,
      h * 0.55,
      z + 0.36,
      { rotX: Math.PI / 2 },
    ),
  );
  g.add(mesh(new THREE.BoxGeometry(0.25, 0.08, 0.04), mat(0xfbbf24, { metal: 0.7, emissive: 0xb45309, emissiveIntensity: 0.2 }), x - w * 0.2, h * 0.55, z + 0.36));
}

function mapBoard(g: THREE.Group, x: number, y: number, z: number) {
  g.add(mesh(new THREE.BoxGeometry(1.8, 1.2, 0.05), mat(0x44403c, { rough: 0.8 }), x, y, z));
  g.add(mesh(new THREE.BoxGeometry(1.65, 1.05, 0.02), mat(0x365314, { rough: 0.95 }), x, y, z + 0.03));
  for (let i = 0; i < 6; i += 1) {
    g.add(
      mesh(
        new THREE.SphereGeometry(0.04, 8, 8),
        mat(0xef4444, { emissive: 0xb91c1c, emissiveIntensity: 0.4 }),
        x - 0.6 + (i % 3) * 0.5,
        y - 0.3 + Math.floor(i / 3) * 0.45,
        z + 0.06,
      ),
    );
  }
}

function buildBay(key: FactionBaseModuleKey, level: number, maxLevel: number, tex: TexBag) {
  const g = new THREE.Group();
  const idx = BAY[key];
  g.position.set(bayCenterX(idx), FLOOR_Y, 0);
  const t = tierOf(level, maxLevel);

  if (t === 0) {
    emptyBay(g, tex);
    tagKey(g, key);
    return g;
  }

  if (key === "farm") {
    bunk(g, tex, -0.7, -0.6, true);
    if (t >= 2) bunk(g, tex, 0.85, -0.6, true);
    if (t >= 3) bunk(g, tex, 0.1, 1.1, false);
    locker(g, tex, -1.35, -2.1, 1.9);
    if (t >= 2) locker(g, tex, -0.7, -2.1, 1.9);
    if (t >= 3) locker(g, tex, 1.35, -2.1, 2.1);
  } else if (key === "wire") {
    desk(g, tex, 0, -1.4, 2.2);
    chair(g, tex, 0, -0.7);
    monitor(g, -0.55, 1.05, -1.4);
    if (t >= 2) monitor(g, 0.35, 1.05, -1.4);
    if (t >= 3) monitor(g, -0.55, 1.55, -1.45, true);
    radioStack(g, tex, 1.1, -1.5);
    if (t >= 2) radioStack(g, tex, -1.2, -1.5);
    g.add(mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.4, 8), mat(0xd1d5db, { metal: 0.8 }), 1.4, 2.0, -2.2));
    if (t >= 3) {
      g.add(mesh(new THREE.BoxGeometry(1.2, 0.8, 0.4), mat(0x0f172a, { map: tex.metal, metal: 0.4 }), 0, 1.8, -2.3));
    }
  } else if (key === "stash") {
    weaponRack(g, tex, 0, -2.2, t === 1 ? 3 : t === 2 ? 4 : 5);
    crate(g, tex, -1.2, 0, 0.2);
    crate(g, tex, -1.2, 0.55, 0.2);
    if (t >= 2) {
      crate(g, tex, 1.1, 0, 0.4, 0.65);
      crate(g, tex, 1.1, 0.65, 0.4, 0.5);
    }
    if (t >= 3) {
      weaponRack(g, tex, 0, 1.3, 4);
      locker(g, tex, -1.4, 1.5, 2.2);
    }
  } else if (key === "vault") {
    safe(g, tex, 0, -1.8, t >= 2);
    if (t >= 2) safe(g, tex, -1.1, -1.6, false);
    if (t >= 3) safe(g, tex, 1.1, -1.6, false);
    desk(g, tex, 0.2, 0.6, 1.4);
    chair(g, tex, 0.2, 1.25);
    g.add(
      mesh(
        new THREE.BoxGeometry(BAY_W - 0.4, 2.4, 0.08),
        mat(0x64748b, { metal: 0.7, opacity: 0.25, rough: 0.25 }),
        0,
        1.2,
        1.8,
      ),
    );
    g.add(mesh(new THREE.BoxGeometry(0.15, 2.4, 0.15), mat(0x374151, { metal: 0.5 }), -BAY_W / 2 + 0.35, 1.2, 1.8));
    g.add(mesh(new THREE.BoxGeometry(0.15, 2.4, 0.15), mat(0x374151, { metal: 0.5 }), BAY_W / 2 - 0.35, 1.2, 1.8));
    if (t >= 3) {
      g.add(
        mesh(
          new THREE.BoxGeometry(0.25, 0.18, 0.2),
          mat(0x111827, { metal: 0.3, emissive: 0xef4444, emissiveIntensity: 0.35 }),
          0,
          2.6,
          -2.3,
        ),
      );
    }
  } else if (key === "hq") {
    desk(g, tex, 0, -0.2, 2.4);
    chair(g, tex, -0.6, 0.55);
    chair(g, tex, 0.6, 0.55);
    mapBoard(g, 0, 2.0, -ROOM_D / 2 + 0.08);
    if (t >= 2) {
      monitor(g, 0.7, 1.05, -0.2);
      g.add(mesh(new THREE.BoxGeometry(0.35, 0.45, 0.35), mat(0xf5f5f4, { rough: 0.6 }), -1.2, 0.95, -0.3));
    }
    if (t >= 3) {
      desk(g, tex, -1.0, 1.4, 1.2);
      chair(g, tex, -1.0, 2.0);
      mapBoard(g, 1.2, 2.0, -ROOM_D / 2 + 0.08);
    }
    g.add(mesh(new THREE.CylinderGeometry(0.12, 0.15, 0.35, 12), mat(0x1c1917, { metal: 0.3 }), 1.3, 0.95, -0.35));
  } else if (key === "buy") {
    desk(g, tex, 0, 0.8, 2.0);
    chair(g, tex, 0, 1.45);
    for (let i = 0; i < (t === 1 ? 3 : t === 2 ? 5 : 7); i += 1) {
      crate(g, tex, -1.2 + (i % 3) * 0.7, Math.floor(i / 3) * 0.55, -1.6, 0.5);
    }
    g.add(mesh(new THREE.BoxGeometry(1.8, 0.08, 0.9), mat(0x78716c, { map: tex.metal, metal: 0.4 }), 0, 0.55, -0.5));
    if (t >= 2) {
      g.add(mesh(new THREE.BoxGeometry(0.9, 1.6, 0.08), mat(0xfbbf24, { emissive: 0xb45309, emissiveIntensity: 0.25 }), -1.4, 1.2, 1.6));
    }
    if (t >= 3) {
      locker(g, tex, 1.35, -2.0, 2.0);
      monitor(g, 0.5, 1.05, 0.8);
    }
  } else {
    // sell / отгрузка
    for (let i = 0; i < (t === 1 ? 4 : t === 2 ? 6 : 9); i += 1) {
      crate(g, tex, -1.1 + (i % 3) * 0.75, Math.floor(i / 3) * 0.55, -1.5 + Math.floor(i / 3) * 0.1, 0.55);
    }
    g.add(mesh(new THREE.BoxGeometry(2.2, 0.1, 1.0), mat(0xa8a29e, { map: tex.metal, metal: 0.45 }), 0, 0.55, 0.7));
    g.add(mesh(new THREE.BoxGeometry(0.15, 0.9, 0.15), mat(0x57534e, { metal: 0.4 }), -1.0, 0.45, 0.7));
    g.add(mesh(new THREE.BoxGeometry(0.15, 0.9, 0.15), mat(0x57534e, { metal: 0.4 }), 1.0, 0.45, 0.7));
    if (t >= 2) {
      desk(g, tex, 1.0, 1.5, 1.2);
      chair(g, tex, 1.0, 2.1);
    }
    if (t >= 3) {
      g.add(mesh(new THREE.BoxGeometry(2.4, 0.08, 0.6), mat(0x334155, { map: tex.metal, metal: 0.5 }), 0, 0.9, 1.6));
      for (let i = 0; i < 5; i += 1) {
        g.add(
          mesh(
            new THREE.CylinderGeometry(0.06, 0.06, 0.55, 8),
            mat(0x1f2937, { metal: 0.6 }),
            -0.9 + i * 0.45,
            0.9,
            1.6,
            { rotZ: Math.PI / 2 },
          ),
        );
      }
    }
  }

  tagKey(g, key);
  return g;
}

function setGroupLit(group: THREE.Object3D, lit: boolean) {
  group.traverse((obj) => {
    if (obj.userData.outline) obj.visible = lit;
    const meshObj = obj as THREE.Mesh;
    if (!meshObj.isMesh) return;
    const material = meshObj.material;
    if (!(material instanceof THREE.MeshStandardMaterial)) return;
    if (!material.userData.baseEmissive) {
      material.userData.baseEmissive = material.emissive.clone();
      material.userData.baseEmissiveIntensity = material.emissiveIntensity;
    }
    if (lit) {
      material.emissive.set(0x7c3aed);
      material.emissiveIntensity = Math.max(0.22, material.userData.baseEmissiveIntensity || 0);
    } else {
      material.emissive.copy(material.userData.baseEmissive);
      material.emissiveIntensity = material.userData.baseEmissiveIntensity || 0;
    }
  });
}

function disposeObject(obj: THREE.Object3D) {
  obj.traverse((child) => {
    const meshObj = child as THREE.Mesh;
    if (meshObj.geometry) meshObj.geometry.dispose();
    const material = meshObj.material;
    if (Array.isArray(material)) material.forEach((mm) => mm.dispose());
    else if (material) material.dispose();
  });
}

function buildShell(tex: TexBag) {
  const shell = new THREE.Group();
  const totalW = BAY_W * 7 + 0.4;
  const wallMat = mat(0xe7e5e4, { map: tex.wall, rough: 0.92, metal: 0 });
  const floorMat = mat(0xffffff, { map: tex.floor, rough: 0.88, metal: 0 });
  const ceilMat = mat(0xf5f5f4, { rough: 0.95 });

  // floor
  shell.add(mesh(new THREE.BoxGeometry(totalW, 0.12, ROOM_D + 1.2), floorMat, 0, -0.06, 0.2));
  // back wall
  shell.add(mesh(new THREE.BoxGeometry(totalW, ROOM_H, 0.2), wallMat, 0, ROOM_H / 2, -ROOM_D / 2));
  // left / right end walls
  shell.add(mesh(new THREE.BoxGeometry(0.2, ROOM_H, ROOM_D + 0.4), wallMat, -totalW / 2, ROOM_H / 2, 0));
  shell.add(mesh(new THREE.BoxGeometry(0.2, ROOM_H, ROOM_D + 0.4), wallMat, totalW / 2, ROOM_H / 2, 0));
  // ceiling (partial — cutaway)
  shell.add(mesh(new THREE.BoxGeometry(totalW, 0.12, ROOM_D * 0.7), ceilMat, 0, ROOM_H, -ROOM_D * 0.15));
  // ceiling beams
  for (let i = 0; i < 8; i += 1) {
    shell.add(
      mesh(
        new THREE.BoxGeometry(0.12, 0.2, ROOM_D * 0.7),
        mat(0x78716c, { map: tex.wood, rough: 0.8 }),
        -totalW / 2 + 1.5 + i * 3.2,
        ROOM_H - 0.15,
        -ROOM_D * 0.15,
      ),
    );
  }

  // partition stubs between bays
  for (let i = 0; i < 6; i += 1) {
    const x = bayCenterX(i) + BAY_W / 2;
    shell.add(mesh(new THREE.BoxGeometry(0.08, ROOM_H * 0.85, ROOM_D * 0.55), wallMat, x, ROOM_H * 0.42, -ROOM_D * 0.2));
  }

  // windows on back wall
  for (let i = 0; i < 7; i += 1) {
    const x = bayCenterX(i);
    shell.add(mesh(new THREE.BoxGeometry(1.2, 1.0, 0.08), mat(0x1e293b, { metal: 0.3 }), x, 2.15, -ROOM_D / 2 + 0.12));
    shell.add(
      mesh(
        new THREE.BoxGeometry(1.05, 0.85, 0.04),
        mat(0x7dd3fc, {
          metal: 0.05,
          rough: 0.15,
          opacity: 0.45,
          emissive: 0xfef3c7,
          emissiveIntensity: 0.35,
        }),
        x,
        2.15,
        -ROOM_D / 2 + 0.16,
      ),
    );
  }

  // fluorescent lights
  for (let i = 0; i < 7; i += 1) {
    const x = bayCenterX(i);
    shell.add(
      mesh(
        new THREE.BoxGeometry(1.4, 0.08, 0.25),
        mat(0xf8fafc, { emissive: 0xfef9c3, emissiveIntensity: 0.9, rough: 0.3 }),
        x,
        ROOM_H - 0.25,
        -0.4,
      ),
    );
    const rect = new THREE.RectAreaLight(0xfff4dc, 6, 1.25, 0.18);
    rect.position.set(x, ROOM_H - 0.38, -0.4);
    rect.lookAt(x, 0.4, 0);
    shell.add(rect);
  }

  // baseboards
  shell.add(mesh(new THREE.BoxGeometry(totalW, 0.12, 0.06), mat(0x44403c), 0, 0.06, -ROOM_D / 2 + 0.12));

  // exterior hint behind windows (night)
  shell.add(
    mesh(
      new THREE.PlaneGeometry(totalW + 8, ROOM_H + 4),
      mat(0x0f172a, { rough: 1 }),
      0,
      ROOM_H / 2,
      -ROOM_D / 2 - 1.5,
      { noShadow: true },
    ),
  );

  return shell;
}

export function FactionBaseScene({
  modules,
  hoverKey,
  activeKey,
  onHover,
  onPick,
}: Props) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const modulesRef = useRef(modules);
  const hoverRef = useRef(hoverKey);
  const activeRef = useRef(activeKey);
  const onHoverRef = useRef(onHover);
  const onPickRef = useRef(onPick);
  const runtimeRef = useRef<Runtime | null>(null);
  modulesRef.current = modules;
  hoverRef.current = hoverKey;
  activeRef.current = activeKey;
  onHoverRef.current = onHover;
  onPickRef.current = onPick;

  const signature = modules.map((m) => `${m.key}:${m.level}`).join("|");

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let alive = true;
    let raf = 0;

    RectAreaLightUniformsLib.init();
    const tex = makeTextures();
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setClearColor(0x0a0c10, 1);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    host.appendChild(renderer.domElement);
    renderer.domElement.className = "fb-canvas";
    renderer.domElement.style.touchAction = "none";

    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0x0a0c10, 18, 42);

    const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 80);
    camera.position.set(0, 3.2, 11.5);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.target.set(0, 1.4, -0.5);
    controls.minDistance = 7;
    controls.maxDistance = 20;
    controls.minPolarAngle = 0.7;
    controls.maxPolarAngle = 1.45;
    controls.minAzimuthAngle = -0.85;
    controls.maxAzimuthAngle = 0.85;
    controls.enablePan = true;
    controls.mouseButtons = {
      LEFT: THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.PAN,
    };

    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    scene.add(new THREE.HemisphereLight(0xf5efe6, 0x2a2118, 0.38));
    const sun = new THREE.DirectionalLight(0xffe4c4, 0.72);
    sun.position.set(4, 10, 8);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 40;
    sun.shadow.camera.left = -16;
    sun.shadow.camera.right = 16;
    sun.shadow.camera.top = 10;
    sun.shadow.camera.bottom = -6;
    scene.add(sun);
    // window light from back
    const windowLight = new THREE.DirectionalLight(0xfde68a, 0.55);
    windowLight.position.set(0, 3, -10);
    scene.add(windowLight);

    scene.add(buildShell(tex));

    const buildings = new THREE.Group();
    scene.add(buildings);

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let dragDist = 0;
    let downX = 0;
    let downY = 0;
    let pressing = false;

    function rebuild() {
      while (buildings.children.length) {
        const child = buildings.children[0]!;
        buildings.remove(child);
        disposeObject(child);
      }
      for (const row of modulesRef.current) {
        buildings.add(buildBay(row.key, row.level, row.maxLevel, tex));
      }
    }

    function paintLit() {
      const lit = hoverRef.current || activeRef.current;
      for (const child of buildings.children) {
        setGroupLit(child, child.userData.key === lit);
      }
    }

    runtimeRef.current = { buildings, rebuild, paintLit };
    rebuild();

    const composer = new EffectComposer(renderer);
    const renderPass = new RenderPass(scene, camera);
    composer.addPass(renderPass);
    const ssao = new SSAOPass(scene, camera, 512, 512);
    ssao.kernelRadius = 10;
    ssao.minDistance = 0.001;
    ssao.maxDistance = 0.16;
    composer.addPass(ssao);
    const bloom = new UnrealBloomPass(new THREE.Vector2(512, 512), 0.08, 0.35, 0.88);
    composer.addPass(bloom);

    function resize() {
      const w = host.clientWidth || 1;
      const h = host.clientHeight || 1;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      composer.setSize(w, h);
      ssao.setSize(w, h);
    }

    function hitKey(clientX: number, clientY: number): string | null {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(buildings.children, true);
      for (const hit of hits) {
        let node: THREE.Object3D | null = hit.object;
        while (node) {
          if (typeof node.userData.key === "string") return node.userData.key;
          node = node.parent;
        }
      }
      return null;
    }

    function onMove(ev: PointerEvent) {
      if (pressing) {
        dragDist += Math.abs(ev.clientX - downX) + Math.abs(ev.clientY - downY);
        downX = ev.clientX;
        downY = ev.clientY;
      }
      if (dragDist > 6) {
        onHoverRef.current(null, ev.clientX, ev.clientY);
        return;
      }
      onHoverRef.current(hitKey(ev.clientX, ev.clientY), ev.clientX, ev.clientY);
    }
    function onDown(ev: PointerEvent) {
      if (ev.button !== 0) return;
      pressing = true;
      dragDist = 0;
      downX = ev.clientX;
      downY = ev.clientY;
    }
    function onUp(ev: PointerEvent) {
      if (ev.button !== 0) return;
      const wasClick = dragDist < 6;
      pressing = false;
      dragDist = 0;
      if (!wasClick) return;
      const key = hitKey(ev.clientX, ev.clientY);
      if (key) onPickRef.current(key);
    }
    function onLeave() {
      pressing = false;
      onHoverRef.current(null, 0, 0);
    }

    renderer.domElement.addEventListener("pointermove", onMove);
    renderer.domElement.addEventListener("pointerdown", onDown);
    renderer.domElement.addEventListener("pointerup", onUp);
    renderer.domElement.addEventListener("pointerleave", onLeave);
    const ro = new ResizeObserver(resize);
    ro.observe(host);
    resize();

    const tick = () => {
      if (!alive) return;
      controls.update();
      paintLit();
      composer.render();
      raf = requestAnimationFrame(tick);
    };
    tick();

    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      renderer.domElement.removeEventListener("pointermove", onMove);
      renderer.domElement.removeEventListener("pointerdown", onDown);
      renderer.domElement.removeEventListener("pointerup", onUp);
      renderer.domElement.removeEventListener("pointerleave", onLeave);
      runtimeRef.current = null;
      composer.dispose();
      renderer.dispose();
      if (renderer.domElement.parentElement === host) host.removeChild(renderer.domElement);
      for (const t of Object.values(tex)) {
        const normalMap = t.userData.normalMap as THREE.Texture | undefined;
        const roughnessMap = t.userData.roughnessMap as THREE.Texture | undefined;
        normalMap?.dispose();
        roughnessMap?.dispose();
        t.dispose();
      }
    };
  }, []);

  useEffect(() => {
    runtimeRef.current?.rebuild();
  }, [signature]);

  useEffect(() => {
    runtimeRef.current?.paintLit();
  }, [hoverKey, activeKey]);

  return <div className="fb-scene-host" ref={hostRef} />;
}
