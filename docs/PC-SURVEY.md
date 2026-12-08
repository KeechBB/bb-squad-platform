# Опрос ПК BlackBerry

Сбор железа и часов в Squad у всех игроков клана.

## Ссылка для игроков

https://bb-squad.ru/survey/pc

Нужен вход через Steam и членство в BB на сайте.

## Поля

1. Процессор  
2. Видеокарта  
3. Примерный FPS в Squad  
4. ОЗУ (объём) + тип памяти (DDR4/DDR5…)  
5. Вступление в клан (месяц.год) — подсказка с `ClanMember.joinedAt`  
6. Часы в Squad (из Steam)

## Выгрузка для капитана

На той же странице кнопка **Скачать таблицу CSV** (LEADER / DEPUTY / MAIN / админы).  
Либо: `GET /api/survey/pc?export=1` — в таблице все члены BB; кто не заполнил — строки с пустыми полями и «Заполнил = нет».

CSV с BOM — открывается в Excel напрямую. По запросу «дай таблицу ПК» — скачать CSV и прислать Алексу.

## Техника

- Prisma: `PcSurvey` (1 запись на `User`)  
- API: `src/app/api/survey/pc/route.ts`  
- UI: `src/app/survey/pc` + `PcSurveyForm`
