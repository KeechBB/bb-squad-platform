"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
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
  farm: [-8.2, -3.2],
  wire: [-1.0, -7.4],
  stash: [7.4, -3.6],
  vault: [0.2, 0.2],
  hq: [-7.6, 5.6],
  buy: [7.8, 4.2],
  sell: [0.8, 7.6],
};

type TexBag = {
  mud: THREE.Texture;
  gravel: THREE.Texture;
  sandbag: THREE.Texture;
  metal: THREE.Texture;
  concrete: THREE.Texture;
  canvas: THREE.Texture;
  hesco: THREE.Texture;
};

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

function loadTex(url: string, repeatX: number, repeatY: number): Promise<THREE.Texture> {
  return new Promise((resolve, reject) => {
    new THREE.TextureLoader().load(
      url,
      (tex) => {
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.repeat.set(repeatX, repeatY);
        tex.anisotropy = 16;
        tex.generateMipmaps = true;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.magFilter = THREE.LinearFilter;
        resolve(tex);
      },
      undefined,
      reject,
    );
  });
}

function cloneMap(src: THREE.Texture, rx: number, ry: number) {
  const t = src.clone();
  t.needsUpdate = true;
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(rx, ry);
  t.anisotropy = 16;
  return t;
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
    flat?: boolean;
  },
) {
  return new THREE.MeshStandardMaterial({
    color,
    map: opts?.map || null,
    metalness: opts?.metal ?? 0.18,
    roughness: opts?.rough ?? 0.82,
    transparent: (opts?.opacity ?? 1) < 1,
    opacity: opts?.opacity ?? 1,
    emissive: opts?.emissive ?? 0x000000,
    emissiveIntensity: opts?.emissiveIntensity ?? 0,
    flatShading: opts?.flat ?? false,
  });
}

function mesh(
  geo: THREE.BufferGeometry,
  material: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
  opts?: { noShadow?: boolean; rotX?: number; rotY?: number; rotZ?: number },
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
    new THREE.EdgesGeometry(geo, 28),
    new THREE.LineBasicMaterial({ color: 0xe9d5ff, transparent: true, opacity: 0.9 }),
  );
  line.visible = false;
  line.userData.outline = true;
  m.add(line);
  return m;
}

function emptyPad(g: THREE.Group, tex: TexBag) {
  g.add(
    mesh(
      new THREE.BoxGeometry(4.6, 0.14, 3.6),
      mat(0xc4c4c0, { map: cloneMap(tex.concrete, 1.4, 1.1), rough: 0.95, metal: 0.04 }),
      0,
      0.07,
      0,
    ),
  );
  // rebar stakes / survey marks
  for (const [sx, sz] of [
    [-2.1, -1.6],
    [2.1, -1.6],
    [-2.1, 1.6],
    [2.1, 1.6],
  ] as const) {
    g.add(mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.55, 6), mat(0xb45309, { metal: 0.6 }), sx, 0.35, sz));
  }
  g.add(
    mesh(
      new THREE.BoxGeometry(4.2, 0.04, 0.07),
      mat(0xfbbf24, { rough: 0.5, emissive: 0xb45309, emissiveIntensity: 0.2 }),
      0,
      0.16,
      -1.65,
    ),
  );
  g.add(
    mesh(
      new THREE.BoxGeometry(4.2, 0.04, 0.07),
      mat(0xfbbf24, { rough: 0.5, emissive: 0xb45309, emissiveIntensity: 0.2 }),
      0,
      0.16,
      1.65,
    ),
  );
}

/** Rounded-ish sandbag via capsule-like box stack */
function bagRow(
  parent: THREE.Group,
  tex: TexBag,
  count: number,
  y: number,
  z: number,
  offset = 0,
  rotY = 0,
) {
  const bagMat = mat(0xb5a878, { map: cloneMap(tex.sandbag, 1.2, 0.8), rough: 0.98, metal: 0 });
  const row = new THREE.Group();
  row.rotation.y = rotY;
  for (let i = 0; i < count; i += 1) {
    const body = mesh(
      new THREE.BoxGeometry(0.78, 0.34, 0.42),
      bagMat,
      (i - (count - 1) / 2) * 0.8 + offset,
      y,
      z,
    );
    // soft ends
    body.add(
      mesh(
        new THREE.SphereGeometry(0.2, 8, 6),
        bagMat,
        -0.35,
        0,
        0,
        { noShadow: true },
      ),
    );
    body.add(
      mesh(
        new THREE.SphereGeometry(0.2, 8, 6),
        bagMat,
        0.35,
        0,
        0,
        { noShadow: true },
      ),
    );
    row.add(body);
  }
  parent.add(row);
}

