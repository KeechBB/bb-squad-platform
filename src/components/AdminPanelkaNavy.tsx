"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  PlayerModModal,
  type RosterPerson,
} from "@/components/AdminPanelka";
import type {
  PanelkaGameVersions,
  PanelkaServer,
  PanelkaUpdateProgress,
} from "@/lib/panelkaRcon";
import unitFactions from "@/lib/panelkaUnitFactions.json";
import "@/app/admin/panelka/panelka.css";
import "@/app/admin/panelka/panelka-navy.css";

const KEYS = ["TR1", "TR2", "TR3", "TR4", "PB1", "PB2"] as const;
const MODES = ["SQ", "JENSEN", "FCL", "CSL", "LC", "SEC", "HOTDROP", "LOADER"] as const;
const MOD_WORKSHOP: Record<string, string> = {
  FCL: "3569460354",
  CSL: "3294562930",
  LC: "3827744602",
  SEC: "3661196801",
  HOTDROP: "3686670558",
  LOADER: "3516838562",
};
const REQUIRED_MODS = [
  { id: "3569460354", name: "Fruit Cup League · FCL" },
  { id: "3294562930", name: "CSL" },
  { id: "3827744602", name: "Lizard Cup · LC" },
  { id: "3661196801", name: "Squad Esports · SEC" },
  { id: "3516838562", name: "ModLoader" },
  { id: "3809872236", name: "BBHitZoneLog" },
] as const;
const FACTIONS = [
  { id: "WPMC", label: "ЧВК СТАРОЕ" },
  { id: "TLF", label: "Турция" },
  { id: "USMC", label: "Морская Пехота" },
  { id: "GFI", label: "Иран" },
  { id: "USA", label: "Америка" },
  { id: "RGF", label: "Россия" },
  { id: "CRF", label: "Новая канада" },
  { id: "VDV", label: "ВДВ" },
  { id: "CAF", label: "Канада" },
  { id: "MEI", label: "Талибы" },
  { id: "BAF", label: "Англия" },
  { id: "IMF", label: "Сербы" },
  { id: "ADF", label: "Австралия" },
  { id: "PLA", label: "Китай" },
  { id: "AFU", label: "Украина" },
] as const;
const DECKS = [
  { id: "AirAssault", label: "десант" },
  { id: "Armored", label: "броня" },
  { id: "LightInfantry", label: "лёгкая пехота" },
  { id: "Mechanized", label: "мех" },
  { id: "Motorized", label: "мото" },
  { id: "Support", label: "поддержка" },
] as const;
const LAYER_MODES = ["TrackAttack", "Destruction", "Insurgency", "Invasion", "Skirmish", "RAAS", "AAS", "Seed", "TC", "LC", "8x8", "16x16", "24x24", "Tank"];
const MODE_TITLE: Record<string, string> = {
  AAS: "AAS · Advance and Secure",
  RAAS: "RAAS · Random Advance and Secure",
  Invasion: "Invasion",
  Skirmish: "Skirmish",
  Insurgency: "Insurgency",
  Destruction: "Destruction",
  TrackAttack: "Track Attack",
  Seed: "Seed",
  TC: "Territory Control",
};
const MAP_TITLE: Record<string, string> = {
  AlBasrah: "Al Basrah",
  Anvil: "Anvil",
  BlackCoast: "Black Coast",
  Chora: "Chora",
  Fallujah: "Fallujah",
  FoolsRoad: "Fool's Road",
  GooseBay: "Goose Bay",
  Gorodok: "Gorodok",
  Harju: "Harju",
  JensensRange: "Jensen's Range",
  Kamdesh: "Kamdesh",
  Kohat: "Kohat Toi",
  Kokan: "Kokan",
  Lashkar: "Lashkar Valley",
  Logar: "Logar Valley",
  Manicouagan: "Manicouagan",
  Mestia: "Mestia",
  Mutaha: "Mutaha",
  Narva: "Narva",
  OskilRiver: "Oskil River",
  PacificProvingGrounds: "Pacific Proving Grounds",
  Sanxian_Islands: "Sanxian Islands",
  Skorpo: "Skorpo",
  Sumari: "Sumari Bala",
  Tallil: "Tallil Outskirts",
  Yehorivka: "Yehorivka",
};
const PACK_LABEL: Record<string, string> = {
  SQ: "Ваниль SQ",
  JENSEN: "Jensen",
  FCL: "FCL",
  CSL: "CSL",
  LC: "LC",
  SEC: "SEC",
  HOTDROP: "HotDrop",
  LOADER: "LOADER",
};

type ModeName = (typeof MODES)[number];
type Tab = "players" | "server" | "departures" | "audit" | "registry";

type RosterSquad = {
  id: string;
  name: string;
  size: number;
  locked: boolean;
  players: RosterPerson[];
};
type RosterTeam = {
  id: string;
  name: string;
  tickets: number;
  count: number;
  squads: RosterSquad[];
  loose: RosterPerson[];
};
type ChatLine = { clock: string; date?: string; channel: string; name: string; steamId?: string; text: string };
type LeaveRow = { at: string; steamId: string; nick: string };

function leaveAgoLabel(at: string, nowMs: number): string {
  const stamp = at.includes("T") ? at : `${at.replace(" ", "T")}+03:00`;
  const ts = Date.parse(stamp);
  if (!Number.isFinite(ts)) return at;
  const mins = Math.max(0, Math.floor((nowMs - ts) / 60000));
  if (mins < 1) return "только что";
  const n10 = mins % 10;
  const n100 = mins % 100;
  const word =
    n10 === 1 && n100 !== 11
      ? "минуту"
      : n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)
        ? "минуты"
        : "минут";
  return `${mins} ${word} назад`;
}
type ServerMod = {
  id: string;
  title: string;
  needsUpdate: boolean;
  versionKnown?: boolean;
  inLoadOrder: boolean;
  localUpdated?: number;
  steamUpdated?: number;
};
type StaffRow = {
  id: string;
  kind: string;
  date: string;
  clock: string;
  key: string;
  steamId: string;
  name: string;
  reason: string;
  byNick: string;
};
type SearchHit = { steamId: string; nick: string; lastSeenAt: string | null };

const ROLE_ICON: Record<string, string> = {
  rifleman: "rifleman",
  recruit: "recruit",
  medic: "medic",
  grenadier: "grenadier",
  lat: "lat",
  hat: "hat",
  marksman: "marksman",
  sniper: "sniper",
  machinegunner: "machinegunner",
  autorifleman: "machinegunner",
  engineer: "engineer",
  sapper: "sapper",
  crewman: "crewman",
  pilot: "pilot",
  squadleader: "sl",
  leader: "sl",
  raider: "raider",
  engineer: "engineer",
};

const ROLE_BY_LABEL: Record<string, string> = {
  сл: "sl",
  стрелок: "rifleman",
  мед: "medic",
  рекрут: "recruit",
  грена: "grenadier",
  лат: "lat",
  хат: "hat",
  маркс: "marksman",
  пул: "machinegunner",
  сапёр: "sapper",
  сапер: "sapper",
  рейд: "raider",
  экипаж: "crewman",
  пилот: "pilot",
  инж: "engineer",
  снайп: "sniper",
  скаут: "scout",
  "эк.сл": "lead-crewman",
  "пил.сл": "lead-pilot",
};

function roleSrc(role: string, leader: boolean) {
  const label = role.trim().toLowerCase();
  if (ROLE_BY_LABEL[label]) return `/admin-panelka/role-icons/${ROLE_BY_LABEL[label]}.png`;
  if (leader || label === "сл") return "/admin-panelka/role-icons/sl.png";
  const key = label.replace(/[^a-z]/g, "");
  const hit = Object.keys(ROLE_ICON).find((k) => key.includes(k));
  return `/admin-panelka/role-icons/${hit ? ROLE_ICON[hit] : "recruit"}.png`;
}

