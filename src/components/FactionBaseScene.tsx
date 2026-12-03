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
  farm: [-8.2, -3.2],
  wire: [-1.4, -7.4],
  stash: [7.4, -3.6],
  vault: [0.2, 0.2],
  hq: [-7.6, 5.6],
  buy: [7.8, 4.2],
  sell: [0.6, 7.6],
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

function mat(color: number, opts?: { metal?: number; rough?: number; opacity?: number }) {
  return new THREE.MeshStandardMaterial({
    color,
    metalness: opts?.metal ?? 0.25,
    roughness: opts?.rough ?? 0.72,
    transparent: (opts?.opacity ?? 1) < 1,
    opacity: opts?.opacity ?? 1,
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
  const edges = new THREE.EdgesGeometry(geo, 18);
  const line = new THREE.LineSegments(
    edges,
    new THREE.LineBasicMaterial({ color: 0xf8f5ff }),
  );
  line.visible = false;
  line.userData.outline = true;
  m.add(line);
  return m;
}

function pad(g: THREE.Group) {
  g.add(mesh(new THREE.BoxGeometry(4.2, 0.18, 3.4), mat(0x6b7280, { rough: 0.9, metal: 0.05 }), 0, 0.09, 0));
}

function tent(g: THREE.Group, scale: number, canvas: number) {
  const body = mesh(
    new THREE.BoxGeometry(3.1 * scale, 1.15 * scale, 2.3 * scale),
    mat(canvas, { rough: 0.95, metal: 0 }),
    0,
    0.75 * scale,
    0,
  );
  const roofL = mesh(
    new THREE.BoxGeometry(1.7 * scale, 0.12, 2.45 * scale),
    mat(0x3f3f46, { rough: 0.8 }),
    -0.7 * scale,
    1.45 * scale,
    0,
  );
  roofL.rotation.z = 0.55;
  const roofR = mesh(
    new THREE.BoxGeometry(1.7 * scale, 0.12, 2.45 * scale),
    mat(0x3f3f46, { rough: 0.8 }),
    0.7 * scale,
    1.45 * scale,
    0,
  );
  roofR.rotation.z = -0.55;
  g.add(body, roofL, roofR);
}

function glassHouse(g: THREE.Group, x: number, z: number, s: number) {
  g.add(
    mesh(
      new THREE.BoxGeometry(2.2 * s, 1.5 * s, 1.6 * s),
      mat(0x86efac, { metal: 0.05, rough: 0.15, opacity: 0.55 }),
      x,
      0.85 * s,
      z,
    ),
  );
  g.add(
    mesh(new THREE.BoxGeometry(2.3 * s, 0.08, 1.7 * s), mat(0x14532d), x, 1.62 * s, z),
  );
}

function buildModule(key: FactionBaseModuleKey, level: number, maxLevel: number) {
  const g = new THREE.Group();
  const [x, z] = SPOT[key];
  g.position.set(x, 0, z);
  g.userData.key = key;
  const t = tierOf(level, maxLevel);
  pad(g);

  if (key === "farm") {
    if (t === 0) tent(g, 0.72, 0x78716c);
    else if (t === 1) tent(g, 1, 0x57534e);
    else if (t === 2) glassHouse(g, 0, 0, 1.15);
    else {
      glassHouse(g, -1.15, 0, 1);
      glassHouse(g, 1.15, 0.2, 1.05);
      g.add(mesh(new THREE.BoxGeometry(0.35, 2.2, 0.35), mat(0x94a3b8, { metal: 0.7 }), 0, 1.2, -1.3));
    }
  } else if (key === "wire") {
    const h = t === 0 ? 0.7 : t === 1 ? 1.3 : t === 2 ? 2.1 : 3.2;
    g.add(mesh(new THREE.BoxGeometry(1.6, 0.9, 1.4), mat(0x1e293b, { metal: 0.4 }), 0, 0.55, 0));
    g.add(mesh(new THREE.CylinderGeometry(0.08, 0.08, h, 8), mat(0xcbd5e1, { metal: 0.8 }), -0.45, 0.5 + h / 2, 0));
    g.add(mesh(new THREE.CylinderGeometry(0.08, 0.08, h * 0.8, 8), mat(0xcbd5e1, { metal: 0.8 }), 0.5, 0.5 + h * 0.4, 0.2));
    if (t >= 2) {
      const dish = mesh(new THREE.SphereGeometry(0.55, 16, 10, 0, Math.PI), mat(0xe2e8f0, { metal: 0.6 }), 0.2, 0.9 + h * 0.75, 0);
      dish.rotation.x = Math.PI / 2.4;
      g.add(dish);
    }
  } else if (key === "stash") {
    const w = t === 0 ? 2.2 : t === 1 ? 2.8 : t === 2 ? 3.6 : 4.6;
    g.add(mesh(new THREE.BoxGeometry(w, 1.3 + t * 0.35, 2.2), mat(0x44403c), 0, 0.75 + t * 0.1, 0));
    for (let i = 0; i < t + 1; i += 1) {
      g.add(
        mesh(
          new THREE.BoxGeometry(0.55, 0.45, 0.55),
          mat(0xb45309, { rough: 0.8 }),
          -0.7 + i * 0.55,
          0.4,
          1.35,
        ),
      );
    }
  } else if (key === "vault") {
    const s = 1 + t * 0.28;
    g.add(mesh(new THREE.BoxGeometry(2.2 * s, 1.4 * s, 2 * s), mat(0x27272a, { metal: 0.75, rough: 0.35 }), 0, 0.75 * s, 0));
    g.add(mesh(new THREE.BoxGeometry(0.7, 1.1 * s, 0.08), mat(0xfbbf24, { metal: 0.8, rough: 0.25 }), 0, 0.7 * s, 1.02 * s));
    if (t >= 2) {
      g.add(mesh(new THREE.CylinderGeometry(0.9 * s, 0.95 * s, 0.35, 12), mat(0x3f3f46, { metal: 0.7 }), 0, 1.5 * s, 0));
    }
  } else if (key === "hq") {
    if (t <= 1) tent(g, t === 0 ? 0.85 : 1.15, 0x1c1917);
    else if (t === 2) {
      g.add(mesh(new THREE.BoxGeometry(3.4, 1.6, 2.4), mat(0x292524), 0, 0.95, 0));
      g.add(mesh(new THREE.BoxGeometry(0.2, 2.4, 0.2), mat(0xd6d3d1, { metal: 0.6 }), 1.4, 1.8, -0.8));
    } else {
      g.add(mesh(new THREE.BoxGeometry(4.2, 2.1, 2.8), mat(0x1c1917, { metal: 0.35 }), 0, 1.15, 0));
      const dome = mesh(new THREE.SphereGeometry(0.7, 16, 12), mat(0x93c5fd, { metal: 0.4, opacity: 0.85 }), 0, 2.5, 0);
      g.add(dome);
    }
  } else if (key === "buy") {
    const w = 2 + t * 0.7;
    g.add(mesh(new THREE.BoxGeometry(w, 1.1, 1.8), mat(0x1e3a8a, { metal: 0.3 }), 0, 0.7, 0));
    g.add(mesh(new THREE.BoxGeometry(w + 0.4, 0.12, 2.1), mat(0x0f172a), 0, 1.3, 0));
    if (t >= 2) g.add(mesh(new THREE.BoxGeometry(1.4, 0.7, 2.4), mat(0x334155), w * 0.2, 0.5, 1.5));
  } else {
    const w = 2.1 + t * 0.65;
    g.add(mesh(new THREE.BoxGeometry(w, 1.15, 1.7), mat(0x7f1d1d, { rough: 0.6 }), 0, 0.7, 0));
    g.add(mesh(new THREE.BoxGeometry(w + 0.8, 0.1, 2.3), mat(0xf5f5f4), 0, 1.35, 0.2));
    if (t >= 2) {
      g.add(mesh(new THREE.BoxGeometry(0.8, 0.8, 1.6), mat(0x44403c), -1.1, 0.5, 1.2));
    }
  }

  g.traverse((obj) => {
    const meshObj = obj as THREE.Mesh;
    if (meshObj.isMesh) meshObj.userData.key = key;
  });
  return g;
}

function setGroupLit(group: THREE.Object3D, lit: boolean) {
  group.traverse((obj) => {
    if (obj.userData.outline) {
      obj.visible = lit;
    }
    const meshObj = obj as THREE.Mesh;
    if (!meshObj.isMesh) return;
    const material = meshObj.material;
    if (material instanceof THREE.MeshStandardMaterial) {
      material.emissive.set(lit ? 0x6d28d9 : 0x000000);
      material.emissiveIntensity = lit ? 0.45 : 0;
    }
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
  modulesRef.current = modules;
  hoverRef.current = hoverKey;
  activeRef.current = activeKey;
  onHoverRef.current = onHover;
  onPickRef.current = onPick;

  const signature = modules.map((m) => `${m.key}:${m.level}`).join("|");

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x07080c, 1);
    renderer.shadowMap.enabled = true;
    host.appendChild(renderer.domElement);
    renderer.domElement.className = "fb-canvas";

    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0x07080c, 28, 62);
    const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 120);
    camera.position.set(20, 16, 20);

    scene.add(new THREE.HemisphereLight(0x9ca3af, 0x1c1917, 0.55));
    const sun = new THREE.DirectionalLight(0xfff1d6, 1.15);
    sun.position.set(12, 22, 8);
    sun.castShadow = true;
    scene.add(sun);
    const fill = new THREE.PointLight(0x7c3aed, 6, 30);
    fill.position.set(-6, 6, -2);
    scene.add(fill);

    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(42, 34),
      mat(0x3f3f46, { rough: 1, metal: 0 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);

    const wallMat = mat(0x57534e, { rough: 0.95, metal: 0 });
    const north = new THREE.Mesh(new THREE.BoxGeometry(42, 2.2, 0.6), wallMat);
    north.position.set(0, 1.1, -16);
    const south = north.clone();
    south.position.z = 16;
    const west = new THREE.Mesh(new THREE.BoxGeometry(0.6, 2.2, 34), wallMat);
    west.position.set(-20, 1.1, 0);
    const east = west.clone();
    east.position.x = 20;
    scene.add(north, south, west, east);

    const buildings = new THREE.Group();
    scene.add(buildings);

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let raf = 0;
    let alive = true;
    const look = new THREE.Vector3(0, 0.4, 0);
    let px = 0;
    let py = 0;

    function resize() {
      const w = host.clientWidth || 1;
      const h = host.clientHeight || 1;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    }

    function rebuild() {
      while (buildings.children.length) {
        const child = buildings.children[0]!;
        buildings.remove(child);
        child.traverse((obj) => {
          const meshObj = obj as THREE.Mesh;
          if (meshObj.geometry) meshObj.geometry.dispose();
          const material = meshObj.material;
          if (Array.isArray(material)) material.forEach((mm) => mm.dispose());
          else if (material) material.dispose();
        });
      }
      for (const row of modulesRef.current) {
        buildings.add(buildModule(row.key, row.level, row.maxLevel));
      }
    }

    function paintLit() {
      const lit = hoverRef.current || activeRef.current;
      for (const child of buildings.children) {
        setGroupLit(child, child.userData.key === lit);
      }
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
      const key = pick(ev);
      onHoverRef.current(key, ev.clientX, ev.clientY);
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
    rebuild();

    const tick = () => {
      if (!alive) return;
      paintLit();
      camera.position.x = 20 + px * 1.4;
      camera.position.z = 20 + py * 1.1;
      camera.lookAt(look);
      renderer.render(scene, camera);
      raf = requestAnimationFrame(tick);
    };
    tick();

    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      ro.disconnect();
      renderer.domElement.removeEventListener("pointermove", onMove);
      renderer.domElement.removeEventListener("pointerleave", onLeave);
      renderer.domElement.removeEventListener("click", onClick);
      renderer.dispose();
      host.removeChild(renderer.domElement);
    };
    // signature rebuilds meshes when levels change
  }, [signature]);

  return <div className="fb-scene-host" ref={hostRef} />;
}