function hescoBlock(parent: THREE.Group, tex: TexBag, x: number, z: number, h = 1.7, w = 2.2, d = 1.15) {
  parent.add(
    mesh(
      new THREE.BoxGeometry(w, h, d),
      mat(0x9a8660, { map: cloneMap(tex.hesco, 1.5, 1.2), rough: 0.95, metal: 0.05 }),
      x,
      h / 2,
      z,
    ),
  );
  // top dirt fill lip
  parent.add(
    mesh(
      new THREE.BoxGeometry(w * 0.92, 0.12, d * 0.92),
      mat(0x6b542e, { map: cloneMap(tex.mud, 1, 1), rough: 1 }),
      x,
      h + 0.04,
      z,
    ),
  );
}

function corrugatedRoof(parent: THREE.Group, tex: TexBag, w: number, d: number, y: number, pitch = 0.18) {
  const roofMat = mat(0x6b7280, { map: cloneMap(tex.metal, 3.5, 1.2), metal: 0.55, rough: 0.42 });
  const left = mesh(new THREE.BoxGeometry(w * 0.55, 0.06, d + 0.15), roofMat, -w * 0.22, y, 0, { rotZ: pitch });
  const right = mesh(new THREE.BoxGeometry(w * 0.55, 0.06, d + 0.15), roofMat, w * 0.22, y, 0, { rotZ: -pitch });
  parent.add(left, right);
  // ridge cap
  parent.add(mesh(new THREE.BoxGeometry(0.18, 0.1, d + 0.2), mat(0x4b5563, { metal: 0.6 }), 0, y + 0.12, 0));
}

function windowPane(parent: THREE.Group, x: number, y: number, z: number, w = 0.55, h = 0.4) {
  parent.add(
    mesh(
      new THREE.BoxGeometry(w, h, 0.06),
      mat(0x0ea5e9, {
        metal: 0.1,
        rough: 0.15,
        opacity: 0.55,
        emissive: 0x0369a1,
        emissiveIntensity: 0.25,
      }),
      x,
      y,
      z,
    ),
  );
  parent.add(mesh(new THREE.BoxGeometry(w + 0.06, h + 0.06, 0.04), mat(0x1f2937, { metal: 0.4 }), x, y, z - 0.02));
}

function doorPanel(parent: THREE.Group, x: number, y: number, z: number, color = 0x374151) {
  parent.add(mesh(new THREE.BoxGeometry(0.85, 1.55, 0.08), mat(color, { metal: 0.35, rough: 0.55 }), x, y, z));
  parent.add(mesh(new THREE.BoxGeometry(0.08, 0.08, 0.12), mat(0xd4d4d8, { metal: 0.8 }), x + 0.28, y, z + 0.05));
}

function isoContainer(parent: THREE.Group, tex: TexBag, x: number, y: number, z: number, color: number, rotY = 0) {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = rotY;
  const body = mat(color, { map: cloneMap(tex.metal, 2.2, 1), metal: 0.45, rough: 0.5 });
  g.add(mesh(new THREE.BoxGeometry(5.2, 2.35, 2.25), body, 0, 1.175, 0));
  // corrugation fake ribs
  for (let i = 0; i < 10; i += 1) {
    g.add(
      mesh(
        new THREE.BoxGeometry(0.06, 2.2, 2.28),
        mat(color, { metal: 0.5, rough: 0.45 }),
        -2.3 + i * 0.5,
        1.175,
        0,
      ),
    );
  }
  // doors
  g.add(mesh(new THREE.BoxGeometry(0.08, 2.1, 1.0), mat(0x1f2937, { metal: 0.5 }), 2.62, 1.15, -0.5));
  g.add(mesh(new THREE.BoxGeometry(0.08, 2.1, 1.0), mat(0x1f2937, { metal: 0.5 }), 2.62, 1.15, 0.5));
  g.add(mesh(new THREE.BoxGeometry(0.1, 0.12, 0.12), mat(0xfbbf24, { metal: 0.7 }), 2.68, 1.15, 0));
  // corner castings
  for (const [cx, cy, cz] of [
    [-2.55, 0.12, -1.05],
    [2.55, 0.12, -1.05],
    [-2.55, 0.12, 1.05],
    [2.55, 0.12, 1.05],
    [-2.55, 2.25, -1.05],
    [2.55, 2.25, -1.05],
    [-2.55, 2.25, 1.05],
    [2.55, 2.25, 1.05],
  ] as const) {
    g.add(mesh(new THREE.BoxGeometry(0.18, 0.18, 0.18), mat(0x111827, { metal: 0.7 }), cx, cy, cz));
  }
  parent.add(g);
}

