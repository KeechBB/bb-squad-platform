# Архитектура BlackBerry — снимок на 2026-12-03

**Дата фиксации:** 2026-12-03  
**Владелец:** Keech (Alex)  
**Назначение:** единый обзор архитектуры всего проекта, нюансов данных и тонкостей разработки. Это **снимок на дату**, не живой журнал (журнал — `JOURNAL.md` / `CHANGELOG.md`).

Связанные каноны: `HOSTING.md`, `PROJECT_CONTEXT.md`, `VISION.md`, `ROADMAP.md`, правила `.cursor/rules/*.mdc`, фазовые доки `PHASE*.md`.

---

## 1. Что это за продукт

**BlackBerry Squad** — русскоязычная платформа сообщества Squad: клан BB (Main / Junior), другие кланы, соло-игроки.

Ключевые поверхности:

| Поверхность | URL / путь | Роль |
|---|---|---|
| Платформа (сайт) | https://bb-squad.ru | Steam-аккаунты, профили, тренировки, КВ, фракции, маркет, BP, реплеи |
| Таблица КВ (KV) | https://kv.bb-squad.ru → github.io | Календарь КВ/TRAIN, лестницы, превью, публичная таблица |
| Staging | https://staging.bb-squad.ru | Отдельный код + БД на том же VPS |
| Репо платформы | KeechBB/bb-squad-platform `main` | Код Next.js + Prisma + скрипты |

Термины:

- **TRAIN** — тренировки (TR1…); **CW** — клановые войны; **PUBLIC** — паблик-сервер.
- **RP** — рейтинговая подсистема; **ORR / Fit / PWR** — отображаемые метрики.
- **BBC / B$ ($)** — внутриигровые валюты площадки (монеты / «доллар»).
- **Фракции** — внутриклановая экономика/гонка (не путать с кланом BB как организацией).

---

## 2. Карта репозиториев и дисков

