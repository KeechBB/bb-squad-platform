"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { isMobileLayout } from "@/lib/mobileLayout";

/** Design canvas: the desktop 4-column home. Scaled to the live viewport. */
const DESIGN_W = 1920;
const DESIGN_H = 1004;
/** Approx. top chrome (nav + NY garland). Hub cover uses live host box first. */
const NAV_CHROME_PX = 84;

export function HomeFit({
  children,
  hub = false,
}: {
  children: ReactNode;
  /** Hub rebrand: no hero-brand centering math. */
  hub?: boolean;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const host = hostRef.current;
    const board = boardRef.current;
    if (!host || !board) return;

    const fit = () => {
      document.documentElement.classList.remove(
        "bb-compact",
        "bb-phone-flow",
        "bb-phone-pan",
        "bb-hub-phone"
      );
      if (isMobileLayout()) {
        board.style.removeProperty("--home-scale");
        board.style.removeProperty("transform");
        board.style.width = "";
        board.style.height = "";
        host.style.width = "";
        host.style.height = "";
        host.style.overflow = "";
        return;
      }

      if (hub) {
        host.style.width = "100%";
        host.style.height = "100%";
        host.style.overflow = "hidden";
      }

      // Prefer host box; fall back to viewport (monitor drag / DPI change can leave host stale for a frame).
      let w = host.clientWidth;
      let h = host.clientHeight;
      const vw = window.visualViewport?.width ?? window.innerWidth;
      const vh = window.visualViewport?.height ?? window.innerHeight;
      if (w < 8 || h < 8 || (hub && (w < vw * 0.85 || h < vh * 0.55))) {
        w = Math.max(w, Math.floor(vw));
        h = Math.max(h, Math.floor(vh - (hub ? NAV_CHROME_PX : 0)));
      }
      if (w < 8 || h < 8) return;

      const scale = hub
        ? Math.max(w / DESIGN_W, h / DESIGN_H) // cover — no letterbox on ultrawide / 4K
        : Math.min(w / DESIGN_W, h / DESIGN_H);
      if (!Number.isFinite(scale) || scale <= 0) return;

      board.style.setProperty("--home-scale", String(scale));
      board.style.setProperty("--home-hero-lift", "0px");
      board.style.setProperty("--home-hero-nudge-x", "0px");
      board.style.width = `${DESIGN_W}px`;
      board.style.height = `${DESIGN_H}px`;
      board.style.transform = `scale(${scale})`;
      board.style.transformOrigin = hub ? "center center" : "top left";

      if (hub) {
        // Cover crop (origin center): keep CW / event-day inside the visible viewport.
        const pad = 14;
        const cropX = Math.max(0, (DESIGN_W * scale - w) / 2) / scale;
        const cropY = Math.max(0, (DESIGN_H * scale - h) / 2) / scale;
        board.style.setProperty("--hub-safe-left", `${Math.ceil(cropX + pad)}px`);
        board.style.setProperty("--hub-safe-right", `${Math.ceil(cropX + pad)}px`);
        board.style.setProperty("--hub-safe-top", `${Math.ceil(cropY + pad)}px`);
        board.style.setProperty("--hub-safe-bottom", `${Math.ceil(cropY + pad)}px`);
        return;
      }
      host.style.width = "";
      host.style.height = `${Math.round(DESIGN_H * scale)}px`;
      const brand = board.querySelector<HTMLElement>(".home-hero-brand");
      const side = board.querySelector<HTMLElement>(".home-side");
      if (brand && side) {
        const brandRect = brand.getBoundingClientRect();
        const sideRect = side.getBoundingClientRect();
        const openRight = window.innerWidth;
        const targetX = sideRect.right + (openRight - sideRect.right) / 2;
        const targetY = window.innerHeight / 2;
        const brandCx = brandRect.left + brandRect.width / 2;
        const brandCy = brandRect.top + brandRect.height / 2;
        const nudgeX = (brandCx - targetX) / scale;
        const lift = (brandCy - targetY) / scale;
        board.style.setProperty("--home-hero-nudge-x", `${nudgeX}px`);
        board.style.setProperty("--home-hero-lift", `${lift}px`);
      }
    };

    fit();
    // После смены viewport / монитора layout пересчитывается асинхронно.
    const raf = window.requestAnimationFrame(() => {
      fit();
      window.requestAnimationFrame(fit);
    });
    const ro = new ResizeObserver(() => fit());
    ro.observe(host);
    if (document.documentElement) ro.observe(document.documentElement);

    window.addEventListener("resize", fit);
    window.addEventListener("orientationchange", fit);
    window.addEventListener("focus", fit);
    window.visualViewport?.addEventListener("resize", fit);
    window.visualViewport?.addEventListener("scroll", fit);
    document.addEventListener("visibilitychange", fit);

    // Windows HD↔4K: DPI change often skips a plain resize — watch resolution.
    const dprMq =
      typeof window.matchMedia === "function"
        ? window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`)
        : null;
    const onDpr = () => {
      fit();
      window.requestAnimationFrame(fit);
    };
    dprMq?.addEventListener?.("change", onDpr);

    // Short burst after mount / monitor move — catches late layout.
    const burst = window.setInterval(fit, 250);
    const burstStop = window.setTimeout(() => window.clearInterval(burst), 2000);

    return () => {
      window.cancelAnimationFrame(raf);
      window.clearInterval(burst);
      window.clearTimeout(burstStop);
      ro.disconnect();
      window.removeEventListener("resize", fit);
      window.removeEventListener("orientationchange", fit);
      window.removeEventListener("focus", fit);
      window.visualViewport?.removeEventListener("resize", fit);
      window.visualViewport?.removeEventListener("scroll", fit);
      document.removeEventListener("visibilitychange", fit);
      dprMq?.removeEventListener?.("change", onDpr);
      document.documentElement.classList.remove("bb-phone-pan");
      document.documentElement.classList.remove("bb-hub-phone");
      document.documentElement.classList.remove("bb-phone-flow");
    };
  }, [hub]);

  return (
    <div className="home-fit" ref={hostRef}>
      <div className={`home-layout${hub ? " is-hub" : ""}`} ref={boardRef}>
        {children}
      </div>
    </div>
  );
}
