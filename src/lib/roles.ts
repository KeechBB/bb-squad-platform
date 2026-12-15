export type AppRole =
  | "USER"
  | "ADMIN"
  | "HR"
  | "DEPUTY"
  | "SUPER_ADMIN"
  | "PUBLIC_ADMIN"
  | "PUBLIC_MOD"
  | "TRAINING_MOD";

export const ROLE_LABELS: Record<AppRole, string> = {
  USER: "Игрок",
  ADMIN: "Админ",
  HR: "HR",
  DEPUTY: "Зам. главного админа",
  SUPER_ADMIN: "Главный админ",
  PUBLIC_ADMIN: "Администратор паблика",
  PUBLIC_MOD: "Модератор паблика",
  TRAINING_MOD: "Модератор тренировочных",
};

/** Сервера, которыми может управлять модератор тренировочных (TR5 offline) */
export const TRAINING_MOD_KEYS = ["TR2", "TR3", "TR4"] as const;

export type TrainingModKey = (typeof TRAINING_MOD_KEYS)[number];

export function roleLabel(role: AppRole): string {
  return ROLE_LABELS[role] || role;
}

export function parseRole(v: string): AppRole | null {
  const u = v.trim().toUpperCase();
  if (u === "USER") return "USER";
  if (u === "ADMIN") return "ADMIN";
  if (u === "HR") return "HR";
  if (u === "DEPUTY") return "DEPUTY";
  if (u === "SUPER_ADMIN") return "SUPER_ADMIN";
  if (u === "PUBLIC_ADMIN") return "PUBLIC_ADMIN";
  if (u === "PUBLIC_MOD") return "PUBLIC_MOD";
  if (u === "TRAINING_MOD") return "TRAINING_MOD";
  return null;
}

/** Роли, которые актор может выставить цели */
export function assignableRoles(actor: AppRole): AppRole[] {
  if (actor === "SUPER_ADMIN" || actor === "DEPUTY") {
    return [
      "USER",
      "ADMIN",
      "HR",
      "DEPUTY",
      "PUBLIC_ADMIN",
      "PUBLIC_MOD",
      "TRAINING_MOD",
    ];
  }
  if (actor === "HR") {
    return ["USER", "ADMIN", "PUBLIC_ADMIN", "PUBLIC_MOD", "TRAINING_MOD"];
  }
  if (actor === "ADMIN") {
    return ["USER"];
  }
  return [];
}

/** Доступ к панели серверов (/admin/panelka) */
export function canAccessPanelka(role: AppRole | null | undefined): boolean {
  return (
    role === "SUPER_ADMIN" ||
    role === "DEPUTY" ||
    role === "HR" ||
    role === "PUBLIC_ADMIN" ||
    role === "PUBLIC_MOD" ||
    role === "TRAINING_MOD"
  );
}

/** Только паблик-роли (урезанная админка) */
export function isPublicPanelRole(role: AppRole | null | undefined): boolean {
  return role === "PUBLIC_ADMIN" || role === "PUBLIC_MOD";
}

/** Модератор тренировочных чужих кланов — только TR2–TR4 */
export function isTrainingPanelRole(role: AppRole | null | undefined): boolean {
  return role === "TRAINING_MOD";
}

/** Урезанный штаб: паблик или тренировочные (не полный админ-API) */
export function isLimitedStaffRole(role: AppRole | null | undefined): boolean {
  return isPublicPanelRole(role) || isTrainingPanelRole(role);
}

/**
 * Какие сервера видны/доступны в panelka.
 * `null` = все (TR1–TR4 + PB1/PB2).
 */
export function panelkaAllowedKeys(
  role: AppRole | null | undefined
): readonly string[] | null {
  if (isTrainingPanelRole(role)) return TRAINING_MOD_KEYS;
  return null;
}

export function canUsePanelkaKey(
  role: AppRole | null | undefined,
  key: string
): boolean {
  const allowed = panelkaAllowedKeys(role);
  if (!allowed) return true;
  return allowed.includes(String(key || "").trim().toUpperCase());
}

/**
 * Вкладки паблик-админа/модера:
 * Пользователи · Журнал · Серверы · Заходы · Нагрузка · Лог модерации · Випки · Баны
 */
export function publicStaffTabs(role: AppRole | null | undefined): boolean {
  return isPublicPanelRole(role);
}
