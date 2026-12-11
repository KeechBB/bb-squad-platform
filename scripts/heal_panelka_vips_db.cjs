#!/usr/bin/env node
/**
 * Cron heal: active PanelkaVipGrant → Admins.cfg QueuePriority.
 * Expire past endsAt, then rewrite any missing / stale until= lines.
 *
 * Usage: node scripts/heal_panelka_vips_db.cjs
 */
const { PrismaClient } = require("@prisma/client");
const { spawnSync } = require("child_process");
const path = require("path");

const ROOT = process.cwd();
const p = new PrismaClient();
const py = path.join(ROOT, "scripts", ".venv-collector", "bin", "python");
const script = path.join(ROOT, "scripts", "panelka_rcon.py");

function run(cmdArgs, extra) {
  const env = { ...process.env };
  if (extra) env.PANELKA_JSON = JSON.stringify(extra);
  const r = spawnSync(py, [script, ...cmdArgs], {
    cwd: ROOT,
    env,
    encoding: "utf8",
    timeout: 90000,
  });
  const text = (r.stdout || "").trim();
  const lines = text.split(/\r?\n/).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].startsWith("{")) continue;
    try {
      return JSON.parse(lines[i]);
    } catch {
      /* continue */
    }
  }
  throw new Error((text || r.stderr || "empty").slice(0, 500));
}

function untilOf(row) {
  if (row.forever) return "forever";
  if (row.endsAt) return new Date(row.endsAt).toISOString().slice(0, 10);
  return "forever";
}

async function main() {
  const now = new Date();
  let expired = 0;
  const due = await p.panelkaVipGrant.findMany({
    where: { active: true, forever: false, endsAt: { lte: now } },
    select: { id: true, steamId: true },
  });
  for (const row of due) {
    try {
      run(["vip-remove", row.steamId]);
    } catch {
      /* cfg may already be clean */
    }
    await p.panelkaVipGrant.update({
      where: { id: row.id },
      data: {
        active: false,
        revokedAt: now,
        revokedByNick: "auto-expire",
      },
    });
    expired += 1;
  }

  const active = await p.panelkaVipGrant.findMany({
    where: { active: true },
    orderBy: { createdAt: "desc" },
  });
  const list = run(["vips-list"]);
  if (!list.ok) throw new Error(list.error || "vips-list fail");
  const bySteam = new Map(
    (list.vips || []).map((v) => [v.steamId, v])
  );

  // BB / HIVE members → both publics; everyone else → PB1
  const bothSteam = new Set();
  const vipSteams = [...new Set(active.map((r) => r.steamId).filter(Boolean))];
  if (vipSteams.length) {
    const mems = await p.clanMember.findMany({
      where: { user: { steamId: { in: vipSteams } } },
      select: {
        user: { select: { steamId: true } },
        clan: { select: { tag: true } },
      },
    });
    for (const m of mems) {
      const tag = String(m.clan?.tag || "")
        .trim()
        .toUpperCase()
        .replace(/[•\s]/g, "");
      if (tag === "BB" || tag.includes("HIVE")) {
        bothSteam.add(m.user.steamId);
      }
    }
  }

  let healed = 0;
  let refreshed = 0;
  const seen = new Set();
  for (const row of active) {
    if (seen.has(row.steamId)) continue;
    seen.add(row.steamId);
    const until = untilOf(row);
    const cfg = bySteam.get(row.steamId);
    const scope = bothSteam.has(row.steamId) ? "both" : "pb1";
    const needWrite =
      !cfg ||
      String(cfg.until || "").trim() !== until ||
      String(cfg.scope || "") !== scope ||
      (until === "forever" && String(cfg.until || "") !== "forever");
    if (!needWrite) continue;
    run(["vip-add", row.steamId], {
      byNick: row.byNick || "heal-db",
      until,
      granted: new Date(row.startsAt).toISOString().slice(0, 19),
      note: row.note || "db-heal",
      scope,
    });
    if (!cfg) healed += 1;
    else refreshed += 1;
  }

  console.log(
    JSON.stringify({
      ok: true,
      expired,
      healed,
      refreshed,
      active: seen.size,
      checkedAt: new Date().toISOString(),
    })
  );
  await p.$disconnect();
}

main().catch(async (e) => {
  console.error(String(e && e.stack ? e.stack : e));
  await p.$disconnect();
  process.exit(1);
});
