"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type WheelEvent,
} from "react";
import { isMobileLayout } from "@/lib/mobileLayout";
import { HomeBattlePassNyAnnounce } from "@/components/HomeBattlePassNyAnnounce";
import {
  DEFAULT_HUB_WIDGETS,
  type HubTileBox,
  type HubTileLayout,
} from "@/lib/homeHubLayoutShared";

type Props = {
  canEdit: boolean;
  initialLayout: HubTileLayout;
};

type DragState = {
  mode: "move" | "scale";
  startX: number;
  startY: number;
  orig: HubTileBox;
  moved: boolean;
};

function boxStyle(box: HubTileBox): CSSProperties {
  return {
    left: `${box.left}%`,
    top: `${box.top}%`,
    width: `${box.width}%`,
    height: `${box.height}%`,
  };
}

/** NY BP-анонс на хабе: видно всем, Keech двигает в edit-режиме. */
export function HomeHubBpAnnounce({ canEdit, initialLayout }: Props) {
  const [layout, setLayout] = useState<HubTileLayout>(() => ({
    ...initialLayout,
    widgets: {
      ...DEFAULT_HUB_WIDGETS,
      ...(initialLayout.widgets || {}),
    },
  }));
  const [drag, setDrag] = useState<DragState | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">(
    "idle"
  );
  const hostRef = useRef<HTMLElement | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const layoutRef = useRef(layout);
  const suppressClick = useRef(false);
  layoutRef.current = layout;

  const editing = canEdit && !layout.locked;
  const box =
    layout.widgets?.["bp-ny"] ||
    initialLayout.widgets?.["bp-ny"] ||
    DEFAULT_HUB_WIDGETS["bp-ny"];

  const persist = useCallback(async (next: HubTileLayout) => {
    setSaveState("saving");
    try {
      const res = await fetch("/api/home-hub-layout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ widgets: next.widgets }),
      });
      if (!res.ok) throw new Error(`save ${res.status}`);
      const saved = (await res.json()) as HubTileLayout;
      setLayout(saved);
      setSaveState("saved");
    } catch {
      setSaveState("error");
    }
  }, []);

  const scheduleSave = useCallback(
    (next: HubTileLayout) => {
      if (!editing || isMobileLayout()) return;
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => {
        void persist(next);
      }, 350);
    },
    [editing, persist]
  );

  useEffect(() => {
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, []);

  useEffect(() => {
    if (!drag) return;

    const onMove = (e: PointerEvent) => {
      const host = hostRef.current;
      if (!host) return;
      const rect = host.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) return;
      const dxPct = ((e.clientX - drag.startX) / rect.width) * 100;
      const dyPct = ((e.clientY - drag.startY) / rect.height) * 100;
      const moved =
        Math.abs(e.clientX - drag.startX) + Math.abs(e.clientY - drag.startY) > 4;

      setLayout((prev) => {
        const orig = drag.orig;
        let nextBox: HubTileBox;
        if (drag.mode === "scale") {
          const width = Math.min(40, Math.max(10, orig.width + dxPct));
          const aspect = orig.height / Math.max(orig.width, 0.01);
          const height = Math.min(20, Math.max(5, width * aspect));
          nextBox = { left: orig.left, top: orig.top, width, height };
        } else {
          nextBox = {
            left: Math.min(100 - orig.width, Math.max(0, orig.left + dxPct)),
            top: Math.min(100 - orig.height, Math.max(0, orig.top + dyPct)),
            width: orig.width,
            height: orig.height,
          };
        }
        return {
          ...prev,
          widgets: { ...(prev.widgets || {}), "bp-ny": nextBox },
        };
      });

      if (moved && !drag.moved) {
        setDrag((d) => (d ? { ...d, moved: true } : d));
      }
    };

    const onUp = () => {
      if (drag.moved) suppressClick.current = true;
      setDrag(() => {
        scheduleSave(layoutRef.current);
        return null;
      });
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [drag, scheduleSave]);

  const onWheelScale = useCallback(
    (e: WheelEvent) => {
      if (!editing || isMobileLayout()) return;
      e.preventDefault();
      e.stopPropagation();
      setLayout((prev) => {
        const cur = prev.widgets?.["bp-ny"] || box;
        const factor = e.deltaY > 0 ? 0.96 : 1.04;
        const width = Math.min(40, Math.max(10, cur.width * factor));
        const aspect = cur.height / Math.max(cur.width, 0.01);
        const height = Math.min(20, Math.max(5, width * aspect));
        const next = {
          ...prev,
          widgets: {
            ...(prev.widgets || {}),
            "bp-ny": { ...cur, width, height },
          },
        };
        scheduleSave(next);
        return next;
      });
    },
    [box, editing, scheduleSave]
  );

  const hint = useMemo(() => {
    if (!editing) return null;
    if (saveState === "saving") return "BP-анонс: сохраняю…";
    if (saveState === "error") return "BP-анонс: ошибка сохранения";
    if (saveState === "saved") return "BP-анонс: сохранено · тяни · колесо = размер";
    return "BP-анонс: тяни · Alt+тяни / колесо = размер";
  }, [editing, saveState]);

  return (
    <>
      {hint ? <div className="home-hub-bp-edit-hint">{hint}</div> : null}
      <aside
        className="home-hub-bp-layer"
        aria-label="Анонс Battle Pass"
        ref={hostRef}
      >
        <div
          className={`home-hub-bp-item${editing ? " is-editable" : ""}${
            drag ? " is-dragging" : ""
          }`}
          style={boxStyle(box)}
          onPointerDown={(e) => {
            if (!editing || isMobileLayout() || e.button !== 0) return;
            e.preventDefault();
            setDrag({
              mode: e.altKey ? "scale" : "move",
              startX: e.clientX,
              startY: e.clientY,
              orig: { ...box },
              moved: false,
            });
          }}
          onWheel={onWheelScale}
          onClickCapture={(e) => {
            if (!suppressClick.current) return;
            e.preventDefault();
            e.stopPropagation();
            suppressClick.current = false;
          }}
        >
          <HomeBattlePassNyAnnounce fill />
        </div>
      </aside>
    </>
  );
}
