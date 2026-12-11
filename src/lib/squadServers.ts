/** Training dedicated servers — same ingest/attendance semantics. TR3–TR5 are our arenas too. */

export const TRAINING_SERVER_KEYS = ["TR1", "TR2", "TR3", "TR4", "TR5"] as const;

export type TrainingServerKey = (typeof TRAINING_SERVER_KEYS)[number];

/** Public servers (UI: PB1/PB2, DB/collector: TPUB1/TPUB2). */
export const PUBLIC_SERVER_KEYS = ["TPUB1", "PB1", "TPUB2", "PB2"] as const;

/** Keys accepted in PublicMatch / session / RP history filters. */
export const PUBLIC_MATCH_SERVER_KEYS = [
  "TPUB1",
  "PB1",
  "PUB",
  "TPUB2",
  "PB2",
] as const;

export type PublicServerUiLabel = "PB1" | "PB2";

export function isTrainingServerKey(key: string | null | undefined): boolean {
  const k = (key || "").trim().toUpperCase();
  return (TRAINING_SERVER_KEYS as readonly string[]).includes(k);
}

export function isPublicServerKey(key: string | null | undefined): boolean {
  const k = (key || "").trim().toUpperCase();
  return (
    k === "TPUB1" ||
    k === "PB1" ||
    k === "TPUB2" ||
    k === "PB2" ||
    k === "PUB"
  );
}

/** Canon UI label: PB1 (голубой) / PB2 (янтарный). */
export function publicServerUiLabel(
  serverKey: string | null | undefined
): PublicServerUiLabel | null {
  const k = (serverKey || "").trim().toUpperCase();
  if (k === "TPUB1" || k === "PB1" || k === "PUB") return "PB1";
  if (k === "TPUB2" || k === "PB2") return "PB2";
  if (k.endsWith("-PB2") || k.includes("PB2")) return "PB2";
  return null;
}

/** CSS class for server chip — keep in sync with `.pb-server-chip--*` in globals.css. */
export function publicServerChipClass(
  serverKeyOrLabel: string | null | undefined
): string {
  const label =
    publicServerUiLabel(serverKeyOrLabel) ||
    (String(serverKeyOrLabel || "").trim().toUpperCase() === "PB2"
      ? "PB2"
      : String(serverKeyOrLabel || "").trim().toUpperCase() === "PB1"
        ? "PB1"
        : null);
  if (label === "PB1") return "pb-server-chip pb-server-chip--pb1";
  if (label === "PB2") return "pb-server-chip pb-server-chip--pb2";
  return "pb-server-chip";
}

export function publicMatchServerOrFilter(): { serverKey: string }[] {
  return PUBLIC_MATCH_SERVER_KEYS.map((serverKey) => ({ serverKey }));
}

export function normalizeTrainingServerKey(
  key: string | null | undefined
): TrainingServerKey | null {
  const k = (key || "").trim().toUpperCase();
  if ((TRAINING_SERVER_KEYS as readonly string[]).includes(k)) {
    return k as TrainingServerKey;
  }
  return null;
}
