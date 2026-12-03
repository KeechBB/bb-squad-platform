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

### Фаза 1 — фундамент записи (✅ старт 2026-12-03)

- `profileHistoryKey(nick, steamId)` → при валидном Steam всегда `s#<steam>`
- CW canon write прокидывает `steamId` (раньше терялся)
- В `rp_log_parse`: timed `nick_steam_sightings` для **всех** ников; victimSteam/killerSteam по времени
- `player_key`: при коллизии одного nick_key у ≥2 Steam → ключ `nick#steam` (как angel, но для любого ника)

### Фаза 2 — канон-матчи и табло

- Scoreboard JSON: `steamId` обязателен на новой строке; без Steam — не кредитовать гринд при коллизии
- Prisma: постепенно unique по steam; backfill `CanonMatchPlayer.steamId` / `userId`
- `ensure_angel_boards` обобщить → `ensure_steam_boards` (angel остаётся частным heal)

### Фаза 3 — RP / ladder / профили

- Пересборка ProfileMatchLine / stamps на `s#steam`
- Public/train RP ledger keys → steam
- Dual-read на переходный период (steam key → fallback nick)

### Фаза 4 — URL и UI

- Канон ссылки `/players/<steamId>` (ник → резолв)
- Поиск по нику = lookup Steam, не merge строк

### Фаза 5 — вычистить костыли

- Упростить angel-only ветки там, где общий steam-path покрывает
- Удалить plain-`angel` кредиты без steam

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

---

## Чеклист «готово»

- [ ] Новые TRAIN/CW строки всегда с `steamId` где лог позволяет
- [ ] Профиль/история читает `s#steam` primary
- [ ] Нет merge двух Steam в одну строку табло
- [ ] Angel больше не нуждается в отдельной магии (кроме display-тегов)
