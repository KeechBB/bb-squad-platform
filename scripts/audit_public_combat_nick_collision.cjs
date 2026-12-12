#!/usr/bin/env node
/**
 * Audit: public combat «Катки» vs Steam ladder (s#steam).
 *
 * Old bug: SteamNickHistory aliases looked up without steamId merged foreign
 * plain-nick ladder rows (Игорь / Никита / Саня…). Combat must match s#steam.
 *
 * Usage (on VPS, cwd = platform root):
 *   node scripts/audit_public_combat_nick_collision.cjs
 *   node scripts/audit_public_combat_nick_collision.cjs --min-delta 5
 *   node scripts/audit_public_combat_nick_collision.cjs --json /tmp/combat-nick-audit.json
 *   node scripts/audit_public_combat_nick_collision.cjs --fail   # exit 1 if any Δ>=min
 *
 * Optional: --purge-cache  delete data/cache/panelka-pb1-stats/<steam>.json for hits
 */
const fs = require("fs");
const path = require("path");

const ROOT = process.cwd();
const LADDER = path.join(ROOT, "data/public/rp-ladder.json");
const CACHE_DIR = path.join(ROOT, "data/cache/panelka-pb1-stats");

function argVal(flag, fallback = null) {
  const i = process.argv.indexOf(flag);
  if (i < 0) return fallback;
  return process.argv[i + 1] ?? fallback;
}
function hasFlag(flag) {
  return process.argv.includes(flag);
}

function nickKey(n) {
  return String(n || "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

function stripLeadingClanTag(n) {
  return String(n || "")
    .trim()
    .replace(/^\[[^\]]+\]\s*/u, "")
    .replace(/^\([^)]+\)\s*/u, "")
    .trim();
}

function matchIds(row) {
  const out = new Set();
  for (const m of row?.matches || []) {
    if (m?.id) out.add(String(m.id));
  }
  return out;
}

