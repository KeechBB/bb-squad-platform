"use client";

import { useState } from "react";
import { FactionNightBetsBoard } from "@/components/FactionBoards";
import { FactionLeagueBetsBoard } from "@/components/FactionLeagueBetsBoard";

export function FactionBetsHub({
  slug,
  loadKey,
}: {
  slug: string;
  loadKey: number;
}) {
  const [tab, setTab] = useState<"night" | "matches">("night");
  return (
    <div className="faction-bets-hub">
      <div className="admin-tabs clan-tabs xfer-subtabs" role="tablist">
        <button
          type="button"
          className={`admin-tab${tab === "night" ? " active" : ""}`}
          onClick={() => setTab("night")}
        >
          Ставки на ночь
        </button>
        <button
          type="button"
          className={`admin-tab${tab === "matches" ? " active" : ""}`}
          onClick={() => setTab("matches")}
        >
          Ставки на матчи
        </button>
      </div>
      {tab === "night" ? (
        <FactionNightBetsBoard slug={slug} loadKey={loadKey} />
      ) : (
        <FactionLeagueBetsBoard slug={slug} />
      )}
    </div>
  );
}
