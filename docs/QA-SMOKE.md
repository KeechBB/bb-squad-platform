# QA smoke (картинка в Cursor)

Минимальный прогон после деплоя / спорной правки. Результат — PNG в чат.

## Запуск

```bash
cd platform
npm run test:smoke
```

Картинка: `qa/previews/latest-smoke.png` (+ датированная копия).  
JSON: `qa/last-results.json`.

### Один раз: сохранить Steam-сессию (для автотеста выходного)

```bash
npm run test:auth:save
```

Откроется браузер → войди через Steam на `/profile` → скрипт сам пишет `qa/auth/storage.json` (в git не попадает).  
После этого `npm run test:smoke` гоняет ещё API+UI round-trip выходного (взял → алерт → снял).

Опционально другой хост:

```bash
set SMOKE_BASE_URL=http://localhost:3000
npm run test:smoke
```

## Что проверяет сейчас

| Сценарий | Зачем |
|---|---|
| Unit: причины выходного/резерва | Не отъедет resolveAbsenceReason |
| Главная /public /profile (гость) | Нет 500, страница живая |
| `GET /api/profile/shell` без сессии → 401 | API не «открытый» |
| `GET /api/public/site-version` | Версия патчноутов на месте |
| Auth API/UI выходной (если есть storage) | Заявка принята → статус → снять |

## Ручной чеклист (если нет storage, 2 мин)

1. Залогинься → `/profile` → календарь.
2. Выходной или резерв → алерт «Заявка принята» → Ок → reload → статус виден.
3. Выйти из резерва/выходного → снова алерт → статус снят.
4. История тренировок: Дата / Карта / Счёт / Результат / Ресы / Ноки / Килы / Смерти.

## Как смотреть в Cursor

Агент после `npm run test:smoke` читает `qa/previews/latest-smoke.png` и кидает картинку в чат.
