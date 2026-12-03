"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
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

const SPOT: Record<FactionBaseModuleKey, [number, number]> = {
  farm: [-8.4, -3.4],
  wire: [-1.2, -7.6],
  stash: [7.6, -3.8],
  vault: [0.2, 0.1],
  hq: [-7.8, 5.8],
  buy: [8.0, 4.4],
  sell: [0.8, 7.8],
};

type TexBag = {
  mud: THREE.Texture;
  sandbag: THREE.Texture;
  metal: THREE.Texture;
  concrete: THREE.Texture;
};

type Runtime = {
  buildings: THREE.Group;
  tex: TexBag;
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

function loadTex(url: string, repeatX: number, repeatY: number): Promise<THREE.Texture> {
  return new Promise((resolve, reject) => {
    new THREE.TextureLoader().load(
      url,
      (tex) => {
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.repeat.set(repeatX, repeatY);
        tex.anisotropy = 8;
        resolve(tex);
      },
      undefined,
      reject,
    );
  });
}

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
  return new THREE.MeshStandardMaterial({
    color,
    map: opts?.map || null,
    metalness: opts?.metal ?? 0.2,
    roughness: opts?.rough ?? 0.78,
    transparent: (opts?.opacity ?? 1) < 1,
    opacity: opts?.opacity ?? 1,
    emissive: opts?.emissive ?? 0x000000,
    emissiveIntensity: opts?.emissiveIntensity ?? 0,
  });
}

function mesh(
  geo: THREE.BufferGeometry,
  material: THREE.Material,
  x: number,
  y: number,
  z: number,
) {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  const line = new THREE.LineSegments(
    new THREE.EdgesGeometry(geo, 22),
    new THREE.LineBasicMaterial({ color: 0xf5f3ff, transparent: true, opacity: 0.95 }),
  );
  line.visible = false;
  line.userData.outline = true;
  m.add(line);
  return m;
}

function emptyPad(g: THREE.Group, tex: TexBag) {
  g.add(
    mesh(
      new THREE.BoxGeometry(4.4, 0.12, 3.5),
      mat(0x9ca3af, { map: tex.concrete, rough: 0.95, metal: 0.05 }),
      0,
      0.06,
      0,
    ),
  );
  g.add(
    mesh(
      new THREE.BoxGeometry(4.0, 0.03, 0.08),
      mat(0xfbbf24, { rough: 0.6, metal: 0.1, emissive: 0xb45309, emissiveIntensity: 0.15 }),
      0,
      0.14,
      -1.55,
    ),
  );
  g.add(
    mesh(
      new THREE.BoxGeometry(4.0, 0.03, 0.08),
      mat(0xfbbf24, { rough: 0.6, metal: 0.1, emissive: 0xb45309, emissiveIntensity: 0.15 }),
      0,
      0.14,
      1.55,
    ),
  );
}

function sandbagWall(g: THREE.Group, tex: TexBag, x: number, z: number, len: number, rotY: number) {
  const bag = mat(0xa3a27a, { map: tex.sandbag, rough: 0.95, metal: 0 });
  const cols = Math.max(2, Math.round(len / 0.85));
  for (let r = 0; r < 3; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      g.add(
        mesh(
          new THREE.BoxGeometry(0.8, 0.38, 0.45),
          bag,
          (c - (cols - 1) / 2) * 0.82 + (r % 2) * 0.2,
          0.22 + r * 0.36,
          0,
        ),
      );
    }
  }
  g.position.set(x, 0, z);
  g.rotation.y = rotY;
}