function gpTent(parent: THREE.Group, tex: TexBag, scale = 1, color = 0x5c584c) {
  const g = new THREE.Group();
  const canvasMat = mat(color, { map: cloneMap(tex.canvas, 2, 1.5), rough: 0.95, metal: 0 });
  const pole = mat(0x9ca3af, { metal: 0.65, rough: 0.4 });
  // floor
  g.add(
    mesh(
      new THREE.BoxGeometry(4.2 * scale, 0.08, 2.8 * scale),
      mat(0x78716c, { map: cloneMap(tex.canvas, 1, 1), rough: 1 }),
      0,
      0.04,
      0,
    ),
  );
  // side walls
  g.add(mesh(new THREE.BoxGeometry(4.0 * scale, 1.15 * scale, 0.06), canvasMat, 0, 0.7 * scale, -1.35 * scale));
  g.add(mesh(new THREE.BoxGeometry(4.0 * scale, 1.15 * scale, 0.06), canvasMat, 0, 0.7 * scale, 1.35 * scale));
  g.add(mesh(new THREE.BoxGeometry(0.06, 1.15 * scale, 2.6 * scale), canvasMat, -1.95 * scale, 0.7 * scale, 0));
  g.add(mesh(new THREE.BoxGeometry(0.06, 1.15 * scale, 2.6 * scale), canvasMat, 1.95 * scale, 0.7 * scale, 0));
  // peaked roof panels
  const roofL = mesh(
    new THREE.BoxGeometry(2.35 * scale, 0.05, 2.9 * scale),
    canvasMat,
    -0.95 * scale,
    1.75 * scale,
    0,
    { rotZ: 0.48 },
  );
  const roofR = mesh(
    new THREE.BoxGeometry(2.35 * scale, 0.05, 2.9 * scale),
    canvasMat,
    0.95 * scale,
    1.75 * scale,
    0,
    { rotZ: -0.48 },
  );
  g.add(roofL, roofR);
  // ridge pole + guy lines poles
  g.add(mesh(new THREE.CylinderGeometry(0.05, 0.05, 4.1 * scale, 8), pole, 0, 1.55 * scale, 0, { rotZ: Math.PI / 2 }));
  for (const sx of [-1.9, 1.9]) {
    for (const sz of [-1.3, 1.3]) {
      g.add(
        mesh(
          new THREE.CylinderGeometry(0.04, 0.04, 1.9 * scale, 6),
          pole,
          sx * scale,
          0.95 * scale,
          sz * scale,
        ),
      );
    }
  }
  // entrance flap
  g.add(
    mesh(
      new THREE.BoxGeometry(0.9 * scale, 1.4 * scale, 0.04),
      mat(0x44403c, { map: cloneMap(tex.canvas, 0.5, 0.8), rough: 0.95 }),
      0,
      0.75 * scale,
      1.38 * scale,
    ),
  );
  parent.add(g);
}

function modularHut(parent: THREE.Group, tex: TexBag, w: number, d: number, h: number, color = 0x3f3f46) {
  const wall = mat(color, { map: cloneMap(tex.metal, 2, 1.2), metal: 0.35, rough: 0.55 });
  parent.add(mesh(new THREE.BoxGeometry(w, h, d), wall, 0, h / 2 + 0.08, 0));
  corrugatedRoof(parent, tex, w, d, h + 0.15, 0.14);
  doorPanel(parent, 0, 0.85, d / 2 + 0.02);
  windowPane(parent, -w * 0.28, h * 0.55, d / 2 + 0.02);
  windowPane(parent, w * 0.28, h * 0.55, d / 2 + 0.02);
  // AC unit
  parent.add(
    mesh(
      new THREE.BoxGeometry(0.7, 0.45, 0.55),
      mat(0x9ca3af, { map: cloneMap(tex.metal, 0.6, 0.4), metal: 0.5 }),
      w * 0.35,
      h * 0.35,
      -d / 2 - 0.28,
    ),
  );
  // skirting sandbags
  bagRow(parent, tex, Math.max(3, Math.round(w / 0.85)), 0.2, d / 2 + 0.35);
}

