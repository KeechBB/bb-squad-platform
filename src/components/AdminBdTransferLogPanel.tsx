"use client";

import { useEffect, useRef, useState } from "react";

type Entry = {
  id: string;
  at: string;
  action: string;
  kind: string;
  message: string;
  fromNick: string;
  toNick: string;
  amount: number;
  feeBd: number;
  feePct: number | null;
  sameFaction: boolean | null;
  toFactionName: string | null;
  amountLabel: string;
  feeLabel: string;
};

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("ru-RU", {
    timeZone: "Europe/Moscow",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(d);
}

export function AdminBdTransferLogPanel() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [q, setQ] = useState("");
  const [qApplied, setQApplied] = useState("");
  const [sort, setSort] = useState<"desc" | "asc">("desc");
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [showSuggest, setShowSuggest] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  const suggestTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const loadAbort = useRef<AbortController | null>(null);
  const suggestAbort = useRef<AbortController | null>(null);
  const loadSeq = useRef(0);
  /** total с прошлого ответа с тем же q — чтобы при листании не ждать count */
  const cachedTotalForQ = useRef<{ q: string; total: number } | null>(null);

  useEffect(() => {
    const onDoc = (ev: MouseEvent) => {
      if (!wrapRef.current) return;
      if (!wrapRef.current.contains(ev.target as Node)) setShowSuggest(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  useEffect(() => {
    const seq = ++loadSeq.current;
    loadAbort.current?.abort();
    const ac = new AbortController();
    loadAbort.current = ac;

    const known =
      cachedTotalForQ.current && cachedTotalForQ.current.q === qApplied
        ? cachedTotalForQ.current.total
        : null;
    const skipCount = known != null;

    setLoading(true);
    setErr(null);

    const params = new URLSearchParams();
    if (qApplied) params.set("q", qApplied);
    params.set("sort", sort);
    params.set("page", String(page));
    if (skipCount) params.set("skipCount", "1");

    void (async () => {
      try {
        const res = await fetch(`/api/admin/bd-transfer-log?${params}`, {
          cache: "no-store",
          signal: ac.signal,
        });
        const json = await res.json();
        if (seq !== loadSeq.current) return;
        if (!res.ok || !json.ok) {
          throw new Error(json.error || "Ошибка загрузки");
        }
        setEntries(Array.isArray(json.entries) ? json.entries : []);
        if (typeof json.total === "number" && json.total >= 0) {
          setTotal(json.total);
          setPages(Math.max(1, Number(json.pages) || 1));
          cachedTotalForQ.current = { q: qApplied, total: json.total };
        } else if (known != null) {
          setTotal(known);
          setPages(Math.max(1, Math.ceil(known / 50)));
        } else {
          const hasMore = Boolean(json.hasMore);
          const approx = (page - 1) * 50 + (json.entries?.length || 0);
          setTotal(hasMore ? approx + 1 : approx);
          setPages(hasMore ? page + 1 : Math.max(1, page));
        }
        setErr(null);
      } catch (e) {
        if (ac.signal.aborted || seq !== loadSeq.current) return;
        setErr(e instanceof Error ? e.message : "Ошибка");
      } finally {
        if (seq === loadSeq.current) setLoading(false);
      }
    })();

    return () => {
      ac.abort();
    };
  }, [qApplied, sort, page, refreshKey]);

  function fetchSuggest(value: string) {
    if (suggestTimer.current) clearTimeout(suggestTimer.current);
    const v = value.trim();
    if (v.length < 1) {
      suggestAbort.current?.abort();
      setSuggestions([]);
      setShowSuggest(false);
      return;
    }
    suggestTimer.current = setTimeout(() => {
      suggestAbort.current?.abort();
      const ac = new AbortController();
      suggestAbort.current = ac;
      void (async () => {
        try {
          const params = new URLSearchParams({ suggest: v });
          const res = await fetch(`/api/admin/bd-transfer-log?${params}`, {
            cache: "no-store",
            signal: ac.signal,
          });
          const json = await res.json();
          if (ac.signal.aborted) return;
          if (!res.ok || !json.ok) return;
          const list = Array.isArray(json.suggestions) ? json.suggestions : [];
          setSuggestions(list);
          setShowSuggest(list.length > 0);
        } catch {
          /* abort / ignore */
        }
      })();
    }, 160);
  }

  function applySearch(nick?: string) {
    const next = (nick ?? q).trim();
    cachedTotalForQ.current = null;
    setQ(next);
    setShowSuggest(false);
    setSuggestions([]);
    setPage(1);
    setQApplied(next);
  }

  function goPage(n: number) {
    const next = Math.max(1, Math.min(pages, n));
    if (next === page) return;
    setPage(next);
  }

  const pageButtons = (() => {
    const out: number[] = [];
    const maxShow = 9;
    if (pages <= maxShow) {
      for (let i = 1; i <= pages; i++) out.push(i);
      return out;
    }
    const start = Math.max(1, Math.min(page - 4, pages - maxShow + 1));
    const end = Math.min(pages, start + maxShow - 1);
    for (let i = start; i <= end; i++) out.push(i);
    return out;
  })();

  return (
    <section className="card admin-tier-log-panel">
      <div className="admin-updates-head">
        <div>
          <h2 className="admin-updates-title">Лог переводов</h2>
          <p className="muted admin-updates-lead">
            Все переводы черничных $: игрок→игрок, взнос/вывод казны, подарки из
            казны. Поиск по нику (подсказки с первых букв), сортировка по дате,
            по 50 строк.
          </p>
        </div>
        <button
          type="button"
          className="btn"
          onClick={() => {
            cachedTotalForQ.current = null;
            setRefreshKey((k) => k + 1);
          }}
        >
          Обновить
        </button>
      </div>

      <div className="admin-tier-log-filter" style={{ gap: 8, flexWrap: "wrap" }}>
        <div ref={wrapRef} style={{ position: "relative", minWidth: 220 }}>
          <input
            value={q}
            onChange={(e) => {
              const v = e.target.value;
              setQ(v);
              fetchSuggest(v);
            }}
            onFocus={() => {
              if (suggestions.length) setShowSuggest(true);
              else if (q.trim()) fetchSuggest(q);
            }}
            placeholder="Поиск по нику…"
            autoComplete="off"
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                applySearch();
              }
              if (e.key === "Escape") setShowSuggest(false);
            }}
            aria-label="Поиск по нику"
          />
          {showSuggest && suggestions.length ? (
            <ul
              className="admin-bd-suggest"
              style={{
                position: "absolute",
                zIndex: 20,
                left: 0,
                right: 0,
                top: "100%",
                margin: 0,
                padding: 0,
                listStyle: "none",
                background: "#12141c",
                border: "1px solid rgba(255,255,255,0.12)",
                borderRadius: 8,
                maxHeight: 240,
                overflow: "auto",
              }}
            >
              {suggestions.map((s) => (
                <li key={s}>
                  <button
                    type="button"
                    className="btn"
                    style={{
                      width: "100%",
                      justifyContent: "flex-start",
                      borderRadius: 0,
                      border: 0,
                      background: "transparent",
                    }}
                    onClick={() => applySearch(s)}
                  >
                    {s}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
        <button type="button" className="btn" onClick={() => applySearch()}>
          Найти
        </button>
        {qApplied ? (
          <button
            type="button"
            className="btn"
            onClick={() => {
              cachedTotalForQ.current = null;
              setQ("");
              setSuggestions([]);
              setShowSuggest(false);
              setPage(1);
              setQApplied("");
            }}
          >
            Сбросить
          </button>
        ) : null}
        <button
          type="button"
          className={`btn${sort === "desc" ? " primary" : ""}`}
          onClick={() => {
            if (sort === "desc") return;
            cachedTotalForQ.current = null;
            setPage(1);
            setSort("desc");
          }}
        >
          Сначала новые
        </button>
        <button
          type="button"
          className={`btn${sort === "asc" ? " primary" : ""}`}
          onClick={() => {
            if (sort === "asc") return;
            cachedTotalForQ.current = null;
            setPage(1);
            setSort("asc");
          }}
        >
          Сначала старые
        </button>
        <span className="muted" style={{ alignSelf: "center" }}>
          {loading ? <strong>Загрузка…</strong> : null}
          {!loading ? (
            <>
              Найдено: <strong>{total}</strong>
              {total ? (
                <>
                  {" "}
                  · стр. {page}/{pages}
                </>
              ) : null}
            </>
          ) : null}
        </span>
      </div>

      {err ? <p className="error">{err}</p> : null}
      {loading && !entries.length ? <p className="muted">Загрузка…</p> : null}
      {!loading && !entries.length && !err ? (
        <p className="muted">
          {qApplied
            ? `Нет переводов по запросу «${qApplied}».`
            : "Пока нет переводов B$."}
        </p>
      ) : null}

      {entries.length ? (
        <div
          className="admin-table-wrap"
          style={{
            marginTop: 14,
            opacity: loading ? 0.55 : 1,
            transition: "opacity 0.12s",
            pointerEvents: loading ? "none" : undefined,
          }}
        >
          <table className="admin-table admin-tier-log-table">
            <thead>
              <tr>
                <th>Время</th>
                <th>Тип</th>
                <th>От кого</th>
                <th>Кому</th>
                <th>Сумма</th>
                <th>Комиссия</th>
                <th>Детали</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.id}>
                  <td className="admin-tier-log-date">{formatDate(e.at)}</td>
                  <td>
                    <span className="admin-tier-pill admin-tier-pill-1">
                      {e.kind}
                    </span>
                  </td>
                  <td>
                    <strong>{e.fromNick}</strong>
                  </td>
                  <td>
                    <strong>{e.toNick}</strong>
                    {e.toFactionName ? (
                      <div className="muted" style={{ fontSize: "0.85em" }}>
                        {e.toFactionName}
                        {e.sameFaction === true
                          ? " · своя"
                          : e.sameFaction === false
                            ? " · чужая"
                            : ""}
                      </div>
                    ) : null}
                  </td>
                  <td className="mono">
                    <strong>{e.amountLabel}</strong>
                  </td>
                  <td className="mono muted">{e.feeLabel}</td>
                  <td className="muted" style={{ maxWidth: 360 }}>
                    {e.message}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {pages > 1 || page > 1 ? (
        <div
          className="admin-tier-log-filter"
          style={{ gap: 6, flexWrap: "wrap", marginTop: 12 }}
        >
          <button
            type="button"
            className="btn"
            disabled={page <= 1}
            onClick={() => goPage(page - 1)}
          >
            ←
          </button>
          {pageButtons.map((n) => (
            <button
              key={n}
              type="button"
              className={`btn${n === page ? " primary" : ""}`}
              onClick={() => goPage(n)}
            >
              {n}
            </button>
          ))}
          <button
            type="button"
            className="btn"
            disabled={page >= pages}
            onClick={() => goPage(page + 1)}
          >
            →
          </button>
        </div>
      ) : null}
    </section>
  );
}