function floodlight(g: THREE.Group, x: number, z: number) {
  g.add(mesh(new THREE.CylinderGeometry(0.08, 0.1, 4.2, 8), mat(0x64748b, { metal: 0.7, rough: 0.4 }), x, 2.1, z));
  g.add(mesh(new THREE.BoxGeometry(0.55, 0.28, 0.4), mat(0x111827, { metal: 0.5, rough: 0.35 }), x, 4.15, z));
  g.add(
    mesh(
      new THREE.BoxGeometry(0.42, 0.08, 0.28),
      mat(0xfef3c7, { metal: 0.1, rough: 0.2, emissive: 0xfde68a, emissiveIntensity: 1.4 }),
      x,
      4.0,
      z + 0.05,
    ),
  );
  const light = new THREE.SpotLight(0xfff1c7, 18, 28, 0.55, 0.45, 1.2);
  light.position.set(x, 4.0, z);
  light.target.position.set(x * 0.2, 0, z * 0.2);
  light.castShadow = true;
  g.add(light, light.target);
}

function watchtower(g: THREE.Group, tex: TexBag, x: number, z: number) {
  const metal = mat(0x6b7280, { map: tex.metal, metal: 0.55, rough: 0.55 });
  for (const [ox, oz] of [
    [-0.9, -0.9],
    [0.9, -0.9],
    [-0.9, 0.9],
    [0.9, 0.9],
  ] as const) {
    g.add(mesh(new THREE.BoxGeometry(0.25, 5.2, 0.25), metal, x + ox, 2.6, z + oz));
  }
  g.add(mesh(new THREE.BoxGeometry(2.4, 0.18, 2.4), metal, x, 5.2, z));
  g.add(mesh(new THREE.BoxGeometry(2.2, 1.2, 2.2), mat(0x44403c, { map: tex.metal, metal: 0.3 }), x, 5.9, z));
  g.add(mesh(new THREE.BoxGeometry(2.4, 0.12, 2.4), metal, x, 6.55, z));
}

function ambientProps(root: THREE.Group, tex: TexBag) {
  const wallN = new THREE.Group();
  sandbagWall(wallN, tex, 0, -15.2, 28, 0);
  root.add(wallN);
  const wallS = new THREE.Group();
  sandbagWall(wallS, tex, 0, 15.2, 28, Math.PI);
  root.add(wallS);
  const wallW = new THREE.Group();
  sandbagWall(wallW, tex, -18.5, 0, 24, Math.PI / 2);
  root.add(wallW);
  const wallE = new THREE.Group();
  sandbagWall(wallE, tex, 18.5, 0, 24, -Math.PI / 2);
  root.add(wallE);

  const hesko = mat(0x78716c, { map: tex.sandbag, rough: 0.98 });
  for (const [x, z] of [
    [-16, -12],
    [16, -12],
    [-16, 12],
    [16, 12],
    [-10, -14],
    [10, 14],
  ] as const) {
    root.add(mesh(new THREE.BoxGeometry(2.2, 1.6, 1.1), hesko, x, 0.8, z));
  }

  watchtower(root, tex, -16.5, -13.5);
  watchtower(root, tex, 16.5, 13.5);
  floodlight(root, -12, -8);
  floodlight(root, 12, 6);
  floodlight(root, -4, 12);

  const crate = mat(0x92400e, { rough: 0.85 });
  for (let i = 0; i < 8; i += 1) {
    root.add(
      mesh(
        new THREE.BoxGeometry(0.7, 0.55, 0.7),
        crate,
        -13 + (i % 4) * 0.85,
        0.28,
        9 + Math.floor(i / 4) * 0.9,
      ),
    );
  }
  const barrel = mat(0x365314, { metal: 0.45, rough: 0.45 });
  for (const [x, z] of [
    [12.5, -8],
    [13.3, -8.2],
    [12.8, -7.2],
  ] as const) {
    root.add(mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.85, 12), barrel, x, 0.45, z));
  }
  root.add(mesh(new THREE.BoxGeometry(5.2, 1.5, 2.3), mat(0x3f6212, { map: tex.metal, metal: 0.35 }), 13, 1.0, 10));
  root.add(mesh(new THREE.BoxGeometry(1.8, 1.1, 2.1), mat(0x365314, { map: tex.metal, metal: 0.4 }), 10.7, 1.8, 10));
  const net = mesh(new THREE.PlaneGeometry(8, 5), mat(0x4d7c0f, { rough: 1, metal: 0, opacity: 0.35 }), -8, 3.2, -10);
  net.rotation.x = -0.35;
  root.add(net);
}

