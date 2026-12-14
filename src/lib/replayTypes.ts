export type ReplaySample = { t: number; x: number; y: number; z?: number };

export type ReplayTrack = {
  key: string;
  samples: ReplaySample[];
  class_name?: string | null;
};

export type ReplayVehicleSeat = {
  id: string;
  label: string;
  occ: Array<{ t: number; name: string | null }>;
};

export type ReplayVehicleComponent = {
  id: string;
  name?: string | null;
  class_name?: string | null;
  /** Schematic slot: trackL/R, wheelL/R, engine, ammo, turret, rotor… */
  slot?: string | null;
  idx?: number | null;
  label?: string | null;
  max_hp?: number | null;
  health?: Array<{ t: number; hp: number }>;
};

export type ReplayVehicle = ReplayTrack & {
  label?: string | null;
  team_id?: number | null;
  actor_guid?: number | null;
  health?: Array<{ t: number; hp: number }>;
  seats?: ReplayVehicleSeat[];
  /** Per-module HP (tracks / wheels / engine / ammo) when demorec has it. */
  components?: ReplayVehicleComponent[];
  t0?: number;
  t1?: number | null;
};

export type ReplayKit =
  | "rifle"
  | "medic"
  | "lat"
  | "hat"
  | "ar"
  | "mg"
  | "grenadier"
  | "marksman"
  | "sniper"
  | "engineer"
  | "crew"
  | "sl"
  | "cmd"
  | "pilot";

export type ReplayStatus = "alive" | "dead" | "nok" | "wounded";

export type ReplayPlayer = {
  name?: string | null;
  steam_id?: string | null;
  eos_id?: string | null;
  team_id?: number | null;
  faction?: string | null;
  squad_id?: number | null;
  role?: string | null;
  kit?: ReplayKit | string | null;
  is_sl?: boolean;
  is_cmd?: boolean;
  squad_leader_name?: string | null;
  kills?: number;
  deaths?: number;
  noks?: number;
  health?: Array<{ t: number; hp: number }>;
  mags?: Array<{ t: number; mags: number }>;
  status?: Array<{ t: number; status: ReplayStatus | string }>;
  /** Bleeding while still up (not nok/dead). */
  bleeding?: Array<{ t: number; v: boolean }>;
  facing?: Array<{ t: number; yaw: number }>;
};

export type ReplayWorldObj = {
  kind: "hab" | "radio" | "rally" | "repair" | "ammo" | "marker" | string;
  class_name?: string;
  team?: number | null;
  x: number;
  y: number;
  z?: number;
  t0?: number;
  t1?: number | null;
  radius_m?: number;
  actor_guid?: number | null;
  health?: Array<{ t: number; hp: number }>;
  ammo?: Array<{ t: number; ammo: number }>;
  placed_by?: string | null;
  squad_id?: number | null;
  fob_guid?: number | null;
  spawn_guid?: number | null;
  construction?: Array<{ t: number; cp: number }>;
  /** Enemy siege — HAB blocked. */
  sieged?: Array<{ t: number; v: boolean }>;
  spawn_enabled?: Array<{ t: number; v: boolean }>;
  /** Unlock/activation countdown window (ActivatedTimeStamp). */
  unlocking?: Array<{ t: number; v: boolean }>;
  marker_uid?: number | null;
  marker_asset?: number | null;
};

export type ReplayProjectile = {
  t: number;
  x: number;
  y: number;
  z?: number;
  kind: "grenade" | "smoke" | "mortar" | "at" | "projectile" | string;
};

export type ReplayPayload = {
  id: string;
  title?: string;
  layer: string;
  mapKey?: string;
  map_name?: string;
  duration_ms: number;
  squad_version?: string;
  server?: string;
  recordedAt?: string;
  players: ReplayPlayer[];
  squads?: Array<{
    id?: number | null;
    team_id?: number | null;
    name?: string | null;
    leader_name?: string | null;
  }>;
  tracks: {
    players: ReplayTrack[];
    vehicles: ReplayVehicle[];
  };
  world?: ReplayWorldObj[];
  fx?: {
    projectiles?: ReplayProjectile[];
    hits?: Array<{
      t: number;
      victim: string;
      killer?: string | null;
      damage: number;
      dtype?: number | null;
    }>;
    /** Infantry fire pulses for map waves. */
    shots?: Array<{ t: number; name: string }>;
    /** Mortar fire → impact (purple inbound + yellow boom). */
    mortars?: Array<{
      fire_t: number;
      impact_t: number;
      x: number;
      y: number;
      mx?: number;
      my?: number;
      radius_m?: number;
      team?: number | null;
    }>;
  };
  events: {
    kills: Array<Record<string, unknown>>;
    deployments: Array<Record<string, unknown>>;
    feed?: Array<{
      t: number;
      killer?: string | null;
      victim?: string | null;
      damage?: number | null;
      weapon?: string | null;
      incap?: boolean;
      /** Medic / bandage revive (left = medic, right = patient). */
      revive?: boolean;
      /** World / vehicle feed lines (rally burn, FOB burn, vehicle pen). */
      world?: "rally" | "fob" | "vic_pen" | null;
      team?: number | null;
      squad_id?: number | null;
      label?: string | null;
    }>;
  };
  /** Live ticket timelines keyed by viewer team id ("1" / "2"). */
  tickets?: {
    "1"?: Array<{ t: number; v: number }>;
    "2"?: Array<{ t: number; v: number }>;
  };
  teams?: Array<{
    id?: number | null;
    name?: string | null;
    faction?: string | null;
    tickets?: number | null;
    [k: string]: unknown;
  }>;
};

export type ReplayIndexEntry = {
  id: string;
  title: string;
  layer: string;
  mapKey: string;
  duration_ms: number;
  server?: string;
  recordedAt?: string;
  tracks_players: number;
  players: string[];
};

export type ReplayIndex = {
  version: number;
  matches: ReplayIndexEntry[];
};
