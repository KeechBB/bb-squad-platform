#!/usr/bin/env node
/**
 * One-shot: split Admins.PB1/PB2 + migrate VIP scopes.
 * Default → pb1; members of BB / HIVE → both.
 *
 * Usage (on VPS): node scripts/migrate_vip_scopes_pb1.cjs
 */
const { PrismaClient } = require("@prisma/client");
const { spawnSync } = require("child_process");
const path = require("path");

const ROOT = process.cwd();
const p = new PrismaClient();
const py = path.join(ROOT, "scripts", ".venv-collector", "bin", "python");
const script = path.join(ROOT, "scripts", "panelka_rcon.py");

function clanBoth(tag) {
  const t = String(tag || "")
    .trim()
    .toUpperCase()
    .replace(/[•\s]/g, "");
  return t === "BB" || t.includes("HIVE");
}

function run(cmdArgs, extra, timeoutMs = 120000) {
  const env = { ...process.env };
  if (extra) env.PANELKA_JSON = JSON.stringify(extra);
  const r = spawnSync(py, [script, ...cmdArgs], {
    cwd: ROOT,
    env,
    encoding: "utf8",
    timeout: timeoutMs,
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
  throw new Error((text || r.stderr || "empty").slice(0, 800));
}

async function main() {
  const split = run(["vip-admins-split"]);
  if (!split.ok) throw new Error(split.error || "vip-admins-split fail");

  const members = await p.clanMember.findMany({
    where: {
      OR: [
        { clan: { tag: { equals: "BB", mode: "insensitive" } } },
        { clan: { tag: { contains: "HIVE", mode: "insensitive" } } },
      ],
    },
    select: {
      user: { select: { steamId: true } },
      clan: { select: { tag: true } },
    },
  });

  const scopeMap = {};
  let bothCount = 0;
  for (const m of members) {
    const sid = String(m.user?.steamId || "");
    if (!/^7656\d{13}$/.test(sid)) continue;
    if (!clanBoth(m.clan.tag)) continue;
    scopeMap[sid] = "both";
    bothCount += 1;
  }

  const migrated = run(
    ["vip-migrate-scopes"],
    { scopeMap, defaultScope: "pb1" },
    180000
  );
  if (!migrated.ok) throw new Error(migrated.error || "vip-migrate-scopes fail");

  console.log(
    JSON.stringify(
      {
        ok: true,
        split,
        bothMembers: bothCount,
        scopeMapSize: Object.keys(scopeMap).length,
        migrated,
        at: new Date().toISOString(),
      },
      null,
      2
    )
  );
  await p.$disconnect();
}

main().catch(async (e) => {
  console.error(String(e && e.stack ? e.stack : e));
  await p.$disconnect();
  process.exit(1);
});
