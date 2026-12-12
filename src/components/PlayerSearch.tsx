"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { prefetchProfileView } from "@/lib/profileViewCache";
import { playerPath } from "@/lib/playerPath";

type Hit = {
  nick: string;
  steamId: string;
  name: string | null;
  avatarUrl: string | null;
};

function profileHref(hit: Hit): string {
  const id = String(hit.steamId || "").trim() || hit.nick;
  return id ? playerPath(id) : "/players";
}

function warmHit(hit: Hit) {
  const nick = String(hit.nick || "").trim();
  if (!nick) return;
  prefetchProfileView(nick);
  void fetch(`/api/profile/shell?nick=${encodeURIComponent(nick)}`, {
    credentials: "same-origin",
  }).catch(() => null);
  void fetch(`/api/profile/warm?nick=${encodeURIComponent(nick)}`, {
    method: "POST",
    credentials: "same-origin",
  }).catch(() => null);
}

export function PlayerSearch() {
  const router = useRouter();
  const listId = useId();
  const inputId = `${listId}-input`;
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [loading, setLoading] = useState(false);
  const [empty, setEmpty] = useState(false);
  const [navigating, setNavigating] = useState(false);

  const go = useCallback(
    (hit: Hit) => {
      const href = profileHref(hit);
      setNavigating(true);
      setOpen(false);
      setQ("");
      setHits([]);
      warmHit(hit);
      router.push(href);
    },
    [router]
  );

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setHits([]);
      setEmpty(false);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const t = window.setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/players/search?q=${encodeURIComponent(term)}`,
          { cache: "no-store", credentials: "same-origin" }
        );
        if (!res.ok) throw new Error(String(res.status));
        const data = (await res.json()) as { results?: Hit[] };
        if (cancelled) return;
        const list = Array.isArray(data.results) ? data.results : [];
        setHits(list);
        setEmpty(list.length === 0);
        setActive(0);
        setOpen(true);
        // Prefetch top hit while user still types.
        if (list[0]) {
          router.prefetch(profileHref(list[0]));
          warmHit(list[0]);
        }
      } catch {
        if (!cancelled) {
          setHits([]);
          setEmpty(false);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [q, router]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: PointerEvent) => {
      const t = e.target as Node | null;
      if (!t) return;
      if (wrapRef.current?.contains(t)) return;
      setOpen(false);
    };
    // pointerdown covers mouse+touch; ignore events already handled by a hit.
    document.addEventListener("pointerdown", onDoc);
    return () => document.removeEventListener("pointerdown", onDoc);
  }, [open]);

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      setOpen(false);
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!hits.length) return;
      setOpen(true);
      setActive((i) => {
        const next = (i + 1) % hits.length;
        const hit = hits[next];
        if (hit) {
          router.prefetch(profileHref(hit));
          warmHit(hit);
        }
        return next;
      });
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (!hits.length) return;
      setOpen(true);
      setActive((i) => {
        const next = (i - 1 + hits.length) % hits.length;
        const hit = hits[next];
        if (hit) {
          router.prefetch(profileHref(hit));
          warmHit(hit);
        }
        return next;
      });
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      const pick = hits[active] || hits[0];
      if (pick) go(pick);
    }
  };

  const showList =
    open && q.trim().length >= 2 && (hits.length > 0 || empty || loading);

  return (
    <div
      className={`player-search${showList ? " is-open" : ""}${
        navigating ? " is-navigating" : ""
      }`}
      ref={wrapRef}
    >
      <label className="visually-hidden" htmlFor={inputId}>
        Поиск игрока
      </label>
      <input
        id={inputId}
        className="player-search-input"
        type="search"
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        placeholder={navigating ? "Открываю…" : "Ник или Steam ID"}
        autoComplete="off"
        spellCheck={false}
        value={q}
        disabled={navigating}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
          setNavigating(false);
        }}
        onFocus={() => {
          if (q.trim().length >= 2) setOpen(true);
        }}
        onKeyDown={onKeyDown}
      />
      {showList ? (
        <ul id={listId} className="player-search-list" role="listbox">
          {loading && !hits.length ? (
            <li className="player-search-empty muted">Ищем…</li>
          ) : null}
          {empty && !loading ? (
            <li className="player-search-empty muted">Не найден</li>
          ) : null}
          {hits.map((h, i) => {
            const href = profileHref(h);
            return (
              <li key={h.steamId || h.nick} role="option" aria-selected={i === active}>
                <Link
                  href={href}
                  prefetch
                  className={
                    i === active
                      ? "player-search-item is-active"
                      : "player-search-item"
                  }
                  onMouseEnter={() => {
                    setActive(i);
                    router.prefetch(href);
                    warmHit(h);
                  }}
                  onPointerDown={(e) => {
                    // Navigate on pointerdown so doc-close / overlays can't swallow click.
                    if (e.button !== 0) return;
                    e.preventDefault();
                    e.stopPropagation();
                    go(h);
                  }}
                  onClick={(e) => {
                    // pointerdown already navigated; block double push.
                    e.preventDefault();
                  }}
                >
                  {h.avatarUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={h.avatarUrl} alt="" width={28} height={28} />
                  ) : (
                    <span className="player-search-fallback">
                      {h.nick.slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <span className="player-search-meta">
                    <strong>{h.nick}</strong>
                    <span className="muted">
                      {h.name ? `${h.name} · ` : ""}
                      {h.steamId}
                    </span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      ) : null}
      {navigating ? (
        <p className="player-search-nav-hint muted" aria-live="polite">
          Открываю профиль…
        </p>
      ) : null}
    </div>
  );
}
