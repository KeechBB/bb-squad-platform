"use client";

import Link from "next/link";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AdminUsersTable, type AdminUserRow } from "@/components/AdminUsersTable";
import { AdminJournalPanel } from "@/components/AdminJournalPanel";
import { AdminVisitsPanel } from "@/components/AdminVisitsPanel";
import { AdminReservePanel } from "@/components/AdminReservePanel";
import { AdminUpdatesPanel } from "@/components/AdminUpdatesPanel";
import { AdminFactionLogPanel } from "@/components/AdminFactionLogPanel";
import { AdminLoadPanel } from "@/components/AdminLoadPanel";
import { AdminMailPanel } from "@/components/AdminMailPanel";
import { AdminMarketLogPanel } from "@/components/AdminMarketLogPanel";
import { AdminFxLogPanel } from "@/components/AdminFxLogPanel";
import { AdminCasesLogPanel } from "@/components/AdminCasesLogPanel";
import { AdminSeedVipLogPanel } from "@/components/AdminSeedVipLogPanel";
import { AdminBdTransferLogPanel } from "@/components/AdminBdTransferLogPanel";
import { AdminTransfersPanel } from "@/components/AdminTransfersPanel";
import { AdminModLogPanel } from "@/components/AdminModLogPanel";
import { AdminAutomodLogPanel } from "@/components/AdminAutomodLogPanel";
import { AdminReportsPanel } from "@/components/AdminReportsPanel";
import { AdminPublicVipsPanel } from "@/components/AdminPublicVipsPanel";
import { AdminPublicCamerasPanel } from "@/components/AdminPublicCamerasPanel";
import { AdminServerBansPanel } from "@/components/AdminServerBansPanel";
import { AdminPb1AnalyticsPanel } from "@/components/AdminPb1AnalyticsPanel";
import { AdminClanVipPanel } from "@/components/AdminClanVipPanel";
import { AdminVipPurchaseLogPanel } from "@/components/AdminVipPurchaseLogPanel";
import type { AppRole } from "@/lib/roles";

type Props = {
  users: AdminUserRow[];
  roleOptions: AppRole[];
  actorRole: AppRole;
  /** Заходы на сайт — Keech / Зам / HR / паблик */
  showSiteVisits: boolean;
  /** Вкладка резерва — Keech / Зам / HR */
  showReserve: boolean;
  /** Письмо — Keech / Зам / HR */
  showMail: boolean;
  /** Лог VIP за SEED — Keech / Зам / HR */
  showSeedVipLog: boolean;
  /** Лог покупок VIP за ₽ — Keech / Зам / HR */
  showVipPurchaseLog: boolean;
  /** Серверы (panelka) */
  showServers: boolean;
  /** Трансферы фракций — только Keech (builtin super) */
  showTransfers: boolean;
  /** Админ/мод паблика: только users / journal / servers / visits / load / modlog */
  publicLimited?: boolean;
  /** Модератор тренировочных: только серверы TR2–TR5 + лог/камеры TR */
  trainingLimited?: boolean;
};

type Tab =
  | "users"
  | "journal"
  | "tournaments"
  | "visits"
  | "reserve"
  | "updates"
  | "factions"
  | "load"
  | "mail"
  | "market"
  | "fx"
  | "cases"
  | "seedvip"
  | "bdlog"
  | "transfers"
  | "modlog"
  | "automod"
  | "reports"
  | "vips"
  | "cameras"
  | "serverbans"
  | "analytics"
  | "clanvip"
  | "vippays";

type MenuItem =
  | { kind: "tab"; tab: Tab; label: string }
  | { kind: "link"; href: string; label: string };

