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
const MODES = ["SQ", "JENSEN", "FCL", "CSL", "SEC", "HOTDROP", "LOADER"] as const;
const MOD_WORKSHOP: Record<string, string> = {
  FCL: "3569460354",
  CSL: "3294562930",
  SEC: "3661196801",
  HOTDROP: "3686670558",
  LOADER: "3516838562",
};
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
] as const;
const DECKS = ["AirAssault", "Armored", "LightInfantry", "Mechanized", "Motorized", "Support"] as const;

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
type ServerMod = {
  id: string;
  title: string;
  needsUpdate: boolean;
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
  rifleman: "recruit",
  recruit: "recruit",
  medic: "recruit",
  grenadier: "recruit",
  lat: "scout",
  hat: "scout",
  marksman: "marksman",
  sniper: "sniper",
  machinegunner: "machinegunner",
  autorifleman: "machinegunner",
  engineer: "engineer",
  sapper: "sapper",
  crewman: "lead-crewman",
  pilot: "pilot",
  squadleader: "lead-crewman",
  leader: "lead-crewman",
};

const ROLE_BY_LABEL: Record<string, string> = {
  сл: "lead-crewman",
  стрелок: "recruit",
  мед: "recruit",
  рекрут: "recruit",
  грена: "recruit",
  лат: "scout",
  хат: "scout",
  маркс: "marksman",
  пул: "machinegunner",
  сапёр: "sapper",
  сапер: "sapper",
  рейд: "scout",
  экипаж: "lead-crewman",
  пилот: "pilot",
};

