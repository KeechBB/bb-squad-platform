type Bucket = { n: number; reset: number };

const buckets = new Map<string, Bucket>();

/** Simple per-process limit. Cluster has 4 workers, so the real cap is about 4x. */
export function rateLimitOk(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const cur = buckets.get(key);
  if (!cur || cur.reset <= now) {
    buckets.set(key, { n: 1, reset: now + windowMs });
    if (buckets.size > 20_000) {
      for (const [k, v] of buckets) {
        if (v.reset <= now) buckets.delete(k);
      }
    }
    return true;
  }
  if (cur.n >= limit) return false;
  cur.n += 1;
  return true;
}

export function clientIp(req: Request): string {
  const real = req.headers.get("x-real-ip")?.trim();
  if (real) return real;
  const xf = (req.headers.get("x-forwarded-for") || "").split(",")[0]?.trim();
  return xf || "unknown";
}
