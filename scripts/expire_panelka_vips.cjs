#!/usr/bin/env node
/**
 * Снимает просроченные VIP (PanelkaVipGrant: active + !forever + endsAt <= now).
 * Клановые / бессрочные (forever=true) не трогает.
 * Пишет vip-remove в Admins.cfg (PB1/PB2 по scope).
 *
 * Cron: каждую минуту (см. deploy.sh → /etc/cron.d/bb-panelka-vip-expire).
 */
const { PrismaClient } = require("@prisma/client");
const { spawnSync } = require("child_process");
const path = require("path");

const ROOT = process.cwd();
const p = new PrismaClient();
const py = path.join(ROOT, "scripts", ".venv-collector", "bin", "python");
const script = path.join(ROOT, "scripts", "panelka_rcon.py");

function run(cmdArgs) {
  const r = spawnSync(py, [script, ...cmdArgs], {
    cwd: ROOT,
    env: process.env,
    encoding: "utf8",
    timeout: 60000,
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
  return { ok: false, error: (text || r.stderr || "empty").slice(0, 300) };
}

async function main() {
  const now = new Date();
  const due = await p.panelkaVipGrant.findMany({
    where: { active: true, forever: false, endsAt: { lte: now } },
    select: { id: true, steamId: true, endsAt: true, note: true },
  });
  let expired = 0;
  const errors = [];
  for (const row of due) {
    try {
      const cfg = run(["vip-remove", row.steamId]);
      if (!cfg?.ok) {
        errors.push({ steamId: row.steamId, error: cfg?.error || "vip-remove" });
      }
    } catch (e) {
      errors.push({
        steamId: row.steamId,
        error: e instanceof Error ? e.message : String(e),
      });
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
  console.log(
    JSON.stringify({
      ok: true,
      expired,
      checked: due.length,
      errors: errors.length ? errors.slice(0, 10) : undefined,
      at: now.toISOString(),
    }),
  );
  await p.$disconnect();
}

main().catch(async (e) => {
  console.error(String(e && e.stack ? e.stack : e));
  await p.$disconnect();
  process.exit(1);
});
