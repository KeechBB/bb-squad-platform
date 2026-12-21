"use client";

import { useEffect, useId, useMemo, useState } from "react";
import Link from "next/link";
import { KIT_SLICE_COLORS, STANDARD_KITS } from "@/lib/squadKits";
import { useFitTablePage } from "@/lib/useFitTablePage";
import { DraggableModal } from "@/components/DraggableModal";
import { BdAmount } from "@/components/BdMark";

type WeekRow = {
  factionId: string;
  name: string;
  color: string;
  week: string;
  people: number;
  perMatch: number | null;
  kd: number | null;
};

type GrowthRow = {
  order: number;
  userId: string;
  nick: string;
  name: string;
  role: string;
  live: boolean;
  level: number | null;
  delta: number | null;
  yesterday: number | null;
};

function fmt(v: number | null, digits: number): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return v.toFixed(digits).replace(".", ",");
}

function bestValue(rows: WeekRow[], key: "people" | "perMatch" | "kd"): number | null {
  let best: number | null = null;
  for (const row of rows) {
    const v = row[key];
    if (v == null || !Number.isFinite(v) || v <= 0) continue;
    if (best == null || v > best) best = v;
  }
  return best;
}

function isBest(v: number | null, best: number | null): boolean {
  return best != null && v != null && v === best;
}

function Pager({
  safePage,
  pageCount,
  goPrev,
  goNext,
}: {
  safePage: number;
  pageCount: number;
  goPrev: () => void;
  goNext: () => void;
}) {
  if (pageCount <= 1) return null;
  return (
    <div className="faction-roster-pager">
      <button type="button" className="btn" disabled={safePage <= 0} onClick={goPrev}>
        Назад
      </button>
      <span className="muted">
        {safePage + 1} / {pageCount}
      </span>
      <button type="button" className="btn" disabled={safePage >= pageCount - 1} onClick={goNext}>
        Дальше
      </button>
    </div>
  );
}