function roleSrc(role: string, leader: boolean) {
  if (leader || role.trim().toUpperCase() === "СЛ") return "/admin-panelka/role-icons/lead-crewman.png";
  const label = role.trim().toLowerCase();
  if (ROLE_BY_LABEL[label]) return `/admin-panelka/role-icons/${ROLE_BY_LABEL[label]}.png`;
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
  const [audit, setAudit] = useState<StaffRow[]>([]);
  const [mods, setMods] = useState<ServerMod[]>([]);
  const [layers, setLayers] = useState<Record<string, string[]> | null>(null);
  const [layersError, setLayersError] = useState("");
  const [mode, setMode] = useState<ModeName>("SQ");
  const [pickedLayer, setPickedLayer] = useState("");
  const [layerQ, setLayerQ] = useState("");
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

  const loadLayers = useCallback(async () => {
    const res = await fetch("/api/admin/panelka?op=layers", { cache: "no-store" });
    const data = (await res.json()) as { ok?: boolean; modes?: Record<string, string[]>; error?: string };
    if (data.ok && data.modes) {
      setLayers(data.modes);
      setLayersError("");
    } else {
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
    void loadLayers();
    void loadVersions();
    const t = window.setInterval(() => void loadStatus(), 20000);
    return () => window.clearInterval(t);
  }, [loadStatus, loadLayers, loadVersions]);

  useEffect(() => {
    if (!selected) return;
    void loadRoster(selected, false);
    void loadChat(selected);
    void loadLeaves(selected);
    void loadMods(selected);
    const t = window.setInterval(() => {
      void loadRoster(selected, false);
      void loadChat(selected);
    }, 12000);
    return () => window.clearInterval(t);
  }, [selected, loadRoster, loadChat, loadLeaves, loadMods]);

  useEffect(() => {
    if (tab === "audit" || tab === "registry") void loadAudit();
  }, [tab, loadAudit]);

  useEffect(() => {
    if (!visibleModes.includes(mode)) setMode("SQ");
  }, [mode, visibleModes]);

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
        if (action === "change-now") window.setTimeout(() => void loadStatus(), 25000);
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

  const layerNeedle = layerQ.trim().toLowerCase();
  const shownLayers = (layers?.[mode] || []).filter((layer) => !layerNeedle || layer.toLowerCase().includes(layerNeedle));
  const art = mapArt(current?.layer || current?.map || "");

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
                  <img src={art.photo} alt="" />
                  <span>Текущая карта</span>
                  <b>{current?.map || "—"}</b>
                  <small>{current?.layer || ""}</small>
                </button>
                <button type="button" className="pn-map" onClick={() => setTab("server")}>
                  <img src={art.mini} alt="" />
                  <span>Следующая карта</span>
                  <b>Поставить карту</b>
                  <small>Открыть выбор слоя</small>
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
          <section>
            <div className="pn-servers">
              {visibleKeys.map((key) => {
                const row = servers.find((s) => s.key === key);
                const ver = versions?.servers?.find((s) => s.key === key);
                return (
                  <button
                    key={key}
                    type="button"
                    className={`pn-btn pn-server-card${selected === key ? " is-on" : ""}`}
                    onClick={() => setSelected(key)}
                  >
                    <b>{key} · {row ? `${row.players}/${row.maxPlayers || 100}` : "…"}</b>
                    <small>{row?.layer || row?.map || "нет карты"}</small>
                    <small>очередь {row?.queue ?? 0}{ver?.stale ? " · билд устарел" : ver?.buildId ? ` · ${ver.buildId}` : ""}</small>
                  </button>
                );
              })}
            </div>
            <div className="pn-ops">
              <div className="pn-box">
                <h3>Смена карты</h3>
                <p className="pn-muted">Сейчас: {current?.layer || current?.map || "нет данных"}</p>
                {layersError ? <p className="pn-notice">{layersError}</p> : null}
                {!layers && !layersError ? <p className="pn-muted">Гружу реестр карт…</p> : null}
                <div className="pn-nav">
                  {visibleModes.map((m) => (
                    <button key={m} type="button" aria-pressed={mode === m} onClick={() => { setMode(m); setPickedLayer(""); }}>
                      {m === "SQ" ? "Ваниль SQ" : m === "HOTDROP" ? "HotDrop" : m}
                    </button>
                  ))}
                </div>
                <input
                  className="pn-layer-search"
                  value={layerQ}
                  onChange={(e) => setLayerQ(e.target.value)}
                  placeholder="Найти слой"
                  aria-label="Найти слой"
                />
                <div className="pn-layer-list">
                  {shownLayers.map((layer) => (
                    <button key={layer} type="button" className={`pn-btn${pickedLayer === layer ? " is-on" : ""}`} onClick={() => setPickedLayer(layer)}>
                      {layer}
                    </button>
                  ))}
                </div>
                {pickedLayer ? (
                  <div style={{ display: "grid", gap: 8, marginTop: 8 }}>
                    <b>{pickedLayer}</b>
                    <label>Команда 1
                      <select value={faction1} onChange={(e) => setFaction1(e.target.value)}>
                        <option value="">без выбора</option>
                        {FACTIONS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
                      </select>
                    </label>
                    <select value={deck1} disabled={!faction1} onChange={(e) => setDeck1(e.target.value)}>
                      <option value="">дека любая</option>
                      {DECKS.map((d) => <option key={d}>{d}</option>)}
                    </select>
                    <label>Команда 2
                      <select value={faction2} onChange={(e) => setFaction2(e.target.value)}>
                        <option value="">без выбора</option>
                        {FACTIONS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
                      </select>
                    </label>
                    <select value={deck2} disabled={!faction2} onChange={(e) => setDeck2(e.target.value)}>
                      <option value="">дека любая</option>
                      {DECKS.map((d) => <option key={d}>{d}</option>)}
                    </select>
                    <div className="pn-nav">
                      <button type="button" className="pn-btn" disabled={Boolean(busy)} onClick={() => void send("change-next", {
                        layer: pickedLayer,
                        ...(faction1 && faction2 ? { faction1, faction2, deck1, deck2 } : {}),
                      })}>Назначить следующей</button>
                      <button type="button" className="pn-btn pn-primary" disabled={Boolean(busy)} onClick={() => {
                        if (window.confirm(`Сменить карту сейчас на ${pickedLayer}?`)) {
                          void send("change-now", {
                            layer: pickedLayer,
                            ...(faction1 && faction2 ? { faction1, faction2, deck1, deck2 } : {}),
                          });
                        }
                      }}>Сменить сейчас</button>
                    </div>
                  </div>
                ) : null}
              </div>
              <div className="pn-box">
                <h3>Матч и сервер</h3>
                <div className="pn-nav">
                  <button type="button" className="pn-btn" disabled={Boolean(busy)} onClick={() => { if (window.confirm(`Рестарт матча на ${selected}?`)) void send("restart"); }}>Рестарт матча</button>
                  <button type="button" className="pn-btn" disabled={Boolean(busy)} onClick={() => { if (window.confirm(`Закончить карту на ${selected}?`)) void send("end"); }}>Закончить карту</button>
                  <button type="button" className="pn-btn pn-danger" disabled={Boolean(busy)} onClick={() => { if (window.confirm(`Полный рестарт ${selected}?`)) void send("server-restart"); }}>Рестарт сервера</button>
                </div>
                <h3 style={{ marginTop: 14 }}>Рестарт нескольких</h3>
                <div className="pn-nav">
                  {visibleKeys.map((key) => (
                    <label key={key}>
                      <input
                        type="checkbox"
                        checked={Boolean(restartKeys[key])}
                        onChange={(e) => setRestartKeys((prev) => ({ ...prev, [key]: e.target.checked }))}
                      />{" "}
                      {key}
                    </label>
                  ))}
                </div>
                <button
                  type="button"
                  className="pn-btn pn-danger"
                  disabled={Boolean(busy)}
                  onClick={() => void sendMulti("server-restart-multi", visibleKeys.filter((k) => restartKeys[k]))}
                >
                  Перезагрузить выбранные
                </button>
                <h3 style={{ marginTop: 14 }}>Версия игры</h3>
                <p className="pn-muted">
                  Steam {versions?.steamBuildId || "…"}
                  {versions?.anyStale ? " · есть устаревшие сервера" : ""}
                </p>
                <div className="pn-nav">
                  {visibleKeys.map((key) => (
                    <label key={key}>
                      <input
                        type="checkbox"
                        checked={Boolean(updateKeys[key])}
                        onChange={(e) => setUpdateKeys((prev) => ({ ...prev, [key]: e.target.checked }))}
                      />{" "}
                      {key}
                    </label>
                  ))}
                </div>
                <button
                  type="button"
                  className="pn-btn"
                  disabled={Boolean(busy) || updatingKeys.length > 0}
                  onClick={() => void sendMulti("server-update-multi", visibleKeys.filter((k) => updateKeys[k]))}
                >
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
                <h3 style={{ marginTop: 14 }}>Моды Workshop</h3>
                <p className="pn-muted">Пакет карт доступен, только если мод стоит на этом сервере.</p>
                <div style={{ display: "flex", gap: 8 }}>
                  <input value={modDraft} onChange={(e) => setModDraft(e.target.value)} placeholder="Workshop ID или ссылка" />
                  <button type="button" className="pn-btn" disabled={Boolean(busy)} onClick={() => { if (modDraft.trim()) void send("mod-install", { mod: modDraft.trim() }); }}>Установить</button>
                </div>
                <ul>
                  {mods.map((m) => (
                    <li key={m.id}>
                      {m.title || m.id}{m.needsUpdate ? " · обновление" : ""}
                      {m.needsUpdate ? (
                        <button type="button" className="pn-btn" disabled={Boolean(busy)} onClick={() => {
                          if (window.confirm(`Обновить мод ${m.title || m.id} на ${selected}? Потом нужен рестарт.`)) {
                            void send("mod-install", { mod: m.id });
                          }
                        }}>обновить</button>
                      ) : null}
                      <button type="button" className="pn-btn" disabled={Boolean(busy)} onClick={() => { if (window.confirm(`Снять мод ${m.id}?`)) void send("mod-remove", { mod: m.id }); }}>снять</button>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </section>
        ) : null}

        {tab === "departures" ? (
          <section className="pn-box">
            <h2>Недавно вышли · {selected}</h2>
            <div className="pn-table-wrap">
              <table className="pn-table">
                <thead><tr><th>Время</th><th>Ник</th><th>Steam</th></tr></thead>
                <tbody>
                  {leaves.map((row) => (
                    <tr key={`${row.at}-${row.steamId}`}>
                      <td>{row.at}</td>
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

      {player && selected ? (
        <PlayerModModal
          serverKey={selected}
          player={player}
          busy={Boolean(busy)}
          trainCameraOnly={trainingOnly}
          onClose={() => setPlayer(null)}
          onAction={async (action, payload) =>
            send(action, {
              steamId: player.steamId,
              targetName: player.name,
              ...(payload.reason ? { reason: payload.reason } : {}),
              ...(payload.duration ? { duration: payload.duration } : {}),
              ...(payload.message ? { message: payload.message } : {}),
              ...(payload.scope ? { scope: payload.scope } : {}),
            })
          }
        />
      ) : null}
    </div>
  );
}