function antennaMast(parent: THREE.Group, h: number, x: number, z: number) {
  const metal = mat(0xd1d5db, { metal: 0.8, rough: 0.28 });
  parent.add(mesh(new THREE.CylinderGeometry(0.07, 0.1, h, 10), metal, x, h / 2, z));
  parent.add(mesh(new THREE.CylinderGeometry(0.03, 0.03, h * 0.35, 6), metal, x, h + h * 0.15, z));
  // guy wires as thin boxes
  for (const [gx, gz] of [
    [1.2, 0.8],
    [-1.2, 0.8],
    [0, -1.3],
  ] as const) {
    const wire = mesh(
      new THREE.BoxGeometry(0.02, Math.hypot(h * 0.85, 1.5), 0.02),
      mat(0x94a3b8, { metal: 0.7 }),
      x + gx / 2,
      (h * 0.85) / 2,
      z + gz / 2,
    );
    wire.lookAt(x + gx, 0, z + gz);
    parent.add(wire);
  }
}

function dish(parent: THREE.Group, x: number, y: number, z: number, r = 0.75) {
  const d = mesh(
    new THREE.SphereGeometry(r, 24, 16, 0, Math.PI),
    mat(0xf8fafc, { metal: 0.75, rough: 0.25 }),
    x,
    y,
    z,
    { rotX: Math.PI / 2.4 },
  );
  parent.add(d);
  parent.add(mesh(new THREE.CylinderGeometry(0.05, 0.05, r * 0.9, 6), mat(0xcbd5e1, { metal: 0.7 }), x, y - 0.1, z + 0.35));
}

function watchtower(parent: THREE.Group, tex: TexBag, x: number, z: number) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  const steel = mat(0x6b7280, { map: cloneMap(tex.metal, 1, 2), metal: 0.6, rough: 0.45 });
  for (const [ox, oz] of [
    [-1.0, -1.0],
    [1.0, -1.0],
    [-1.0, 1.0],
    [1.0, 1.0],
  ] as const) {
    g.add(mesh(new THREE.BoxGeometry(0.22, 5.6, 0.22), steel, ox, 2.8, oz));
  }
  // cross braces
  for (const y of [1.4, 3.0, 4.4]) {
    g.add(mesh(new THREE.BoxGeometry(2.1, 0.08, 0.08), steel, 0, y, -1.0));
    g.add(mesh(new THREE.BoxGeometry(2.1, 0.08, 0.08), steel, 0, y, 1.0));
    g.add(mesh(new THREE.BoxGeometry(0.08, 0.08, 2.1), steel, -1.0, y, 0));
    g.add(mesh(new THREE.BoxGeometry(0.08, 0.08, 2.1), steel, 1.0, y, 0));
  }
  g.add(mesh(new THREE.BoxGeometry(2.5, 0.15, 2.5), steel, 0, 5.55, 0));
  // sandbagged cabin
  bagRow(g, tex, 4, 5.85, -1.05);
  bagRow(g, tex, 4, 5.85, 1.05);
  g.add(mesh(new THREE.BoxGeometry(2.3, 1.35, 2.3), mat(0x44403c, { map: cloneMap(tex.metal, 1, 1), metal: 0.3 }), 0, 6.4, 0));
  g.add(mesh(new THREE.BoxGeometry(2.5, 0.1, 2.5), steel, 0, 7.15, 0));
  windowPane(g, 0, 6.45, 1.18, 0.7, 0.35);
  // ladder
  for (let i = 0; i < 12; i += 1) {
    g.add(mesh(new THREE.BoxGeometry(0.55, 0.05, 0.05), steel, 1.15, 0.35 + i * 0.45, 0));
  }
  parent.add(g);
}

function floodlight(parent: THREE.Group, x: number, z: number) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.add(mesh(new THREE.CylinderGeometry(0.1, 0.14, 5.0, 10), mat(0x64748b, { metal: 0.7, rough: 0.35 }), 0, 2.5, 0));
  g.add(mesh(new THREE.BoxGeometry(0.7, 0.35, 0.5), mat(0x111827, { metal: 0.55 }), 0, 5.1, 0));
  g.add(
    mesh(
      new THREE.BoxGeometry(0.5, 0.1, 0.35),
      mat(0xfff7ed, { metal: 0.1, rough: 0.2, emissive: 0xfde68a, emissiveIntensity: 1.6 }),
      0,
      4.92,
      0.08,
    ),
  );
  const light = new THREE.SpotLight(0xfff1c7, 42, 36, 0.62, 0.4, 1.1);
  light.position.set(0, 4.9, 0);
  light.target.position.set(-x * 0.25, 0, -z * 0.25);
  light.castShadow = true;
  light.shadow.mapSize.set(1024, 1024);
  g.add(light, light.target);
  parent.add(g);
}

