/**
 * Разовый форс джекпота на следующее открытие кейса.
 * Файл: data/case-force-jackpot.json — после срабатывания запись снимается.
 */
import fs from "fs";
import path from "path";

type ForceFile = {
  steamIds?: string[];
  userIds?: string[];
};

function forcePath() {
  return path.join(process.cwd(), "data", "case-force-jackpot.json");
}

function readForce(): ForceFile {
  try {
    const raw = fs.readFileSync(forcePath(), "utf8");
    const j = JSON.parse(raw) as ForceFile;
    return {
      steamIds: Array.isArray(j.steamIds) ? j.steamIds.map(String) : [],
      userIds: Array.isArray(j.userIds) ? j.userIds.map(String) : [],
    };
  } catch {
    return { steamIds: [], userIds: [] };
  }
}

function writeForce(data: ForceFile) {
  const dir = path.dirname(forcePath());
  fs.mkdirSync(dir, { recursive: true });
  const clean: ForceFile = {
    steamIds: [...new Set((data.steamIds || []).filter(Boolean))],
    userIds: [...new Set((data.userIds || []).filter(Boolean))],
  };
  if (!clean.steamIds?.length && !clean.userIds?.length) {
    try {
      fs.unlinkSync(forcePath());
    } catch {
      fs.writeFileSync(forcePath(), JSON.stringify({ steamIds: [], userIds: [] }, null, 2));
    }
    return;
  }
  fs.writeFileSync(forcePath(), JSON.stringify(clean, null, 2), "utf8");
}

/** true = этот спин должен выдать джекпот; флаг снят. */
export function consumeForceJackpot(opts: {
  userId: string;
  steamId: string;
}): boolean {
  const data = readForce();
  const steams = data.steamIds || [];
  const users = data.userIds || [];
  const hitSteam = steams.includes(opts.steamId);
  const hitUser = users.includes(opts.userId);
  if (!hitSteam && !hitUser) return false;
  writeForce({
    steamIds: steams.filter((s) => s !== opts.steamId),
    userIds: users.filter((u) => u !== opts.userId),
  });
  return true;
}

export function armForceJackpot(opts: {
  steamId?: string;
  userId?: string;
}): void {
  const data = readForce();
  if (opts.steamId) data.steamIds = [...(data.steamIds || []), opts.steamId];
  if (opts.userId) data.userIds = [...(data.userIds || []), opts.userId];
  writeForce(data);
}