async function main() {
  const minDelta = Math.max(1, Number(argVal("--min-delta", "1")) || 1);
  const jsonOut = argVal("--json", null);
  const fail = hasFlag("--fail");
  const purge = hasFlag("--purge-cache");
  const topN = Math.max(5, Number(argVal("--top", "40")) || 40);

  if (!fs.existsSync(LADDER)) {
    console.error(JSON.stringify({ ok: false, error: `missing ${LADDER}` }));
    process.exit(2);
  }

  const { PrismaClient } = require("@prisma/client");
  const prisma = new PrismaClient();
  const ladder = JSON.parse(fs.readFileSync(LADDER, "utf8"));
  const players = ladder.players || {};

  const users = (
    await prisma.user.findMany({
      select: { nick: true, steamId: true, steamName: true, name: true },
    })
  ).filter((u) => /^7656\d{13}$/.test(String(u.steamId || "").trim()));

  const histAll = await prisma.steamNickHistory.findMany({
    select: { steamId: true, nick: true },
  });
  const histBySteam = new Map();
  for (const h of histAll) {
    if (!histBySteam.has(h.steamId)) histBySteam.set(h.steamId, []);
    histBySteam.get(h.steamId).push(h);
  }

  function plainNickRow(alias) {
    const raw = String(alias || "").trim();
    if (!raw) return null;
    const keys = [];
    const nk = nickKey(raw);
    const sk = nickKey(stripLeadingClanTag(raw));
    if (nk) keys.push(nk);
    if (sk && sk !== nk) keys.push(sk);
    for (const k of keys) {
      if (players[k]) return { key: k, row: players[k] };
    }
    for (const [pk, p] of Object.entries(players)) {
      if (pk.startsWith("s#") || pk.startsWith("angel#")) continue;
      const pnk = nickKey(pk) || nickKey(p.nick);
      if (keys.includes(pnk)) return { key: pk, row: p };
    }
    return null;
  }

  const polluted = [];
  let checked = 0;

  for (const u of users) {
    const sid = String(u.steamId).trim();
    checked += 1;
    const steamRow = players[`s#${sid}`] || players[`angel#${sid}`] || null;
    const steamIds = matchIds(steamRow);
    const steamCount = steamIds.size;

    const aliases = new Set();
    for (const n of [u.nick, u.steamName, u.name]) {
      if (n) aliases.add(String(n).trim());
    }
    for (const h of histBySteam.get(sid) || []) {
      if (h.nick) aliases.add(h.nick);
    }

    const union = new Set(steamIds);
    const foreign = [];
    for (const alias of aliases) {
      const hit = plainNickRow(alias);
      if (!hit) continue;
      if (hit.key === `s#${sid}` || hit.key === `angel#${sid}`) continue;
      const rowSid = String(hit.row.steamId || "").trim();
      if (rowSid && rowSid === sid) {
        for (const id of matchIds(hit.row)) union.add(id);
        continue;
      }
      const ids = matchIds(hit.row);
      let addedForeign = 0;
      for (const id of ids) {
        if (!steamIds.has(id)) {
          union.add(id);
          addedForeign += 1;
        }
      }
      if (addedForeign > 0 || (ids.size > 0 && steamCount === 0 && !rowSid)) {
        const ownedByOther =
          (rowSid && rowSid !== sid) ||
          (!rowSid && ids.size > 0 && ![...ids].every((id) => steamIds.has(id)));
        if (ownedByOther || (addedForeign > 0 && (!rowSid || rowSid !== sid))) {
          foreign.push({
            alias,
            ladderKey: hit.key,
            ladderNick: hit.row.nick,
            ladderSteam: rowSid || null,
            foreignMatches: addedForeign || ids.size,
            totalOnNick: ids.size,
          });
        }
      }
    }

    const oldMerged = union.size;
    const delta = oldMerged - steamCount;
    if (foreign.length && Math.abs(delta) >= minDelta) {
      polluted.push({
        nick: u.nick,
        steamId: sid,
        steamMatches: steamCount,
        oldMergedMatches: oldMerged,
        delta,
        foreign: foreign.slice(0, 8),
      });
    }
  }

  polluted.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));

  let purged = 0;
  if (purge) {
    for (const p of polluted) {
      const f = path.join(CACHE_DIR, `${p.steamId}.json`);
      try {
        fs.unlinkSync(f);
        purged += 1;
      } catch {
        /* missing ok */
      }
    }
  }

  const report = {
    // ok=false means nick-collision *risk* still exists in ladder data.
    // With Steam-first combat code this is expected; --fail is for regression
    // watches / after suspect deploys that touch publicCombat/publicRp.
    ok: polluted.length === 0,
    checked,
    minDelta,
    riskCount: polluted.length,
    pollutedCount: polluted.length,
    deltaGe5: polluted.filter((p) => Math.abs(p.delta) >= 5).length,
    deltaGe20: polluted.filter((p) => Math.abs(p.delta) >= 20).length,
    purged: purge ? purged : undefined,
    top: polluted.slice(0, topN).map((p) => ({
      nick: p.nick,
      steamId: p.steamId,
      steam: p.steamMatches,
      oldBugMerge: p.oldMergedMatches,
      delta: p.delta,
      foreign: (p.foreign || []).map(
        (f) => `${f.alias}→${f.ladderKey}(+${f.foreignMatches})`
      ),
    })),
    note:
      "steam = s# ladder (canon for Катки/история). oldBugMerge = nick-history merge without Steam — the 2026-12 bug. Non-zero riskCount is OK while colliding plain nicks exist; combat code must stay Steam-first.",
  };

  if (jsonOut) {
    fs.writeFileSync(
      jsonOut,
      JSON.stringify({ ...report, polluted }, null, 2)
    );
    report.jsonOut = jsonOut;
  }

  console.log(JSON.stringify(report, null, 2));
  await prisma.$disconnect();
  if (fail && polluted.length) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