function tent(g: THREE.Group, scale: number, canvas: number, metalMap: THREE.Texture) {
  g.add(mesh(new THREE.BoxGeometry(3.2 * scale, 1.2 * scale, 2.4 * scale), mat(canvas, { rough: 0.98, metal: 0 }), 0, 0.78 * scale, 0));
  const roofL = mesh(
    new THREE.BoxGeometry(1.8 * scale, 0.1, 2.55 * scale),
    mat(0x292524, { map: metalMap, metal: 0.25, rough: 0.7 }),
    -0.75 * scale,
    1.5 * scale,
    0,
  );
  roofL.rotation.z = 0.52;
  const roofR = mesh(
    new THREE.BoxGeometry(1.8 * scale, 0.1, 2.55 * scale),
    mat(0x292524, { map: metalMap, metal: 0.25, rough: 0.7 }),
    0.75 * scale,
    1.5 * scale,
    0,
  );
  roofR.rotation.z = -0.52;
  g.add(roofL, roofR);
  for (const sx of [-1.4, 1.4]) {
    g.add(
      mesh(
        new THREE.CylinderGeometry(0.05, 0.05, 1.7 * scale, 6),
        mat(0x94a3b8, { metal: 0.7 }),
        sx * scale,
        0.9 * scale,
        1.15 * scale,
      ),
    );
  }
}

function glassHouse(g: THREE.Group, x: number, z: number, s: number, metalMap: THREE.Texture) {
  g.add(
    mesh(
      new THREE.BoxGeometry(2.3 * s, 1.55 * s, 1.7 * s),
      mat(0x86efac, { metal: 0.05, rough: 0.12, opacity: 0.42, emissive: 0x166534, emissiveIntensity: 0.12 }),
      x,
      0.9 * s,
      z,
    ),
  );
  g.add(mesh(new THREE.BoxGeometry(2.4 * s, 0.1, 1.8 * s), mat(0x14532d, { map: metalMap, metal: 0.35 }), x, 1.7 * s, z));
  g.add(mesh(new THREE.BoxGeometry(2.2 * s, 0.25 * s, 1.5 * s), mat(0x365314), x, 0.2 * s, z));
}