const TAB_LEAD: Record<Tab, string> = {
  users: "Пользователи платформы. Кликни по нику — правка анкеты и аватара.",
  journal:
    "Накопительный журнал: роли, клан, профиль, тикеты поддержки и турниры.",
  tournaments:
    "Все движения по вкладке Турниры: команды, приглашения, роли, лого, заявки на кубок.",
  visits:
    "Кто заходит на сайт, где сидит, куда тыкает. Keech / Зам / HR. Не путать с посещаемостью TR1.",
  reserve:
    "Выходной (1–3 дня) и резерв (от 4 дней): состав BB, выдача/снятие задним числом, календарь, история.",
  updates:
    "Логи обновлений сайта: дата, Beta-версия и что добавили для игроков.",
  factions:
    "Лог фракций: кто кого добавил или исключил. При исключении — обязательная причина.",
  load: "Нагрузка plaza: CPU, RAM, NVMe + GameState 64 КБ (~8с). Фильтры Минуты / Часы / Дни.",
  mail: "Письмо в почту профиля: от разработчика, администрации, отдела кадров или со своей подписью.",
  market:
    "Лог торговой площадки: покупки и продажи нашивок, фонов и шрифтов — время, ник, цена BBC.",
  fx: "Лог обмена валюты: кто менял BBC ↔ B$, когда, сколько и по какому курсу.",
  cases:
    "Лог кейсов Сада: открытия, списания BBC/$, дроп и оценка продажи с площадки.",
  seedvip:
    "Покупки VIP за SEED: ник, фракция, порог, сервер (PB1/PB2) и срок. Keech / Зам / HR.",
  bdlog:
    "Лог переводов B$: игрок→игрок, взносы/выводы казны, подарки. Поиск по нику, сортировка по дате, по 50 строк.",
  transfers:
    "Трансферное окно фракций: открыть/закрыть, даты паузы, прогон гринда Черничных Долларов с тренировок.",
  modlog:
    "Лог всех админов и модераторов паблика: кто кого кикнул/забанил/варнул и когда. Кликни ник — карточка игрока.",
  automod:
    "Глаз бога (PB1+PB2): время, кто, действие, причина, правило, улики. Кики/баны автомода и ТК-хиты для разбора.",
  reports:
    "Жалобы с PB1/PB2: игроки пишут !r ник причина. Кто написал и на кого — клик открывает карточку.",
  vips:
    "Випки паблика (QueuePriority): действующие приоритеты очереди, поиск, выдача со сроком и кто выдал.",
  cameras:
    "Камеры (Cameraman): кто получил freecam, кто выдал, поиск и снятие из Admins.cfg.",
  serverbans:
    "Баны серверов из Bans.cfg: список, поиск, выдача со сроком и снятие бана.",
  analytics:
    "Аналитика PB1/PB2: онлайн по часам, уникальные и новые Steam ID, средний подъём сервера.",
  clanvip:
    "Вип для кланов: кому главе/заму можно выдавать QueuePriority с сайта. BB и HIVE — на все сервера, остальные — только PB1.",
  vippays:
    "Покупки VIP за ₽: кто, когда, тариф, сумма, статус оплаты (ожидает / оплачено / не прошло), InvId Robokassa. Keech / Зам / HR.",
};

const PUBLIC_TABS: Tab[] = [
  "users",
  "journal",
  "visits",
  "load",
  "modlog",
  "automod",
  "reports",
  "vips",
  "cameras",
  "serverbans",
  "analytics",
];

const TRAINING_TABS: Tab[] = ["modlog", "cameras"];

const SERVER_TABS: Tab[] = [
  "vips",
  "cameras",
  "modlog",
  "automod",
  "reports",
  "serverbans",
  "analytics",
];
const LOG_TABS: Tab[] = [
  "factions",
  "cases",
  "seedvip",
  "updates",
  "tournaments",
  "market",
  "fx",
  "bdlog",
];
const MANAGE_TABS: Tab[] = [
  "load",
  "visits",
  "mail",
  "reserve",
  "clanvip",
  "vippays",
];

function readTab(
  allowVisits: boolean,
  allowReserve: boolean,
  allowTransfers: boolean,
  allowMail: boolean,
  allowSeedVipLog: boolean,
  allowVipPurchaseLog: boolean,
  publicLimited: boolean,
  trainingLimited: boolean
): Tab {
  if (typeof window === "undefined") return trainingLimited ? "modlog" : "users";
  const t = new URLSearchParams(window.location.search).get("tab");
  if (trainingLimited) {
    if (t === "modlog" || t === "cameras") return t;
    return "modlog";
  }
  if (publicLimited) {
    if (
      t === "journal" ||
      t === "users" ||
      t === "load" ||
      t === "modlog" ||
      t === "automod" ||
      t === "reports" ||
      t === "vips" ||
      t === "cameras" ||
      t === "serverbans" ||
      t === "analytics"
    )
      return t;
    if (t === "visits" && allowVisits) return "visits";
    return "users";
  }
  if (
    t === "journal" ||
    t === "tournaments" ||
    t === "users" ||
    t === "updates" ||
    t === "factions" ||
    t === "load" ||
    t === "market" ||
    t === "fx" ||
    t === "cases" ||
    t === "bdlog" ||
    t === "modlog" ||
    t === "automod" ||
    t === "reports" ||
    t === "vips" ||
    t === "cameras" ||
    t === "serverbans" ||
    t === "analytics" ||
    t === "clanvip"
  )
    return t;
  if (t === "tiers") return "factions";
  if (t === "seedvip" && allowSeedVipLog) return "seedvip";
  if (t === "vippays" && allowVipPurchaseLog) return "vippays";
  if (t === "mail" && allowMail) return "mail";
  if (t === "visits" && allowVisits) return "visits";
  if (t === "reserve" && allowReserve) return "reserve";
  if (t === "transfers" && allowTransfers) return "transfers";
  if (t === "hunt") return "users";
  return "users";
}