function razorCoil(parent: THREE.Group, x: number, z: number, len: number, rotY: number) {
  const g = new THREE.Group();
  g.position.set(x, 0.35, z);
  g.rotation.y = rotY;
  const wire = mat(0x9ca3af, { metal: 0.85, rough: 0.3 });
  const n = Math.max(4, Math.round(len / 0.7));
  for (let i = 0; i < n; i += 1) {
    g.add(
      mesh(
        new THREE.TorusGeometry(0.28, 0.025, 6, 16),
        wire,
        (i - (n - 1) / 2) * 0.65,
        0,
        0,
        { rotY: Math.PI / 2 },
      ),
    );
  }
  parent.add(g);
}

function ambientWorld(root: THREE.Group, tex: TexBag) {
  // HESCO perimeter
  const wallPts: Array<[number, number, number]> = [];
  for (let x = -19; x <= 19; x += 2.3) {
    wallPts.push([x, -16.2, 0]);
    wallPts.push([x, 16.2, Math.PI]);
  }
  for (let z = -14.5; z <= 14.5; z += 2.3) {
    wallPts.push([-20.5, z, Math.PI / 2]);
    wallPts.push([20.5, z, -Math.PI / 2]);
  }
  for (const [x, z] of wallPts) {
    hescoBlock(root, tex, x, z, 1.85, 2.15, 1.2);
  }
  // razor on top of walls (sample)
  for (let x = -18; x <= 18; x += 4) {
    razorCoil(root, x, -16.2, 3.5, 0);
    razorCoil(root, x, 16.2, 3.5, 0);
  }

  watchtower(root, tex, -18.5, -14.5);
  watchtower(root, tex, 18.5, 14.5);
  watchtower(root, tex, -18.5, 14.5);
  watchtower(root, tex, 18.5, -14.5);

  floodlight(root, -11, -7);
  floodlight(root, 11, 5);
  floodlight(root, -3, 11);
  floodlight(root, 5, -11);

  // motor pool / props
  const crateMat = mat(0x92400e, { rough: 0.85 });
  for (let i = 0; i < 10; i += 1) {
    root.add(
      mesh(
        new THREE.BoxGeometry(0.75, 0.6, 0.75),
        crateMat,
        -14 + (i % 5) * 0.9,
        0.32,
        10.5 + Math.floor(i / 5) * 0.95,
      ),
    );
  }
  const drum = mat(0x3f6212, { metal: 0.5, rough: 0.4 });
  for (const [x, z] of [
    [13.2, -8.5],
    [14.1, -8.7],
    [13.6, -7.6],
    [14.4, -7.4],
  ] as const) {
    root.add(mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.9, 14), drum, x, 0.48, z));
  }
  // generator
  root.add(mesh(new THREE.BoxGeometry(2.4, 1.3, 1.4), mat(0x365314, { map: cloneMap(tex.metal, 1.2, 0.6), metal: 0.4 }), 14.2, 0.75, 10.2));
  root.add(mesh(new THREE.BoxGeometry(0.9, 0.7, 0.9), mat(0x1c1917, { metal: 0.3 }), 14.2, 1.65, 10.2));
  // parked HMMWV-ish silhouettes (simple)
  for (const [x, z, rot] of [
    [13.5, 2.5, 0.3],
    [14.2, -2.0, -0.2],
  ] as const) {
    const v = new THREE.Group();
    v.position.set(x, 0, z);
    v.rotation.y = rot;
    v.add(mesh(new THREE.BoxGeometry(4.2, 1.4, 2.0), mat(0x3f6212, { map: cloneMap(tex.metal, 1.5, 0.8), metal: 0.35 }), 0, 1.0, 0));
    v.add(mesh(new THREE.BoxGeometry(1.6, 0.9, 1.8), mat(0x365314, { metal: 0.3 }), -0.6, 1.95, 0));
    for (const [wx, wz] of [
      [-1.3, -1.1],
      [1.2, -1.1],
      [-1.3, 1.1],
      [1.2, 1.1],
    ] as const) {
      v.add(mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.35, 12), mat(0x111827, { metal: 0.2, rough: 0.9 }), wx, 0.45, wz, { rotZ: Math.PI / 2 }));
    }
    root.add(v);
  }

  // entry control point
  hescoBlock(root, tex, -3.2, -16.8, 1.4, 2.0, 1.0);
  hescoBlock(root, tex, 3.2, -16.8, 1.4, 2.0, 1.0);
  root.add(mesh(new THREE.BoxGeometry(1.6, 2.0, 1.4), mat(0x44403c, { map: cloneMap(tex.metal, 0.8, 1), metal: 0.3 }), 0, 1.1, -17.5));
  corrugatedRoof(root, tex, 1.8, 1.6, 2.15, 0.12);
}