export function FactionWeekBoard({
  slug,
  kind,
  loadKey,
}: {
  slug: string;
  kind: "cw" | "train";
  loadKey: number;
}) {
  const [rows, setRows] = useState<WeekRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const page = useFitTablePage(rows.length, loadKey > 0 && !loading);
  const visible = rows.slice(page.safePage * page.pageSize, page.safePage * page.pageSize + page.pageSize);
  const bestPeople = bestValue(rows, "people");
  const bestAvg = bestValue(rows, "perMatch");
  const bestKd = bestValue(rows, "kd");

  useEffect(() => {
    if (loadKey < 1) return;
    const ctrl = new AbortController();
    setLoading(true);
    setError("");
    void (async () => {
      try {
        const res = await fetch(`/api/factions/${encodeURIComponent(slug)}/week?kind=${kind}`, {
          cache: "no-store",
          signal: ctrl.signal,
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string; rows?: WeekRow[] };
        if (!res.ok) {
          setError(data.error || "Не удалось загрузить таблицу");
          return;
        }
        setRows(Array.isArray(data.rows) ? data.rows : []);
        page.setPage(0);
      } catch (err) {
        if ((err as { name?: string }).name === "AbortError") return;
        setError("Сеть недоступна");
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    })();
    return () => ctrl.abort();
  }, [slug, kind, loadKey]);

  if (loadKey < 1) {
    return (
      <p className="muted faction-stat-note">
        {kind === "cw"
          ? "Нажми «Участие КВ», чтобы загрузить последние 7 дней."
          : "Нажми «Тренировки», чтобы загрузить последние 7 дней."}
      </p>
    );
  }

  const avgTitle = kind === "cw" ? "На матч" : "На матч в день";
  const peopleTitle = kind === "cw" ? "Людей на КВ" : "Людей за 7 дней";

  return (
    <div className="faction-online">
      {error ? <p className="error">{error}</p> : null}
      {loading && rows.length === 0 ? <p className="muted">Считаю 7 дней…</p> : null}
      <div className="faction-online-fit" ref={page.fitRef}>
        <table className="admin-table faction-stat-table faction-week-table">
          <thead>
            <tr>
              <th>Фракция</th>
              <th>7 дней</th>
              <th>{peopleTitle}</th>
              <th>{avgTitle}</th>
              <th>Средний KD</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((r) => (
              <tr key={r.factionId}>
                <td className="faction-name-cell" style={{ color: r.color }}>
                  {r.name}
                </td>
                <td>{r.week}</td>
                <td className={isBest(r.people, bestPeople) ? "faction-best" : undefined}>{r.people}</td>
                <td className={isBest(r.perMatch, bestAvg) ? "faction-best" : undefined}>{fmt(r.perMatch, 1)}</td>
                <td className={isBest(r.kd, bestKd) ? "faction-best" : undefined}>{fmt(r.kd, 2)}</td>
              </tr>
            ))}
            {!loading && visible.length === 0 ? (
              <tr>
                <td colSpan={5} className="muted">
                  Фракций пока нет.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      <Pager
        safePage={page.safePage}
        pageCount={page.pageCount}
        goPrev={page.goPrev}
        goNext={page.goNext}
      />
    </div>
  );
}

type GrowthSortKey = "order" | "nick" | "role" | "level" | "delta";

const GROWTH_COLUMNS: { key: GrowthSortKey; label: string; title?: string }[] = [
  { key: "order", label: "№" },
  { key: "nick", label: "Ник" },
  { key: "role", label: "Основная роль" },
  { key: "level", label: "Уровень" },
  {
    key: "delta",
    label: "Динамика",
    title: "Изменение уровня основной роли относительно вчерашнего дня",
  },
];

function growthCompare(a: GrowthRow, b: GrowthRow, key: GrowthSortKey, dir: "asc" | "desc") {
  const num = (v: number | null) => (v == null || !Number.isFinite(v) ? null : v);
  let cmp = 0;
  if (key === "order") cmp = a.order - b.order;
  else if (key === "nick") cmp = a.nick.localeCompare(b.nick, "ru", { sensitivity: "base" });
  else if (key === "role") cmp = a.role.localeCompare(b.role, "ru", { sensitivity: "base" });
  else {
    const va = num(key === "level" ? a.level : a.delta);
    const vb = num(key === "level" ? b.level : b.delta);
    if (va == null && vb == null) cmp = 0;
    else if (va == null) return 1;
    else if (vb == null) return -1;
    else cmp = va - vb;
  }
  if (cmp === 0) return a.order - b.order;
  return dir === "asc" ? cmp : -cmp;
}

function deltaText(row: GrowthRow): string {
  if (row.delta == null) return "—";
  const body = Math.abs(row.delta).toFixed(2).replace(".", ",");
  if (row.delta > 0) return `+${body}`;
  if (row.delta < 0) return `−${body}`;
  return body;
}

function deltaTip(row: GrowthRow): string {
  if (!row.live) return "У этой роли лестница ещё в разработке.";
  if (row.level == null) return "Лестница есть, уровень ещё на калибровке.";
  if (row.yesterday == null || row.delta == null) {
    return "Изменение уровня относительно вчерашнего дня. Вчерашнего снимка ещё нет, цифра появится завтра.";
  }
  return `Изменение уровня относительно вчерашнего дня. Вчера ${fmt(row.yesterday, 2)}, сегодня ${fmt(row.level, 2)}.`;
}

export function FactionGrowthBoard({ slug, loadKey }: { slug: string; loadKey: number }) {
  const [rows, setRows] = useState<GrowthRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [sortKey, setSortKey] = useState<GrowthSortKey>("order");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const sorted = useMemo(
    () => [...rows].sort((a, b) => growthCompare(a, b, sortKey, sortDir)),
    [rows, sortKey, sortDir]
  );
  const page = useFitTablePage(sorted.length, loadKey > 0 && !loading);
  const visible = sorted.slice(page.safePage * page.pageSize, page.safePage * page.pageSize + page.pageSize);

  function onSort(key: GrowthSortKey) {
    if (sortKey === key) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(key);
      setSortDir(key === "level" || key === "delta" ? "desc" : "asc");
    }
    page.setPage(0);
  }

  useEffect(() => {
    if (loadKey < 1) return;
    const ctrl = new AbortController();
    setLoading(true);
    setError("");
    void (async () => {
      try {
        const res = await fetch(`/api/factions/${encodeURIComponent(slug)}/growth`, {
          cache: "no-store",
          signal: ctrl.signal,
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string; rows?: GrowthRow[] };
        if (!res.ok) {
          setError(data.error || "Не удалось загрузить развитие");
          return;
        }
        setRows(Array.isArray(data.rows) ? data.rows : []);
        page.setPage(0);
      } catch (err) {
        if ((err as { name?: string }).name === "AbortError") return;
        setError("Сеть недоступна");
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    })();
    return () => ctrl.abort();
  }, [slug, loadKey]);

  if (loadKey < 1) {
    return <p className="muted faction-stat-note">Нажми «Развитие», чтобы загрузить состав.</p>;
  }

  return (
    <div className="faction-online">
      {error ? <p className="error">{error}</p> : null}
      {loading && rows.length === 0 ? <p className="muted">Считаю развитие…</p> : null}
      <div className="faction-online-fit" ref={page.fitRef}>
        <table className="admin-table faction-stat-table">
          <thead>
            <tr>
              {GROWTH_COLUMNS.map((col) => {
                const on = sortKey === col.key;
                return (
                  <th
                    key={col.key}
                    className={col.key === "delta" ? "faction-dyn-h" : undefined}
                    aria-sort={on ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
                  >
                    <button
                      type="button"
                      className={`faction-roster-sort${on ? " is-on" : ""}`}
                      title={col.title}
                      onClick={() => onSort(col.key)}
                    >
                      {col.label}
                      {on ? (sortDir === "asc" ? " ↑" : " ↓") : ""}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {visible.map((r) => (
              <tr key={r.userId}>
                <td>{r.order}</td>
                <td>
                  {r.nick}
                  {r.name ? <span className="muted"> {r.name}</span> : null}
                </td>
                <td>{r.role}</td>
                <td>{r.live && r.level != null ? fmt(r.level, 2) : "—"}</td>
                <td title={deltaTip(r)}>{deltaText(r)}</td>
              </tr>
            ))}
            {!loading && visible.length === 0 ? (
              <tr>
                <td colSpan={5} className="muted">
                  В составе пока никого.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      <Pager
        safePage={page.safePage}
        pageCount={page.pageCount}
        goPrev={page.goPrev}
        goNext={page.goNext}
      />
    </div>
  );
}

type RolePlayer = { userId: string; nick: string; hours: number; sec: number };
type RoleSlice = {
  kit: string;
  sec?: number;
  players?: number;
  pct: number;
  roster?: RolePlayer[];
};

function kitColor(kit: string): string {
  const i = (STANDARD_KITS as readonly string[]).indexOf(kit);
  return KIT_SLICE_COLORS[(i < 0 ? 0 : i) % KIT_SLICE_COLORS.length];
}

/** Вес кольца: только время основной роли (sec). Деплои / headcount не используем. */
function roleWeight(row: RoleSlice): number {
  if (typeof row.sec === "number" && row.sec > 0) return row.sec;
  return Math.max(0, row.pct);
}

function ringSlice(cx: number, cy: number, rOuter: number, rInner: number, a0: number, a1: number): string {
  const sweep = a1 - a0;
  const large = sweep > Math.PI ? 1 : 0;
  const x0o = cx + rOuter * Math.cos(a0);
  const y0o = cy + rOuter * Math.sin(a0);
  const x1o = cx + rOuter * Math.cos(a1);
  const y1o = cy + rOuter * Math.sin(a1);
  const x0i = cx + rInner * Math.cos(a1);
  const y0i = cy + rInner * Math.sin(a1);
  const x1i = cx + rInner * Math.cos(a0);
  const y1i = cy + rInner * Math.sin(a0);
  return [
    `M ${x0o} ${y0o}`,
    `A ${rOuter} ${rOuter} 0 ${large} 1 ${x1o} ${y1o}`,
    `L ${x0i} ${y0i}`,
    `A ${rInner} ${rInner} 0 ${large} 0 ${x1i} ${y1i}`,
    "Z",
  ].join(" ");
}

function roleDonut(
  rows: RoleSlice[],
  cx: number,
  cy: number,
  rOuter: number,
  rInner: number
): { d: string; color: string; kit: string; pct: number; weight: number }[] {
  if (!rows.length) return [];
  const total = rows.reduce((s, r) => s + roleWeight(r), 0) || 1;
  const full = Math.PI * 2;
  let angle = -Math.PI / 2;
  const gap = rows.length > 1 ? 0.035 : 0;
  const out: { d: string; color: string; kit: string; pct: number; weight: number }[] = [];
  rows.forEach((row) => {
    const w = roleWeight(row);
    const sweep = Math.max(0.02, (w / total) * (full - gap * rows.length));
    const a0 = angle;
    angle += sweep + gap;
    // Дуга на полный оборот в SVG не рисуется: начало совпадает с концом.
    const d =
      sweep >= full - 0.001
        ? `${ringSlice(cx, cy, rOuter, rInner, a0, a0 + Math.PI)} ${ringSlice(cx, cy, rOuter, rInner, a0 + Math.PI, a0 + full)}`
        : ringSlice(cx, cy, rOuter, rInner, a0, a0 + sweep);
    out.push({
      d,
      color: kitColor(row.kit),
      kit: row.kit,
      pct: row.pct,
      weight: w,
    });
  });
  return out;
}

type FactionPick = { slug: string; name: string; color: string };

export function FactionAnalytics({ slug, loadKey }: { slug: string; loadKey: number }) {
  const uid = useId().replace(/:/g, "");
  const [week, setWeek] = useState("");
  const [slices, setSlices] = useState<RoleSlice[]>([]);
  const [factions, setFactions] = useState<FactionPick[]>([]);
  const [pick, setPick] = useState(slug);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [hover, setHover] = useState<string | null>(null);
  const [openKit, setOpenKit] = useState<string | null>(null);
  const paths = useMemo(() => roleDonut(slices, 60, 60, 54, 28), [slices]);
  const active = paths.find((s) => s.kit === hover) || paths[0] || null;
  const picked = factions.find((f) => f.slug === pick);
  const openSlice = openKit ? slices.find((s) => s.kit === openKit) || null : null;
  const openRoster = openSlice?.roster || [];

  useEffect(() => {
    setPick(slug);
  }, [slug]);

  useEffect(() => {
    if (loadKey < 1) return;
    const ctrl = new AbortController();
    setLoading(true);
    setError("");
    void (async () => {
      try {
        const q = new URLSearchParams();
        if (pick && pick !== slug) q.set("faction", pick);
        const res = await fetch(`/api/factions/${encodeURIComponent(slug)}/analytics?${q}`, {
          cache: "no-store",
          signal: ctrl.signal,
        });
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
          week?: string;
          slices?: RoleSlice[];
          factions?: FactionPick[];
        };
        if (!res.ok) {
          setError(data.error || "Не удалось загрузить аналитику");
          return;
        }
        setWeek(data.week || "");
        setSlices(Array.isArray(data.slices) ? data.slices : []);
        setFactions(Array.isArray(data.factions) ? data.factions : []);
        setHover(null);
        setOpenKit(null);
      } catch (err) {
        if ((err as { name?: string }).name === "AbortError") return;
        setError("Сеть недоступна");
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    })();
    return () => ctrl.abort();
  }, [slug, loadKey, pick]);

  if (loadKey < 1) {
    return <p className="muted faction-stat-note">Нажми «Аналитика», чтобы загрузить роли.</p>;
  }

  const pct =
    active && (Number.isInteger(active.pct) ? `${active.pct}%` : `${active.pct.toFixed(1)}%`);
  const label = active ? (active.kit.length > 16 ? `${active.kit.slice(0, 15)}…` : active.kit) : "";

  return (
    <div className="faction-analytics">
      <div className="faction-analytics-bar">
        {week ? <p className="faction-analytics-week">{week}</p> : <span />}
        {factions.length > 0 ? (
          <label className="faction-analytics-pick">
            <select
              value={pick}
              style={{ color: picked?.color || "#f4f0e8" }}
              onChange={(e) => setPick(e.target.value)}
            >
              {factions.map((f) => (
                <option key={f.slug} value={f.slug}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>
      {error ? <p className="error">{error}</p> : null}
      {loading && slices.length === 0 ? <p className="muted">Считаю роли…</p> : null}
      {!loading && slices.length === 0 && !error ? (
        <p className="muted faction-stat-note">За последние 14 дней на TR1–TR5 ещё никто не играл.</p>
      ) : null}
      {slices.length > 0 ? (
        <div className="faction-analytics-stage" onMouseLeave={() => setHover(null)}>
          <svg
            className="faction-analytics-donut"
            viewBox="0 0 120 120"
            role="img"
            aria-label={
              active
                ? `${active.kit} ${pct} · основная роль по часам · клик = список`
                : "Основные роли по часам за 14 дней"
            }
          >
            <defs>
              <filter id={`faction-donut-${uid}`} x="-20%" y="-20%" width="140%" height="140%">
                <feGaussianBlur stdDeviation="0.6" result="b" />
                <feMerge>
                  <feMergeNode in="b" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>
            {paths.map((s) => {
              const on = hover === s.kit;
              const dim = hover != null && !on;
              return (
                <path
                  key={s.kit}
                  d={s.d}
                  fill={s.color}
                  opacity={dim ? 0.35 : 1}
                  filter={`url(#faction-donut-${uid})`}
                  className="faction-analytics-slice"
                  style={{ cursor: "pointer" }}
                  onMouseEnter={() => setHover(s.kit)}
                  onClick={() => setOpenKit(s.kit)}
                />
              );
            })}
            <circle cx="60" cy="60" r="24" className="profile-kits-donut-hole" />
            {active ? (
              <>
                <text x="60" y="56" textAnchor="middle" fontSize="11" className="faction-analytics-pct">
                  {pct}
                </text>
                <text x="60" y="68" textAnchor="middle" fontSize="5.2" className="faction-analytics-kit">
                  {label}
                </text>
              </>
            ) : null}
          </svg>
          <p className="muted faction-analytics-hint">
            Только залитые TR-матчи за 14д · клик по сегменту — игроки и часы
          </p>
        </div>
      ) : null}

      {openSlice ? (
        <DraggableModal open closeOnBackdrop onClose={() => setOpenKit(null)}>
          <header className="profile-match-modal-head" data-drag-handle title="Перетащить окно">
            <div>
              <h2 className="profile-mail-modal-title">{openSlice.kit}</h2>
              <p className="muted">
                Залитые TR за {week || "14 дней"} · {openRoster.length}{" "}
                {openRoster.length === 1 ? "игрок" : openRoster.length < 5 ? "игрока" : "игроков"}
              </p>
            </div>
            <button type="button" className="profile-mail-close" onClick={() => setOpenKit(null)}>
              ×
            </button>
          </header>
          <div className="faction-role-modal-body">
            {openRoster.length ? (
              <table className="admin-table faction-role-modal-table">
                <thead>
                  <tr>
                    <th>№</th>
                    <th>Ник</th>
                    <th>Часы на роли</th>
                  </tr>
                </thead>
                <tbody>
                  {openRoster.map((p, i) => (
                    <tr key={p.userId}>
                      <td>{i + 1}</td>
                      <td>
                        <Link
                          className="player-nick-link"
                          href={`/players/${encodeURIComponent(p.nick)}`}
                        >
                          {p.nick}
                        </Link>
                      </td>
                      <td>{p.hours.toLocaleString("ru-RU", { maximumFractionDigits: 1 })} ч</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="muted">Никого с этой основной ролью за 14 дней.</p>
            )}
          </div>
        </DraggableModal>
      ) : null}
    </div>
  );
}

type RatingSlice = {
  factionId: string;
  name: string;
  color: string;
  value: number;
  pct: number;
};

type RatingChart = {
  id: string;
  title: string;
  total: number;
  slices: RatingSlice[];
};

function shareDonut(
  rows: RatingSlice[],
  cx: number,
  cy: number,
  rOuter: number,
  rInner: number
): { d: string; color: string; id: string; name: string; pct: number; value: number }[] {
  if (!rows.length) return [];
  const total = rows.reduce((s, r) => s + r.value, 0) || 1;
  const full = Math.PI * 2;
  let angle = -Math.PI / 2;
  const gap = rows.length > 1 ? 0.035 : 0;
  const out: { d: string; color: string; id: string; name: string; pct: number; value: number }[] = [];
  rows.forEach((row) => {
    const sweep = Math.max(0.02, (row.value / total) * (full - gap * rows.length));
    const a0 = angle;
    angle += sweep + gap;
    const d =
      sweep >= full - 0.001
        ? `${ringSlice(cx, cy, rOuter, rInner, a0, a0 + Math.PI)} ${ringSlice(cx, cy, rOuter, rInner, a0 + Math.PI, a0 + full)}`
        : ringSlice(cx, cy, rOuter, rInner, a0, a0 + sweep);
    out.push({
      d,
      color: row.color,
      id: row.factionId,
      name: row.name,
      pct: row.pct,
      value: row.value,
    });
  });
  return out;
}

function RatingDonut({ chart, week }: { chart: RatingChart; week: string }) {
  const uid = useId().replace(/:/g, "");
  const [hover, setHover] = useState<string | null>(null);
  const paths = useMemo(() => shareDonut(chart.slices, 60, 60, 56, 30), [chart.slices]);
  const active = paths.find((s) => s.id === hover) || paths[0] || null;
  const pct =
    active && (Number.isInteger(active.pct) ? `${active.pct}%` : `${active.pct.toFixed(1)}%`);
  const label = active
    ? active.name.length > 12
      ? `${active.name.slice(0, 11)}…`
      : active.name
    : "";

  return (
    <div className="faction-rating-card">
      <p className="faction-rating-title">{chart.title}</p>
      {chart.slices.length === 0 ? (
        <p className="muted faction-stat-note">Нет данных за {week || "7 дней"}.</p>
      ) : (
        <div className="faction-rating-stage" onMouseLeave={() => setHover(null)}>
          <svg
            className="faction-rating-donut"
            viewBox="0 0 120 120"
            role="img"
            aria-label={active ? `${active.name} ${pct}` : chart.title}
          >
            <defs>
              <filter id={`faction-rate-${uid}`} x="-20%" y="-20%" width="140%" height="140%">
                <feGaussianBlur stdDeviation="0.55" result="b" />
                <feMerge>
                  <feMergeNode in="b" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>
            {paths.map((s) => {
              const on = hover === s.id;
              const dim = hover != null && !on;
              return (
                <path
                  key={s.id}
                  d={s.d}
                  fill={s.color}
                  opacity={dim ? 0.32 : 1}
                  filter={`url(#faction-rate-${uid})`}
                  onMouseEnter={() => setHover(s.id)}
                />
              );
            })}
            <circle cx="60" cy="60" r="26" className="profile-kits-donut-hole" />
            {active ? (
              <>
                <text x="60" y="54" textAnchor="middle" fontSize="18" className="faction-rating-pct">
                  {pct}
                </text>
                <text
                  x="60"
                  y="70"
                  textAnchor="middle"
                  fontSize="8"
                  className="faction-rating-name"
                  fill={active.color}
                >
                  {label}
                </text>
              </>
            ) : null}
          </svg>
        </div>
      )}
    </div>
  );
}

export function FactionRatings({ slug, loadKey }: { slug: string; loadKey: number }) {
  const [week, setWeek] = useState("");
  const [charts, setCharts] = useState<RatingChart[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (loadKey < 1) return;
    const ctrl = new AbortController();
    setLoading(true);
    setError("");
    void (async () => {
      try {
        const res = await fetch(`/api/factions/${encodeURIComponent(slug)}/ratings`, {
          cache: "no-store",
          signal: ctrl.signal,
        });
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
          week?: string;
          charts?: RatingChart[];
        };
        if (!res.ok) {
          setError(data.error || "Не удалось загрузить рейтинги");
          return;
        }
        setWeek(data.week || "");
        setCharts(Array.isArray(data.charts) ? data.charts : []);
      } catch (err) {
        if ((err as { name?: string }).name === "AbortError") return;
        setError("Сеть недоступна");
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    })();
    return () => ctrl.abort();
  }, [slug, loadKey]);

  if (loadKey < 1) {
    return <p className="muted faction-stat-note">Нажми «Рейтинги», чтобы загрузить доли фракций.</p>;
  }

  return (
    <div className="faction-ratings">
      <div className="faction-analytics-bar">
        {week ? <p className="faction-analytics-week">{week}</p> : <span />}
      </div>
      {error ? <p className="error">{error}</p> : null}
      {loading && charts.length === 0 ? <p className="muted">Считаю рейтинги…</p> : null}
      <div className="faction-ratings-grid">
        {charts.map((c) => (
          <RatingDonut key={c.id} chart={c} week={week} />
        ))}
      </div>
    </div>
  );
}

type RaceRow = {
  factionId: string;
  name: string;
  slug: string;
  color: string;
  font: string;
  amount: number;
  goal: number;
  pct: number;
  status?: string;
  graceEndsAt?: string | null;
  met?: boolean | null;
};

function fmtBd(n: number): string {
  return Math.round(n || 0).toLocaleString("ru-RU");
}

function raceStatusRu(row: RaceRow): string {
  if (row.status === "grace") return "штраф 24ч";
  if (row.status === "exempt") return "спасены трансфером";
  if (row.status === "forced") return "штраф исполнен";
  if (row.status === "finalized" && row.met) return "план ✓";
  if (row.amount >= row.goal) return "цель";
  return "";
}

/** Подсказка лога гонки — в духе FAQ «Гонка фракций». */
const RACE_LOG_HELP = {
  plus: [
    "В полоску идут: гринд TR, продажи игроков (трансфер/аукцион), продажи на маркете",
    "Пассив базы, % по вкладу из казны, выигрыши и возвраты ночных ставок с казны",
    "Зелёные суммы в логе — плюс к прогрессу за текущее окно",
  ],
  minus: [
    "Вычитают только: переводы с казны (вывод себе / подарок бойцу), зарплаты",
    "Ночные ставки с казны — минус при ставке; если проиграли, минус остаётся; выигрыш/возврат возвращают в прогресс",
    "Не минусуют покупки, ставки аукциона, апгрейд базы, комиссии и прочие траты",
    "Взносы личное→казна в плюс не идут; продали и купили того же — продажа уходит из гонки",
    "Срок: неделя с 00:00 МСК; закрытие после последней тренировки недели (обычно суббота) или авто в 01:00 МСК",
    "Зачёркнутые строки с меткой «исключение» в итог полоски не входят",
  ],
};

type RacePenalty = {
  active: boolean;
  resultId: string;
  windowId: string;
  graceEndsAt: string | null;
  amount: number;
  goal: number;
  minTrainDaysWeek?: number;
  candidates: {
    userId: string;
    nick: string;
    playerValue: number;
    grindBroughtBd: number;
    trainDays7?: number;
    auctionAllowed?: boolean;
  }[];
};

type RaceWeek = {
  windowId: string;
  label: string;
  winnerName: string | null;
  winnerAmount: number;
  winnerGoal: number;
  rows: {
    factionId: string;
    name: string;
    slug: string;
    color: string;
    amount: number;
    goal: number;
    pct: number;
    met: boolean;
    status: string;
    isWinner: boolean;
  }[];
};

export function FactionRaceBoard({ slug, loadKey }: { slug: string; loadKey: number }) {
  const [label, setLabel] = useState("");
  const [rows, setRows] = useState<RaceRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [penalty, setPenalty] = useState<RacePenalty | null>(null);
  const [canNominate, setCanNominate] = useState(false);
  const [weeks, setWeeks] = useState<RaceWeek[]>([]);
  const [pickUserId, setPickUserId] = useState("");
  const [busy, setBusy] = useState(false);
  const [lowOnlineModal, setLowOnlineModal] = useState<string | null>(null);
  const [weekOpen, setWeekOpen] = useState<string | null>(null);
  const [weekSort, setWeekSort] = useState<{ key: string; dir: "asc" | "desc" }>({
    key: "date",
    dir: "desc",
  });
  const [weekPage, setWeekPage] = useState(0);
  const WEEKS_PER_PAGE = 6;
  const [logOpen, setLogOpen] = useState<RaceRow | null>(null);
  const [logHelpOpen, setLogHelpOpen] = useState(false);
  const [logLoading, setLogLoading] = useState(false);
  const [logError, setLogError] = useState("");
  const [logData, setLogData] = useState<{
    name: string;
    color: string;
    windowLabel: string;
    amount: number;
    plusTotal: number;
    minusTotal: number;
    lines: {
      id: string;
      at: string;
      kind: string;
      kindLabel: string;
      amount: number;
      note: string;
      inRace: boolean;
      tag: string | null;
    }[];
  } | null>(null);

  async function openRaceLog(row: RaceRow) {
    setLogOpen(row);
    setLogHelpOpen(false);
    setLogLoading(true);
    setLogError("");
    setLogData(null);
    try {
      const res = await fetch(
        `/api/factions/${encodeURIComponent(slug)}/race?logFactionId=${encodeURIComponent(row.factionId)}`,
        { cache: "no-store" },
      );
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        log?: NonNullable<typeof logData>;
      };
      if (!res.ok || !data.log) {
        setLogError(data.error || "Не удалось загрузить лог");
        return;
      }
      setLogData(data.log);
    } catch {
      setLogError("Сеть недоступна");
    } finally {
      setLogLoading(false);
    }
  }

  const reload = async (signal?: AbortSignal) => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`/api/factions/${encodeURIComponent(slug)}/race`, {
        cache: "no-store",
        signal,
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        label?: string;
        rows?: RaceRow[];
        penalty?: RacePenalty | null;
        canNominate?: boolean;
        weeks?: RaceWeek[];
      };
      if (!res.ok) {
        setError(data.error || "Не удалось загрузить гонку");
        return;
      }
      setLabel(data.label || "");
      setRows(Array.isArray(data.rows) ? data.rows : []);
      setPenalty(data.penalty || null);
      setCanNominate(Boolean(data.canNominate));
      setWeeks(Array.isArray(data.weeks) ? data.weeks : []);
    } catch (err) {
      if ((err as { name?: string }).name === "AbortError") return;
      setError("Сеть недоступна");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  };

  useEffect(() => {
    if (loadKey < 1) return;
    const ctrl = new AbortController();
    void reload(ctrl.signal);
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, loadKey]);

  const weeksSorted = useMemo(() => {
    const list = [...weeks];
    const dir = weekSort.dir === "asc" ? 1 : -1;
    list.sort((a, b) => {
      let c = 0;
      if (weekSort.key === "winner")
        c = String(a.winnerName || "").localeCompare(String(b.winnerName || ""), "ru");
      else if (weekSort.key === "amount") c = a.winnerAmount - b.winnerAmount;
      else c = a.windowId.localeCompare(b.windowId);
      return c * dir || a.windowId.localeCompare(b.windowId);
    });
    return list;
  }, [weeks, weekSort]);

  const weekPageCount = Math.max(1, Math.ceil(weeksSorted.length / WEEKS_PER_PAGE));
  const weekPageSafe = Math.min(weekPage, weekPageCount - 1);
  const weeksVisible = weeksSorted.slice(
    weekPageSafe * WEEKS_PER_PAGE,
    weekPageSafe * WEEKS_PER_PAGE + WEEKS_PER_PAGE,
  );
  const weekDetail = weeks.find((w) => w.windowId === weekOpen) || null;

  async function nominate() {
    if (!pickUserId || !canNominate) return;
    const cand = penalty?.candidates.find((c) => c.userId === pickUserId);
    if (cand && cand.auctionAllowed === false) {
      setLowOnlineModal(
        "Этого нельзя — у него онлайн ниже. На аукцион по штрафу гонки можно только игрока с явкой не меньше 2 тренировок за неделю.",
      );
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/factions/${encodeURIComponent(slug)}/race`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ op: "nominate_penalty", userId: pickUserId }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
      };
      if (!res.ok) {
        if (json.error === "low_attendance") {
          setLowOnlineModal(
            json.message ||
              "Этого нельзя — у него онлайн ниже. На аукцион по штрафу гонки можно только игрока с явкой не меньше 2 тренировок за неделю.",
          );
          return;
        }
        setError(json.error || "Не удалось выставить");
        return;
      }
      setPickUserId("");
      await reload();
    } catch {
      setError("Сеть недоступна");
    } finally {
      setBusy(false);
    }
  }

  if (loadKey < 1) {
    return (
      <p className="muted faction-stat-note">
        Нажми «ГОНКА ФРАКЦИЙ», чтобы загрузить прогресс за окно.
      </p>
    );
  }

  return (
    <div className="faction-race">
      <div className="faction-race-head">
        <p className="faction-race-dates">{label || "21.11 00:00 — 28.11 01:00 МСК"}</p>
        <p className="faction-race-goal muted">
          Гринд казны за окно · у каждой фракции своя цель (±5% после недели). Легион вне гонки.
          После дедлайна фракции без квоты выбирают игрока на{" "}
          <mark className="faction-guide-hi">аукцион по рыночной стоимости</mark>.
        </p>
      </div>
      {error ? <p className="error">{error}</p> : null}
      {loading && rows.length === 0 ? <p className="muted">Считаю гонку…</p> : null}
      <div className="faction-race-table" role="table" aria-label="Гонка фракций">
        <div className="faction-race-row faction-race-row--head" role="row">
          <div className="faction-race-cell faction-race-name" role="columnheader">
            Фракция
          </div>
          <div className="faction-race-cell faction-race-bar-cell" role="columnheader">
            Прогресс
          </div>
        </div>
        {rows.map((row) => {
          const done = row.amount >= row.goal;
          const fill = Math.max(0, Math.min(100, row.pct));
          const badge = raceStatusRu(row);
          return (
            <div
              key={row.factionId}
              className={`faction-race-row${done ? " is-done" : ""}${
                row.status === "grace" ? " is-grace" : ""
              }`}
              role="row"
            >
              <div className="faction-race-cell faction-race-name" role="cell">
                <button
                  type="button"
                  className="faction-race-name-link faction-race-name-btn"
                  style={{ color: row.color, fontFamily: `"${row.font}", Oxanium, sans-serif` }}
                  title="Лог гонки: приходы и уходы"
                  onClick={() => void openRaceLog(row)}
                >
                  {row.name}
                </button>
                {badge ? <span className="faction-race-badge">{badge}</span> : null}
              </div>
              <div className="faction-race-cell faction-race-bar-cell" role="cell">
                <div
                  className="faction-race-bar"
                  style={{ ["--race-color" as string]: row.color }}
                  title={`${fmtBd(row.amount)} / ${fmtBd(row.goal)}`}
                >
                  <div className="faction-race-bar-fill" style={{ width: `${fill}%` }} />
                  <span className="faction-race-bar-label">
                    {fmtBd(row.amount)} / {fmtBd(row.goal)}
                    {done ? " · цель" : ""}
                  </span>
                </div>
              </div>
            </div>
          );
        })}
        {!loading && !error && rows.length === 0 ? (
          <p className="muted">Нет фракций в гонке.</p>
        ) : null}
      </div>

      {penalty?.active ? (
        <section className="faction-race-penalty">
          <h4>Штраф окна · выставить игрока на аукцион</h4>
          <p className="muted">
            Квота не набрана:{" "}
            <mark className="faction-guide-hi">
              {fmtBd(penalty.amount)} / {fmtBd(penalty.goal)}
            </mark>
            . Выберите участника — он уйдёт на аукцион по рыночной цене (
            <mark className="faction-guide-hi">20 000 + весь гринд + 50% SEED</mark>
            ). Другие фракции будут торговаться. Если не выберете до конца отсрочки
            {penalty.graceEndsAt
              ? ` (${new Date(penalty.graceEndsAt).toLocaleString("ru-RU")})`
              : ""}
            — система выставит случайного сама.
          </p>
          {!canNominate ? (
            <p className="muted">Выбор доступен только штабу фракции.</p>
          ) : (
            <>
              <p className="muted">
                На аукцион — только с явкой ≥{penalty.minTrainDaysWeek ?? 2} TR за
                неделю. У кого меньше — выбрать нельзя.
              </p>
              <div className="xfer-table-wrap">
                <table className="xfer-table">
                  <thead>
                    <tr>
                      <th>Игрок</th>
                      <th>Явка 7д</th>
                      <th>Рынок</th>
                      <th>Гринд</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {penalty.candidates.map((c) => (
                      <tr
                        key={c.userId}
                        className={pickUserId === c.userId ? "is-cur-season" : undefined}
                      >
                        <td>
                          <strong className="xfer-nick">{c.nick}</strong>
                        </td>
                        <td className={c.auctionAllowed === false ? "xfer-err" : "muted"}>
                          {c.trainDays7 ?? 0}/7
                        </td>
                        <td>
                          <BdAmount n={c.playerValue} />
                        </td>
                        <td className="muted">
                          <BdAmount n={c.grindBroughtBd} />
                        </td>
                        <td>
                          <button
                            type="button"
                            className={`btn${pickUserId === c.userId ? " primary" : ""}`}
                            disabled={busy}
                            onClick={() => {
                              if (c.auctionAllowed === false) {
                                setLowOnlineModal(
                                  "Этого нельзя — у него онлайн ниже. На аукцион по штрафу гонки можно только игрока с явкой не меньше 2 тренировок за неделю.",
                                );
                                return;
                              }
                              setPickUserId(c.userId);
                            }}
                          >
                            {pickUserId === c.userId ? "Выбран" : "Выбрать"}
                          </button>
                        </td>
                      </tr>
                    ))}
                    {!penalty.candidates.length ? (
                      <tr>
                        <td colSpan={5} className="muted">
                          Нет подходящих кандидатов (только обычные участники).
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
              <div className="faction-race-penalty-actions">
                <button
                  type="button"
                  className="btn primary"
                  disabled={busy || !pickUserId}
                  onClick={() => void nominate()}
                >
                  Отправить на аукцион
                </button>
              </div>
            </>
          )}
        </section>
      ) : null}

      <section className="faction-race-weeks">
        <div className="faction-race-weeks-head">
          <h4>Результаты по неделям</h4>
          <p className="muted">
            Кто набрал больше всех за окно. Ткни неделю — результаты всех фракций.
          </p>
          <div className="faction-race-weeks-sort">
            <button
              type="button"
              className={`xfer-sort${weekSort.key === "date" ? " is-on" : ""}`}
              onClick={() => {
                setWeekPage(0);
                setWeekSort((s) =>
                  s.key === "date"
                    ? { key: "date", dir: s.dir === "asc" ? "desc" : "asc" }
                    : { key: "date", dir: "desc" },
                );
              }}
            >
              Дата{weekSort.key === "date" ? (weekSort.dir === "asc" ? " ↑" : " ↓") : ""}
            </button>
            <button
              type="button"
              className={`xfer-sort${weekSort.key === "winner" ? " is-on" : ""}`}
              onClick={() => {
                setWeekPage(0);
                setWeekSort((s) =>
                  s.key === "winner"
                    ? { key: "winner", dir: s.dir === "asc" ? "desc" : "asc" }
                    : { key: "winner", dir: "asc" },
                );
              }}
            >
              Победитель
              {weekSort.key === "winner" ? (weekSort.dir === "asc" ? " ↑" : " ↓") : ""}
            </button>
            <button
              type="button"
              className={`xfer-sort${weekSort.key === "amount" ? " is-on" : ""}`}
              onClick={() => {
                setWeekPage(0);
                setWeekSort((s) =>
                  s.key === "amount"
                    ? { key: "amount", dir: s.dir === "asc" ? "desc" : "asc" }
                    : { key: "amount", dir: "desc" },
                );
              }}
            >
              Результат
              {weekSort.key === "amount" ? (weekSort.dir === "asc" ? " ↑" : " ↓") : ""}
            </button>
          </div>
        </div>
        <div className="xfer-table-wrap">
          <table className="xfer-table">
            <thead>
              <tr>
                <th>Неделя</th>
                <th>Победитель</th>
                <th>Результат</th>
              </tr>
            </thead>
            <tbody>
              {weeksVisible.map((w) => (
                <tr
                  key={w.windowId}
                  className="xfer-row-click"
                  onClick={() => setWeekOpen(w.windowId)}
                >
                  <td>{w.label}</td>
                  <td>
                    {w.winnerName ? (
                      <mark className="faction-guide-hi">{w.winnerName}</mark>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td className="is-plus">
                    {w.winnerAmount > 0 ? (
                      <>
                        {fmtBd(w.winnerAmount)} / {fmtBd(w.winnerGoal)}
                      </>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              ))}
              {!weeksVisible.length ? (
                <tr>
                  <td colSpan={3} className="muted">
                    Закрытых недель пока нет.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        {weeksSorted.length > WEEKS_PER_PAGE ? (
          <div className="faction-night-bets-dayhist-pager">
            <button
              type="button"
              className="btn"
              disabled={weekPageSafe <= 0}
              onClick={() => setWeekPage((p) => Math.max(0, p - 1))}
            >
              Назад
            </button>
            <span className="muted">
              стр. {weekPageSafe + 1}/{weekPageCount}
            </span>
            <button
              type="button"
              className="btn"
              disabled={weekPageSafe >= weekPageCount - 1}
              onClick={() =>
                setWeekPage((p) => Math.min(weekPageCount - 1, p + 1))
              }
            >
              Дальше
            </button>
          </div>
        ) : null}
      </section>

      {logOpen ? (
        <div
          className="profile-match-modal"
          role="presentation"
          onClick={() => {
            setLogOpen(null);
            setLogHelpOpen(false);
            setLogData(null);
            setLogError("");
          }}
        >
          <div className="profile-match-modal-backdrop" />
          <div
            className="profile-match-modal-panel faction-race-log-modal"
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
          >
            <header className="profile-match-modal-head faction-race-log-head">
              <div>
                <h3 style={{ color: logOpen.color }}>
                  Лог гонки · {logOpen.name}
                </h3>
                <p className="muted">
                  {(logData?.windowLabel || label) +
                    ` · в полоске ${fmtBd(logData?.amount ?? logOpen.amount)}`}
                </p>
              </div>
              <div className="faction-race-log-head-actions">
                <button
                  type="button"
                  className="market-bank-help-btn"
                  aria-label="Что идёт в гонку и что вычитается"
                  title="Что в полоске / что вычитается / сроки"
                  onClick={() => setLogHelpOpen((v) => !v)}
                >
                  ?
                </button>
                <button
                  type="button"
                  className="profile-match-modal-close"
                  onClick={() => {
                    setLogOpen(null);
                    setLogHelpOpen(false);
                    setLogData(null);
                    setLogError("");
                  }}
                >
                  ×
                </button>
              </div>
            </header>
            <div className="profile-match-modal-body">
              {logHelpOpen ? (
                <div className="market-bank-help faction-race-log-help">
                  <div className="market-bank-help-col is-plus">
                    <h4>+</h4>
                    <ul>
                      {RACE_LOG_HELP.plus.map((t) => (
                        <li key={t}>{t}</li>
                      ))}
                    </ul>
                  </div>
                  <div className="market-bank-help-col is-minus">
                    <h4>−</h4>
                    <ul>
                      {RACE_LOG_HELP.minus.map((t) => (
                        <li key={t}>{t}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              ) : null}
              {logLoading ? <p className="muted">Гружу проводки…</p> : null}
              {logError ? <p className="error">{logError}</p> : null}
              {logData ? (
                <>
                  <div className="faction-race-log-sum">
                    <span className="faction-race-log-plus">
                      +{fmtBd(logData.plusTotal)}
                    </span>
                    <span className="faction-race-log-minus">
                      {fmtBd(logData.minusTotal)}
                    </span>
                    <span className="muted">
                      итог {fmtBd(logData.amount)}
                    </span>
                  </div>
                  {logData.lines.length === 0 ? (
                    <p className="muted">За окно пока нет проводок гонки.</p>
                  ) : (
                    <div className="xfer-table-wrap faction-race-log-wrap">
                      <table className="xfer-table faction-race-log-table">
                        <thead>
                          <tr>
                            <th>Когда</th>
                            <th>Тип</th>
                            <th>Сумма</th>
                            <th>Комментарий</th>
                          </tr>
                        </thead>
                        <tbody>
                          {logData.lines.map((line) => {
                            const when = new Date(line.at).toLocaleString(
                              "ru-RU",
                              {
                                timeZone: "Europe/Moscow",
                                day: "2-digit",
                                month: "2-digit",
                                hour: "2-digit",
                                minute: "2-digit",
                              },
                            );
                            const amt =
                              (line.amount > 0 ? "+" : "") + fmtBd(line.amount);
                            const amtTone =
                              line.amount < 0
                                ? "faction-race-log-amt--minus"
                                : line.amount > 0
                                  ? "faction-race-log-amt--plus"
                                  : "";
                            return (
                              <tr
                                key={line.id}
                                className={
                                  !line.inRace ? "faction-race-log-out" : undefined
                                }
                              >
                                <td className="muted">{when}</td>
                                <td>
                                  {line.kindLabel}
                                  {line.tag ? (
                                    <mark className="faction-guide-hi">
                                      {" "}
                                      · {line.tag}
                                    </mark>
                                  ) : null}
                                </td>
                                <td>
                                  <strong className={amtTone}>{amt}</strong>
                                </td>
                                <td className="muted">{line.note || "—"}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {lowOnlineModal ? (
        <div
          className="profile-match-modal"
          role="presentation"
          onClick={() => setLowOnlineModal(null)}
        >
          <div className="profile-match-modal-backdrop" />
          <div
            className="profile-match-modal-panel"
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
          >
            <header className="profile-match-modal-head">
              <h3>Нельзя выставить</h3>
              <button
                type="button"
                className="profile-match-modal-close"
                onClick={() => setLowOnlineModal(null)}
              >
                ×
              </button>
            </header>
            <div className="profile-match-modal-body">
              <p>{lowOnlineModal}</p>
              <button
                type="button"
                className="btn primary"
                onClick={() => setLowOnlineModal(null)}
              >
                Понятно
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <section className="faction-race-howto" aria-label="Если норму не выполнили">
        <h4>Если норму не выполнили</h4>
        <p className="muted">
          После закрытия окна (в субботу вместе с «Закрыть тренировку», иначе в
          01:00 МСК) фракции ниже цели получают{" "}
          <mark className="faction-guide-hi">24 часа отсрочки</mark>. Штаб решает,
          кого отпустить — или спасается трансфером.
        </p>
        <ol className="faction-race-howto-list">
          <li>
            На вкладке <strong>Трансферы</strong> появится красный таймер отсрочки.
            Глава и зам выбирают <strong>MEMBER</strong> на аукцион (глава/зам не
            уходят).
          </li>
          <li>
            Цена лота — рыночная:{" "}
            <mark className="faction-guide-hi">20 000 + весь гринд + 50% SEED</mark> игрока.
            Выбор — в <strong>Трансферах</strong> и здесь на Гонке. Явка &lt;2 TR/нед —
            нельзя (модалка про онлайн).
          </li>
          <li>
            Не выбрали до конца отсрочки — система сама выставит{" "}
            <strong>случайного MEMBER</strong> на аукцион.
          </li>
          <li>
            Спасение без аукциона: любой{" "}
            <mark className="faction-guide-hi">успешный исходящий трансфер</mark>{" "}
            (игрок ушёл из состава) → штраф снимается (exempt).
          </li>
          <li>
            Резерв <strong>до</strong> 01:00 защищает от автоштрафа; уход в резерв{" "}
            <strong>после</strong> закрытия — уже не спасает.
          </li>
        </ol>
        <p className="faction-race-howto-note muted">
          Лучше добрать гринд или осознанно выбрать, кого отпустить, чем ждать
          автовыбор.
        </p>
      </section>

      {weekDetail ? (
        <div
          className="profile-match-modal"
          role="presentation"
          onClick={() => setWeekOpen(null)}
        >
          <div className="profile-match-modal-backdrop" />
          <div
            className="profile-match-modal-panel faction-race-week-modal"
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
          >
            <header className="profile-match-modal-head">
              <div>
                <h3>{weekDetail.label}</h3>
                <p className="muted">
                  Победитель:{" "}
                  {weekDetail.winnerName ? (
                    <mark className="faction-guide-hi">{weekDetail.winnerName}</mark>
                  ) : (
                    "—"
                  )}
                </p>
              </div>
              <button
                type="button"
                className="profile-match-modal-close"
                onClick={() => setWeekOpen(null)}
              >
                ×
              </button>
            </header>
            <div className="profile-match-modal-body">
              <div className="xfer-table-wrap">
                <table className="xfer-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Фракция</th>
                      <th>Факт</th>
                      <th>Цель</th>
                      <th>%</th>
                      <th>Статус</th>
                    </tr>
                  </thead>
                  <tbody>
                    {weekDetail.rows.map((r, i) => (
                      <tr
                        key={r.factionId}
                        className={r.isWinner ? "is-cur-season" : undefined}
                      >
                        <td>{i + 1}</td>
                        <td>
                          <strong style={{ color: r.color }}>{r.name}</strong>
                          {r.isWinner ? (
                            <mark className="faction-guide-hi"> ★</mark>
                          ) : null}
                        </td>
                        <td>{fmtBd(r.amount)}</td>
                        <td className="muted">{fmtBd(r.goal)}</td>
                        <td>{r.pct}%</td>
                        <td className="muted">
                          {r.met
                            ? "план ✓"
                            : r.status === "grace"
                              ? "штраф"
                              : r.status === "exempt"
                                ? "спасены"
                                : r.status === "forced"
                                  ? "штраф исполнен"
                                  : r.status}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

type NightGrindRow = {
  factionId: string;
  name: string;
  slug: string;
  color: string;
  font: string;
  amount: number;
  stakeOn: number;
  odds: number | null;
};

type NightBetRow = {
  id: string;
  fromFactionId: string;
  fromName: string;
  fromColor: string;
  pickFactionId: string;
  pickName: string;
  pickColor: string;
  amount: number;
  odds: number | null;
  status: string;
  payout: number;
  placedByNick: string;
};

type NightBetBoardData = {
  label: string;
  windowId: string;
  status: "upcoming" | "open" | "locked" | "settled";
  awaitingStats?: boolean;
  canBet: boolean;
  canCloseTraining?: boolean;
  myTreasury: number;
  myPersonalBalance?: number;
  balanceLabel?: string;
  infiniteBalance?: boolean;
  isPersonalBettor?: boolean;
  canBetTreasury?: boolean;
  canBetPersonal?: boolean;
  pot: number;
  minBet: number;
  grind: NightGrindRow[];
  bets: NightBetRow[];
  myBets?: {
    pickFactionId: string;
    amount: number;
    odds: number | null;
    status: string;
    payout: number;
    isPersonal?: boolean;
  }[];
  myBet: {
    pickFactionId: string;
    amount: number;
    odds: number | null;
    status: string;
    payout: number;
    isPersonal?: boolean;
  } | null;
  winners: {
    factionId: string;
    name: string;
    color: string;
    grindAmount: number;
  }[];
  payouts: {
    fromFactionId: string;
    fromName: string;
    fromColor: string;
    amount: number;
    payout: number;
  }[];
};

function betStatusRu(s: string): string {
  if (s === "won") return "выигрыш";
  if (s === "lost") return "проигрыш";
  if (s === "refunded") return "возврат";
  return "в игре";
}

function fmtOdds(o: number | null | undefined): string {
  if (o == null || !Number.isFinite(o)) return "—";
  return `×${o.toFixed(2).replace(".", ",")}`;
}

type NightHistoryRow = {
  id: string;
  windowId: string;
  label: string;
  fromName: string;
  fromColor: string;
  pickName: string;
  pickColor: string;
  amount: number;
  status: string;
  payout: number;
  placedByNick: string;
  isPersonal?: boolean;
};

export function FactionNightBetsBoard({
  slug,
  loadKey,
}: {
  slug: string;
  loadKey: number;
}) {
  const [data, setData] = useState<NightBetBoardData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [pickId, setPickId] = useState("");
  const [amountStr, setAmountStr] = useState("");
  const [betSource, setBetSource] = useState<"treasury" | "personal">("personal");
  const [busy, setBusy] = useState(false);
  const [closing, setClosing] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyRows, setHistoryRows] = useState<NightHistoryRow[] | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyPage, setHistoryPage] = useState(0);
  const [winsOpen, setWinsOpen] = useState(false);
  const [winsRows, setWinsRows] = useState<NightHistoryRow[] | null>(null);
  const [winsLoading, setWinsLoading] = useState(false);
  const [winsPage, setWinsPage] = useState(0);
  const HISTORY_DAYS_PER_PAGE = 5;
  const [grindDetailOpen, setGrindDetailOpen] = useState(false);
  const [grindDetailLoading, setGrindDetailLoading] = useState(false);
  const [grindDetail, setGrindDetail] = useState<{
    factionId: string;
    factionName: string;
    color: string;
    total: number;
    players: { userId: string | null; nick: string; amount: number }[];
  } | null>(null);
  const [grindDays, setGrindDays] = useState<
    {
      windowId: string;
      dayLabel: string;
      status: string;
      leaderAmount: number;
      rows: {
        factionId: string;
        name: string;
        color: string;
        amount: number;
        isLeader: boolean;
        isWinner: boolean;
      }[];
    }[]
  >([]);
  const [grindDaysLoading, setGrindDaysLoading] = useState(false);
  const [grindDaysPage, setGrindDaysPage] = useState(0);
  const GRIND_DAYS_PER_PAGE = 5;

  const reload = async (signal?: AbortSignal) => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch(
        `/api/factions/${encodeURIComponent(slug)}/night-bets`,
        { cache: "no-store", signal }
      );
      const json = (await res.json().catch(() => ({}))) as NightBetBoardData & {
        error?: string;
      };
      if (!res.ok) {
        setError(json.error || "Не удалось загрузить ставки");
        return;
      }
      setData(json);
      const firstMine = json.myBets?.[0] || json.myBet;
      if (!pickId && firstMine?.pickFactionId) {
        setPickId(firstMine.pickFactionId);
      }
      if (json.infiniteBalance || json.isPersonalBettor) {
        setBetSource("personal");
      } else if (json.canBetTreasury && !json.canBetPersonal) {
        setBetSource("treasury");
      } else if (!json.canBetTreasury && json.canBetPersonal) {
        setBetSource("personal");
      }
    } catch (err) {
      if ((err as { name?: string }).name === "AbortError") return;
      setError("Сеть недоступна");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  };

  useEffect(() => {
    if (loadKey < 1) return;
    const ctrl = new AbortController();
    void reload(ctrl.signal);
    const t = window.setInterval(() => {
      void reload(ctrl.signal);
    }, 30_000);
    return () => {
      ctrl.abort();
      window.clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload by loadKey only
  }, [slug, loadKey]);

  useEffect(() => {
    if (loadKey < 1) return;
    const ctrl = new AbortController();
    setGrindDaysLoading(true);
    void (async () => {
      try {
        const res = await fetch(
          `/api/factions/${encodeURIComponent(slug)}/night-bets?grindDays=1`,
          { cache: "no-store", signal: ctrl.signal },
        );
        const json = (await res.json().catch(() => ({}))) as {
          days?: typeof grindDays;
          error?: string;
        };
        if (!res.ok || ctrl.signal.aborted) return;
        setGrindDays(json.days || []);
        setGrindDaysPage(0);
      } catch (err) {
        if ((err as { name?: string }).name === "AbortError") return;
      } finally {
        if (!ctrl.signal.aborted) setGrindDaysLoading(false);
      }
    })();
    return () => ctrl.abort();
  }, [slug, loadKey]);

  async function submitBet() {
    if (!data?.canBet) return;
    const amount = Math.trunc(Number(String(amountStr).replace(/\s/g, "")) || 0);
    if (!pickId) {
      setError("Выбери фракцию");
      return;
    }
    const source =
      data.canBetTreasury && betSource === "treasury" ? "treasury" : "personal";
    if (source === "treasury" && !data.canBetTreasury) {
      setError("Из казны может ставить только глава или зам");
      return;
    }
    if (source === "personal" && !data.canBetPersonal && !data.infiniteBalance) {
      setError("Нет доступа к личным ставкам");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await fetch(
        `/api/factions/${encodeURIComponent(slug)}/night-bets`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pickFactionId: pickId, amount, source }),
        }
      );
      const json = (await res.json().catch(() => ({}))) as NightBetBoardData & {
        error?: string;
        ok?: boolean;
      };
      if (!res.ok) {
        setError(json.error || "Ставка не принята");
        return;
      }
      setData(json);
      setAmountStr("");
    } catch {
      setError("Сеть недоступна");
    } finally {
      setBusy(false);
    }
  }

  async function openGrindPlayers(factionId: string) {
    if (data?.canBet) setPickId(factionId);
    setGrindDetailOpen(true);
    setGrindDetailLoading(true);
    setGrindDetail(null);
    try {
      const res = await fetch(
        `/api/factions/${encodeURIComponent(slug)}/night-bets?grindPlayers=${encodeURIComponent(factionId)}`,
        { cache: "no-store" }
      );
      const json = (await res.json().catch(() => ({}))) as {
        factionId?: string;
        factionName?: string;
        color?: string;
        total?: number;
        players?: { userId: string | null; nick: string; amount: number }[];
        error?: string;
      };
      if (!res.ok) {
        setError(json.error || "Не удалось загрузить гринд");
        setGrindDetailOpen(false);
        return;
      }
      setGrindDetail({
        factionId: String(json.factionId || factionId),
        factionName: String(json.factionName || ""),
        color: String(json.color || "#94a3b8"),
        total: Math.max(0, Number(json.total) || 0),
        players: Array.isArray(json.players) ? json.players : [],
      });
    } catch {
      setError("Сеть недоступна");
      setGrindDetailOpen(false);
    } finally {
      setGrindDetailLoading(false);
    }
  }

  async function closeTraining() {
    if (!data?.canCloseTraining || closing) return;
    const ok = window.confirm(
      "Закрыть тренировку сейчас?\n\nВ итог войдут карты, завершённые к этому моменту. Ставки рассчитаются после загрузки их статистики.\nЕсли это последняя тренировка недели гонки — закроется и гонка фракций.\nОтменить потом нельзя."
    );
    if (!ok) return;
    setClosing(true);
    setError("");
    try {
      const res = await fetch(
        `/api/factions/${encodeURIComponent(slug)}/night-bets`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "closeTraining" }),
        }
      );
      const json = (await res.json().catch(() => ({}))) as NightBetBoardData & {
        error?: string;
        ok?: boolean;
      };
      if (!res.ok) {
        setError(json.error || "Не удалось закрыть тренировку");
        return;
      }
      setData(json);
    } catch {
      setError("Сеть недоступна");
    } finally {
      setClosing(false);
    }
  }

  async function openHistory() {
    setHistoryOpen(true);
    setHistoryPage(0);
    setHistoryLoading(true);
    try {
      const res = await fetch(
        `/api/factions/${encodeURIComponent(slug)}/night-bets?history=1`,
        { cache: "no-store" }
      );
      const json = (await res.json().catch(() => ({}))) as {
        rows?: NightHistoryRow[];
        error?: string;
      };
      if (!res.ok) {
        setError(json.error || "Не удалось загрузить историю");
        setHistoryRows([]);
        return;
      }
      setHistoryRows(Array.isArray(json.rows) ? json.rows : []);
    } catch {
      setHistoryRows([]);
    } finally {
      setHistoryLoading(false);
    }
  }

  async function openWins() {
    setWinsOpen(true);
    setWinsPage(0);
    setWinsLoading(true);
    try {
      const res = await fetch(
        `/api/factions/${encodeURIComponent(slug)}/night-bets?wins=1`,
        { cache: "no-store" }
      );
      const json = (await res.json().catch(() => ({}))) as {
        rows?: NightHistoryRow[];
        error?: string;
      };
      if (!res.ok) {
        setError(json.error || "Не удалось загрузить выигрыши");
        setWinsRows([]);
        return;
      }
      setWinsRows(Array.isArray(json.rows) ? json.rows : []);
    } catch {
      setWinsRows([]);
    } finally {
      setWinsLoading(false);
    }
  }

  function groupHistoryDays(rows: NightHistoryRow[] | null) {
    if (!rows?.length) {
      return [] as { day: string; windowId: string; rows: NightHistoryRow[] }[];
    }
    const map = new Map<string, NightHistoryRow[]>();
    const order: string[] = [];
    for (const r of rows) {
      const key = r.windowId || r.label;
      if (!map.has(key)) {
        map.set(key, []);
        order.push(key);
      }
      map.get(key)!.push(r);
    }
    return order.map((windowId) => ({
      windowId,
      day: map.get(windowId)![0]?.label || windowId,
      rows: map.get(windowId)!,
    }));
  }

  const historyDays = useMemo(
    () => groupHistoryDays(historyRows),
    [historyRows]
  );
  const winsDays = useMemo(() => groupHistoryDays(winsRows), [winsRows]);

  const historyPageCount = Math.max(
    1,
    Math.ceil(historyDays.length / HISTORY_DAYS_PER_PAGE)
  );
  const historyPageSafe = Math.min(historyPage, historyPageCount - 1);
  const historyPageDays = historyDays.slice(
    historyPageSafe * HISTORY_DAYS_PER_PAGE,
    historyPageSafe * HISTORY_DAYS_PER_PAGE + HISTORY_DAYS_PER_PAGE
  );
  const winsPageCount = Math.max(
    1,
    Math.ceil(winsDays.length / HISTORY_DAYS_PER_PAGE)
  );
  const winsPageSafe = Math.min(winsPage, winsPageCount - 1);
  const winsPageDays = winsDays.slice(
    winsPageSafe * HISTORY_DAYS_PER_PAGE,
    winsPageSafe * HISTORY_DAYS_PER_PAGE + HISTORY_DAYS_PER_PAGE
  );

  const grindDaysPageCount = Math.max(
    1,
    Math.ceil(grindDays.length / GRIND_DAYS_PER_PAGE),
  );
  const grindDaysPageSafe = Math.min(grindDaysPage, grindDaysPageCount - 1);
  const grindDaysVisible = grindDays.slice(
    grindDaysPageSafe * GRIND_DAYS_PER_PAGE,
    grindDaysPageSafe * GRIND_DAYS_PER_PAGE + GRIND_DAYS_PER_PAGE,
  );

  if (loadKey < 1) {
    return null;
  }

  const maxGrind = data?.grind.reduce((m, r) => Math.max(m, r.amount), 0) || 0;
  const selected = data?.grind.find((g) => g.factionId === pickId) || null;
  const myBets = data?.myBets?.length
    ? data.myBets
    : data?.myBet
      ? [data.myBet]
      : [];
  const sourceIsPersonal =
    !(data?.canBetTreasury && betSource === "treasury");
  const myOnSelected = selected
    ? myBets.find(
        (b) =>
          b.pickFactionId === selected.factionId &&
          Boolean(b.isPersonal) === sourceIsPersonal
      ) ||
      myBets.find((b) => b.pickFactionId === selected.factionId) ||
      null
    : null;
  const myPickIds = new Set(myBets.map((b) => b.pickFactionId));

  return (
    <div className="faction-night-bets">
      <div className="faction-night-bets-top">
        <p className="faction-night-bets-dates">
          {data?.label ||
            "Ставка на тренировку, кто из фракций больше всего заработает Долларов за тренировку. Окно ставок с 12:00, приём до 21:30."}
        </p>
        <div className="faction-night-bets-top-actions">
          {data?.canCloseTraining ? (
            <button
              type="button"
              className="btn faction-night-bets-close-btn"
              disabled={closing}
              onClick={() => void closeTraining()}
            >
              {closing ? "Закрываю…" : "Закрыть тренировку"}
            </button>
          ) : null}
          <button
            type="button"
            className="btn faction-night-bets-history-btn"
            onClick={() => void openHistory()}
          >
            История ставок
          </button>
          <button
            type="button"
            className="btn faction-night-bets-wins-btn"
            onClick={() => void openWins()}
          >
            История выигрышей
          </button>
        </div>
      </div>
      {error ? <p className="error">{error}</p> : null}
      {loading && !data ? <p className="muted">Загрузка…</p> : null}

      {data ? (
        <>
          <div className="faction-night-bets-pot">
            <div className="faction-night-bets-stat">
              <span className="faction-night-bets-stat-label">Банк</span>
              <strong>{fmtBd(data.pot)} B$</strong>
            </div>
            {data.canBetTreasury || data.myTreasury > 0 ? (
              <div className="faction-night-bets-stat">
                <span className="faction-night-bets-stat-label">Казна фракции</span>
                <strong>{fmtBd(data.myTreasury)} B$</strong>
              </div>
            ) : null}
            <div className="faction-night-bets-stat">
              <span className="faction-night-bets-stat-label">Личный B$</span>
              <strong>
                {data.infiniteBalance
                  ? "∞"
                  : `${fmtBd(data.myPersonalBalance ?? 0)} B$`}
              </strong>
            </div>
            {myBets.length > 0 ? (
              <div className="faction-night-bets-stat faction-night-bets-stat--mine">
                <span className="faction-night-bets-stat-label">Ваши ставки</span>
                <strong>
                  {myBets.map((b, i) => {
                    const g = data.grind.find((x) => x.factionId === b.pickFactionId);
                    return (
                      <span key={b.pickFactionId}>
                        {i > 0 ? " · " : ""}
                        <span style={{ color: g?.color }}>{g?.name || "?"}</span>
                        {` ${fmtBd(b.amount)}`}
                      </span>
                    );
                  })}
                </strong>
              </div>
            ) : null}
          </div>

          {data.status !== "settled" ? (
            <p className="faction-night-bets-settle-note">
              {data.awaitingStats
                ? "Ставки закрыты. Итог появится после загрузки статистики сыгранных карт."
                : "Подсчёт после 01:00 МСК и загрузки статистики. Победит фракция с наибольшим гриндом за тренировку."}
            </p>
          ) : null}

          {data.status === "settled" ? (
            <div className="faction-night-bets-result">
              {data.winners.length > 0 ? (
                <p className="faction-night-bets-winners">
                  Итог · победитель гринда:{" "}
                  {data.winners.map((w, i) => (
                    <span key={w.factionId}>
                      {i > 0 ? ", " : ""}
                      <strong style={{ color: w.color }}>{w.name}</strong>
                      {` · ${fmtBd(w.grindAmount)} B$`}
                    </span>
                  ))}
                </p>
              ) : (
                <p className="faction-night-bets-winners">
                  Итог · никто не нагриндлил — ставки возвращены.
                </p>
              )}
              {data.payouts.length > 0 ? (
                <ul className="faction-night-bets-payouts">
                  {data.payouts.map((p) => (
                    <li key={`${p.fromFactionId}-${p.payout}`}>
                      <span style={{ color: p.fromColor }}>{p.fromName}</span>
                      {`: ${fmtBd(p.amount)} → +${fmtBd(p.payout)} B$`}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}

          <div className="faction-night-bets-cards" role="list">
            {[...data.grind]
              .sort(
                (a, b) =>
                  b.amount - a.amount || a.name.localeCompare(b.name, "ru")
              )
              .map((row, idx, ranked) => {
              const place =
                idx > 0 && ranked[idx - 1]!.amount === row.amount
                  ? // то же место при равной сумме
                    (() => {
                      let p = idx + 1;
                      for (let j = idx - 1; j >= 0; j--) {
                        if (ranked[j]!.amount === row.amount) p = j + 1;
                        else break;
                      }
                      return p;
                    })()
                  : idx + 1;
              const isWinner =
                data.status === "settled" &&
                data.winners.some((w) => w.factionId === row.factionId);
              const liveLead =
                data.status !== "settled" &&
                maxGrind > 0 &&
                row.amount === maxGrind &&
                row.amount > 0;
              const isSel = pickId === row.factionId;
              const isMine = myPickIds.has(row.factionId);
              return (
                <button
                  key={row.factionId}
                  type="button"
                  role="listitem"
                  className={`faction-night-bets-card${isSel ? " is-selected" : ""}${
                    isMine ? " is-mine" : ""
                  }${liveLead ? " is-lead" : ""}${isWinner ? " is-winner" : ""}`}
                  style={{ ["--nb-color" as string]: row.color }}
                  onClick={() => {
                    void openGrindPlayers(row.factionId);
                  }}
                >
                  <span className="faction-night-bets-rank" aria-label={`Место ${place}`}>
                    {place}
                  </span>
                  <div className="faction-night-bets-card-name">
                    <span
                      style={{
                        color: row.color,
                        fontFamily: `"${row.font}", Oxanium, sans-serif`,
                      }}
                    >
                      {row.name}
                    </span>
                    {isWinner ? <em className="is-winner-tag">победитель</em> : null}
                    {isMine ? <em className="is-mine-tag">ваша</em> : null}
                  </div>
                  <div className="faction-night-bets-card-metrics">
                    <div>
                      <span className="faction-night-bets-stat-label">
                        Собрано за тренировку
                      </span>
                      <strong>{fmtBd(row.amount)} B$</strong>
                    </div>
                    <div>
                      <span className="faction-night-bets-stat-label">В пуле</span>
                      <strong>{fmtBd(row.stakeOn)} B$</strong>
                    </div>
                    <div>
                      <span className="faction-night-bets-stat-label">Кэф</span>
                      <strong className="faction-night-bets-odds">
                        {fmtOdds(row.odds)}
                      </strong>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {data.canBet ? (
            <div className="faction-night-bets-place">
              {data.canBetTreasury && data.canBetPersonal ? (
                <div className="faction-night-bets-source" role="group" aria-label="Откуда ставить">
                  <button
                    type="button"
                    className={`btn faction-night-bets-source-btn${
                      betSource === "treasury" ? " is-active" : ""
                    }`}
                    disabled={busy}
                    onClick={() => setBetSource("treasury")}
                  >
                    Казна фракции
                  </button>
                  <button
                    type="button"
                    className={`btn faction-night-bets-source-btn${
                      betSource === "personal" ? " is-active" : ""
                    }`}
                    disabled={busy}
                    onClick={() => setBetSource("personal")}
                  >
                    Личный B$
                  </button>
                </div>
              ) : null}
              <div className="faction-night-bets-place-pick">
                {selected ? (
                  <>
                    {myOnSelected ? "Додеп на " : "Ставка на "}
                    <strong style={{ color: selected.color }}>{selected.name}</strong>
                    {selected.odds != null ? ` · ${fmtOdds(selected.odds)}` : ""}
                    {myOnSelected ? ` · уже ${fmtBd(myOnSelected.amount)} B$` : ""}
                    {" · "}
                    {betSource === "treasury" && data.canBetTreasury
                      ? "с казны"
                      : "с личного баланса"}
                  </>
                ) : (
                  <>Выбери фракцию сверху · любая сумма · додеп до 21:30</>
                )}
              </div>
              <div className="faction-night-bets-place-row">
                <input
                  type="text"
                  inputMode="numeric"
                  className="faction-night-bets-amount"
                  placeholder={`Сумма от ${fmtBd(data.minBet)} B$`}
                  value={amountStr}
                  onChange={(e) => setAmountStr(e.target.value)}
                  disabled={busy || !selected}
                />
                <button
                  type="button"
                  className="btn faction-night-bets-place-btn"
                  disabled={busy || !selected}
                  onClick={() => void submitBet()}
                >
                  {myOnSelected ? "Додеп" : "Поставить"}
                </button>
              </div>
            </div>
          ) : null}

        </>
      ) : null}

      <section className="faction-night-bets-dayhist" aria-label="История гринда по дням">
        <div className="faction-night-bets-dayhist-head">
          <h4>История по дням · кто сколько заработал</h4>
          <p className="muted">
            Гринд фракций за ночное окно (21:00–01:00 МСК).{" "}
            <mark className="faction-guide-hi">Жёлтым</mark> — лидер дня.
          </p>
        </div>
        {grindDaysLoading && !grindDays.length ? (
          <p className="muted">Загрузка истории…</p>
        ) : null}
        {!grindDaysLoading && !grindDays.length ? (
          <p className="muted">Пока нет дней с данными.</p>
        ) : null}
        {grindDaysVisible.map((day) => (
          <article key={day.windowId} className="faction-night-bets-dayhist-day">
            <header className="faction-night-bets-dayhist-day-head">
              <strong>{day.dayLabel}</strong>
              <span className="muted">
                {day.status === "settled" ? "итог закрыт" : "окно открыто / без ставок"}
                {day.leaderAmount > 0 ? (
                  <>
                    {" · лидер "}
                    <mark className="faction-guide-hi">
                      {fmtBd(day.leaderAmount)} B$
                    </mark>
                  </>
                ) : null}
              </span>
            </header>
            <ul className="faction-night-bets-dayhist-rows">
              {day.rows.map((r, i) => (
                <li
                  key={r.factionId}
                  className={`${r.isLeader ? "is-leader" : ""}${
                    r.isWinner ? " is-winner" : ""
                  }`}
                >
                  <span className="faction-night-bets-dayhist-place">{i + 1}</span>
                  <span
                    className="faction-night-bets-dayhist-name"
                    style={{ color: r.color }}
                  >
                    {r.name}
                    {r.isWinner ? (
                      <mark className="faction-guide-hi"> ★ победа ставок</mark>
                    ) : null}
                    {r.isLeader && !r.isWinner ? (
                      <mark className="faction-guide-hi"> ★ лидер гринда</mark>
                    ) : null}
                  </span>
                  <strong
                    className={
                      r.isLeader ? "faction-night-bets-dayhist-amt is-hi" : undefined
                    }
                  >
                    {fmtBd(r.amount)} B$
                  </strong>
                </li>
              ))}
            </ul>
          </article>
        ))}
        {grindDays.length > GRIND_DAYS_PER_PAGE ? (
          <div className="faction-night-bets-dayhist-pager">
            <button
              type="button"
              className="btn"
              disabled={grindDaysPageSafe <= 0}
              onClick={() => setGrindDaysPage((p) => Math.max(0, p - 1))}
            >
              Назад
            </button>
            <span className="muted">
              {grindDaysPageSafe * GRIND_DAYS_PER_PAGE + 1}–
              {Math.min(
                grindDays.length,
                grindDaysPageSafe * GRIND_DAYS_PER_PAGE + GRIND_DAYS_PER_PAGE,
              )}{" "}
              / {grindDays.length} · стр. {grindDaysPageSafe + 1}/{grindDaysPageCount}
            </span>
            <button
              type="button"
              className="btn"
              disabled={grindDaysPageSafe >= grindDaysPageCount - 1}
              onClick={() =>
                setGrindDaysPage((p) => Math.min(grindDaysPageCount - 1, p + 1))
              }
            >
              Дальше
            </button>
          </div>
        ) : null}
      </section>

      <DraggableModal
        open={grindDetailOpen}
        closeOnBackdrop
        onClose={() => setGrindDetailOpen(false)}
        panelClassName="faction-night-bets-grind-modal"
      >
        <header className="profile-match-modal-head" data-drag-handle>
          <div>
            <h2 className="profile-mail-modal-title">
              {grindDetail ? (
                <>
                  <span style={{ color: grindDetail.color }}>
                    {grindDetail.factionName}
                  </span>
                  {" · гринд за тренировку"}
                </>
              ) : (
                "Гринд за тренировку"
              )}
            </h2>
            {grindDetail ? (
              <p className="faction-night-bets-grind-total">
                Всего {fmtBd(grindDetail.total)} B$
              </p>
            ) : null}
          </div>
          <button
            type="button"
            className="profile-mail-close"
            onClick={() => setGrindDetailOpen(false)}
          >
            ×
          </button>
        </header>
        <div className="faction-night-bets-grind-body">
          {grindDetailLoading ? <p>Загрузка…</p> : null}
          {!grindDetailLoading && grindDetail && grindDetail.players.length === 0 ? (
            <p>Пока никто не нафармил.</p>
          ) : null}
          {!grindDetailLoading && grindDetail && grindDetail.players.length > 0 ? (
            <ol className="faction-night-bets-grind-list">
              {grindDetail.players.map((p, i) => (
                <li key={p.userId || `x-${p.nick}-${i}`}>
                  <span className="faction-night-bets-grind-place">{i + 1}</span>
                  <span className="faction-night-bets-grind-nick">{p.nick}</span>
                  <strong>{fmtBd(p.amount)} B$</strong>
                </li>
              ))}
            </ol>
          ) : null}
        </div>
      </DraggableModal>

      <DraggableModal
        open={historyOpen}
        closeOnBackdrop
        onClose={() => setHistoryOpen(false)}
        panelClassName="faction-night-bets-history-modal"
      >
        <header className="profile-match-modal-head" data-drag-handle>
          <div>
            <h2 className="profile-mail-modal-title">История ставок</h2>
          </div>
          <button
            type="button"
            className="profile-mail-close"
            onClick={() => setHistoryOpen(false)}
          >
            ×
          </button>
        </header>
        <div className="faction-night-bets-history">
          {historyLoading ? <p>Загрузка…</p> : null}
          {!historyLoading && historyDays.length === 0 ? <p>Пока пусто.</p> : null}
          {!historyLoading && historyPageDays.length > 0 ? (
            <>
              {historyPageDays.map((day) => (
                <section key={day.windowId} className="faction-night-bets-history-day">
                  <h3>{day.day}</h3>
                  <ul>
                    {day.rows.map((r) => (
                      <li key={r.id}>
                        <strong style={{ color: r.fromColor }}>
                          {r.fromName || "—"}
                        </strong>
                        {` (${r.placedByNick || "—"}) → `}
                        <strong style={{ color: r.pickColor }}>{r.pickName}</strong>
                        {` · ${fmtBd(r.amount)} B$ · ${betStatusRu(r.status)}`}
                        {r.payout > 0 ? ` · +${fmtBd(r.payout)} B$` : ""}
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
              {historyPageCount > 1 ? (
                <div className="faction-night-bets-history-pager">
                  <button
                    type="button"
                    className="btn"
                    disabled={historyPageSafe <= 0}
                    onClick={() => setHistoryPage((p) => Math.max(0, p - 1))}
                  >
                    ← Назад
                  </button>
                  <span>
                    {historyPageSafe + 1} / {historyPageCount}
                  </span>
                  <button
                    type="button"
                    className="btn"
                    disabled={historyPageSafe >= historyPageCount - 1}
                    onClick={() =>
                      setHistoryPage((p) => Math.min(historyPageCount - 1, p + 1))
                    }
                  >
                    Вперёд →
                  </button>
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      </DraggableModal>

      <DraggableModal
        open={winsOpen}
        closeOnBackdrop
        onClose={() => setWinsOpen(false)}
        panelClassName="faction-night-bets-history-modal"
      >
        <header className="profile-match-modal-head" data-drag-handle>
          <div>
            <h2 className="profile-mail-modal-title">История выигрышей</h2>
            <p className="profile-match-modal-sub muted">
              Дата · кто выиграл · на кого ставил · сколько забрал
            </p>
          </div>
          <button
            type="button"
            className="profile-mail-close"
            onClick={() => setWinsOpen(false)}
          >
            ×
          </button>
        </header>
        <div className="faction-night-bets-history">
          {winsLoading ? <p>Загрузка…</p> : null}
          {!winsLoading && winsDays.length === 0 ? <p>Пока нет выигрышей.</p> : null}
          {!winsLoading && winsPageDays.length > 0 ? (
            <>
              {winsPageDays.map((day) => (
                <section key={day.windowId} className="faction-night-bets-history-day">
                  <h3>{day.day}</h3>
                  <ul>
                    {day.rows.map((r) => (
                      <li key={r.id}>
                        <strong style={{ color: r.fromColor }}>
                          {r.fromName || r.placedByNick || "—"}
                        </strong>
                        {r.isPersonal ? " · личный" : ""}
                        {` → `}
                        <strong style={{ color: r.pickColor }}>{r.pickName}</strong>
                        {` · ставка ${fmtBd(r.amount)} → `}
                        <strong className="faction-night-bets-win-amt">
                          +{fmtBd(r.payout)} B$
                        </strong>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
              {winsPageCount > 1 ? (
                <div className="faction-night-bets-history-pager">
                  <button
                    type="button"
                    className="btn"
                    disabled={winsPageSafe <= 0}
                    onClick={() => setWinsPage((p) => Math.max(0, p - 1))}
                  >
                    ← Назад
                  </button>
                  <span>
                    {winsPageSafe + 1} / {winsPageCount}
                  </span>
                  <button
                    type="button"
                    className="btn"
                    disabled={winsPageSafe >= winsPageCount - 1}
                    onClick={() =>
                      setWinsPage((p) => Math.min(winsPageCount - 1, p + 1))
                    }
                  >
                    Вперёд →
                  </button>
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      </DraggableModal>
    </div>
  );
}
