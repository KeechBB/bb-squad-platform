"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  ADMIN_PAGE_SIZE,
  compareLoose,
  fuzzyIncludes,
  fuzzyScore,
  foldSearch,
  type SortDir,
} from "@/lib/adminFuzzyList";
import "./AdminPublicCamerasPanel.css";

type CameraScope = "train" | "public" | "full";

type CameraRow = {
  steamId: string;
  nick: string | null;
  byNick: string;
  grantedAt: string | null;
  note: string | null;
  scope?: CameraScope;
  source: string;
};

type SortKey = "nick" | "steamId" | "byNick" | "grantedAt" | "note" | "scope";

function scopeLabel(scope?: string): string {
  if (scope === "full") return "Фул TR+PB";
  if (scope === "train") return "Трен. TR1–TR5";
  return "Паблик PB1/PB2";
}

function ScopeChips({ scope }: { scope?: string | null }) {
  const train = scope === "train" || scope === "full";
  const pub = scope === "public" || scope === "full";
  return (
    <span className="cam-scope-chips" title={scopeLabel(scope || undefined)}>
      {train ? <em className="cam-scope-chip cam-scope-chip--tr">TR1–TR5</em> : null}
      {pub ? <em className="cam-scope-chip cam-scope-chip--pb">PB1–PB2</em> : null}
      {!train && !pub ? <em className="cam-scope-chip cam-scope-chip--none">нет</em> : null}
    </span>
  );
}