function mapKey(raw: string) {
  return raw.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function guessMapFile(raw: string) {
  const names = [
    "AlBasrah", "Anvil", "BlackCoast", "Chora", "Fallujah", "FoolsRoad", "GooseBay", "Gorodok",
    "Harju", "JensensRange", "Kamdesh", "Kohat", "Kokan", "Lashkar", "Logar", "Manicouagan",
    "Mestia", "Mutaha", "Narva", "OskilRiver", "PacificProvingGrounds", "Sanxian_Islands",
    "Skorpo", "Sumari", "Tallil", "Yehorivka",
  ];
  const compact = mapKey(raw);
  const hit = names.find((n) => compact.includes(mapKey(n)));
  return hit || "Yehorivka";
}

function formatModTime(ts?: number) {
  if (!ts) return "—";
  return new Date(ts * 1000).toLocaleString("ru-RU", {
    timeZone: "Europe/Moscow",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function splitLayer(id: string) {
  const fcl = /^FCL_(Tank|\d+x\d+)_(.+?)(?:_v(\d+))?$/i.exec(id);
  if (fcl) {
    return { map: fcl[2], mode: fcl[1], variant: fcl[3] ? `v${fcl[3]}` : id };
  }
  const lc = /^LC_(.+)$/i.exec(id);
  if (lc) return { map: lc[1], mode: "LC", variant: id };
  const parts = id.split("_").filter(Boolean);
  const modeIdx = parts.findIndex((part) => LAYER_MODES.some((mode) => part.toLowerCase() === mode.toLowerCase()));
  if (modeIdx < 0) return { map: parts[0] || id, mode: "Layer", variant: id };
  return {
    map: parts.slice(0, modeIdx).join("_") || parts[0] || id,
    mode: parts[modeIdx],
    variant: parts.slice(modeIdx + 1).join("_") || parts[modeIdx],
  };
}

function mapTitle(layerOrMap: string) {
  const file = guessMapFile(layerOrMap);
  return MAP_TITLE[file] || file.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ");
}

function miniAsset(layerOrMap: string) {
  return mapArt(layerOrMap).mini.split("/").pop()?.replace(/\.webp$/, "") || "";
}

type ObjectiveLayer = {
  mode: string;
  texture: string;
  points: [string, number, number, number][];
  zones?: (string | number)[][];
  version?: string;
  count?: number;
};

function objectiveSummary(data: ObjectiveLayer, sdk: string) {
  const count = data.points.filter((p) => !/^main$/i.test(p[0])).length;
  const tip = count
    ? `${data.mode === "RAAS" || data.mode === "Invasion" ? "Возможных точек" : data.mode === "TerritoryControl" ? "Секторов" : data.mode === "Destruction" || data.mode === "Insurgency" ? "Возможных целей" : "Точек"}: ${count}`
    : "На схеме только базы";
  return `${tip} · SDK ${data.version || sdk}`;
}

function objectiveKind(data: ObjectiveLayer, point: [string, number, number, number]) {
  if (/^main$/i.test(point[0])) return "base";
  if (data.mode === "TerritoryControl") return "sector";
  if (data.mode === "RAAS") return "branch";
  if (data.mode === "Invasion") return "phase";
  if (data.mode === "Destruction" || data.mode === "Insurgency") return "cache";
  return "flag";
}

function mapArt(layerOrMap: string) {
  const file = guessMapFile(layerOrMap);
  const mini =
    file === "Kokan"
      ? "kokan_aas_v1"
      : file === "Sanxian_Islands"
        ? "sanxian_islands"
        : file.toLowerCase();
  return {
    photo: `/admin-panelka/maps/${file}.webp`,
    mini: `/admin-panelka/minimaps/${mini}.webp`,
  };
}

const UNIT_FACTION = unitFactions as Record<string, string>;
const FACTION_FILE: Record<string, string> = {
  ADF: "ADF_TeamImage.webp",
  BAF: "BAF_TeamImage.webp",
  CAF: "CAF_TeamImage.webp",
  MEI: "MEI_TeamImage.webp",
  PLA: "PLA_TeamImage.webp",
  PLAAGF: "PLAAGF_TeamImage.webp",
  PLANMC: "PLANMC_TeamImage.webp",
  RGF: "RGF_TeamImage.webp",
  TLF: "TLF_TeamImage.webp",
  USA: "USA_TeamImage.webp",
  USMC: "USMC_TeamImage.webp",
  VDV: "VDV_TeamImage.webp",
  GFI: "GFI_TeamImage.webp",
  WPMC: "WPMC_TeamImage.webp",
  IMF: "IMF_TeamImage.webp",
  CRF: "CRF_TeamImage.webp",
  AFU: "AFU_TeamImage.webp",
};

const FACTION_LABEL: Record<string, string> = {
  WPMC: "ЧВК СТАРОЕ",
  TLF: "Турция",
  USMC: "Морская Пехота",
  GFI: "Иран",
  USA: "Америка",
  RGF: "Россия",
  CRF: "Новая канада",
  VDV: "ВДВ",
  CAF: "Канада",
  MEI: "Талибы",
  BAF: "Англия",
  IMF: "Сербы",
  ADF: "Австралия",
  PLA: "Китай",
  PLANMC: "морская пехота китая",
  PLAAGF: "десант Китая",
  AFU: "Украина",
};

function factionCode(teamName: string) {
  const exact = UNIT_FACTION[teamName];
  if (exact) return exact;
  const id = teamName.toUpperCase().replace(/[^A-Z]/g, "");
  const known = Object.keys(FACTION_FILE).sort((a, b) => b.length - a.length);
  return known.find((k) => id.includes(k)) || "";
}

function factionArt(teamName: string) {
  const code = factionCode(teamName);
  const file = code ? FACTION_FILE[code] : "";
  return file ? `/admin-panelka/factions/${file}` : "";
}

function FactionPick({ value, onChange }: { value: string; onChange: (next: string) => void }) {
  const [open, setOpen] = useState(false);
  const [box, setBox] = useState<{ top?: number; bottom?: number; left: number; width: number; maxHeight: number }>({
    top: 8,
    left: 8,
    width: 240,
    maxHeight: 320,
  });
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const place = useCallback(() => {
    const rect = btnRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.max(rect.width, 240);
    const spaceBelow = window.innerHeight - rect.bottom - 8;
    const spaceAbove = rect.top - 8;
    const menuNeed = 368;
    const openUp = spaceBelow < menuNeed && spaceAbove >= spaceBelow;
    const maxHeight = Math.max(180, Math.min(menuNeed, openUp ? spaceAbove : spaceBelow));
    const left = Math.min(Math.max(8, rect.left), Math.max(8, window.innerWidth - width - 8));
    setBox(openUp
      ? { bottom: window.innerHeight - rect.top + 4, left, width, maxHeight }
      : { top: rect.bottom + 4, left, width, maxHeight });
  }, []);

  useEffect(() => {
    if (!open) return;
    place();
    const onDoc = (event: MouseEvent) => {
      const target = event.target as Node;
      if (btnRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    const onScroll = (event: Event) => {
      if (menuRef.current?.contains(event.target as Node)) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, place]);

  const current = value ? FACTIONS.find((faction) => faction.id === value)?.label || value : "Стандартный состав";
  const pick = (next: string) => {
    onChange(next);
    setOpen(false);
  };

  return (
    <div className="ops-faction-pick">
      <button
        ref={btnRef}
        type="button"
        className="ops-faction-btn"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => {
          if (!open) place();
          setOpen((prev) => !prev);
        }}
      >
        {current}
      </button>
      {open ? (
        <div
          ref={menuRef}
          className="ops-faction-menu"
          role="listbox"
          style={{ top: box.top, bottom: box.bottom, left: box.left, width: box.width, maxHeight: box.maxHeight }}
        >
          <button
            type="button"
            role="option"
            aria-selected={!value}
            className={!value ? "is-span is-on" : "is-span"}
            onClick={() => pick("")}
          >
            Стандартный состав
          </button>
          {FACTIONS.map((faction) => (
            <button
              key={faction.id}
              type="button"
              role="option"
              aria-selected={value === faction.id}
              className={value === faction.id ? "is-on" : ""}
              onClick={() => pick(faction.id)}
            >
              <span>{faction.label}</span>
              <small>{faction.id}</small>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function channelClass(channel: string) {
  const c = channel.toLowerCase();
  if (c.includes("admin")) return "ch-admin";
  if (c.includes("squad") || c.includes("отряд")) return "ch-squad";
  if (c.includes("team") || c.includes("команд")) return "ch-team";
  return "ch-all";
}

function stubPlayer(steamId: string, name: string): RosterPerson {
  return { id: 0, name: name || steamId, steamId, leader: false, role: "" };
}

function playerClass(p: RosterPerson) {
  const rights = p.rights || "";
  const bits = ["pn-player"];
  if (p.vip) bits.push("is-vip");
  if (rights === "admin") bits.push("is-admin");
  else if (rights === "moderator") bits.push("is-mod");
  else if (rights === "camera") bits.push("is-camera");
  if (p.health === "nok") bits.push("is-nok");
  if (p.health === "dead") bits.push("is-dead");
  return bits.join(" ");
}

function ObjectiveOverlay({
  data,
  compact,
}: {
  data: ObjectiveLayer;
  compact: boolean;
}) {
  const r = compact ? 14 : 12;
  const flags = data.points.filter((p) => !/^main$/i.test(p[0]));
  const chain =
    ["AAS", "Seed", "Skirmish"].includes(data.mode) &&
    flags.length > 1 &&
    flags.every((p) => p[1] > 0) &&
    new Set(flags.map((p) => p[1])).size === flags.length &&
    [...flags].sort((a, b) => a[1] - b[1]).every((p, i, rows) => i === 0 || p[1] === rows[i - 1][1] + 1);
  const ordered = chain ? [...flags].sort((a, b) => a[1] - b[1]) : [];
  return (
    <svg className={`ops-objective-overlay${compact ? " is-compact" : ""}`} viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
      {!compact
        ? (data.zones || []).map((zone, idx) => {
            const [pointIndex, shape, ...values] = zone;
            const kind = objectiveKind(data, data.points[Number(pointIndex)] || ["", 0, 0, 0]);
            if (shape === "e") {
              const [cx, cy, rx, ry] = values.map(Number);
              return <ellipse key={`z-${idx}`} className={`ops-obj-zone ops-obj-${kind}`} cx={cx} cy={cy} rx={rx} ry={ry} />;
            }
            if (shape === "p") {
              const pts = values.filter((_, j) => j % 2 === 0).map((x, j) => `${x},${values[j * 2 + 1]}`).join(" ");
              return <polygon key={`z-${idx}`} className={`ops-obj-zone ops-obj-${kind}`} points={pts} />;
            }
            return null;
          })
        : null}
      {chain ? <polyline className="ops-objective-chain" points={ordered.map((p) => `${p[2]},${p[3]}`).join(" ")} fill="none" /> : null}
      {data.points.map((point, idx) => {
        const [name, order, x, y] = point;
        const kind = objectiveKind(data, point);
        const label = kind === "base" ? String(order + 1) : order > 0 ? String(order) : "";
        return (
          <g key={`${name}-${idx}`} className={`ops-obj-marker ops-obj-${kind}`} transform={`translate(${x} ${y})`}>
            <title>{kind === "base" ? `База ${order + 1}` : name}</title>
            {kind === "base" ? <rect x={-r} y={-r} width={r * 2} height={r * 2} rx={3} /> : null}
            {kind === "sector" || kind === "phase" || kind === "cache" ? (
              <polygon
                points={Array.from({ length: kind === "sector" ? 6 : 4 }, (_, j) => {
                  const a = (2 * Math.PI * j) / (kind === "sector" ? 6 : 4) - Math.PI / 2;
                  const scale = kind === "cache" ? 0.48 : 1;
                  return `${(Math.cos(a) * r * scale).toFixed(1)},${(Math.sin(a) * r * scale).toFixed(1)}`;
                }).join(" ")}
              />
            ) : null}
            {kind !== "base" && kind !== "sector" && kind !== "phase" && kind !== "cache" ? <circle r={r} /> : null}
            {!compact && label && kind !== "sector" ? (
              <text x={0} y={5} textAnchor="middle">{label}</text>
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}

export function AdminPanelkaNavy({
  backHref = "/admin",
  backLabel = "К админке",
  allowedKeys = null,
}: {
  backHref?: string;
  backLabel?: string;
  allowedKeys?: string[] | null;
}) {
  const visibleKeys = useMemo(
    () => (allowedKeys?.length ? KEYS.filter((k) => allowedKeys.includes(k)) : [...KEYS]),
    [allowedKeys]
  );
  const trainingOnly = Boolean(allowedKeys?.length);
  const [tab, setTab] = useState<Tab>("players");
  const [selected, setSelected] = useState<string>(visibleKeys[0] || "PB1");
  const [servers, setServers] = useState<PanelkaServer[]>([]);
  const [teams, setTeams] = useState<RosterTeam[]>([]);
  const [chat, setChat] = useState<ChatLine[]>([]);
  const [leaves, setLeaves] = useState<LeaveRow[]>([]);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [audit, setAudit] = useState<StaffRow[]>([]);
  const [mods, setMods] = useState<ServerMod[]>([]);
  const [layers, setLayers] = useState<Record<string, string[]> | null>(null);
  const [layersError, setLayersError] = useState("");
  const [mode, setMode] = useState<ModeName>("SQ");
  const [pickedLayer, setPickedLayer] = useState("");
  const [faction1, setFaction1] = useState("");
  const [faction2, setFaction2] = useState("");
  const [deck1, setDeck1] = useState("");
  const [deck2, setDeck2] = useState("");
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState("");
  const [modDraft, setModDraft] = useState("");
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [player, setPlayer] = useState<RosterPerson | null>(null);
  const [versions, setVersions] = useState<PanelkaGameVersions | null>(null);
  const [restartKeys, setRestartKeys] = useState<Record<string, boolean>>({});
  const [updateKeys, setUpdateKeys] = useState<Record<string, boolean>>({});
  const [updatingKeys, setUpdatingKeys] = useState<string[]>([]);
  const [updateProgress, setUpdateProgress] = useState<Record<string, PanelkaUpdateProgress>>({});
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [hitBusy, setHitBusy] = useState(false);
  const [dataAt, setDataAt] = useState("");
  const [nextByKey, setNextByKey] = useState<Record<string, string>>({});
  const [objectives, setObjectives] = useState<{ version: string; layers: Record<string, ObjectiveLayer> } | null>(null);
  const [objectiveOpen, setObjectiveOpen] = useState(false);
  const [presetName, setPresetName] = useState("");
  const [presetPick, setPresetPick] = useState("");
  const [presets, setPresets] = useState<{ name: string; layer: string }[]>([]);
  const objectiveDialog = useRef<HTMLDialogElement | null>(null);
  const searchTimer = useRef(0);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;

  const current = servers.find((s) => s.key === selected) || null;
  const installed = useMemo(() => new Set(mods.map((m) => m.id)), [mods]);
  const visibleModes = MODES.filter((m) => {
    if (m === "SQ" || m === "JENSEN") return true;
    const id = MOD_WORKSHOP[m];
    return Boolean(id && installed.has(id));
  });

  const loadStatus = useCallback(async () => {
    const res = await fetch("/api/admin/panelka?op=status", { cache: "no-store" });
    const data = (await res.json()) as { ok?: boolean; servers?: PanelkaServer[] };
    if (data.ok && data.servers) {
      setServers(data.servers.filter((s) => visibleKeys.includes(s.key as (typeof KEYS)[number])));
    }
  }, [visibleKeys]);

  const loadRoster = useCallback(async (key: string, quiet = false) => {
    const q = quiet ? "&quiet=1" : "";
    const res = await fetch(`/api/admin/panelka?op=roster&key=${encodeURIComponent(key)}${q}`, { cache: "no-store" });
    const data = (await res.json()) as { ok?: boolean; teams?: RosterTeam[] };
    if (selectedRef.current !== key) return;
    if (data.ok && data.teams) {
      setTeams(data.teams);
      setDataAt(new Date().toLocaleString("ru-RU", { timeZone: "Europe/Moscow" }));
    }
  }, []);

  const loadChat = useCallback(async (key: string) => {
    const res = await fetch(`/api/admin/panelka?op=chat&key=${encodeURIComponent(key)}`, { cache: "no-store" });
    const data = (await res.json()) as { ok?: boolean; messages?: ChatLine[] };
    if (selectedRef.current !== key) return;
    setChat(data.ok && data.messages ? data.messages : []);
  }, []);

  const loadLeaves = useCallback(async (key: string) => {
    const res = await fetch(`/api/admin/panelka?op=leaves&key=${encodeURIComponent(key)}`, { cache: "no-store" });
    const data = (await res.json()) as { ok?: boolean; leaves?: LeaveRow[] };
    if (selectedRef.current !== key) return;
    setLeaves(data.ok && data.leaves ? data.leaves : []);
  }, []);

  const loadMods = useCallback(async (key: string) => {
    const res = await fetch(`/api/admin/panelka?op=mods&key=${encodeURIComponent(key)}`, { cache: "no-store" });
    const data = (await res.json()) as { ok?: boolean; mods?: ServerMod[] };
    if (selectedRef.current !== key) return;
    setMods(data.ok && data.mods ? data.mods : []);
  }, []);

  const loadLayers = useCallback(async (key: string) => {
    const res = await fetch(`/api/admin/panelka?op=layers&key=${encodeURIComponent(key)}`, { cache: "no-store" });
    const data = (await res.json()) as { ok?: boolean; modes?: Record<string, string[]>; error?: string };
    if (selectedRef.current !== key) return;
    if (data.ok && data.modes) {
      setLayers(data.modes);
      setLayersError("");
    } else {
      setLayers(null);
      setLayersError(data.error || "список карт не пришёл");
    }
  }, []);

  const loadAudit = useCallback(async () => {
    const res = await fetch("/api/admin/panelka?op=staff-log&limit=200", { cache: "no-store" });
    const data = (await res.json()) as { ok?: boolean; entries?: StaffRow[] };
    const rows = data.entries || [];
    setAudit(rows.filter((r) => !r.key || visibleKeys.includes(r.key as (typeof KEYS)[number])));
  }, [visibleKeys]);

  const loadVersions = useCallback(async () => {
    const res = await fetch("/api/admin/panelka?op=versions", { cache: "no-store" });
    const data = (await res.json()) as PanelkaGameVersions;
    setVersions(data);
  }, []);

  useEffect(() => {
    void loadStatus();
    void loadVersions();
    const t = window.setInterval(() => void loadStatus(), 20000);
    return () => window.clearInterval(t);
  }, [loadStatus, loadVersions]);

  useEffect(() => {
    if (!selected) return;
    void loadRoster(selected, false);
    void loadChat(selected);
    void loadLeaves(selected);
    void loadMods(selected);
    void loadLayers(selected);
    const t = window.setInterval(() => {
      void loadRoster(selected, false);
      void loadChat(selected);
      void loadLeaves(selected);
    }, 12000);
    return () => window.clearInterval(t);
  }, [selected, loadRoster, loadChat, loadLeaves, loadMods, loadLayers]);

  useEffect(() => {
    if (tab === "audit" || tab === "registry") void loadAudit();
  }, [tab, loadAudit]);

  useEffect(() => {
    if (tab !== "departures") return;
    setNowMs(Date.now());
    const t = window.setInterval(() => setNowMs(Date.now()), 15000);
    return () => window.clearInterval(t);
  }, [tab]);

  useEffect(() => {
    if (!visibleModes.includes(mode)) setMode("SQ");
  }, [mode, visibleModes]);

  useEffect(() => {
    const list = layers?.[mode] || [];
    if (!list.length) {
      if (pickedLayer) setPickedLayer("");
      return;
    }
    if (!list.includes(pickedLayer)) setPickedLayer(list[0]);
  }, [layers, mode, pickedLayer]);

  useEffect(() => {
    let cancelled = false;
    void fetch("/admin-panelka/objectives.json", { cache: "force-cache" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { version?: string; layers?: Record<string, ObjectiveLayer> } | null) => {
        if (cancelled || !data?.layers) return;
        setObjectives({ version: data.version || "", layers: data.layers });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const node = objectiveDialog.current;
    if (!node) return;
    if (objectiveOpen && !node.open) node.showModal();
    if (!objectiveOpen && node.open) node.close();
  }, [objectiveOpen]);

  useEffect(() => {
    if (updatingKeys.length < 1) return;
    let cancelled = false;
    let timer = 0;
    const poll = async () => {
      try {
        const qs = updatingKeys.map(encodeURIComponent).join(",");
        const res = await fetch(`/api/admin/panelka?op=update-progress&keys=${qs}`, { cache: "no-store" });
        const data = (await res.json()) as {
          rows?: PanelkaUpdateProgress[];
          key?: string;
        } & PanelkaUpdateProgress;
        if (cancelled) return;
        const rows = Array.isArray(data.rows) ? data.rows : data.key ? [data] : [];
        const next: Record<string, PanelkaUpdateProgress> = {};
        for (const row of rows) {
          const k = String(row.key || "").toUpperCase();
          if (k) next[k] = row;
        }
        setUpdateProgress((prev) => ({ ...prev, ...next }));
        const settled = updatingKeys.every((k) => next[k]?.done || next[k]?.failed);
        if (settled) {
          const failed = updatingKeys.filter((k) => next[k]?.failed);
          setUpdatingKeys([]);
          setNotice(failed.length ? `Обновление с ошибкой: ${failed.join(", ")}` : "Обновление завершено");
          void loadVersions();
          void loadStatus();
          return;
        }
      } catch {
        /* keep polling */
      }
      if (!cancelled) timer = window.setTimeout(() => void poll(), 2500);
    };
    void poll();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [updatingKeys, loadVersions, loadStatus]);

  async function send(action: string, extra: Record<string, string> = {}) {
    if (!selected) return false;
    setBusy(action);
    setNotice("");
    try {
      const res = await fetch("/api/admin/panelka", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: selected, action, ...extra }),
      });
      const data = (await res.json()) as { ok?: boolean; reply?: string; error?: string };
      const ok = Boolean(res.ok && data.ok);
      setNotice(ok ? data.reply || "готово" : data.error || "не вышло");
      if (ok) {
        void loadRoster(selected, false);
        void loadStatus();
        void loadMods(selected);
        if (action === "change-now" || action === "change-next" || action === "end") {
          window.setTimeout(() => void loadStatus(), action === "change-now" ? 25000 : 1500);
        }
        if (action === "end" || action === "change-now") {
          setNextByKey((prev) => ({ ...prev, [selected]: "" }));
        }
      }
      return ok;
    } catch {
      setNotice("нет связи с сайтом");
      return false;
    } finally {
      setBusy("");
    }
  }

  async function sendMulti(action: "server-restart-multi" | "server-update-multi", keys: string[]) {
    if (keys.length < 1) {
      setNotice("отметь сервера");
      return;
    }
    const label = keys.join(", ");
    const ask =
      action === "server-restart-multi"
        ? `Полный рестарт: ${label}?\nИгроки на выбранных серверах выйдут.`
        : `Обновить игру на: ${label}?\nИгроки выйдут, пока качается билд.`;
    if (!window.confirm(ask)) return;
    setBusy(action);
    setNotice("");
    try {
      const res = await fetch("/api/admin/panelka", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, keys }),
      });
      const data = (await res.json()) as { ok?: boolean; reply?: string; error?: string; updatingKeys?: string[] };
      const ok = Boolean(res.ok && data.ok);
      setNotice(ok ? data.reply || "готово" : data.error || "не вышло");
      if (ok && action === "server-update-multi") {
        setUpdatingKeys((data.updatingKeys || keys).map((k) => String(k).toUpperCase()));
      }
      if (ok) void loadStatus();
    } catch {
      setNotice("нет связи с сайтом");
    } finally {
      setBusy("");
    }
  }

  function queuePlayerSearch(value: string) {
    setSearch(value);
    if (searchTimer.current) window.clearTimeout(searchTimer.current);
    const q = value.trim();
    if (q.length < 2 && !/^7656\d{13}$/.test(q)) {
      setHits([]);
      setHitBusy(false);
      return;
    }
    setHitBusy(true);
    searchTimer.current = window.setTimeout(() => {
      void (async () => {
        try {
          const res = await fetch(`/api/admin/panelka?op=player-search&q=${encodeURIComponent(q)}&limit=25`, {
            cache: "no-store",
          });
          const data = (await res.json()) as { ok?: boolean; hits?: SearchHit[] };
          setHits(res.ok && data.ok && data.hits ? data.hits : []);
        } catch {
          setHits([]);
        } finally {
          setHitBusy(false);
        }
      })();
    }, 220);
  }

  function openBySteam(steamId: string, name: string) {
    if (!steamId) return;
    const live = teams.flatMap((t) => [...t.squads.flatMap((s) => s.players), ...t.loose]).find((p) => p.steamId === steamId);
    setPlayer(live || stubPlayer(steamId, name));
  }

  const q = search.trim().toLowerCase();
  const filteredTeams = teams.map((team) => ({
    ...team,
    squads: (team.squads || [])
      .map((sq) => ({
        ...sq,
        players: (sq.players || []).filter((p) => !q || p.name.toLowerCase().includes(q) || p.steamId.includes(q)),
      }))
      .filter((sq) => !q || sq.players.length > 0 || sq.name.toLowerCase().includes(q)),
    loose: (team.loose || []).filter((p) => !q || p.name.toLowerCase().includes(q) || p.steamId.includes(q)),
  }));

  const packLayers = layers?.[mode] || [];
  const parsedPack = packLayers.map((layer) => ({ layer, ...splitLayer(layer) }));
  const mapChoices = [...new Set(parsedPack.map((row) => row.map))].sort((a, b) => a.localeCompare(b));
  const pickedParts = pickedLayer ? splitLayer(pickedLayer) : null;
  const activeMap = pickedParts?.map || mapChoices[0] || "";
  const modeChoices = [...new Set(parsedPack.filter((row) => row.map === activeMap).map((row) => row.mode))];
  const activeMode = pickedParts?.mode || modeChoices[0] || "";
  const variantChoices = parsedPack.filter((row) => row.map === activeMap && row.mode === activeMode);
  const previewLayer = pickedLayer || current?.layer || current?.map || "";
  const art = mapArt(previewLayer);
  const liveArt = mapArt(current?.layer || current?.map || "");
  const assignedNext = (current?.nextLayer || "").trim() || nextByKey[selected] || "";
  const objectiveLayer = pickedLayer && objectives?.layers[pickedLayer]?.texture === miniAsset(pickedLayer)
    ? objectives.layers[pickedLayer]
    : null;
  const factionReady = Boolean(faction1 && faction2 && faction1 !== faction2);
  const factionHalf = Boolean(faction1 || faction2 || deck1 || deck2) && !factionReady;
  const team1Art = factionArt(faction1 || teams[0]?.name || "");
  const team2Art = factionArt(faction2 || teams[1]?.name || "");
  const selectedVersion = versions?.servers?.find((s) => s.key === selected);

  function chooseLayer(nextMap: string, nextMode: string, nextVariant?: string) {
    const rows = parsedPack.filter((row) => row.map === nextMap && (!nextMode || row.mode === nextMode));
    const hit = rows.find((row) => !nextVariant || row.variant === nextVariant) || rows[0];
    setPickedLayer(hit?.layer || "");
  }

  function layerExtra() {
    if (!pickedLayer) return null;
    if (factionHalf) {
      setNotice(faction1 && faction2 && faction1 === faction2 ? "фракции команд должны отличаться" : "выбери фракции обеих команд или оставь обе пустыми");
      return null;
    }
    return {
      layer: pickedLayer,
      ...(factionReady ? { faction1, faction2, deck1, deck2 } : {}),
    };
  }

  async function assignNext(layer = pickedLayer) {
    const extra = layer === pickedLayer ? layerExtra() : { layer };
    if (!extra) return;
    const ok = await send("change-next", extra);
    if (ok) setNextByKey((prev) => ({ ...prev, [selected]: extra.layer }));
  }

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem("bb-panelka-presets");
      if (raw) setPresets(JSON.parse(raw) as { name: string; layer: string }[]);
    } catch {
      setPresets([]);
    }
  }, []);

  function savePresets(next: { name: string; layer: string }[]) {
    setPresets(next);
    window.localStorage.setItem("bb-panelka-presets", JSON.stringify(next));
  }

  function renderPlayer(p: RosterPerson) {
    return (
      <button
        key={p.steamId || p.name}
        type="button"
        className={playerClass(p)}
        onClick={() => setPlayer(p)}
      >
        <span>
          <img className="pn-role" src={roleSrc(p.role || "", p.leader)} alt="" />{" "}
          <span className="pn-nick">{p.name}</span>
          {p.vip ? <em className="pn-vip">VIP</em> : null}
        </span>
        <span className="pn-flags">
          {p.rights === "admin" ? <em className="is-admin">АДМИН</em> : null}
          {p.rights === "moderator" ? <em className="is-mod">МОД</em> : null}
          {p.rights === "camera" ? <em className="is-camera">КАМЕРА</em> : null}
          {p.health === "nok" ? <em>нок</em> : null}
          {p.health === "dead" ? <em>мёртв</em> : null}
          {p.vehicle ? <em>{p.vehicle}</em> : null}
          <span className="pn-role-label">{p.leader ? "СЛ" : p.role}</span>
        </span>
      </button>
    );
  }

  return (
    <div className="pn">
      <div className="pn-snow" aria-hidden="true" />
      <header className="pn-head">
        <div className="pn-bar">
          <nav className="pn-nav" aria-label="Разделы">
            <a className="pn-admin" href={backHref}>{backLabel}</a>
            <button type="button" aria-pressed={tab === "players"} onClick={() => setTab("players")}>Игроки</button>
            <button type="button" aria-pressed={tab === "server"} onClick={() => setTab("server")}>Управление сервером</button>
          </nav>
          <a className="pn-crest" href="https://bb-squad.ru" aria-label="BLACKBERRY">
            <picture>
              <source media="(prefers-reduced-motion: reduce)" srcSet="/admin-panelka/brand/blackberry-glossy-still.webp" />
              <img src="/admin-panelka/brand/blackberry-glossy-turn.webp" alt="" width={84} height={84} />
            </picture>
          </a>
          <nav className="pn-nav pn-nav-right" aria-label="Журналы">
            <button type="button" aria-pressed={tab === "departures"} onClick={() => setTab("departures")}>Недавно вышли</button>
            <button type="button" aria-pressed={tab === "audit"} onClick={() => setTab("audit")}>Журнал действий</button>
            <button type="button" aria-pressed={tab === "registry"} onClick={() => setTab("registry")}>Реестр</button>
            <label>
              <select
                aria-label="Выбрать сервер"
                value={selected}
                onChange={(e) => setSelected(e.target.value)}
              >
                {visibleKeys.map((key) => {
                  const row = servers.find((s) => s.key === key);
                  return (
                    <option key={key} value={key}>
                      {key}{row ? ` · ${row.players}/${row.maxPlayers || 100}` : ""}
                    </option>
                  );
                })}
              </select>
            </label>
          </nav>
        </div>
      </header>

      <main className="pn-main">
        {trainingOnly ? <p className="pn-muted">Только TR2–TR4. Паблик для этой роли закрыт.</p> : null}
        {notice ? <p className="pn-notice">{notice}</p> : null}
        {busy ? <p className="pn-muted">Жду сервер…</p> : null}

        {tab === "players" ? (
          <section>
            <div className="pn-roster-top">
              <div className="pn-tools">
                <div>
                  <h2>Игроки на сервере</h2>
                  <div className="pn-metrics">
                    <span>Игроки / места <b>{current ? `${current.players} / ${current.maxPlayers || 100}` : "–"}</b></span>
                    <span>Очередь <b>{current?.queue ?? 0}</b></span>
                    <span>{current?.name || selected}</span>
                    {current?.layer ? <span>{current.layer}</span> : null}
                    {current?.error ? <span>{current.error}</span> : null}
                  </div>
                </div>
                <input
                  type="search"
                  value={search}
                  onChange={(e) => queuePlayerSearch(e.target.value)}
                  placeholder="Ник, ID, Steam или EOS"
                  aria-label="Поиск игрока"
                />
                <p className="pn-data-at">{dataAt ? `Данные на ${dataAt} МСК` : "Данные ещё не пришли"}</p>
              </div>
              <div className="pn-mascot-slot">
                <img className="pn-mascot" src="/admin-panelka/brand/blackberry-santa.webp" alt="" />
              </div>
              <div className="pn-maps">
                <button type="button" className="pn-map" onClick={() => setTab("server")}>
                  <span className="pn-map-scene">
                    <img src={liveArt.photo} alt="" />
                    <span>Текущая карта</span>
                    <b>{current?.map || "—"}</b>
                    <small>{current?.layer || ""}</small>
                  </span>
                  <span className="pn-map-mini"><img src={liveArt.mini} alt="" /></span>
                </button>
                <button type="button" className={`pn-map${assignedNext ? "" : " is-empty"}`} onClick={() => setTab("server")}>
                  {assignedNext ? (
                    <>
                      <span className="pn-map-scene">
                        <img src={mapArt(assignedNext).photo} alt="" />
                        <span>Следующая карта</span>
                        <b>{assignedNext}</b>
                        <small>Назначена следующей</small>
                      </span>
                      <span className="pn-map-mini"><img src={mapArt(assignedNext).mini} alt="" /></span>
                    </>
                  ) : (
                    <span className="pn-map-scene">
                      <span>Следующая карта</span>
                      <b>Поставить карту</b>
                      <small>Открыть выбор слоя</small>
                    </span>
                  )}
                </button>
              </div>
            </div>
            {hitBusy || hits.length ? (
              <div className="pn-hits">
                {hitBusy ? <span className="pn-muted">Ищу по всем, кто заходил…</span> : null}
                {hits.map((hit) => (
                  <button
                    key={hit.steamId}
                    type="button"
                    className="pn-btn"
                    onClick={() => openBySteam(hit.steamId, hit.nick)}
                  >
                    {hit.nick} · {hit.steamId}
                  </button>
                ))}
              </div>
            ) : null}
            <div className="pn-teams">
              {filteredTeams.map((team, idx) => {
                const code = factionCode(team.name);
                const artSrc = factionArt(team.name);
                return (
                <article key={team.id} className={`pn-team${idx ? " is-red" : ""}`}>
                  <header>
                    {artSrc ? <img className="pn-faction-art" src={artSrc} alt="" /> : null}
                    <div className="pn-team-heading">
                      <h3>{code || team.name}</h3>
                      <div className="pn-team-meta">
                        <span>{code ? `${code} — ${FACTION_LABEL[code] || team.name}` : team.name}</span>
                        <span>{team.name}</span>
                        <span>Игроков: {team.count}</span>
                        <span>Тикеты: {team.tickets}</span>
                      </div>
                    </div>
                  </header>
                  {(team.squads || []).map((sq) => (
                    <div key={sq.id} className="pn-squad">
                      <div className="pn-squad-head">
                        <span>#{sq.id} {sq.name}{sq.locked ? " · закрыт" : ""}</span>
                        <span className="pn-squad-tools">
                          <b>{sq.players.length}</b>
                          <button type="button" className="pn-btn" disabled={Boolean(busy)} onClick={() => {
                            const name = window.prompt("Новое имя отряда", sq.name);
                            if (name) void send("rename-squad", { teamId: team.id, squadId: sq.id, squadName: name });
                          }}>имя</button>
                          <button type="button" className="pn-btn pn-danger" disabled={Boolean(busy)} onClick={() => {
                            if (window.confirm(`Распустить отряд ${sq.name}?`)) void send("disband-squad", { teamId: team.id, squadId: sq.id });
                          }}>роспуск</button>
                        </span>
                      </div>
                      {sq.players.map((p) => renderPlayer(p))}
                    </div>
                  ))}
                  <div className="pn-squad is-loose">
                    <div className="pn-squad-head"><span>Без отряда</span><b>{team.loose.length}</b></div>
                    {team.loose.map((p) => renderPlayer(p))}
                  </div>
                </article>
                );
              })}
            </div>
            <section className="pn-chat">
              <h3>Чат сервера</h3>
              <div className="pn-chat-list">
                {chat.slice(-80).map((line, i) => (
                  <div key={`${line.clock}-${i}`} className="pn-chat-row">
                    <button type="button" className="pn-btn" onClick={() => openBySteam(line.steamId || "", line.name)}>
                      {line.name}
                    </button>
                    <span className={channelClass(line.channel)}>{line.channel}</span>
                    <span className="pn-msg">{line.text}</span>
                    <span className="pn-muted">{line.clock}</span>
                  </div>
                ))}
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (draft.trim() && window.confirm(`Отправить на ${selected}?`)) {
                    void send("say", { message: draft.trim() }).then((ok) => { if (ok) setDraft(""); });
                  }
                }}
                style={{ display: "flex", gap: 8, marginTop: 8 }}
              >
                <input value={draft} maxLength={160} onChange={(e) => setDraft(e.target.value)} placeholder="Сообщение всем" style={{ flex: 1 }} />
                <button className="pn-btn pn-primary" type="submit" disabled={Boolean(busy)}>Написать всем</button>
              </form>
            </section>
          </section>
        ) : null}

        {tab === "server" ? (
          <section className="ops-shell">
            <div className="ops-title">
              <div>
                <p className="ops-kicker">BLACKBERRY / УПРАВЛЕНИЕ</p>
                <h2>Панель серверов</h2>
              </div>
            </div>
            <div className="ops-server-strip" role="group" aria-label="Выбор сервера для управления">
              {visibleKeys.map((key) => {
                const row = servers.find((s) => s.key === key);
                return (
                  <button key={key} type="button" aria-pressed={selected === key} onClick={() => setSelected(key)}>
                    <strong>{key}</strong>
                    <small>{row ? `${row.players}/${row.maxPlayers || 100}` : "…"}</small>
                  </button>
                );
              })}
            </div>
            <p className="ops-selected">
              {selected}
              {current?.name ? ` · ${current.name}` : ""}
              {current ? ` · ${current.players}/${current.maxPlayers || 100}` : ""}
              {` · очередь ${current?.queue ?? 0}`}
              {current?.error ? ` · ${current.error}` : ""}
            </p>
            <div className="ops-maps">
              <div>
                <span>Текущий матч</span>
                <strong>{current?.layer || current?.map || "нет данных"}</strong>
              </div>
              <div>
                <span>После раунда</span>
                <strong>{assignedNext || "Голосование игроков"}</strong>
              </div>
            </div>
            <div className="ops-workspace">
              <section className="ops-map-work">
                <div className="ops-section-head"><span>01</span><h3>Смена карты</h3></div>
                <div className="ops-map-preview">
                  <div className="ops-map-hero">
                    <img className="ops-hero-image" src={art.photo} alt="" />
                    <div className="ops-map-caption">
                      <span>{pickedLayer ? `${MODE_TITLE[activeMode] || activeMode} · ${pickedLayer}` : current?.layer || "Карта не выбрана"}</span>
                      <strong>{previewLayer ? mapTitle(previewLayer) : "—"}</strong>
                    </div>
                  </div>
                  <button type="button" className="ops-minimap" onClick={() => setObjectiveOpen(true)} aria-haspopup="dialog">
                    <img src={art.mini} alt="" />
                    {objectiveLayer ? <ObjectiveOverlay data={objectiveLayer} compact /> : null}
                    <span className="ops-minimap-expand">Увеличить</span>
                  </button>
                </div>
                <div className="ops-objective-tools">
                  <button type="button" className="pn-btn" onClick={() => setObjectiveOpen(true)}>Триггеры режима</button>
                  <span>
                    {objectiveLayer
                      ? objectiveSummary(objectiveLayer, objectives?.version || "")
                      : pickedLayer
                        ? "Для этого варианта нет подтверждённых координат."
                        : "Выбери вариант режима."}
                  </span>
                </div>
                <div className="ops-config">
                  {layersError ? <p className="pn-notice">{layersError}</p> : null}
                  {!layers && !layersError ? <p className="pn-muted">Гружу реестр карт…</p> : null}
                  <div className="ops-pickers">
                    <label>Набор карт
                      <select value={mode} onChange={(e) => { setMode(e.target.value as ModeName); setPickedLayer(""); }}>
                        {visibleModes.map((m) => (
                          <option key={m} value={m}>{PACK_LABEL[m] || m}</option>
                        ))}
                      </select>
                    </label>
                    <label>Карта
                      <select value={activeMap} disabled={!mapChoices.length} onChange={(e) => chooseLayer(e.target.value, "")}>
                        {mapChoices.map((mapName) => <option key={mapName} value={mapName}>{mapTitle(mapName)}</option>)}
                      </select>
                    </label>
                    <label>Режим
                      <select value={activeMode} disabled={!modeChoices.length} onChange={(e) => chooseLayer(activeMap, e.target.value)}>
                        {modeChoices.map((modeName) => <option key={modeName} value={modeName}>{MODE_TITLE[modeName] || modeName}</option>)}
                      </select>
                    </label>
                    <label className="ops-layer-choice">Вариант режима
                      <select value={pickedLayer} disabled={!variantChoices.length} onChange={(e) => setPickedLayer(e.target.value)}>
                        {variantChoices.map((row) => <option key={row.layer} value={row.layer}>{row.layer}</option>)}
                      </select>
                    </label>
                  </div>
                  <p className="ops-helper">Модовый набор появляется, только если этот мод стоит на выбранном сервере и сервер уже отдаёт его карты. После установки нужен рестарт.</p>
                  {visibleModes.filter((m) => m !== "SQ" && m !== "JENSEN" && !(layers?.[m] || []).length).map((m) => (
                    <p key={m} className="ops-helper">{PACK_LABEL[m] || m}: мод стоит, но карт пока нет. Нужен рестарт сервера.</p>
                  ))}
                  <div className="ops-team-selects">
                    <div>
                      <div className="ops-team-art">
                        {team1Art ? <img className="ops-team-image" src={team1Art} alt="" /> : null}
                        <div className="ops-team-caption">
                          <strong>{faction1 || factionCode(teams[0]?.name || "") || "T1"}</strong>
                          <small>{faction1 ? FACTIONS.find((f) => f.id === faction1)?.label : teams[0]?.name || "Команда 1"}</small>
                        </div>
                      </div>
                      <label>Команда 1
                        <FactionPick value={faction1} onChange={setFaction1} />
                      </label>
                      <label>Подразделение
                        <select value={deck1} disabled={!faction1} onChange={(e) => setDeck1(e.target.value)}>
                          <option value="">Стандартный состав</option>
                          {DECKS.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
                        </select>
                      </label>
                    </div>
                    <div>
                      <div className="ops-team-art">
                        {team2Art ? <img className="ops-team-image" src={team2Art} alt="" /> : null}
                        <div className="ops-team-caption">
                          <strong>{faction2 || factionCode(teams[1]?.name || "") || "T2"}</strong>
                          <small>{faction2 ? FACTIONS.find((f) => f.id === faction2)?.label : teams[1]?.name || "Команда 2"}</small>
                        </div>
                      </div>
                      <label>Команда 2
                        <FactionPick value={faction2} onChange={setFaction2} />
                      </label>
                      <label>Подразделение
                        <select value={deck2} disabled={!faction2} onChange={(e) => setDeck2(e.target.value)}>
                          <option value="">Стандартный состав</option>
                          {DECKS.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
                        </select>
                      </label>
                    </div>
                  </div>
                  <p className={`ops-helper${factionHalf ? " is-bad" : ""}`}>
                    {factionHalf
                      ? "Выбери фракции для обеих команд или оставь обе без выбора."
                      : "Без ручного выбора используется стандартный состав режима."}
                  </p>
                  <div className="ops-map-buttons">
                    <button type="button" className="pn-btn" disabled={Boolean(busy) || !pickedLayer || factionHalf} onClick={() => void assignNext()}>Назначить следующей</button>
                    <button
                      type="button"
                      className="pn-btn pn-primary"
                      disabled={Boolean(busy) || !pickedLayer || factionHalf}
                      onClick={() => {
                        const extra = layerExtra();
                        if (!extra) return;
                        if (window.confirm(`Сменить карту сейчас на ${extra.layer}? Текущий матч завершится.`)) {
                          void send("change-now", extra);
                        }
                      }}
                    >
                      Сменить сейчас
                    </button>
                  </div>
                </div>
              </section>
              <div className="ops-sidebar">
                <section>
                  <div className="ops-section-head"><span>02</span><h3>Матч и сервер</h3></div>
                  <div className="ops-next">
                    <h4>Следующая карта</h4>
                    <p>{assignedNext ? assignedNext : "Карта не назначена. После раунда начнётся голосование игроков."}</p>
                  </div>
                  <details className="ops-presets">
                    <summary>Пресеты карт</summary>
                    <div className="ops-preset-tools">
                      <input value={presetName} maxLength={48} placeholder="Название пресета" aria-label="Название пресета" onChange={(e) => setPresetName(e.target.value)} />
                      <button type="button" className="pn-btn" disabled={!pickedLayer || !presetName.trim()} onClick={() => {
                        const name = presetName.trim();
                        savePresets([...presets.filter((row) => row.name !== name), { name, layer: pickedLayer }]);
                        setPresetPick(name);
                        setPresetName("");
                      }}>Сохранить выбранный режим</button>
                      <select value={presetPick} aria-label="Пресет карты" onChange={(e) => setPresetPick(e.target.value)}>
                        <option value="">Пресет</option>
                        {presets.map((row) => <option key={row.name} value={row.name}>{row.name} · {row.layer}</option>)}
                      </select>
                      <button type="button" className="pn-btn" disabled={Boolean(busy) || !presetPick} onClick={() => {
                        const hit = presets.find((row) => row.name === presetPick);
                        if (!hit) return;
                        const pack = MODES.find((m) => visibleModes.includes(m) && (layers?.[m] || []).includes(hit.layer));
                        if (pack) setMode(pack);
                        setPickedLayer(hit.layer);
                        void send("change-next", { layer: hit.layer }).then((ok) => {
                          if (ok) setNextByKey((prev) => ({ ...prev, [selected]: hit.layer }));
                        });
                      }}>Назначить следующей</button>
                      <button type="button" className="pn-btn" disabled={!presetPick} onClick={() => {
                        savePresets(presets.filter((row) => row.name !== presetPick));
                        setPresetPick("");
                      }}>Удалить пресет</button>
                    </div>
                  </details>
                  <div className="ops-action-list">
                    <div>
                      <button type="button" className="pn-btn" disabled={Boolean(busy)} onClick={() => { if (window.confirm(`Рестарт матча на ${selected}? Та же карта и те же команды.`)) void send("restart"); }}>Рестарт матча</button>
                      <small>Та же карта и те же команды.</small>
                    </div>
                    <div>
                      <button type="button" className="pn-btn" disabled={Boolean(busy)} onClick={() => { if (window.confirm(`Закончить карту на ${selected}? Запустится назначенная карта или голосование.`)) void send("end"); }}>Закончить карту</button>
                      <small>Запустит назначенную карту или откроет голосование.</small>
                    </div>
                    <div>
                      <button type="button" className="pn-btn pn-danger" disabled={Boolean(busy)} onClick={() => { if (window.confirm(`Полный рестарт ${selected}? Игроки выйдут, изменения модов применятся.`)) void send("server-restart"); }}>Рестарт сервера</button>
                      <small>Применит изменения модов.</small>
                    </div>
                  </div>
                  <div className="ops-build">
                    <h4>Версия</h4>
                    <p>
                      {selectedVersion?.buildId
                        ? `${selected} · билд ${selectedVersion.buildId}${selectedVersion.stale ? " · устарел" : ""}`
                        : `Версия не выгружена · снимок ${selected}`}
                      {versions?.steamBuildId ? ` · Steam ${versions.steamBuildId}` : ""}
                    </p>
                  </div>
                  <details className="ops-more">
                    <summary>Рестарт и обновление нескольких</summary>
                    <div className="ops-preset-tools">
                      {visibleKeys.map((key) => (
                        <label key={`r-${key}`}>
                          <input type="checkbox" checked={Boolean(restartKeys[key])} onChange={(e) => setRestartKeys((prev) => ({ ...prev, [key]: e.target.checked }))} /> {key}
                        </label>
                      ))}
                      <button type="button" className="pn-btn pn-danger" disabled={Boolean(busy)} onClick={() => void sendMulti("server-restart-multi", visibleKeys.filter((k) => restartKeys[k]))}>Перезагрузить выбранные</button>
                      {visibleKeys.map((key) => (
                        <label key={`u-${key}`}>
                          <input type="checkbox" checked={Boolean(updateKeys[key])} onChange={(e) => setUpdateKeys((prev) => ({ ...prev, [key]: e.target.checked }))} /> {key}
                        </label>
                      ))}
                      <button type="button" className="pn-btn" disabled={Boolean(busy) || updatingKeys.length > 0} onClick={() => void sendMulti("server-update-multi", visibleKeys.filter((k) => updateKeys[k]))}>
                        {updatingKeys.length ? "Обновляю…" : "Обновить выбранные"}
                      </button>
                      {Object.keys(updateProgress).length ? (
                        <div className="pn-progress">
                          {Object.entries(updateProgress).map(([key, row]) => (
                            <div key={key}>
                              <span>{key} · {row.failed ? "ошибка" : row.done ? "готово" : `${row.pct ?? 0}%`}</span>
                              <i style={{ width: `${Math.max(0, Math.min(100, row.pct || 0))}%` }} />
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  </details>
                </section>
                <section>
                  <div className="ops-section-head"><span>03</span><h3>Моды Workshop</h3></div>
                  <div className="ops-mod-form">
                    <input value={modDraft} onChange={(e) => setModDraft(e.target.value)} placeholder="ID или ссылка Steam Workshop" aria-label="Steam Workshop ID или ссылка" />
                    <button type="button" className="pn-btn" disabled={Boolean(busy)} onClick={() => {
                      if (!modDraft.trim()) return;
                      if (window.confirm(`Поставить мод на ${selected}? Потом нужен рестарт сервера.`)) {
                        void send("mod-install", { mod: modDraft.trim() }).then((ok) => { if (ok) setModDraft(""); });
                      }
                    }}>Установить</button>
                  </div>
                  <p className="ops-helper">После установки или снятия нужен рестарт сервера. Версия на сервере сверяется с Workshop.</p>
                  <ul className="ops-mod-list">
                    {REQUIRED_MODS.map((req) => {
                      const m = mods.find((row) => row.id === req.id);
                      const stale = Boolean(m?.needsUpdate);
                      const unknown = Boolean(m && m.versionKnown === false);
                      return (
                        <li key={req.id} className={stale || unknown ? "is-stale" : ""}>
                          <span>
                            {m?.title || req.name}
                            <small>
                              {req.id}
                              {!m
                                ? " · не установлен"
                                : ` · на сервере ${formatModTime(m.localUpdated)} · Workshop ${formatModTime(m.steamUpdated)}`}
                              {stale ? " · версия не актуальная" : ""}
                              {m && !stale && m.versionKnown !== false ? " · актуальная" : ""}
                              {unknown ? " · версию Workshop сверить не удалось" : ""}
                              {m && !m.inLoadOrder ? " · не в загрузке" : ""}
                            </small>
                          </span>
                          <span className="ops-mod-actions">
                            {!m ? (
                              <button type="button" className="pn-btn" disabled={Boolean(busy)} onClick={() => {
                                if (window.confirm(`Поставить ${req.name} на ${selected}? Потом нужен рестарт сервера.`)) {
                                  void send("mod-install", { mod: req.id });
                                }
                              }}>Установить</button>
                            ) : null}
                            {m && (stale || unknown) ? (
                              <button type="button" className="pn-btn" disabled={Boolean(busy)} onClick={() => {
                                if (window.confirm(`Обновить мод ${m.title || req.name} на ${selected}? Потом нужен рестарт.`)) {
                                  void send("mod-install", { mod: m.id });
                                }
                              }}>Обновить</button>
                            ) : null}
                            {m ? (
                              <button type="button" className="pn-btn" disabled={Boolean(busy)} onClick={() => { if (window.confirm(`Снять мод ${m.id}?`)) void send("mod-remove", { mod: m.id }); }}>Снять</button>
                            ) : null}
                          </span>
                        </li>
                      );
                    })}
                    {mods.filter((m) => !REQUIRED_MODS.some((req) => req.id === m.id)).map((m) => (
                      <li key={m.id}>
                        <span>
                          {m.title || m.id}
                          <small>
                            {m.id} · на сервере {formatModTime(m.localUpdated)} · Workshop {formatModTime(m.steamUpdated)}
                            {m.needsUpdate ? " · версия не актуальная" : ""}
                            {m.inLoadOrder ? "" : " · не в загрузке"}
                          </small>
                        </span>
                        <span className="ops-mod-actions">
                          {m.needsUpdate ? (
                            <button type="button" className="pn-btn" disabled={Boolean(busy)} onClick={() => {
                              if (window.confirm(`Обновить мод ${m.title || m.id} на ${selected}? Потом нужен рестарт.`)) {
                                void send("mod-install", { mod: m.id });
                              }
                            }}>Обновить</button>
                          ) : null}
                          <button type="button" className="pn-btn" disabled={Boolean(busy)} onClick={() => { if (window.confirm(`Снять мод ${m.id}?`)) void send("mod-remove", { mod: m.id }); }}>Снять</button>
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              </div>
            </div>
          </section>
        ) : null}

        {tab === "departures" ? (
          <section className="pn-box">
            <h2>Недавно вышли · {selected}</h2>
            <div className="pn-table-wrap">
              <table className="pn-table">
                <thead><tr><th>Вышел</th><th>Ник</th><th>Steam</th></tr></thead>
                <tbody>
                  {leaves.map((row) => (
                    <tr key={`${row.at}-${row.steamId}`}>
                      <td>{leaveAgoLabel(row.at, nowMs)}</td>
                      <td>
                        <button type="button" className="pn-btn" onClick={() => openBySteam(row.steamId, row.nick)}>{row.nick}</button>
                      </td>
                      <td>{row.steamId}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ) : null}

        {tab === "audit" ? (
          <section className="pn-box">
            <h2>Журнал действий</h2>
            <div className="pn-table-wrap">
              <table className="pn-table">
                <thead><tr><th>Время</th><th>Кто</th><th>Действие</th><th>Игрок</th><th>Сервер</th></tr></thead>
                <tbody>
                  {audit.map((row) => (
                    <tr key={row.id}>
                      <td>{row.date} {row.clock}</td>
                      <td>{row.byNick}</td>
                      <td>{row.kind}{row.reason ? ` · ${row.reason}` : ""}</td>
                      <td>
                        <button type="button" className="pn-btn" onClick={() => openBySteam(row.steamId, row.name)}>{row.name || row.steamId}</button>
                      </td>
                      <td>{row.key}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ) : null}

        {tab === "registry" ? (
          <section className="pn-box">
            <h2>Реестр</h2>
            <input value={search} onChange={(e) => queuePlayerSearch(e.target.value)} placeholder="Ник или Steam" />
            {hits.map((hit) => (
              <button key={hit.steamId} type="button" className="pn-btn" onClick={() => openBySteam(hit.steamId, hit.nick)}>
                {hit.nick} · {hit.steamId}
              </button>
            ))}
            <div className="pn-table-wrap">
              <table className="pn-table">
                <thead><tr><th>Ник</th><th>Steam</th><th>Действие</th><th>Когда</th></tr></thead>
                <tbody>
                  {audit
                    .filter((r) => !q || r.name.toLowerCase().includes(q) || r.steamId.includes(q))
                    .slice(0, 80)
                    .map((row) => (
                      <tr key={row.id}>
                        <td>
                          <button type="button" className="pn-btn" onClick={() => openBySteam(row.steamId, row.name)}>{row.name}</button>
                        </td>
                        <td>{row.steamId}</td>
                        <td>{row.kind} · {row.reason}</td>
                        <td>{row.date} {row.clock}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </section>
        ) : null}

        <p className="pn-foot">
          <a href={backHref}>{backLabel}</a>
          {" · "}
          <a href="/admin/panelka-legacy">Старая панель серверов</a>
        </p>
      </main>

      <dialog
        ref={objectiveDialog}
        className="ops-objective-dialog"
        aria-labelledby="opsObjectiveTitle"
        onClose={() => setObjectiveOpen(false)}
        onClick={(e) => {
          if (e.target === e.currentTarget) setObjectiveOpen(false);
        }}
      >
        <div className="ops-objective-heading">
          <h2 id="opsObjectiveTitle">{previewLayer ? `${mapTitle(previewLayer)} · ${pickedLayer || current?.layer || ""}` : "Миникарта"}</h2>
          <button type="button" className="pn-btn" onClick={() => setObjectiveOpen(false)}>Закрыть</button>
        </div>
        <p className="pn-muted">
          {objectiveLayer
            ? `${objectiveSummary(objectiveLayer, objectives?.version || "")}. Это схема режима, не состояние текущего матча.`
            : "Для этого варианта нет подтверждённых координат триггеров. Показана миникарта без меток."}
        </p>
        <div className="ops-objective-layout">
          <div className="ops-objective-stage">
            <div className="ops-objective-map">
              <img src={art.mini} alt="" />
              {objectiveLayer ? <ObjectiveOverlay data={objectiveLayer} compact={false} /> : null}
            </div>
          </div>
          {objectiveLayer ? (
            <ol className="ops-objective-names">
              {objectiveLayer.points.map((point, idx) => {
                const kind = objectiveKind(objectiveLayer, point);
                const label = kind === "base" ? `База ${point[1] + 1}` : point[1] > 0 ? `№ ${point[1]} · ${point[0]}` : point[0];
                return <li key={`${point[0]}-${idx}`} className={`ops-obj-${kind}`}>{label}</li>;
              })}
            </ol>
          ) : null}
        </div>
      </dialog>

      {player && selected ? (
        <PlayerModModal
          serverKey={selected}
          player={player}
          busy={Boolean(busy)}
          trainCameraOnly={trainingOnly}
          onClose={() => setPlayer(null)}
          onOpenPlayer={setPlayer}
          onAction={async (action, payload) => {
            const ok = await send(action, {
              steamId: player.steamId,
              targetName: player.name,
              ...(payload.reason ? { reason: payload.reason } : {}),
              ...(payload.duration ? { duration: payload.duration } : {}),
              ...(payload.message ? { message: payload.message } : {}),
              ...(payload.scope ? { scope: payload.scope } : {}),
            });
            if (ok && (action === "kick" || action === "ban")) {
              const sid = player.steamId;
              setTeams((prev) =>
                prev.map((team) => {
                  const squads = team.squads.map((squad) => {
                    const players = squad.players.filter((p) => p.steamId !== sid);
                    return { ...squad, players, size: players.length };
                  });
                  const loose = team.loose.filter((p) => p.steamId !== sid);
                  const count =
                    squads.reduce((n, squad) => n + squad.players.length, 0) + loose.length;
                  return { ...team, squads, loose, count };
                })
              );
              setPlayer(null);
            }
            return ok;
          }}
        />
      ) : null}
    </div>
  );
}