function buildModule(key: FactionBaseModuleKey, level: number, maxLevel: number, tex: TexBag) {
  const g = new THREE.Group();
  const [x, z] = SPOT[key];
  g.position.set(x, 0, z);
  g.userData.key = key;
  const t = tierOf(level, maxLevel);

  if (t === 0) {
    emptyPad(g, tex);
    tagKey(g, key);
    return g;
  }

  emptyPad(g, tex);

  if (key === "farm") {
    if (t === 1) gpTent(g, tex, 1.05, 0x57534e);
    else if (t === 2) {
      // greenhouse frames + poly
      const frame = mat(0xcbd5e1, { metal: 0.7, rough: 0.35 });
      g.add(
        mesh(
          new THREE.BoxGeometry(3.6, 1.7, 2.4),
          mat(0x86efac, { metal: 0.05, rough: 0.12, opacity: 0.38, emissive: 0x166534, emissiveIntensity: 0.1 }),
          0,
          1.0,
          0,
        ),
      );
      for (let i = -1; i <= 1; i += 1) {
        g.add(mesh(new THREE.BoxGeometry(0.08, 1.7, 2.4), frame, i * 1.2, 1.0, 0));
      }
      corrugatedRoof(g, tex, 3.8, 2.5, 1.95, 0.1);
      g.add(mesh(new THREE.BoxGeometry(1.0, 0.55, 0.75), mat(0x92400e), -2.0, 0.35, 1.3));
    } else {
      const tentWrap = new THREE.Group();
      tentWrap.position.x = -1.45;
      gpTent(tentWrap, tex, 0.85, 0x4d7c0f);
      g.add(tentWrap);
      g.add(
        mesh(
          new THREE.BoxGeometry(2.6, 1.55, 2.0),
          mat(0x86efac, { opacity: 0.4, rough: 0.12, metal: 0.05, emissive: 0x166534, emissiveIntensity: 0.12 }),
          1.5,
          0.95,
          0,
        ),
      );
      corrugatedRoof(g, tex, 2.8, 2.1, 1.85, 0.1);
      antennaMast(g, 3.2, 0, -1.8);
    }
  } else if (key === "wire") {
    g.add(mesh(new THREE.BoxGeometry(2.4, 1.25, 1.9), mat(0x1e293b, { map: cloneMap(tex.metal, 1.2, 0.8), metal: 0.55 }), 0, 0.75, 0));
    doorPanel(g, 0, 0.8, 0.98, 0x0f172a);
    const h = t === 1 ? 3.4 : t === 2 ? 4.6 : 6.0;
    antennaMast(g, h, -0.7, 0.2);
    antennaMast(g, h * 0.72, 0.85, -0.25);
    if (t >= 2) dish(g, 0.2, 1.2 + h * 0.35, 0.4, 0.85);
    if (t >= 3) {
      dish(g, -1.4, 2.2, 0.8, 0.55);
      isoContainer(g, tex, 2.4, 0, 0.6, 0x1e3a8a, Math.PI / 2);
    }
  } else if (key === "stash") {
    if (t === 1) isoContainer(g, tex, 0, 0, 0, 0x44403c);
    else if (t === 2) {
      isoContainer(g, tex, -0.3, 0, 0, 0x57534e);
      isoContainer(g, tex, 0.4, 2.4, 0.15, 0x3f3f46);
    } else {
      isoContainer(g, tex, -1.2, 0, 0, 0x44403c);
      isoContainer(g, tex, 1.5, 0, 0.2, 0x292524, 0.08);
      isoContainer(g, tex, -0.2, 2.4, 0.1, 0x1c1917);
      for (let i = 0; i < 4; i += 1) {
        g.add(mesh(new THREE.BoxGeometry(0.65, 0.55, 0.65), mat(0xb45309), -2.4 + i * 0.7, 0.35, 1.7));
      }
    }
  } else if (key === "vault") {
    // hardened conex bunker + HESCO
    isoContainer(g, tex, 0, 0, 0, 0x18181b);
    hescoBlock(g, tex, -2.6, 0, 1.5, 1.6, 1.4);
    hescoBlock(g, tex, 2.6, 0, 1.5, 1.6, 1.4);
    bagRow(g, tex, 5, 0.22, 1.35);
    g.add(
      mesh(
        new THREE.BoxGeometry(0.9, 1.35, 0.1),
        mat(0xfbbf24, { metal: 0.85, rough: 0.22, emissive: 0xb45309, emissiveIntensity: 0.25 }),
        0,
        1.0,
        1.2,
      ),
    );
    if (t >= 2) {
      g.add(mesh(new THREE.CylinderGeometry(0.9, 0.95, 0.45, 16), mat(0x3f3f46, { map: cloneMap(tex.metal, 1, 0.4), metal: 0.7 }), 0, 2.55, 0));
    }
    if (t >= 3) {
      isoContainer(g, tex, 0, 2.45, 0, 0x09090b);
      antennaMast(g, 2.8, 2.2, -1.2);
    }
  } else if (key === "hq") {
    if (t === 1) gpTent(g, tex, 1.15, 0x1c1917);
    else if (t === 2) modularHut(g, tex, 4.0, 2.7, 1.85, 0x292524);
    else {
      modularHut(g, tex, 4.6, 3.0, 2.15, 0x1c1917);
      dish(g, 0.2, 3.2, -0.2, 0.7);
      antennaMast(g, 4.0, 2.0, -1.2);
      g.add(
        mesh(
          new THREE.SphereGeometry(0.55, 18, 14),
          mat(0x93c5fd, { metal: 0.3, rough: 0.2, opacity: 0.75, emissive: 0x1d4ed8, emissiveIntensity: 0.3 }),
          -1.5,
          2.9,
          0.4,
        ),
      );
    }
  } else if (key === "buy") {
    const w = 2.6 + t * 0.7;
    modularHut(g, tex, w, 2.1, 1.45, 0x1e3a8a);
    g.add(
      mesh(
        new THREE.BoxGeometry(w + 0.4, 0.08, 0.9),
        mat(0xfbbf24, { emissive: 0xf59e0b, emissiveIntensity: 0.55, metal: 0.3 }),
        0,
        1.85,
        1.2,
      ),
    );
    if (t >= 2) {
      g.add(mesh(new THREE.BoxGeometry(1.8, 0.15, 3.0), mat(0x334155, { map: cloneMap(tex.metal, 1, 1) }), 0.2, 0.55, 2.0));
      for (let i = 0; i < 3; i += 1) {
        g.add(mesh(new THREE.BoxGeometry(0.55, 0.7, 0.45), mat(0xa16207), -0.7 + i * 0.6, 0.45, 2.3));
      }
    }
    if (t >= 3) isoContainer(g, tex, -3.0, 0, 0.3, 0x1e293b, Math.PI / 2);
  } else {
    const w = 2.7 + t * 0.65;
    modularHut(g, tex, w, 2.0, 1.4, 0x7f1d1d);
    g.add(mesh(new THREE.BoxGeometry(w + 0.8, 0.1, 2.6), mat(0xf5f5f4, { map: cloneMap(tex.metal, 2, 1), metal: 0.25 }), 0, 1.7, 0.1));
    for (let i = 0; i < t + 2; i += 1) {
      g.add(mesh(new THREE.BoxGeometry(0.55, 0.7, 0.45), mat(0xa16207), -1.0 + i * 0.6, 0.45, 1.45));
    }
    if (t >= 3) isoContainer(g, tex, 2.6, 0, 0.2, 0x450a0a, 0.2);
  }

  tagKey(g, key);
  return g;
}