function AdminTabMenu({
  label,
  tone,
  active,
  items,
  currentTab,
  onSelectTab,
}: {
  label: string;
  tone: "servers" | "logs" | "manage";
  active: boolean;
  items: MenuItem[];
  currentTab: Tab;
  onSelectTab: (tab: Tab) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!items.length) return null;

  return (
    <div className={`admin-tab-menu ${open ? "is-open" : ""}`} ref={rootRef}>
      <button
        type="button"
        className={`admin-tab admin-tab-group admin-tab-group--${tone}${
          active ? " active" : ""
        }`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((v) => !v)}
      >
        {label}
        <span className="admin-tab-caret" aria-hidden>
          ▾
        </span>
      </button>
      {open ? (
        <div className="admin-tab-dropdown" id={menuId} role="menu">
          {items.map((item) => {
            if (item.kind === "link") {
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  role="menuitem"
                  className="admin-tab-dropdown-item"
                  onClick={() => setOpen(false)}
                >
                  {item.label}
                </Link>
              );
            }
            const isOn = currentTab === item.tab;
            return (
              <button
                key={item.tab}
                type="button"
                role="menuitem"
                className={`admin-tab-dropdown-item${isOn ? " is-on" : ""}`}
                onClick={() => {
                  onSelectTab(item.tab);
                  setOpen(false);
                }}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function SubTabs({
  items,
  currentTab,
  onSelectTab,
}: {
  items: MenuItem[];
  currentTab: Tab;
  onSelectTab: (tab: Tab) => void;
}) {
  const tabItems = items.filter((i): i is Extract<MenuItem, { kind: "tab" }> => i.kind === "tab");
  const linkItems = items.filter((i): i is Extract<MenuItem, { kind: "link" }> => i.kind === "link");
  if (!tabItems.length && !linkItems.length) return null;
  return (
    <div className="admin-subtabs" role="tablist" aria-label="Подразделы">
      {linkItems.map((item) => (
        <Link key={item.href} href={item.href} className="admin-tab admin-subtab">
          {item.label}
        </Link>
      ))}
      {tabItems.map((item) => (
        <button
          key={item.tab}
          type="button"
          className={`admin-tab admin-subtab${currentTab === item.tab ? " active" : ""}`}
          onClick={() => onSelectTab(item.tab)}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

export function AdminShell({
  users,
  roleOptions,
  actorRole,
  showSiteVisits,
  showReserve,
  showMail,
  showSeedVipLog,
  showVipPurchaseLog,
  showServers,
  showTransfers,
  publicLimited = false,
  trainingLimited = false,
}: Props) {
  const staffLimited = publicLimited || trainingLimited;
  const [tab, setTab] = useState<Tab>(trainingLimited ? "modlog" : "users");
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setTab(
      readTab(
        showSiteVisits,
        showReserve,
        showTransfers,
        showMail,
        showSeedVipLog,
        showVipPurchaseLog,
        publicLimited,
        trainingLimited
      )
    );
    setHydrated(true);
  }, [
    showSiteVisits,
    showReserve,
    showTransfers,
    showMail,
    showSeedVipLog,
    showVipPurchaseLog,
    publicLimited,
    trainingLimited,
  ]);

  useEffect(() => {
    if (!hydrated) return;
    if (trainingLimited && !TRAINING_TABS.includes(tab)) {
      setTab("modlog");
      return;
    }
    if (publicLimited && !PUBLIC_TABS.includes(tab)) {
      setTab("users");
      return;
    }
    if (tab === "visits" && !showSiteVisits) {
      setTab("users");
      return;
    }
    if (tab === "reserve" && !showReserve) {
      setTab("users");
      return;
    }
    if (tab === "transfers" && !showTransfers) {
      setTab("users");
      return;
    }
    if (tab === "mail" && !showMail) {
      setTab("users");
      return;
    }
    if (tab === "seedvip" && !showSeedVipLog) {
      setTab("users");
      return;
    }
    if (tab === "vippays" && !showVipPurchaseLog) {
      setTab("users");
      return;
    }
    const url = new URL(window.location.href);
    url.searchParams.set("tab", tab);
    window.history.replaceState(
      null,
      "",
      `${url.pathname}?${url.searchParams.toString()}`
    );
  }, [
    tab,
    hydrated,
    showSiteVisits,
    showReserve,
    showTransfers,
    showMail,
    showSeedVipLog,
    showVipPurchaseLog,
    publicLimited,
    trainingLimited,
  ]);

  const serversItems: MenuItem[] = showServers
    ? trainingLimited
      ? [
          { kind: "link", href: "/admin/panelka", label: "Серверы TR2–TR5" },
          { kind: "tab", tab: "modlog", label: "Лог модерации" },
          { kind: "tab", tab: "cameras", label: "Камеры (TR)" },
        ]
      : [
          { kind: "tab", tab: "vips", label: "Випки с паблика" },
          { kind: "tab", tab: "cameras", label: "Камеры (лог)" },
          { kind: "tab", tab: "modlog", label: "Лог модерации" },
          { kind: "tab", tab: "automod", label: "Глаз бога" },
          { kind: "tab", tab: "reports", label: "Жалобы" },
          { kind: "link", href: "/admin/panelka", label: "Серверы" },
          { kind: "tab", tab: "serverbans", label: "Баны серверов" },
          { kind: "tab", tab: "analytics", label: "Аналитика" },
        ]
    : [];

  const logsItems: MenuItem[] = !staffLimited
    ? [
        { kind: "tab", tab: "factions", label: "Лог фракций" },
        { kind: "tab", tab: "cases", label: "Лог кейсов" },
        ...(showSeedVipLog
          ? ([{ kind: "tab", tab: "seedvip", label: "Лог VIP за SEED" }] as MenuItem[])
          : []),
        { kind: "tab", tab: "updates", label: "Лог обновлений" },
        { kind: "tab", tab: "tournaments", label: "Лог турниров" },
        { kind: "tab", tab: "market", label: "Лог магазина" },
        { kind: "tab", tab: "fx", label: "Лог обмена валюты" },
        { kind: "tab", tab: "bdlog", label: "Лог переводов" },
      ]
    : [];

  const manageItems: MenuItem[] = trainingLimited
    ? []
    : [
        { kind: "tab", tab: "load", label: "Нагрузка" },
        ...(showSiteVisits
          ? ([{ kind: "tab", tab: "visits", label: "Заходы на сайт" }] as MenuItem[])
          : []),
        ...(!staffLimited && showMail
          ? ([{ kind: "tab", tab: "mail", label: "Письмо" }] as MenuItem[])
          : []),
        ...(showReserve
          ? ([{ kind: "tab", tab: "reserve", label: "Резерв" }] as MenuItem[])
          : []),
        ...(!staffLimited
          ? ([{ kind: "tab", tab: "clanvip", label: "Вип для кланов" }] as MenuItem[])
          : []),
        ...(showVipPurchaseLog
          ? ([{ kind: "tab", tab: "vippays", label: "Покупки VIP" }] as MenuItem[])
          : []),
      ];

  const activeGroup: "servers" | "logs" | "manage" | null = SERVER_TABS.includes(tab)
    ? "servers"
    : LOG_TABS.includes(tab)
      ? "logs"
      : MANAGE_TABS.includes(tab)
        ? "manage"
        : null;

  const activeGroupItems =
    activeGroup === "servers"
      ? serversItems
      : activeGroup === "logs"
        ? logsItems
        : activeGroup === "manage"
          ? manageItems
          : [];

  let content: ReactNode = null;
  if (tab === "users" && !trainingLimited) {
    content = (
      <AdminUsersTable
        initialUsers={users}
        roleOptions={roleOptions}
        actorRole={actorRole}
      />
    );
  } else if (!staffLimited && tab === "reserve" && showReserve) {
    content = <AdminReservePanel />;
  } else if (tab === "journal" && !trainingLimited) {
    content = <AdminJournalPanel />;
  } else if (!staffLimited && tab === "tournaments") {
    content = (
      <AdminJournalPanel
        fixedCategory="tournament"
        title="Журнал турниров"
        emptyHint="Пока нет записей. Сюда попадают создание/роспуск команд, приглашения, роли, лого и заявки на кубок."
        searchPlaceholder="Ник, тег команды, заявка…"
      />
    );
  } else if (!staffLimited && tab === "factions") {
    content = <AdminFactionLogPanel />;
  } else if (!staffLimited && tab === "market") {
    content = <AdminMarketLogPanel />;
  } else if (!staffLimited && tab === "fx") {
    content = <AdminFxLogPanel />;
  } else if (!staffLimited && tab === "cases") {
    content = <AdminCasesLogPanel />;
  } else if (!staffLimited && tab === "seedvip" && showSeedVipLog) {
    content = <AdminSeedVipLogPanel />;
  } else if (!staffLimited && tab === "bdlog") {
    content = <AdminBdTransferLogPanel />;
  } else if (!staffLimited && tab === "updates") {
    content = <AdminUpdatesPanel />;
  } else if (!staffLimited && tab === "mail" && showMail) {
    content = <AdminMailPanel />;
  } else if (tab === "visits" && showSiteVisits && !trainingLimited) {
    content = <AdminVisitsPanel />;
  } else if (tab === "modlog" && showServers) {
    content = <AdminModLogPanel />;
  } else if (tab === "automod" && showServers && !trainingLimited) {
    content = <AdminAutomodLogPanel />;
  } else if (tab === "reports" && showServers && !trainingLimited) {
    content = <AdminReportsPanel />;
  } else if (tab === "vips" && showServers && !trainingLimited) {
    content = <AdminPublicVipsPanel />;
  } else if (tab === "cameras" && showServers) {
    content = <AdminPublicCamerasPanel />;
  } else if (tab === "serverbans" && showServers && !trainingLimited) {
    content = <AdminServerBansPanel />;
  } else if (tab === "analytics" && showServers && !trainingLimited) {
    content = <AdminPb1AnalyticsPanel />;
  } else if (!staffLimited && tab === "transfers" && showTransfers) {
    content = <AdminTransfersPanel />;
  } else if (tab === "load" && !trainingLimited) {
    content = <AdminLoadPanel />;
  } else if (!staffLimited && tab === "clanvip") {
    content = <AdminClanVipPanel />;
  } else if (!staffLimited && tab === "vippays" && showVipPurchaseLog) {
    content = <AdminVipPurchaseLogPanel />;
  }

  const pageClass =
    tab === "users"
      ? "admin-page admin-users-wide-page"
      : SERVER_TABS.includes(tab)
        ? "admin-page admin-panelka-wide-page"
        : "admin-page";

  return (
    <main className={pageClass}>
      <section className="hero">
        <p className="eyebrow">админ</p>
        <h1>Панель</h1>
        <p className="lead">
          {trainingLimited
            ? "Модератор тренировочных: TR2–TR5. Паблик и TR1 недоступны."
            : TAB_LEAD[tab]}
        </p>
        {!staffLimited ? (
          <div className="admin-export-row">
            <a
              className="btn primary admin-export-btn"
              href="/api/admin/users/export"
              download
            >
              Выгрузить пользователей в Excel
            </a>
            <span className="muted admin-export-hint">
              № · Ник · Имя · Steam ID · Резерв / не резерв
            </span>
          </div>
        ) : null}
        <div className="admin-tabs" role="tablist">
          {!trainingLimited ? (
            <button
              type="button"
              className={`admin-tab ${tab === "users" ? "active" : ""}`}
              onClick={() => setTab("users")}
            >
              Пользователи
            </button>
          ) : null}
          {!trainingLimited ? (
            <button
              type="button"
              className={`admin-tab ${tab === "journal" ? "active" : ""}`}
              onClick={() => setTab("journal")}
            >
              Журнал действий
            </button>
          ) : null}
          {!staffLimited && showTransfers ? (
            <button
              type="button"
              className={`admin-tab ${tab === "transfers" ? "active" : ""}`}
              onClick={() => setTab("transfers")}
            >
              Трансферы
            </button>
          ) : null}

          <AdminTabMenu
            label={
              trainingLimited
                ? "Тренировочные TR2–TR5"
                : "Панель Управления Серверами"
            }
            tone="servers"
            active={activeGroup === "servers"}
            items={serversItems}
            currentTab={tab}
            onSelectTab={setTab}
          />
          {!trainingLimited ? (
            <AdminTabMenu
              label="Логи BlackBerry"
              tone="logs"
              active={activeGroup === "logs"}
              items={logsItems}
              currentTab={tab}
              onSelectTab={setTab}
            />
          ) : null}
          {!trainingLimited ? (
            <AdminTabMenu
              label="Упр. BlackBerry"
              tone="manage"
              active={activeGroup === "manage"}
              items={manageItems}
              currentTab={tab}
              onSelectTab={setTab}
            />
          ) : null}
        </div>
        {activeGroup && activeGroupItems.length ? (
          <SubTabs items={activeGroupItems} currentTab={tab} onSelectTab={setTab} />
        ) : null}
        <p style={{ marginTop: 12 }}>
          <Link className="kv-link" href="/profile">
            ← В профиль
          </Link>
        </p>
      </section>

      {content}
    </main>
  );
}
