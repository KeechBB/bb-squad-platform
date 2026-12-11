/** UI filter for public servers in admin logs (Глаз бога / жалобы / модлог). */

export type PublicServerFilter = "" | "PB1" | "PB2";

/** TPUB1/PB1 → PB1, TPUB2/PB2 → PB2, else uppercased key. */
export function normalizePublicServerKey(raw: string | null | undefined): string {
  const k = String(raw || "")
    .trim()
    .toUpperCase();
  if (k === "TPUB1" || k === "PUB" || k === "TPUB" || k === "PUBLIC") return "PB1";
  if (k === "TPUB2") return "PB2";
  return k;
}

export function publicServerTagClass(raw: string | null | undefined): string {
  const k = normalizePublicServerKey(raw);
  if (k === "PB2") return "journal-msg-tag journal-msg-tag--pb2";
  if (k === "PB1") return "journal-msg-tag journal-msg-tag--pb1";
  return "journal-msg-tag";
}

export function matchesPublicServerFilter(
  rowKey: string | null | undefined,
  filter: PublicServerFilter
): boolean {
  if (!filter) return true;
  return normalizePublicServerKey(rowKey) === filter;
}

export const PUBLIC_SERVER_FILTER_OPTS: {
  value: PublicServerFilter;
  label: string;
  className: string;
}[] = [
  { value: "", label: "PB1+PB2", className: "" },
  { value: "PB1", label: "PB1", className: "is-pb1" },
  { value: "PB2", label: "PB2", className: "is-pb2" },
];
