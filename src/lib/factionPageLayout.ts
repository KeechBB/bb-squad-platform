import { promises as fs } from "fs";
import path from "path";
import {
  DEFAULT_FACTION_PANES,
  DEFAULT_NORA_FACTION_PANES,
  FACTION_PANE_IDS,
  clampFactionPane,
  defaultFactionPageLayout,
  defaultNoraFactionPageLayout,
  isNoraFactionSlug,
  type FactionPageLayout,
  type FactionPaneBox,
  type FactionPaneId,
} from "@/lib/factionPageLayoutShared";

export type { FactionPageLayout, FactionPaneBox, FactionPaneId } from "@/lib/factionPageLayoutShared";
export {
  FACTION_PANE_IDS,
  defaultFactionPageLayout,
  defaultNoraFactionPageLayout,
  isNoraFactionSlug,
} from "@/lib/factionPageLayoutShared";

function paneDefaultsForSlug(slug?: string | null): Record<FactionPaneId, FactionPaneBox> {
  return isNoraFactionSlug(slug) ? DEFAULT_NORA_FACTION_PANES : DEFAULT_FACTION_PANES;
}

function emptyLayoutForSlug(slug?: string | null): FactionPageLayout {
  return isNoraFactionSlug(slug) ? defaultNoraFactionPageLayout() : defaultFactionPageLayout();
}

const DIR = path.join(process.cwd(), "data", "faction-layouts");
const LEGACY = path.join(process.cwd(), "data", "faction-page-layout.json");

function safeId(id: string) {
  const clean = id.replace(/[^a-zA-Z0-9_-]/g, "");
  return clean.length > 0 && clean === id ? clean : "";
}

function layoutPath(factionId: string) {
  return path.join(DIR, `${factionId}.json`);
}

function userLayoutPath(factionId: string, userId: string) {
  return path.join(DIR, "user", `${factionId}__${userId}.json`);
}

async function readRaw(
  file: string,
  slug?: string | null
): Promise<FactionPageLayout | null> {
  try {
    const raw = await fs.readFile(file, "utf8");
    const parsed = JSON.parse(raw) as Partial<FactionPageLayout>;
    const defaults = paneDefaultsForSlug(slug);
    const base = emptyLayoutForSlug(slug);
    for (const id of FACTION_PANE_IDS) {
      const src = parsed.panes?.[id];
      if (src) base.panes[id] = clampFactionPane(src, defaults[id]);
    }
    base.updatedAt = typeof parsed.updatedAt === "string" ? parsed.updatedAt : null;
    return base;
  } catch {
    return null;
  }
}

export async function readFactionPageLayout(
  factionId: string,
  slug?: string | null
): Promise<FactionPageLayout> {
  const own = await readRaw(layoutPath(factionId), slug);
  if (own) return own;
  const legacy = await readRaw(LEGACY, slug);
  if (legacy) return legacy;
  return emptyLayoutForSlug(slug);
}

/** Бездна: одна общая раскладка для всех. Остальные фракции — персональная у главы/Keech. */
export async function readUserFactionPageLayout(
  factionId: string,
  userId: string,
  opts?: { keech?: boolean; slug?: string | null }
): Promise<FactionPageLayout> {
  const slug = opts?.slug;
  if (isNoraFactionSlug(slug)) {
    return readFactionPageLayout(factionId, slug);
  }
  const fid = safeId(factionId);
  const uid = safeId(userId);
  if (fid && uid) {
    const personal = await readRaw(userLayoutPath(fid, uid), slug);
    if (personal) return personal;
  }
  if (opts?.keech) return readFactionPageLayout(factionId, slug);
  return emptyLayoutForSlug(slug);
}

export async function writeFactionPageLayout(
  factionId: string,
  layout: FactionPageLayout,
  opts?: { slug?: string | null }
): Promise<void> {
  const fid = safeId(factionId);
  if (!fid) return;
  const defaults = paneDefaultsForSlug(opts?.slug);
  const next = emptyLayoutForSlug(opts?.slug);
  next.updatedAt = new Date().toISOString();
  for (const id of FACTION_PANE_IDS) {
    next.panes[id] = clampFactionPane(layout.panes[id], defaults[id]);
  }
  const file = layoutPath(fid);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, `${JSON.stringify(next, null, 2)}\n`, "utf8");
}

export async function writeUserFactionPageLayout(
  factionId: string,
  userId: string,
  layout: FactionPageLayout,
  opts?: { slug?: string | null }
): Promise<void> {
  /** Бездна — пишем shared-файл, чтобы состав видел то же, что Keech. */
  if (isNoraFactionSlug(opts?.slug)) {
    await writeFactionPageLayout(factionId, layout, opts);
    return;
  }
  const fid = safeId(factionId);
  const uid = safeId(userId);
  if (!fid || !uid) return;
  const defaults = paneDefaultsForSlug(opts?.slug);
  const next = emptyLayoutForSlug(opts?.slug);
  next.updatedAt = new Date().toISOString();
  for (const id of FACTION_PANE_IDS) {
    next.panes[id] = clampFactionPane(layout.panes[id], defaults[id]);
  }
  const file = userLayoutPath(fid, uid);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, `${JSON.stringify(next, null, 2)}\n`, "utf8");
}
