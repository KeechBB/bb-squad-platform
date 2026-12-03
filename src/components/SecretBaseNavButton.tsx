"use client";

import Link from "next/link";
import { useSession } from "next-auth/react";
import { useEffect, useState } from "react";

/** Кнопка «БАЗА» в шапке — только Keech (ответ /api/base !== 404). */
export function SecretBaseNavButton() {
  const { data: session, status } = useSession();
  const [ok, setOk] = useState(false);

  useEffect(() => {
    if (status !== "authenticated" || !session?.user?.profileComplete) {
      setOk(false);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/base", { cache: "no-store" });
        if (!cancelled) setOk(res.ok);
      } catch {
        if (!cancelled) setOk(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session?.user?.profileComplete, status]);

  if (!ok) return null;

  return (
    <Link
      href="/base"
      className="cw-book-nav-btn fb-nav-btn"
      title="База"
      aria-label="База"
    >
      <span className="cw-book-nav-label">База</span>
    </Link>
  );
}