function fmt(iso: string | null): string {
  if (!iso) return "—";
  try {
    const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString("ru-RU", {
      timeZone: "Europe/Moscow",
      day: "2-digit",
      month: "2-digit",
      year: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

function rowHay(row: CameraRow): string {
  return [row.nick, row.steamId, row.byNick, row.note, row.scope, scopeLabel(row.scope)]
    .filter(Boolean)
    .join(" ");
}

export function AdminPublicCamerasPanel() {
  const [rows, setRows] = useState<CameraRow[]>([]);
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [grantOpen, setGrantOpen] = useState(false);
  const [grantSteam, setGrantSteam] = useState("");
  const [grantNick, setGrantNick] = useState("");
  const [grantNote, setGrantNote] = useState("");
  const [grantScope, setGrantScope] = useState<CameraScope | "">("");
  const [trainCameraOnly, setTrainCameraOnly] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>("grantedAt");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [page, setPage] = useState(1);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const searchWrapRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) {
      setLoading(true);
      setErr(null);
    }
    try {
      const res = await fetch("/api/admin/cameras", { cache: "no-store" });
      const data = (await res.json()) as {
        ok?: boolean;
        cameras?: CameraRow[];
        error?: string;
        cameraScopesAllowed?: string[];
      };
      if (!res.ok || !data.ok) throw new Error(data.error || "не удалось загрузить камеры");
      setRows(data.cameras || []);
      const onlyTrain =
        Array.isArray(data.cameraScopesAllowed) &&
        data.cameraScopesAllowed.length === 1 &&
        data.cameraScopesAllowed[0] === "train";
      setTrainCameraOnly(onlyTrain);
      if (onlyTrain) setGrantScope("train");
    } catch (e) {
      if (!opts?.silent) setErr(e instanceof Error ? e.message : "ошибка");
    } finally {
      if (!opts?.silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    function onDoc(e: MouseEvent) {
      if (!searchWrapRef.current?.contains(e.target as Node)) setSuggestOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  useEffect(() => {
    setPage(1);
  }, [q, sortKey, sortDir]);

  const filtered = useMemo(() => {
    const needle = q.trim();
    const list = needle
      ? rows.filter((r) => fuzzyIncludes(rowHay(r), needle))
      : [...rows];
    list.sort((a, b) => {
      if (needle) {
        const sa = fuzzyScore(rowHay(a), needle);
        const sb = fuzzyScore(rowHay(b), needle);
        if (sa !== sb) return sb - sa;
      }
      return compareLoose(a[sortKey], b[sortKey], sortDir);
    });
    return list;
  }, [rows, q, sortKey, sortDir]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / ADMIN_PAGE_SIZE));
  const safePage = Math.min(page, pageCount);
  const pageRows = filtered.slice(
    (safePage - 1) * ADMIN_PAGE_SIZE,
    safePage * ADMIN_PAGE_SIZE
  );

  const suggestions = useMemo(() => {
    const needle = q.trim();
    if (needle.length < 1) return [];
    const seen = new Set<string>();
    const out: { label: string; value: string; sub?: string }[] = [];
    const scored = rows
      .map((r) => ({
        r,
        score: Math.max(
          fuzzyScore(r.nick || "", needle),
          fuzzyScore(r.steamId, needle),
          fuzzyScore(r.byNick || "", needle)
        ),
      }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score);
    for (const { r } of scored) {
      const nick = (r.nick || "").trim();
      if (nick) {
        const key = `n:${foldSearch(nick)}`;
        if (!seen.has(key)) {
          seen.add(key);
          out.push({ label: nick, value: nick, sub: r.steamId });
        }
      }
      const sidKey = `s:${r.steamId}`;
      if (!seen.has(sidKey) && fuzzyIncludes(r.steamId, needle)) {
        seen.add(sidKey);
        out.push({ label: r.steamId, value: r.steamId, sub: nick || undefined });
      }
      if (out.length >= 8) break;
    }
    return out;
  }, [rows, q]);

  function toggleSort(key: SortKey) {
    if (sortKey === key) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(key);
      setSortDir(key === "grantedAt" ? "desc" : "asc");
    }
  }

  function sortMark(key: SortKey) {
    if (sortKey !== key) return "";
    return sortDir === "asc" ? " ↑" : " ↓";
  }

  async function revoke(steamId: string, scope?: CameraScope) {
    const where = scopeLabel(scope);
    if (!window.confirm(`Снять камеру с ${steamId} (${where})?`)) return;
    setBusy(true);
    setNotice("");
    try {
      const res = await fetch("/api/admin/cameras", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "revoke", steamId, scope: scope || "" }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        reply?: string;
        cameras?: CameraRow[];
      };
      if (!res.ok || !data.ok) {
        setErr(data.error || "не снялось");
        return;
      }
      if (data.cameras) setRows(data.cameras);
      setNotice(data.reply || "снято");
    } finally {
      setBusy(false);
    }
  }

  async function grant() {
    const steamId = grantSteam.trim();
    if (!/^7656\d{13}$/.test(steamId)) {
      setErr("укажи корректный Steam ID");
      return;
    }
    if (grantScope !== "train" && grantScope !== "public" && grantScope !== "full") {
      setErr("выбери: фул / тренировочные / паблик");
      return;
    }
    const where = scopeLabel(grantScope);
    if (!window.confirm(`Выдать камеру ${steamId} на ${where}?`)) return;
    setBusy(true);
    setErr(null);
    setNotice("");
    try {
      const res = await fetch("/api/admin/cameras", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "grant",
          steamId,
          nick: grantNick.trim(),
          note: grantNote.trim(),
          scope: grantScope,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        reply?: string;
        cameras?: CameraRow[];
      };
      if (!res.ok || !data.ok) {
        setErr(data.error || "не выдалось");
        return;
      }
      if (data.cameras) setRows(data.cameras);
      setNotice(data.reply || "выдано");
      setGrantOpen(false);
      setGrantSteam("");
      setGrantNick("");
      setGrantNote("");
      setGrantScope("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card journal-card">
      <form
        className="journal-toolbar"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          setSuggestOpen(false);
        }}
      >
        <div className="admin-search-wrap" ref={searchWrapRef}>
          <label className="field" style={{ margin: 0, flex: 1, minWidth: 200 }}>
            <span>Поиск</span>
            <input
              type="search"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setSuggestOpen(true);
              }}
              onFocus={() => setSuggestOpen(true)}
              placeholder="Ник или Steam ID… (похожие буквы тоже)"
              autoComplete="off"
            />
          </label>
          {suggestOpen && suggestions.length > 0 ? (
            <ul className="admin-suggest" role="listbox">
              {suggestions.map((s) => (
                <li key={`${s.value}-${s.sub || ""}`}>
                  <button
                    type="button"
                    onClick={() => {
                      setQ(s.value);
                      setSuggestOpen(false);
                    }}
                  >
                    <span>{s.label}</span>
                    {s.sub ? <span className="muted">{s.sub}</span> : null}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
        <button
          type="button"
          className="btn primary"
          disabled={busy}
          onClick={() => setGrantOpen((v) => !v)}
        >
          Выдать камеру
        </button>
        <button type="button" className="btn" disabled={loading} onClick={() => void load()}>
          Обновить
        </button>
      </form>

      {err ? <p style={{ color: "#fca5a5" }}>{err}</p> : null}
      {notice ? <p className="muted">{notice}</p> : null}

      {grantOpen ? (
        <div className="card-inset cam-grant-box" style={{ marginBottom: 12, padding: 12 }}>
          <p style={{ marginTop: 0, marginBottom: 8, fontWeight: 700 }}>
            {trainCameraOnly
              ? "Куда: только тренировочные (TR1–TR5)."
              : "1. Сначала выбери, куда дать камеру:"}
          </p>
          {trainCameraOnly ? (
            <div className="cam-grant-scopes" style={{ marginBottom: 12 }}>
              <button type="button" className="btn primary cam-scope-pick is-on" disabled>
                TR1–TR5
              </button>
            </div>
          ) : (
            <div className="cam-grant-scopes" style={{ marginBottom: 12 }}>
              <button
                type="button"
                className={`btn cam-scope-pick cam-scope-pick--full${grantScope === "full" ? " is-on" : ""}`}
                disabled={busy}
                onClick={() => setGrantScope("full")}
              >
                Фул · TR1–TR5 + PB1–PB2
              </button>
              <button
                type="button"
                className={`btn cam-scope-pick cam-scope-pick--tr${grantScope === "train" ? " is-on" : ""}`}
                disabled={busy}
                onClick={() => setGrantScope("train")}
              >
                Только TR1–TR5
              </button>
              <button
                type="button"
                className={`btn cam-scope-pick cam-scope-pick--pb${grantScope === "public" ? " is-on" : ""}`}
                disabled={busy}
                onClick={() => setGrantScope("public")}
              >
                Только PB1–PB2
              </button>
            </div>
          )}
          {!grantScope && !trainCameraOnly ? (
            <p style={{ color: "#f0c674", margin: "0 0 10px" }}>
              Без выбора категории выдать нельзя.
            </p>
          ) : null}
          <div
            style={{
              display: "grid",
              gap: 10,
              gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
            }}
          >
            <label className="field" style={{ margin: 0 }}>
              <span>Steam ID</span>
              <input
                value={grantSteam}
                onChange={(e) => setGrantSteam(e.target.value.replace(/[^\d]/g, "").slice(0, 17))}
                placeholder="7656…"
                inputMode="numeric"
              />
            </label>
            <label className="field" style={{ margin: 0 }}>
              <span>Ник (необязательно)</span>
              <input
                value={grantNick}
                onChange={(e) => setGrantNick(e.target.value.slice(0, 48))}
                placeholder="если есть на сайте — подтянется"
              />
            </label>
            <label className="field" style={{ margin: 0 }}>
              <span>Комментарий</span>
              <input
                value={grantNote}
                onChange={(e) => setGrantNote(e.target.value.slice(0, 120))}
                placeholder="стрим / съёмка…"
              />
            </label>
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
            <button
              type="button"
              className="btn primary"
              disabled={busy || !grantScope}
              onClick={() => void grant()}
            >
              Да, выдать
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => setGrantOpen(false)}
            >
              Отмена
            </button>
          </div>
        </div>
      ) : null}

      <div className="admin-table-wrap">
        <table className="admin-table">
          <thead>
            <tr>
              <th>
                <button type="button" className="admin-th-sort" onClick={() => toggleSort("nick")}>
                  Ник{sortMark("nick")}
                </button>
              </th>
              <th>
                <button
                  type="button"
                  className="admin-th-sort"
                  onClick={() => toggleSort("steamId")}
                >
                  Steam ID{sortMark("steamId")}
                </button>
              </th>
              <th>
                <button
                  type="button"
                  className="admin-th-sort"
                  onClick={() => toggleSort("scope")}
                >
                  Где доступ{sortMark("scope")}
                </button>
              </th>
              <th>
                <button
                  type="button"
                  className="admin-th-sort"
                  onClick={() => toggleSort("byNick")}
                >
                  Выдал{sortMark("byNick")}
                </button>
              </th>
              <th>
                <button
                  type="button"
                  className="admin-th-sort"
                  onClick={() => toggleSort("grantedAt")}
                >
                  Когда{sortMark("grantedAt")}
                </button>
              </th>
              <th>
                <button type="button" className="admin-th-sort" onClick={() => toggleSort("note")}>
                  Комментарий{sortMark("note")}
                </button>
              </th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={7} className="muted">
                  Загрузка…
                </td>
              </tr>
            ) : null}
            {!loading && pageRows.length === 0 ? (
              <tr>
                <td colSpan={7} className="muted">
                  Камер в Admins.cfg нет{q.trim() ? ` по запросу «${q.trim()}»` : ""}.
                </td>
              </tr>
            ) : null}
            {pageRows.map((row) => (
              <tr key={`${row.steamId}:${row.scope || "public"}`}>
                <td>{row.nick || "—"}</td>
                <td className="mono admin-steam-id">
                  <a
                    href={`https://steamcommunity.com/profiles/${row.steamId}`}
                    target="_blank"
                    rel="noreferrer"
                    title="Открыть Steam"
                  >
                    {row.steamId}
                  </a>
                </td>
                <td>
                  <ScopeChips scope={row.scope} />
                </td>
                <td>{row.byNick || "—"}</td>
                <td>{fmt(row.grantedAt)}</td>
                <td className={row.note ? undefined : "muted"} title={row.note || undefined}>
                  {row.note || "—"}
                </td>
                <td>
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    onClick={() => void revoke(row.steamId, row.scope || "public")}
                  >
                    Снять
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="admin-pager">
        <p className="muted" style={{ margin: 0 }}>
          {filtered.length} из {rows.length}
          {q.trim() ? ` · «${q.trim()}»` : ""} · стр. {safePage}/{pageCount} · по{" "}
          {ADMIN_PAGE_SIZE} · Cameraman
        </p>
        <div className="admin-pager-btns">
          <button
            type="button"
            className="btn"
            disabled={safePage <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            ←
          </button>
          <button
            type="button"
            className="btn"
            disabled={safePage >= pageCount}
            onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
          >
            →
          </button>
        </div>
      </div>
    </section>
  );
}