function buildModule(key: FactionBaseModuleKey, level: number, maxLevel: number, tex: TexBag) {
  const g = new THREE.Group();
  const [x, z] = SPOT[key];
  g.position.set(x, 0, z);
  g.userData.key = key;
  const t = tierOf(level, maxLevel);

  // До покупки 1 уровня — только фундамент.
  if (t === 0) {
    emptyPad(g, tex);
    g.traverse((obj) => {
      const meshObj = obj as THREE.Mesh;
      if (meshObj.isMesh) meshObj.userData.key = key;
    });
    return g;
  }

  emptyPad(g, tex);

  if (key === "farm") {
    if (t === 1) tent(g, 1.05, 0x57534e, tex.metal);
    else if (t === 2) {
      glassHouse(g, 0, 0, 1.2, tex.metal);
      g.add(mesh(new THREE.BoxGeometry(0.9, 0.55, 0.7), mat(0x92400e), -1.7, 0.35, 1.2));
    } else {
      glassHouse(g, -1.2, 0, 1.05, tex.metal);
      glassHouse(g, 1.25, 0.15, 1.1, tex.metal);
      g.add(mesh(new THREE.CylinderGeometry(0.12, 0.12, 2.6, 8), mat(0xcbd5e1, { metal: 0.75 }), 0, 1.4, -1.5));
      g.add(mesh(new THREE.BoxGeometry(1.1, 0.7, 0.9), mat(0x78350f), 0, 0.4, 1.6));
    }
  } else if (key === "wire") {
    g.add(mesh(new THREE.BoxGeometry(2.1, 1.15, 1.7), mat(0x1e293b, { map: tex.metal, metal: 0.55 }), 0, 0.7, 0));
    const h = t === 1 ? 2.2 : t === 2 ? 3.2 : 4.4;
    g.add(mesh(new THREE.CylinderGeometry(0.09, 0.1, h, 10), mat(0xe2e8f0, { metal: 0.85 }), -0.55, 0.55 + h / 2, 0.1));
    g.add(mesh(new THREE.CylinderGeometry(0.08, 0.09, h * 0.75, 10), mat(0xcbd5e1, { metal: 0.8 }), 0.65, 0.55 + h * 0.38, -0.15));
    if (t >= 2) {
      const dish = mesh(
        new THREE.SphereGeometry(0.7, 20, 12, 0, Math.PI),
        mat(0xf1f5f9, { metal: 0.7, rough: 0.3 }),
        0.15,
        1.1 + h * 0.55,
        0.2,
      );
      dish.rotation.x = Math.PI / 2.3;
      g.add(dish);
    }
    if (t >= 3) g.add(mesh(new THREE.BoxGeometry(1.4, 1.0, 1.0), mat(0x0f172a, { map: tex.metal, metal: 0.4 }), 1.5, 0.65, 0.8));
  } else if (key === "stash") {
    const w = t === 1 ? 2.8 : t === 2 ? 3.7 : 4.8;
    const h = 1.35 + t * 0.28;
    g.add(mesh(new THREE.BoxGeometry(w, h, 2.35), mat(0x44403c, { map: tex.metal, metal: 0.4 }), 0, h / 2 + 0.12, 0));
    g.add(mesh(new THREE.BoxGeometry(w + 0.2, 0.12, 2.5), mat(0x292524, { map: tex.metal, metal: 0.5 }), 0, h + 0.18, 0));
    for (let i = 0; i < t + 2; i += 1) {
      g.add(mesh(new THREE.BoxGeometry(0.6, 0.5, 0.6), mat(0xb45309, { rough: 0.85 }), -1.1 + i * 0.65, 0.38, 1.55));
    }
  } else if (key === "vault") {
    const s = 1 + (t - 1) * 0.32;
    g.add(
      mesh(
        new THREE.BoxGeometry(2.4 * s, 1.55 * s, 2.15 * s),
        mat(0x27272a, { map: tex.metal, metal: 0.78, rough: 0.32 }),
        0,
        0.85 * s,
        0,
      ),
    );
    g.add(
      mesh(
        new THREE.BoxGeometry(0.85, 1.2 * s, 0.1),
        mat(0xfbbf24, { metal: 0.85, rough: 0.22, emissive: 0xb45309, emissiveIntensity: 0.2 }),
        0,
        0.8 * s,
        1.1 * s,
      ),
    );
    if (t >= 2) {
      g.add(mesh(new THREE.CylinderGeometry(0.95 * s, 1.0 * s, 0.4, 16), mat(0x3f3f46, { map: tex.metal, metal: 0.7 }), 0, 1.65 * s, 0));
    }
    if (t >= 3) g.add(mesh(new THREE.BoxGeometry(1.2, 0.9, 1.0), mat(0x18181b, { map: tex.metal, metal: 0.6 }), 1.8, 0.55, 0.5));
  } else if (key === "hq") {
    if (t === 1) tent(g, 1.2, 0x1c1917, tex.metal);
    else if (t === 2) {
      g.add(mesh(new THREE.BoxGeometry(3.6, 1.7, 2.5), mat(0x292524, { map: tex.metal, metal: 0.35 }), 0, 1.0, 0));
      g.add(mesh(new THREE.BoxGeometry(0.18, 2.6, 0.18), mat(0xd6d3d1, { metal: 0.65 }), 1.5, 1.9, -0.9));
      g.add(mesh(new THREE.BoxGeometry(1.2, 0.7, 0.9), mat(0x44403c), -1.7, 0.45, 1.3));
    } else {
      g.add(mesh(new THREE.BoxGeometry(4.4, 2.2, 2.9), mat(0x1c1917, { map: tex.metal, metal: 0.4 }), 0, 1.25, 0));
      g.add(
        mesh(
          new THREE.SphereGeometry(0.75, 18, 14),
          mat(0x93c5fd, { metal: 0.35, rough: 0.2, opacity: 0.8, emissive: 0x1d4ed8, emissiveIntensity: 0.25 }),
          0,
          2.7,
          0,
        ),
      );
      g.add(mesh(new THREE.BoxGeometry(0.2, 3.2, 0.2), mat(0xe2e8f0, { metal: 0.7 }), 1.8, 2.0, -1.0));
    }
  } else if (key === "buy") {
    const w = 2.2 + t * 0.75;
    g.add(mesh(new THREE.BoxGeometry(w, 1.25, 1.9), mat(0x1e3a8a, { map: tex.metal, metal: 0.35 }), 0, 0.75, 0));
    g.add(mesh(new THREE.BoxGeometry(w + 0.5, 0.12, 2.2), mat(0x0f172a, { map: tex.metal, metal: 0.5 }), 0, 1.4, 0));
    g.add(mesh(new THREE.BoxGeometry(0.9, 0.08, 0.35), mat(0xfbbf24, { emissive: 0xf59e0b, emissiveIntensity: 0.6 }), 0, 1.55, 0.2));
    if (t >= 2) g.add(mesh(new THREE.BoxGeometry(1.5, 0.8, 2.5), mat(0x334155, { map: tex.metal }), w * 0.15, 0.55, 1.6));
    if (t >= 3) g.add(mesh(new THREE.BoxGeometry(2.2, 1.4, 1.4), mat(0x1e293b, { map: tex.metal }), -2.1, 0.85, 0.4));
  } else {
    const w = 2.3 + t * 0.7;
    g.add(mesh(new THREE.BoxGeometry(w, 1.2, 1.8), mat(0x7f1d1d, { map: tex.metal, rough: 0.55 }), 0, 0.75, 0));
    g.add(mesh(new THREE.BoxGeometry(w + 0.9, 0.1, 2.4), mat(0xf5f5f4, { map: tex.metal, metal: 0.25 }), 0, 1.4, 0.15));
    for (let i = 0; i < t + 1; i += 1) {
      g.add(mesh(new THREE.BoxGeometry(0.55, 0.7, 0.45), mat(0xa16207), -0.9 + i * 0.6, 0.45, 1.35));
    }
    if (t >= 3) g.add(mesh(new THREE.BoxGeometry(2.4, 1.5, 1.6), mat(0x450a0a, { map: tex.metal }), 2.0, 0.9, 0.3));
  }

  g.traverse((obj) => {
    const meshObj = obj as THREE.Mesh;
    if (meshObj.isMesh) meshObj.userData.key = key;
  });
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
      material.emissiveIntensity = Math.max(0.35, material.userData.baseEmissiveIntensity || 0);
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
    let cleanup: (() => void) | null = null;

    void (async () => {
      const [mud, sandbag, metal, concrete] = await Promise.all([
        loadTex("/faction-base/tex/mud.jpg", 8, 6),
        loadTex("/faction-base/tex/sandbag.jpg", 4, 2),
        loadTex("/faction-base/tex/metal.jpg", 2, 2),
        loadTex("/faction-base/tex/concrete.jpg", 2, 2),
      ]);
      if (!alive) return;
      const tex: TexBag = { mud, sandbag, metal, concrete };

      const renderer = new THREE.WebGLRenderer({ antialias: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setClearColor(0x0b1020, 1);
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      host.appendChild(renderer.domElement);
      renderer.domElement.className = "fb-canvas";

      const scene = new THREE.Scene();
      scene.fog = new THREE.FogExp2(0x0b1020, 0.018);
      const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 140);
      camera.position.set(22, 17.5, 22);

      scene.add(new THREE.HemisphereLight(0xb0bec5, 0x2a2118, 0.55));
      const sun = new THREE.DirectionalLight(0xffe4c4, 1.35);
      sun.position.set(14, 26, 10);
      sun.castShadow = true;
      sun.shadow.mapSize.set(2048, 2048);
      sun.shadow.camera.near = 2;
      sun.shadow.camera.far = 70;
      sun.shadow.camera.left = -28;
      sun.shadow.camera.right = 28;
      sun.shadow.camera.top = 28;
      sun.shadow.camera.bottom = -28;
      scene.add(sun);
      const moon = new THREE.DirectionalLight(0x93c5fd, 0.25);
      moon.position.set(-18, 12, -10);
      scene.add(moon);

      const ground = new THREE.Mesh(
        new THREE.PlaneGeometry(52, 42),
        mat(0xffffff, { map: tex.mud, rough: 1, metal: 0 }),
      );
      ground.rotation.x = -Math.PI / 2;
      ground.receiveShadow = true;
      scene.add(ground);

      const yard = new THREE.Mesh(
        new THREE.PlaneGeometry(26, 20),
        mat(0xd1d5db, { map: tex.concrete, rough: 0.95, metal: 0.05 }),
      );
      yard.rotation.x = -Math.PI / 2;
      yard.position.y = 0.02;
      yard.receiveShadow = true;
      scene.add(yard);

      const ambient = new THREE.Group();
      ambientProps(ambient, tex);
      scene.add(ambient);

      const buildings = new THREE.Group();
      scene.add(buildings);

      const raycaster = new THREE.Raycaster();
      const pointer = new THREE.Vector2();
      const look = new THREE.Vector3(0, 0.5, 0);
      let px = 0;
      let py = 0;

      function rebuild() {
        while (buildings.children.length) {
          const child = buildings.children[0]!;
          buildings.remove(child);
          disposeObject(child);
        }
        for (const row of modulesRef.current) {
          buildings.add(buildModule(row.key, row.level, row.maxLevel, tex));
        }
      }

      function paintLit() {
        const lit = hoverRef.current || activeRef.current;
        for (const child of buildings.children) {
          setGroupLit(child, child.userData.key === lit);
        }
      }

      runtimeRef.current = { buildings, tex, rebuild, paintLit };
      rebuild();

      function resize() {
        const w = host.clientWidth || 1;
        const h = host.clientHeight || 1;
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h, false);
      }

      function pick(ev: PointerEvent): string | null {
        const rect = renderer.domElement.getBoundingClientRect();
        pointer.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
        pointer.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
        px = pointer.x;
        py = pointer.y;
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
        onHoverRef.current(pick(ev), ev.clientX, ev.clientY);
      }
      function onLeave() {
        px = 0;
        py = 0;
        onHoverRef.current(null, 0, 0);
      }
      function onClick(ev: PointerEvent) {
        const key = pick(ev);
        if (key) onPickRef.current(key);
      }

      renderer.domElement.addEventListener("pointermove", onMove);
      renderer.domElement.addEventListener("pointerleave", onLeave);
      renderer.domElement.addEventListener("click", onClick);
      const ro = new ResizeObserver(resize);
      ro.observe(host);
      resize();

      const tick = () => {
        if (!alive) return;
        paintLit();
        camera.position.x = 22 + px * 1.5;
        camera.position.z = 22 + py * 1.2;
        camera.lookAt(look);
        renderer.render(scene, camera);
        raf = requestAnimationFrame(tick);
      };
      tick();

      cleanup = () => {
        cancelAnimationFrame(raf);
        ro.disconnect();
        renderer.domElement.removeEventListener("pointermove", onMove);
        renderer.domElement.removeEventListener("pointerleave", onLeave);
        renderer.domElement.removeEventListener("click", onClick);
        runtimeRef.current = null;
        renderer.dispose();
        if (renderer.domElement.parentElement === host) host.removeChild(renderer.domElement);
        for (const t of Object.values(tex)) t.dispose();
      };
    })().catch((e) => console.error("FactionBaseScene", e));

    return () => {
      alive = false;
      cleanup?.();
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
