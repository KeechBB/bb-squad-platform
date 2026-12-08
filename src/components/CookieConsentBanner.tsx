"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

export const COOKIE_CONSENT_KEY = "bb-cookie-consent";

export type CookieConsentValue = "all" | "essential";

export function readCookieConsent(): CookieConsentValue | null {
  if (typeof window === "undefined") return null;
  try {
    const v = localStorage.getItem(COOKIE_CONSENT_KEY);
    if (v === "all" || v === "essential") return v;
  } catch {
    /* ignore */
  }
  return null;
}

export function CookieConsentBanner() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    setVisible(readCookieConsent() == null);
  }, []);

  function save(v: CookieConsentValue) {
    try {
      localStorage.setItem(COOKIE_CONSENT_KEY, v);
    } catch {
      /* ignore */
    }
    setVisible(false);
    window.dispatchEvent(
      new CustomEvent("bb-cookie-consent", { detail: { value: v } })
    );
  }

  if (!visible) return null;

  return (
    <div className="cookie-banner" role="dialog" aria-label="Cookie и аналитика">
      <div className="cookie-banner-inner">
        <p className="cookie-banner-text">
          Мы используем необходимые cookie для входа и сессии. Яндекс&nbsp;Метрику
          для статистики — только с вашего согласия. Подробнее:{" "}
          <Link href="/privacy">политика ПДн</Link>.
        </p>
        <div className="cookie-banner-actions">
          <button
            type="button"
            className="btn"
            onClick={() => save("essential")}
          >
            Только необходимые
          </button>
          <button
            type="button"
            className="btn primary"
            onClick={() => save("all")}
          >
            Принять всё
          </button>
        </div>
      </div>
    </div>
  );
}
