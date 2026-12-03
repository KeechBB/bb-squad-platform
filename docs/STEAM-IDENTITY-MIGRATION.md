# Миграция идентичности: ник → Steam ID

**Старт:** 2026-12-03  
**Цель:** все факты статистики/истории цепляются к **Steam ID**; ник — только display.

См. также: `ARCHITECTURE-2026-12-03.md`, `.cursor/rules/bb-angel-tag-split.mdc` (частный случай до миграции).

---

## Принцип

| Слой | Было | Станет |
|---|---|---|
| Личность | часто `nick` / `nickKey` | **`steamId` (`7656…`)** |
| Отображение | = ключ | `nick` / клан-тег / декор |
| История профиля | lower(nick) или `angel#steam` | **`s#<steamId>`** при наличии Steam |
| CanonMatchPlayer | unique `(match, nick, …)` | позже unique `(match, steamId, …)` + nick display |
| Лог Die/Wound | жертва только ником | victimSteam через Possess/Team **по времени** |

---

## Фазы

### Фаза 0 — канон (✅ 2026-12-03)

- Этот документ + правило `.cursor/rules/steam-identity-canon.mdc`
- Хелперы `src/lib/playerIdentity.ts`, `scripts/player_identity.py`

### Фаза 1 — фундамент записи (✅ 2026-12-03)

- `profileHistoryKey(nick, steamId)` → при валидном Steam всегда `s#<steam>`
- CW canon write прокидывает `steamId` (раньше терялся)
- В `rp_log_parse`: timed `nick_steam_sightings` для **всех** ников; victimSteam/killerSteam по времени
- `player_key`: при коллизии одного nick_key у ≥2 Steam → ключ `nick#steam` (как angel, но для любого ника)

### Фаза 2 — канон-матчи и табло (✅ 2026-12-03)

- TRAIN `agg_players`: `steamId` с killer/victim Steam на строке табло
- Canon upsert пишет `userId` по steam; backfill: `scripts/backfill_canon_steam.py`
- Unique Prisma `(match, nick, …)` пока оставляем (безопасный переход); steam индексирован

### Фаза 3 — профили dual-read + invalidate (✅ старт 2026-12-03)

- `profileMatchLines`: dual-read `s#steam` + legacy; rebuild чистит legacy stamps
- Инвалидация: `scripts/rebuild_profile_steam_keys.py` (следующий заход в профиль соберёт `s#steam`)
- Public RP ledger keys → `s#steam` (писатель + migrate_public_rp_steam_keys.py); train — тот же player_key

### Фаза 4 — URL и UI (✅ 2026-12-03)

- Канон ссылки `/players/<steamId>`; `/players/<nick>` → 301
- Поиск / фракции / паблик / явка → href по Steam при наличии
- Ник-only ссылки (домашние топы без steam в ряду) всё равно резолвятся через 301

### Фаза 5 — вычистить костыли (✅ старт 2026-12-03)

- `historyKey` angel → `s#steam` (dual-read legacy `angel#`)
- Plain `angel` без Steam: не угадываем Сане (история / display / grind-кредит)
- Spawn-split angel на табло пока остаётся (несколько Steam на один ярлык без steam в строке)

### Фаза PB1 — public RP ledger → Steam (✅ 2026-12-03)

- `player_key` / integrity / hist: `s#steam` + killerKey в событиях
- Миграция диска: `scripts/migrate_public_rp_steam_keys.py`
- Читатели: dual-read `s#steam` + legacy nick; angel spawn-merge только без s#-строки

---

## Ограничения логов Squad

В `Wound()` / `Die()` поле `Player:` = жертва (**ник**).  
`(Online IDs: steam:…)` в той же строке = **киллер**.  
Steam жертвы берём из ближайшего `OnPossess` / `Online IDs` / team-mark **с тем же ником и временем ≤ события**.

---

## Не ломать

- Не wipe kv-cache / ladders
- Не менять unique Prisma в проде без backfill-скрипта
- Не склеивать по plain nick при наличии двух Steam
- Обновы сайта — CHANGELOG + site-releases
- **Исключение:** скрины клановых войн (KV digitization) — ник с табло; просмотр CW в профиле всё равно режется Steam где возможно

## Пересчёт Angel (канон)

`npx tsx scripts/rebalance_angels_steam_canon.ts --since 2026-10-20`  
→ combat/табло/история/профили трёх Steam; нули «был онлайн» без своей карточки больше не пишутся.

---

## Чеклист «готово»

- [x] Новые TRAIN/CW строки всегда с `steamId` где лог позволяет
- [x] Профиль/история читает `s#steam` primary
- [x] Канон URL `/players/<steamId>` + 301 с ника
- [ ] Нет merge двух Steam в одну строку табло (spawn-split ещё нужен)
- [~] Angel: убраны plain-кредиты/угадывание; display-теги + spawn-split остаются
