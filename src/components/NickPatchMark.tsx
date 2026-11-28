"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import {
  normalizeProfilePatch,
  profilePatchLabel,
  profilePatchTip,
  profilePatchUrl,
  type ProfilePatchId,
} from "@/lib/profilePatches";

type Props = {
  patchId: string | null | undefined;
  className?: string;
};

type Tip = { title: string; subtitle: string; x: number; y: number };

function splitPatchName(id: ProfilePatchId): { title: string; subtitle: string } {
  const label = profilePatchLabel(id);
  const tip = profilePatchTip(id);
  const [head, ...rest] = label.split(" · ");
  const title = (head || label).trim();
  const fromLabel = rest.join(" · ").trim();
  // subtitle: source from label, else short tip without repeating title
  let subtitle = fromLabel;
  if (!subtitle && tip && tip !== label && tip !== title) {
    subtitle = tip.replace(title, "").replace(/^[\s·]+/, "").trim();
  }
  return { title, subtitle };
}

/** Нашивка у ника — тот же flat cutout, что в рейтинге паблика. */
export function NickPatchMark({ patchId, className }: Props) {
  const id = normalizeProfilePatch(patchId);
  const url = profilePatchUrl(id);
  const [tip, setTip] = useState<Tip | null>(null);
  const [active, setActive] = useState(false);

  if (!id || !url) return null;
  const { title, subtitle } = splitPatchName(id);
  const bdFaction = id.startsWith("bd-faction-");

  function show(el: HTMLElement) {
    const r = el.getBoundingClientRect();
    setTip({ title, subtitle, x: r.left + r.width / 2, y: r.top });
    setActive(true);
  }

  function hide() {
    setTip(null);
    setActive(false);
  }

  return (
    <>
      <button
        type="button"
        className={`nick-patch-mark nick-patch-flat${active ? " is-active" : ""}${
          bdFaction ? " nick-patch-bd-faction" : ""
        }${className ? ` ${className}` : ""}`}
        data-patch-id={id}
        data-flat="2"
        aria-label={subtitle ? `${title} · ${subtitle}` : title}
        onMouseEnter={(e) => show(e.currentTarget)}
        onMouseLeave={hide}
        onFocus={(e) => show(e.currentTarget)}
        onBlur={hide}
        onClick={(e) => e.stopPropagation()}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          className="nick-patch-mark-art"
          src={url}
          alt=""
          draggable={false}
          style={{
            filter: "none",
            animation: "none",
            opacity: 1,
            WebkitFilter: "none",
          }}
        />
      </button>
      {tip && typeof document !== "undefined"
        ? createPortal(
            <div
              className="profile-medal-tip nick-patch-tip"
              style={{ left: tip.x, top: tip.y }}
              role="tooltip"
            >
              <strong className="nick-patch-tip-title">{tip.title}</strong>
              {tip.subtitle ? (
                <span className="nick-patch-tip-sub">{tip.subtitle}</span>
              ) : null}
            </div>,
            document.body
          )
        : null}
    </>
  );
}

export type { ProfilePatchId };
