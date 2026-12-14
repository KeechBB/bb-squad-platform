/** Client-safe: куда клановый VIP (QueuePriority) реально пишется. */

export type ClanVipServersScope = "pb1" | "pb2" | "both";

/** BB и HIVE → оба паблика; остальные кланы → только PB1. */
export function clanVipServersScope(
  tag: string | null | undefined
): ClanVipServersScope {
  const t = String(tag || "")
    .trim()
    .toUpperCase()
    .replace(/[•\s]/g, "");
  if (t === "BB" || t.includes("HIVE")) return "both";
  return "pb1";
}

/** Подпись для UI: «на все сервера» / «только PB1». */
export function clanVipServersScopeUiLabel(
  tag: string | null | undefined
): string {
  return clanVipServersScope(tag) === "both" ? "на все сервера" : "только PB1";
}

export function clanVipServersScopeShort(
  tag: string | null | undefined
): string {
  return clanVipServersScope(tag) === "both" ? "PB1+PB2" : "PB1";
}
