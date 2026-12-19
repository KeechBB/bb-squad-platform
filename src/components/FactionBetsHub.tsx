"use client";

import { useState } from "react";
import { FactionNightBetsBoard } from "@/components/FactionBoards";
import { FactionLeagueBetsBoard } from "@/components/FactionLeagueBetsBoard";

export function FactionBetsHub({
  slug,
  loadKey,
  showLeagueBets = false,
}: {
  slug: string;
  loadKey: number;
  showLeagueBets?: boolean;
}) {
  const [tab, setTab] = useState<"night" | "matches">("night");
  const matchTab = showLeagueBets && tab === "matches";
  return (
    <div className="faction-bets-hub">
      <div className="admin-tabs clan-tabs xfer-subtabs" role="tablist">
        <button
          type="button"
          className={`admin-tab${tab === "night" || !showLeagueBets ? " active" : ""}`}
          onClick={() => setTab("night")}
        >
          Ставки на ночь
        </button>
        {showLeagueBets ? (
          <button
            type="button"
            className={`admin-tab${tab === "matches" ? " active" : ""}`}
            onClick={() => setTab("matches")}
          >
            Ставки на матчи
          </button>
        ) : null}
      </div>
      {matchTab ? (
        <FactionLeagueBetsBoard slug={slug} />
      ) : (
        <FactionNightBetsBoard slug={slug} loadKey={loadKey} />
      )}
    </div>
  );
}