Рабочий корень на ПК: `D:\BlackBerry\Новый Проект Кича\`.

| Путь | Что внутри |
|---|---|
| `platform/` | Основной сайт: Next.js App Router, Prisma, PM2-скрипты, `recruit-bot/`, `data/`, `docs/` |
| `KV/` | Публичная таблица КВ (статический UI + JSON); зеркало на github.io |
| `brand/` | Логотипы BB / Junior (канон: shield + текст, не «ягодка») |
| `bb-replay/` | Захват/формат реплеев (отдельный контур) |
| `maps/`, `карты/` | Карты/архив |
| `sostav/`, `players/`, `recruiting/` | Орг-материалы, не runtime сайта |
| `D:\BlackBerry\backups\` | ZIP-бэкапы кода платформы (+ `.env`) |

**Путаница путей (критично):**

- Локально: `Новый Проект Кича/platform/`
- VPS прод: **`/var/www/bb-squad-platform`** — **не** `/var/www/bb-squad`
- PM2 apps: `bb-squad` (4× cluster), `bb-squad-collector`, `bb-squad-siphon`, `bb-recruit-bot`, `bb-squad-staging`
- Alex **не трогает** SSH/консоль — деплоит и чинит только агент

---

## 3. Стек

- **Next.js 15.5.x** App Router, **React 19**, **TypeScript** (strict в коде; **`typescript.ignoreBuildErrors=true`** в next.config — build ≠ type-safety)
- **NextAuth v4** + `next-auth-steam`, JWT-сессии
- **Prisma 5** + **PostgreSQL** (localhost на plaza)
- UI: plain CSS (`globals.css`, `profile-v2.css`, `mobile.css`), шрифты Manrope/Oxanium; Three.js / globe.gl где нужно
- Python: collector логов, парсеры, publish/repair, рейтинги, recruit-bot (Telegram)
- Деплой: **не** Vercel; Nginx + PM2 на VPS **plaza** `178.72.181.111`
- Schema на проде обычно через **`prisma db push`** (миграции есть, но операционный путь — push)

Node: README ориентирует на 20+; локально у владельца может быть новее.

---

## 4. Хостинг и процессы (plaza)

См. также `HOSTING.md`.

| | |
|---|---|
| IP / host | `178.72.181.111` · `bb-plaza` |
| SSH | `ssh -i ~/.ssh/bb_vps_ed25519 root@178.72.181.111` |
| БД прод | `bb_squad` @ 127.0.0.1 (порт наружу не открывать) |
| БД staging | `bb_squad_staging`, код в `/var/www/bb-squad-platform-staging`, порт **3001** |
| Бэкап БД | `backup-db.sh` 00:00 МСК · полный `backup-full.sh` 00:15 МСК |

**Деплой прод (агент сам по SSH):**

```bash
cd /var/www/bb-squad-platform && git pull && bash scripts/deploy.sh
```

`deploy.sh` — широкая операция: maintenance, preserve runtime data, npm/prisma/build, gate'ы, PM2 restart, warmers, cron, `ensure_runtime_gold.sh`. Не изобретать «быстрый wipe».

Во время деплоя — `maintenance.html` (Nginx на 502/503/504).

---

## 5. Архитектура данных: гибрид Postgres + файлы

Свежий clone **не** воспроизводит прод: нужны БД + runtime JSON/ассеты.

### 5.1 PostgreSQL (истина для аккаунтов и экономики)

Хранит в том числе: User / роли, кланы и фракции, контракты/зарплаты, трансферы, аукцион, банк (кредиты/вклады/касса), маркет (BBC/B$), BP-связанное, CanonMatch(+players), public matches, hit/role events, attendance/reserve/day-off, mail/notices, support, tournaments/bets, ActionLog, Panelka VIP/bans.

Идентичность: **SteamID64** — канон аккаунта. Ники / EOS / алиасы — мосты к логам (`nickIdentity`, `nickCollisions`, `SquadEosSteamMap`).

Роли платформы: `USER | ADMIN | HR | DEPUTY | SUPER_ADMIN`. Отдельно: роли в клане и **seats** во фракции (`LEADER | DEPUTY | MEMBER`). Built-in Steam ID супер-админов (Keech и др.) могут перекрывать stored role.

### 5.2 Файловая «каноника» (KV / ladders / профили)

Платформа читает TRAIN/CW через `kvLocal.ts`: сначала `KV_LOCAL_DIR`, иначе `data/kv-cache`. Remote KV только если `KV_ALLOW_REMOTE=1`.

Критичный runtime на VPS: **`/var/www/bb-squad-platform/data/kv-cache`**

Обязательно живое:

- `data/index.json`, `data/20XX-MM.json` (календари КВ)
- `data/rifle-ladder.json`, `medic-ladder.json`, `lat-ladder.json`
- `assets/kits/*.jpg`
- training calendars / tiers / mvp при наличии

**Запрещено** сносить kv-cache (`rsync --delete`, `git clean`, `rm -rf data/`). UI KV обновлять **точечно**: `index.html`, `app.js`, `app-month.js`, `styles.css`. После любого sync:

```bash
bash scripts/ensure_runtime_gold.sh
```

Перед риском: `bash scripts/save_runtime_gold.sh`.

Календарь месяца — **только merge по `id`** (`merge_month_calendar.py`), не заливать stub поверх live.

### 5.3 Canon matches

- Виды: TRAIN / CW / PUBLIC; источники LOG / SCREENSHOT / IMPORT_JSON
- `matchKey`: `{YYYY-MM-DD}_{serverKey}_{mapStem}_{HHMM}`
- `canonMatchRead.ts` накладывает БД на disk JSON (`BB_CANON_READ`, `BB_VERIFIER_GATE`)

### 5.4 RP — не одна «истина»

- TRAIN slim RP: Postgres first (`trainRp` / `rpDbRead`) → fallback JSON
- PUBLIC slim RP: **сначала** `data/public/rp-ladder.json`, потом DB (`publicRp.ts`)
- Полные леджеры событий часто на диске; профили греются снапшотами (`profileViewSnapshot`, warmers)

Флаги: `BB_RP_DB_READ`, `BB_RP_DB_WRITE`, `BB_CANON_READ`, `BB_VERIFIER_GATE`, `KV_LOCAL_DIR`, `KV_ALLOW_REMOTE`.

### 5.5 Live / SSE

`liveBus.ts` — in-memory bus + `/api/live/*`. При **4 PM2 workers** события не шарятся между процессами: пропуски live — ожидаемый архитектурный предел (клиенты ещё и поллингом).

`prisma.ts`: лимит пула (~4 conn/process, короткий timeout) — не снимать без учёта всех воркеров и collector'ов.

---

## 6. Домены продукта (как устроено)

### 6.1 Auth и middleware

- `src/lib/auth.ts` — Steam upsert User, JWT подгружает поля из PG
- `middleware.ts` — гости на whitelist; API **пропускает** → авторизация **в каждом** handler
- Ingest логов: `SQUAD_INGEST_SECRET` (Bearer / header)

### 6.2 Профили и публичка

- Свой `/profile` — эталон вёрстки (viewport-fit, истории матчей)
- Чужие `/players/[nick]` — чуть другой readonly UX (осознанно)
- Кэш линий: `data/cache/profiles/lines/*.json`
- Нашивки / фоны / шрифты ника — маркет + сток в БД

### 6.3 Тренировки, явка, TR1

- Серверы TR1…; метки on_time / late через снимки/логи
- Публичная явка — hourly МСК (`attendancePublish` / cron)
- Запрос «явка TR1» → **две PNG-карточки** (онлайн по тирам + пробелы), не стена текста (`tr1_yavka_report.py` / `tr1_yavka_png.py`)
- PB1 / Fruit Garden — виджеты онлайна на home (отдельные API статуса)

### 6.4 Клановые войны (CW) и KV

- Букинг: `match.md` + calendar JSON + sync сайта; **не** штамповать MATCHDAY preview PNG без явного запроса
- Победа **встречи** = сумма тикетов **обоих** раундов; **ничьих нет** (`win`/`lose`/`upcoming` only)
- После скринов раундов — digitization в сайт; пост-матчевые expectations-карточки по умолчанию **выключены**
- Скриншоты матчей → skill `screenshot-match-intake`

### 6.5 Фракции и экономика дня

- 5 фракций гонки + Легион (особый контур)
- Казна фракции (B$), личный B$, BBC; дневной гринд TR, ночные ставки, контракты, аукцион новичков
- Переводы $: комиссия в **банк площадки** (5% внутри фракции / 10% в чужую)
- Трансферы между фракциями — отдельный канон (`FACTION-TRANSFERS.md`, окна, локи)
- FAQ менеджмента: `factionFaq.ts` + UI панель

### 6.6 Маркетплейс и банк (актуально на дату)

Маркет: нашивки, фоны, шрифты, кейсы (джекпот), вкладка **Банк**.

**Банк площадки** (`bank.ts`, `bankDeposits.ts`, `MarketBankPanel.tsx`):

- Касса `BankPool` (BBC + $); банкир **Pymba** (Keech — касса/кредиты; % вкладов — только named banker)
- **Кредиты:** пакеты (`BankRateRule`) или «своя сумма» → оффер % → approve; платежи **01:00 МСК**; пропуски казны → аукцион MEMBER; garnish ЗП для бойцов по $
- **Вклады:** пресеты Неделя/Месяц/Сезон; тело → в кассу банка; % платит касса; досрочно = штраф весь накопленный %
- Закрытая история заявок/вкладов: **7 дней**, потом purge
- UI: единый вид игрока и банкира; карточки Вклады/Кредиты; таблица с фильтрами; настройки банкира за ⚙
- **Глава/зам:** для **$** выбирают счёт — личный или казна (вклад: откуда; кредит: куда). BBC всегда личный (у фракции нет BBC-казны)

Кейсы: jackpot pool; шанс джекпота — конфиг (`CASE_JACKPOT_CHANCE_PCT`, на дату снижался до 0.002%).

### 6.7 Battle Pass / турниры / реплеи

- BP сезоны, награды, превью NY — отдельные lib/data
- Турниры + ставки (BBC/B$)
- Реплеи: свой пайплайн canvas/registry; координаты в Unreal cm — см. `BB-REPLAY.md`

### 6.8 Collector / Panelka / Hunt

- `bb-squad-collector` — логи Squad, hit/role, публичка, hunt wound и т.п.
- Panelka VIP / bans / memos — админ-контур серверов
- «No live except hunt» и связанные правила — не путать live-матчи с hunt-only режимами

### 6.9 Recruit-bot

- Python Telegram-бот в `platform/recruit-bot/`; пишет в тот же Postgres
- Орг-стримеры (Shmeliys и т.п.): исключения из «не в ClanMember BB» — `BB-ORG-STREAMERS.md` + `org_exemptions.py`

---

## 7. Структура кода платформы

```
platform/
  src/app/           # страницы + API routes
  src/components/    # UI фич
  src/lib/           # бизнес-логика, DB, KV readers, рейтинги, банк, фракции
  src/hooks/         # polling / live / fit
  prisma/            # schema.prisma
  scripts/           # deploy, collector, gold, publish, QA, repairs
  recruit-bot/       # Telegram recruit
  data/              # runtime + tracked stubs (на проде — живые данные)
  public/            # статика (market-cases, market-bank art, …)
  docs/              # канон и фазовые доки
  ecosystem.config.cjs
```

Паттерн: **тонкий route** → **толстый `src/lib/*`** → Prisma / disk. UI почти всегда `"use client"` панели.

API маркет/банк: `/api/bb-coins/*` (auth через `bbCoinMarketAuth` / session).

---

## 8. Процесс разработки и агента (тонкости)

1. **Прод-баги:** чинить → commit нужных файлов → `git push origin main` → SSH deploy **без** вопросов «закоммитить?».
2. **CHANGELOG:** любая видимая обнова сайта — запись сверху в `docs/CHANGELOG.md` + `src/data/site-releases.json` (правило changelog-announce). Залив матчей / пересчёт RP сами по себе — не обнова.
3. **Не коммитить** `.env`, ключи Steam, секреты.
4. **Не** force-push main; **не** `git reset --hard` на VPS без preserve + gold.
5. Документы VISION/ROADMAP/старые DEPLOY могут описывать Neon/Timeweb/Vercel — **не** считать их текущим хостингом; истина — `HOSTING.md` + код + VPS.
6. `next build` может проходить при существующих TS-ошибках — для качества гонять `tsc` / точечный lint отдельно.
7. Python зависимости разнесены: `scripts/requirements-squad-collector.txt`, `recruit-bot/requirements.txt`.
8. Локальная разработка: свой Postgres + `.env` (`DATABASE_URL`, `NEXTAUTH_*`, `STEAM_API_KEY`). Полный offline-mode продакшена нет; есть isolated `preview/mobile` для UI.

---

## 9. Известные ловушки (короткий чеклист)

| Ловушка | Как правильно |
|---|---|
| Снести kv-cache / ladders stub'ами | Только точечный UI + `ensure_runtime_gold.sh` |
| Overwrite month calendar | Merge по id; сравнить `len(matches)` |
| Путать `/var/www/bb-squad` и `…-platform` | Только `bb-squad-platform` |
| Ничья в КВ-встрече | Запрещена; победа по сумме тикетов |
| Банк вкладов «завис» | Не рекурсировать `ensureDepositPresets` ↔ `listDepositPresets` |
| Live SSE «пропал» | 4 воркера PM2, in-memory bus |
| Публичный RP «не тот» | Public ladder JSON precedence |
| Фракционный BBC | Нет казны BBC — только $ |
| MATCHDAY PNG / expectations | Не делать без явного запроса Alex |
| Финансы Alex | Только private store; не в репо/CHANGELOG/KV |

---

## 10. Версии и соседние снимки

- Живой контекст (EN, обновлять по ходу): `PROJECT_CONTEXT.md` (last reviewed ранее 2026-11-08 — **этот файл новее по охвату на 2026-12-03**).
- Обновы продукта: `CHANGELOG.md` (на дату: банк UI 1.3.114–1.3.117 и ранее).
- Хостинг: `HOSTING.md`.
- Фазы миграции статистики: `PHASE0`…`PHASE10`.

---

## 11. Краткая схема потоков

```
Squad servers / logs
        │
        ▼
collector / ingest API ──► Postgres (sessions, hits, roles, public)
        │
        ├──► canon builders / RP scripts ──► PG slim + disk ledgers + kv-cache ladders
        │
        ▼
Next.js (bb-squad ×4) ◄── Steam Auth
        │
        ├── pages/API (профили, фракции, маркет, банк, CW book…)
        ├── reads kv-cache / public JSON / profile cache
        └── writes PG (экономика, банк, mail, attendance admin…)

KV github.io ◄── publish/merge from agents & scripts (calendars, previews)
recruit-bot ──► Postgres (заявки/исключения)
```

---

### Идентичность (дополнение 2026-12-03 вечер)

Стартовала миграция **Steam-first**: `docs/STEAM-IDENTITY-MIGRATION.md`.  
Ключ истории → `s#<steamId>`; timed sightings в `rp_log_parse`; CW canon пишет `steamId`.

---

*Конец снимка 2026-12-03. При крупных архитектурных сдвигах — новый датированный файл `ARCHITECTURE-YYYY-MM-DD.md` или обновление этого с новой датой в шапке + строка в JOURNAL.*