function tagKey(root: THREE.Object3D, key: string) {
  root.traverse((obj) => {
    const meshObj = obj as THREE.Mesh;
    if (meshObj.isMesh) meshObj.userData.key = key;
  });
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
      material.emissiveIntensity = Math.max(0.28, material.userData.baseEmissiveIntensity || 0);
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

function makeSkyTexture() {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext("2d")!;
  const grd = ctx.createLinearGradient(0, 0, 0, 512);
  grd.addColorStop(0, "#0b1220");
  grd.addColorStop(0.45, "#1a2740");
  grd.addColorStop(0.72, "#3a2a22");
  grd.addColorStop(1, "#6b4a32");
  ctx.fillStyle = grd;
  ctx.fillRect(0, 0, 512, 512);
  // stars
  ctx.fillStyle = "rgba(255,255,255,0.55)";
  for (let i = 0; i < 120; i += 1) {
    const x = Math.random() * 512;
    const y = Math.random() * 220;
    const r = Math.random() * 1.4;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeTerrain(tex: TexBag) {
  const geo = new THREE.PlaneGeometry(160, 140, 80, 70);
  const pos = geo.attributes.position!;
  for (let i = 0; i < pos.count; i += 1) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const dist = Math.hypot(x, y);
    let h = 0;
    if (dist > 28) {
      h =
        Math.sin(x * 0.045) * 1.8 +
        Math.cos(y * 0.038) * 1.4 +
        Math.sin((x + y) * 0.02) * 2.2 +
        (dist - 28) * 0.035;
      if (dist > 55) h += (dist - 55) * 0.08;
    } else {
      h = (Math.sin(x * 0.1) + Math.cos(y * 0.12)) * 0.08;
    }
    pos.setZ(i, h);
  }
  geo.computeVertexNormals();
  const ground = new THREE.Mesh(
    geo,
    mat(0xffffff, { map: cloneMap(tex.mud, 14, 12), rough: 1, metal: 0 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  return ground;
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
      const [mud, gravel, sandbag, metal, concrete, canvas, hesco] = await Promise.all([
        loadTex("/faction-base/tex/mud.jpg", 8, 6),
        loadTex("/faction-base/tex/gravel.jpg", 6, 5),
        loadTex("/faction-base/tex/sandbag.jpg", 4, 2),
        loadTex("/faction-base/tex/metal.jpg", 2, 2),
        loadTex("/faction-base/tex/concrete.jpg", 2, 2),
        loadTex("/faction-base/tex/canvas.jpg", 2, 2),
        loadTex("/faction-base/tex/hesco.jpg", 2, 2),
      ]);
      if (!alive) return;
      const tex: TexBag = { mud, gravel, sandbag, metal, concrete, canvas, hesco };

      const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setClearColor(0x0b1220, 1);
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.08;
      host.appendChild(renderer.domElement);
      renderer.domElement.className = "fb-canvas";
      renderer.domElement.style.touchAction = "none";

      const scene = new THREE.Scene();
      scene.fog = new THREE.Fog(0x1a2230, 38, 95);

      const sky = new THREE.Mesh(
        new THREE.SphereGeometry(90, 32, 16),
        new THREE.MeshBasicMaterial({ map: makeSkyTexture(), side: THREE.BackSide, depthWrite: false }),
      );
      scene.add(sky);

      const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 200);
      camera.position.set(26, 18, 26);

      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.dampingFactor = 0.08;
      controls.target.set(0, 0.6, 0);
      controls.minDistance = 12;
      controls.maxDistance = 55;
      controls.maxPolarAngle = Math.PI * 0.46;
      controls.minPolarAngle = 0.25;
      controls.enablePan = true;
      controls.screenSpacePanning = false;
      controls.rotateSpeed = 0.85;
      controls.zoomSpeed = 1.05;
      controls.mouseButtons = {
        LEFT: THREE.MOUSE.ROTATE,
        MIDDLE: THREE.MOUSE.DOLLY,
        RIGHT: THREE.MOUSE.PAN,
      };

      scene.add(new THREE.HemisphereLight(0xb7c4d4, 0x3a2a1c, 0.62));
      const sun = new THREE.DirectionalLight(0xffd7a8, 1.55);
      sun.position.set(22, 34, 12);
      sun.castShadow = true;
      sun.shadow.mapSize.set(2048, 2048);
      sun.shadow.camera.near = 4;
      sun.shadow.camera.far = 90;
      sun.shadow.camera.left = -40;
      sun.shadow.camera.right = 40;
      sun.shadow.camera.top = 40;
      sun.shadow.camera.bottom = -40;
      sun.shadow.bias = -0.00025;
      scene.add(sun);
      const fill = new THREE.DirectionalLight(0x93c5fd, 0.28);
      fill.position.set(-20, 14, -12);
      scene.add(fill);
      const ambient = new THREE.AmbientLight(0x2a3344, 0.22);
      scene.add(ambient);

      scene.add(makeTerrain(tex));

      // compound yard
      const yard = new THREE.Mesh(
        new THREE.PlaneGeometry(34, 28),
        mat(0xffffff, { map: cloneMap(tex.concrete, 5, 4), rough: 0.92, metal: 0.05 }),
      );
      yard.rotation.x = -Math.PI / 2;
      yard.position.y = 0.03;
      yard.receiveShadow = true;
      scene.add(yard);

      // gravel ring between yard and dirt
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(17, 24, 64),
        mat(0xffffff, { map: cloneMap(tex.gravel, 6, 3), rough: 1, metal: 0 }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.025;
      ring.receiveShadow = true;
      scene.add(ring);

      const world = new THREE.Group();
      ambientWorld(world, tex);
      scene.add(world);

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
          buildings.add(buildModule(row.key, row.level, row.maxLevel, tex));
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

      function resize() {
        const w = host.clientWidth || 1;
        const h = host.clientHeight || 1;
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h, false);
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
        sky.position.copy(camera.position);
        renderer.render(scene, camera);
        raf = requestAnimationFrame(tick);
      };
      tick();

      cleanup = () => {
        cancelAnimationFrame(raf);
        ro.disconnect();
        controls.dispose();
        renderer.domElement.removeEventListener("pointermove", onMove);
        renderer.domElement.removeEventListener("pointerdown", onDown);
        renderer.domElement.removeEventListener("pointerup", onUp);
        renderer.domElement.removeEventListener("pointerleave", onLeave);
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
