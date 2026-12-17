#!/usr/bin/env python3
"""Public auto-mod «Глаз бога» — see docs/PB1-AUTOMOD.md.

Runs inside bb_panelka_agent on the game host for PB1/TPUB1 and PB2/TPUB2.
Immunity: Keech + Shmeliys (IMMUNE_STEAMS). Ladder bans need reports; chat/log → Kick.
CANON PIN (do not drift):
  - TK burst: 2 TK ≤30s → kick (TK_KICK_N / TK_BURST_SEC)
  - TK accum: 3rd TK even if gaps >30s → kick (TK_ACCUM_KICK_N=3, log 1/3)
  - Any 3rd automod kick / 24h → ban 1d (DAILY_KICK_*)
  - Every evidence / kick / ban → staff-log
Exceptions: forbidden nick 3rd reconnect → ban 1d.
"""
from __future__ import annotations

import json
import os
import re
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable

MSK = timezone(timedelta(hours=3))

# Per-server instances: PB1 + PB2 (legacy names kept for assert/canon scripts)
AUTOMOD_KEY = "PB1"
HOST_DIR = "TPUB1"
AUTOMOD_HOSTS = {"PB1": "TPUB1", "PB2": "TPUB2"}
KEECH_STEAM = "76561198028435874"
# CANON PIN: полный иммунитет автомода (как Keech) — не вырезать при деплое
SHMELIYS_STEAM = "76561199421997729"
IMMUNE_STEAMS = frozenset({KEECH_STEAM, SHMELIYS_STEAM})
STATE_PATH = Path("/home/squad/bb-automod-state.json")  # PB1 legacy path
LOG_PATH = Path("/home/squad/bb-automod.jsonl")  # shared PB1+PB2 (row.key)
SQUAD_LOG = Path(f"/home/squad/servers/{HOST_DIR}/SquadGame/Saved/Logs/SquadGame.log")
_LOG_LOCK = threading.Lock()


def state_path_for(key: str) -> Path:
    """PB1 keeps legacy path; PB2+ get bb-automod-state-<KEY>.json."""
    k = (key or "PB1").strip().upper()
    if k == "PB1":
        return STATE_PATH
    return Path(f"/home/squad/bb-automod-state-{k}.json")


def squad_log_for(host_dir: str) -> Path:
    return Path(f"/home/squad/servers/{host_dir}/SquadGame/Saved/Logs/SquadGame.log")

LADDER_DAYS = (0, 1, 3, 7)  # 0 = kick only step
REPEAT_WINDOW_SEC = 30 * 24 * 3600
REPORT_CLUSTER_N = 3
REPORT_CLUSTER_SEC = 5 * 60
TK_WINDOW_SEC = 5 * 60  # окно улик в логе (для !r / burst)
# CANON PIN · тип A: 2 ТК подряд ≤30с → Kick
TK_BURST_SEC = 30
TK_KICK_N = 2
TK_ACCUM_SEC = 3 * 3600  # страховка внутри карты; на новой карте счётчик сбрасывается
# CANON PIN · тип B: улика 1/3; 3-й ТК даже при паузах >30с → Kick (не откатывать на 4)
TK_ACCUM_KICK_N = 3
# Сброс ТК-счётчиков при старте новой карты/раунда
TK_RESET_MATCH_STATES = frozenset({"EnteringMap", "WaitingToStart"})
# Лимиты отрядов: ТЕХ ≤4, ДРГ ≤5; превышение ≥30с → расформ + warn
SQUAD_OVERSIZE_SEC = 30.0
SQUAD_TECH_MAX = 4
SQUAD_DRG_MAX = 5
SQUAD_DISBAND_CD_SEC = 60.0
# Повторное кривое имя после расформа → сразу расформ + kick создателя
SQUAD_BADNAME_REPEAT_SEC = 60 * 60
ACTION_CD_SEC = 15.0  # anti double-fire per steam+kind
TOXIC_CD_SEC = 10.0
# Запрещённый ник: kick → kick → с 3-й попытки бан 1д (окно 30 суток)
NICK_KICK_CD_SEC = 45.0
NICK_BAN_AFTER_ATTEMPTS = 3
NICK_BAN_DAYS = 1
NICK_ATTEMPT_WINDOW_SEC = 30 * 24 * 3600
# CANON PIN: любой автокик (ТК + оскорбления): 3-й за 24ч → бан 1д; не вырезать при деплое
DAILY_KICK_WINDOW_SEC = 24 * 3600
DAILY_KICK_BAN_AFTER = 3
DAILY_KICK_BAN_DAYS = 1
# Отказ от ролла: !r только в течение 1 мин после !roll репортера;
# если цель уже >1 мин в той же технике — не кикать (давно занял).
ROLL_REPORT_WINDOW_SEC = 60
VEHICLE_OCCUPY_GRACE_SEC = 60

# Escalation kind keys
KIND_TOXIC = "toxic"
KIND_TK = "tk"
KIND_REPORT_CLUSTER = "report_cluster"
KIND_ROLL_VEHICLE = "roll_vehicle"
KIND_BAD_NICK = "bad_nick"
KIND_BAD_SQUAD_NAME = "bad_squad_name"
KIND_REPORT_FLAME = "report_flame"  # мат в причине !r — только Kick, без бана

PREFIX = "Глаз бога"

# --- toxicity (опечатки / Т9 / латиница-«похожие») ---------------------------

# Визуальные подмены внутри кириллицы (а/a, е/e, о/o, с/c, х/x, р/p…)
_VISUAL = str.maketrans(
    {
        "a": "а",
        "e": "е",
        "o": "о",
        "p": "р",
        "c": "с",
        "x": "х",
        "y": "у",
        "k": "к",
        "b": "в",
        "m": "м",
        "t": "т",
        "h": "н",
        "ё": "е",
    }
)
# Фонетика латиницы целиком: pidoras → пидорас
_PHONETIC = str.maketrans(
    {
        "a": "а",
        "b": "б",
        "c": "к",
        "d": "д",
        "e": "е",
        "f": "ф",
        "g": "г",
        "h": "х",
        "i": "и",
        "k": "к",
        "l": "л",
        "m": "м",
        "n": "н",
        "o": "о",
        "p": "п",
        "r": "р",
        "s": "с",
        "t": "т",
        "u": "у",
        "v": "в",
        "w": "в",
        "x": "х",
        "y": "й",
        "z": "з",
    }
)

_VOWELS = set("аеёиоуыэюяaeiouy")

# Мягкий мат / междометия — Kick только если «в адрес» (ты/ник)
SOFT_INSULT_STEMS = (
    "хуй",
    "хуя",
    "хуе",
    "хуи",
    "хер",
    "херн",
    "пизд",
    "пезд",
    "пиздец",
    "ебал",
    "ебан",
    "ебана",
    "ебаный",
    "ебаная",
    "ебаной",
    "ебаное",
    "ебаные",
    "ебло",
    "ебла",
    "заеб",
    "бляд",
    "блят",
    "блять",
    "сука",
    "сучка",
    "сучк",
    # ярлык слабый: kick только с адресом (ты / ник онлайн)
    "лох",
    "лошара",
    "лошар",
)

# Жёсткие ярлыки/шифр — Kick сразу, «ты» не нужно (хуесос, пидрас, …)
HARD_INSULT_STEMS = (
    "хуесос",
    "хуйло",
    "хуйл",
    "уеб",
    "уебок",
    "уебище",
    "мудак",
    "мудил",
    "мраз",
    "мразь",
    "чмо",
    "дебил",
    "даун",
    "идиот",
    "дурак",
    "дура",
    "тупой",
    "тупая",
    "кретин",
    # «лох/лошара» — только soft (нужен адрес «ты»/ник). Иначе kick за
    # ситуативное «ну лох» / «лохи на миномёте» без оскорбления человека.
    "пидор",
    "пидар",
    "пидр",
    "пидрас",
    "пидорас",
    "пидарас",
    "пидрорас",
    "педик",
    "гомик",
    "долбоеб",
    "далбоеб",
    "долбаеб",
    "гандон",
    "гандал",
    "говн",
    "говно",
    "тварь",
    "падла",
    "шлюх",
    "шлюшк",
    "шалав",
    "профурсет",
    "профурсетка",
    "давалк",
    "давалка",
    "проститут",
    "куртизанк",
    "куртизанка",
    "блядун",
    "выблядок",
    "выблядк",
    "пиздабол",
    "пиздаболк",
    "пиздобол",
    "пиздун",
    "пиздеж",
    "потаскух",
    "потаскуш",
    "мамашк",
    "матушк",

    # «конченый» = ярлык. НЕ «кончено/кончена» (= закончено) — иначе
    # kick за «голосование кончено!» (Real_Denis 17.12.2026).
    "конченый",
    "конченный",
    "урод",
    "уродин",
    # «ебаный/ебана/ебаной» — усилитель/междометие (SOFT), не hard-ярлык.
    # Иначе: «как сву взрывать то ебана» → Auto-kick без адресата.
    "еблан",
    "ебищ",
    "свинь",
    "свинья",
    "черт",
    "чёрт",
    "черти",
    "чёрти",
    "вонюч",
    "вонючка",
    "бездарь",
    "поган",
    "гнид",
    "гнида",
    "гниды",
    "дыряв",
    "тупен",
    "тупеньк",
    "тупиц",
    "инфузор",
    "слепошар",
    "сплепашар",
    "слепыш",
    "балбес",
    # секс-унижение в адрес: «вассерман, сосал?»
    "сосал",
    "сосала",
    "сосали",
    "отсосал",
    "пососи",
    "отсоси",
)

INSULT_STEMS = SOFT_INSULT_STEMS + HARD_INSULT_STEMS

# Regex: допускаем пропуск/лишнюю гласную внутри типичных мат-корней
INSULT_RE = re.compile(
    r"(?i)(?:"
    # хуй / huy / hui — «у/u/y» обязателен (иначе ловит хиллз→хи, бекищев→хе)
    r"х+(?:u|[уy])+[йиеяёлн]*|"
    r"h+u+[iyеяё]*|"
    r"ху+[йиеяёлн]|"
    r"хер[нaа]?|"
    r"п[иые]?з+д|"
    r"п[еиы]?з+д|"
    r"еб+а?[нлттш]|ёб+а?[нлттш]|ебл[ао]|уеб|уёб|заеб|заёб|"
    r"бляд|блят|"
    r"с+у+ч*к+а?|"
    r"муд[ао]к|мудил|мраз|чмо\b|дебил|даун\b|идиот|дурак|дура\b|туп(ой|ая|ые)|кретин|лох\b|лошар|"
    # пид(о/а/? )р(ас)? — пидор / пидар / пидр / пидрас / пидорас / пидрорас
    r"п[иые]?д+[аоуеы]?р+[аоуеы]?с?|"
    r"педик|гомик|"
    r"долбо[её]?б|далбо[её]?б|долба[её]?б|"
    r"ганд[оа]н|ганд[оа]л|говн|"
    r"твар[ьи]|падл[ао]|шлюх|шлюшк|шалав|профурсетк?|давалк|"
    r"проститут|куртизанк|блядун|выбляд[оа]?к|потаску[хш]|"
    r"свин[ьияе]|черт[иыа]?|чёрт[иыа]?|вонюч\w*|бездар\w*|поган\w*|"
    r"гнид[аыу]?|дыряв\w*|"
    r"еблан|еб[аеиоуыяі]*ищ|уеб[аеиоуыяі]*ищ|"
    r"выбляд[оа]?к|"
    r"пизд[ао]бол\w*|пиздун\w*|пиздеж|"
    # только прилагательное «конченый/конченный», не «кончено» (закончено)
    r"конченн?(?:ый|ая|ое|ые|ого|ой|ому|ым|ую|ых|ыми)\b|урод\b|уродин|хуе?сос|хуйло"
    r")"
)

DIRECT_RE = re.compile(
    r"(?i)(?:\bты\b|\bтебя\b|\bтебе\b|\bтобой\b|\bтвой\b|\bтвоя\b|\bтвоё\b|\bтвое\b|"
    r"\bвы\b|\bваши?\b|\bвас\b|\bвам\b|\bвами\b|"
    r"\bтвою\b|\bтвоего\b|\bтвоей\b|"
    r"иди\s+нахуй|пошёл\s+нахуй|пошел\s+нахуй|нахуй\s+иди|"
    r"ёб\w*\s+твою|еб\w*\s+твою|мать\s+твою|маму\s+твою|"
    r"мать\s+ебал|маму\s+ебал|ебал\s+мать|ебал\s+маму|"
    r"сын\s+шлюх|дочь\s+шлюх)"
)

# Оскорбление семьи / родни — сразу Kick, даже без «ты»
_FAMILY_WHO = (
    r"(?:мать|маму|матер|матъ|матушк\w*|мамуля|мамаша|мамашк\w*|мама|мамы|мамк\w*|"
    r"папа|папу|батя|батю|сестр\w*|брат\w*)"
)
_FAMILY_SLUR = (
    r"(?:шлюшк\w*|шлюх\w*|шалав\w*|профурсет\w*|давалк\w*|"
    r"проститут\w*|куртизанк\w*|потаску[хш]\w*|ебан\w*|ёбан\w*|собак\w*|блях\w*)"
)
_FAMILY_SEX_ACT = (
    r"(?:драл|ебал|ёбал|выеб|сосал|отсосал|трахал|выебыва|жарил|поребрик)"
)
FAMILY_INSULT_RE = re.compile(
    r"(?i)(?:"
    + _FAMILY_WHO
    + r"\s*"
    + _FAMILY_SLUR
    + r"|"
    + _FAMILY_SLUR
    + r"\s*"
    + _FAMILY_WHO
    + r"|"
    r"(?:мать|маму|мама|мамашк\w*|мамк\w*)\s*(?:твою|твоя|твоей|у\s*тебя)|"
    # «твоя мать меня любила» / любой «твоя мать…» — оскорбление родни
    r"(?:твоя|твою|твоей|ваша|вашу|вашей)\s+(?:мать|маму|матери|матушк\w*|мамашк\w*|мамк\w*|мама)|"
    r"(?:твоя|твою)\s+(?:мать|маму|мамашк\w*).{0,40}(?:любил|ебал|драл|сосал|трахал|гулял|ходил)|"
    r"сын\s+"
    + _FAMILY_SLUR
    + r"|дочь\s+"
    + _FAMILY_SLUR
    + r"|"
    r"ебан\w*\s+собак|ёбан\w*\s+собак|сукин\s+сын|"
    r"ебал\s+тво|ёбал\s+тво|твою\s+мат|твою\s+мам|"
    # секс-оскорбление родни: «твою мамашку драл», «профурсетка сосала»
    r"(?:твою|твоей|твоя)?\s*"
    + _FAMILY_WHO
    + r".{0,40}"
    + _FAMILY_SEX_ACT
    + r"|"
    + _FAMILY_SEX_ACT
    + r".{0,40}"
    + _FAMILY_WHO
    + r"|"
    r"профурсет\w*.{0,25}сосал|сосал.{0,25}профурсет|"
    r"\b"
    + _FAMILY_WHO
    + r"\b.*\b(?:шлюшк|шлюх|шалав|профурсет|давалк|проститут|потаску)|"
    r"\b(?:шлюшк|шлюх|шалав|профурсет|давалк|проститут|потаску).*\b"
    + _FAMILY_WHO
    + r"|"
    r"\bсын\b.*\b(?:шлюшк|шлюх|шалав|ебан|собак|профурсет|давалк)|"
    r"\b(?:шлюшк|шлюх|шалав|профурсет|давалк).*\bсын"
    r")"
)

# «Иди нахуй» и варианты — всегда в адрес
GO_FUCK_RE = re.compile(
    r"(?i)(?:"
    r"(?:иди|идите|пош[её]л|пош[её]л|пошла|пошли|свали|вали)\s*на+х+у+й|"
    r"на+х+у+й\s*(?:иди|идите|пош[её]л|пошла)"
    r")"
)

HATE_RE = re.compile(
    r"(?i)(?:"
    # расизм / этнические slur (не путать с «неграмотный»; «чёрный юмор» маскируется)
    r"жид\b|хач(?:и|ей|ам|ами|ах|а|у|ом|е)?\b|чурк\w*|чурбан\w*|"
    r"нигер|ниггер|nigga|nigger|nig+ah?|\bblackie\b|\bcoons?\b|"
    r"\bнегр(?:ы|ов|а|у|ом|е|ами|ах)?\b|негроид\w*|"
    r"черножоп\w*|чернож\w*|черномаз\w*|"
    r"\bчерн(?:ый|ая|ые|ого|ому|ым|ыми|ых)\b|\bблэк(?:и|ов|а)?\b|"
    r"пиндос|хохол\b|москал|кацап|"
    r"убить\s+всех|смерть\s+(?:всем|рус|укра|евре)|"
    # призыв к суициду / KYS
    r"\bkys\b|kill\s*your\s*self|kill\s*yourself|"
    r"убей\s*себя|убейся|повесь(?:ся|тесь)|сдохни\b|"
    # гомофобия / ущемление ЛГБТ (в !r и чате — ор репортера/спикера)
    r"\bгей\b|\bгеи\b|\bгею\b|\bгеями\b|\bgay\b|\bfag\b|fagg?ot|"
    r"гомосек|педик\b|лесбиянк\w*\s*еб|"
    r"сын\s+двух\s+(?:отц|пап)|"
    r"два\s+(?:отца|папы)\s+(?:у\s+)?(?:тебя|него|её)|"
    r"(?:у\s+)?тебя\s+два\s+(?:отца|папы)|"
    r"пету(?:х|шар|шок|шни)|"
    # нацизм / террор (ники и чат)
    r"hitler|гитлер|hitlerr|nazi|нацист|нацизм|свастик|swastik|"
    r"sieg\s*heil|heil\s*hitler|1488|white\s*power|zyklon|"
    r"\bis+is\b|игил|daesh|al[\s\-]?qaeda|аль[\s\-]?каид|"
    r"taliban|талибан|bin[\s\-]?laden|бен[\s\-]?ладен|"
    r"террор(?:ист)?|terrorist"
    r")"
)

# В кластер !r считаем только реальные пункты правил — не «гей»/прочий мусор
CLUSTER_COUNT_CLASSES = frozenset(
    {
        "roll_vehicle",
        "solo_vehicle",
        "tk",
        "cmd_ignore",
        "cheat_ruin",
        "sl_no_mic",
        "toxic",
        "toxic_voice",  # оск в войсе — только кластер, бот голос не слышит
        "admin_insult",  # п.4 оскорбление админов / ЦМД
    }
)

# Оскорбления в войсе/голосе — фиксируем только через !r (кластер ≥3)
VOICE_INSULT_RE = re.compile(
    r"(?i)(?:"
    r"(?:оск|ock|оскорб\w*|мат|токсик\w*|разжиган\w*)\s*"
    r"(?:в\s*)?(?:войс\w*|голос\w*|voice|микро|мике|discord|дискорд)|"
    r"(?:войс\w*|голос\w*|voice|микро)\s*"
    r"(?:оск|ock|оскорб\w*|мат|токсик\w*|ор\w*|руга)"
    r")"
)

# Ник / имя отряда: только ЦЕЛЫЕ прямые слова (мат, slur, нацизм, террор).
# Без фонетики, fuzzy, подстрок и «скрытых смыслов».
_NICK_LEET = str.maketrans(
    {
        "0": "о",
        "1": "и",
        "3": "е",
        "4": "а",
        "5": "с",
        "6": "б",
        "7": "т",
        "8": "в",
        "@": "а",
        "$": "с",
        "€": "е",
    }
)
_NICK_BAN_WORDS = frozenset(
    {
        # мат / ярлыки (полные слова)
        "хуй",
        "хуя",
        "хуе",
        "хуи",
        "хуйня",
        "хуйло",
        "хуесос",
        "пизда",
        "пиздец",
        "пезда",
        "ебать",
        "ебал",
        "ебан",
        "ебло",
        "ебла",
        "еблан",
        "заеб",
        "блядь",
        "бляди",
        "блядина",
        "сука",
        "сучка",
        "мудак",
        "мудила",
        "мразь",
        "чмо",
        "дебил",
        "даун",
        "идиот",
        "дурак",
        "кретин",
        "лошара",
        "пидор",
        "пидар",
        "пидр",
        "пидрас",
        "пидорас",
        "пидарас",
        "педик",
        "гомик",
        "долбоеб",
        "далбоеб",
        "долбаеб",
        "гандон",
        "говно",
        "тварь",
        "падла",
        "шлюха",
        "шлюшка",
        "шалава",
        "профурсетка",
        "давалка",
        "проститутка",
        "блядун",
        "выблядок",
        "пиздабол",
        "пиздаболка",
        "пиздобол",
        "пиздун",
        "пиздеж",
        "потаскуха",
        "уебок",
        "уебище",
        "ебись",
        "нахуй",
        "нахер",
        # EN
        "fuck",
        "fucker",
        "fucking",
        "motherfucker",
        "shit",
        "bitch",
        "cunt",
        "asshole",
        "faggot",
        "fag",
        "retard",
        "whore",
        "slut",
        "dick",
        "cock",
        "pussy",
        "hui",
        "huy",
        "huila",
        "huylo",
        "huesos",
        "blyat",
        "blyad",
        "pidor",
        "pidar",
        "pidoras",
        "mudak",
        "debil",
        # расизм / slur (целиком)
        "nigger",
        "nigga",
        "нигер",
        "ниггер",
        "негр",
        "негры",
        "хач",
        "хачи",
        "чурка",
        "чурки",
        "жид",
        "жиды",
        "черномазый",
        "черножопый",
        "хохол",
        "москаль",
        "кацап",
        "пиндос",
        # нацизм / террор
        "hitler",
        "гитлер",
        "nazi",
        "наци",
        "нацист",
        "нацизм",
        "свастика",
        "swastika",
        "игил",
        "isis",
        "taliban",
        "талибан",
        "террорист",
        "terrorist",
        # анал / производные (целые токены)
        "анал",
        "аналы",
        "анальн",
        "анальный",
        "анальная",
        "анальное",
        "анальные",
        "anal",
        "analsex",
        "analniy",
        "analnaya",
    }
)

# «анал»/anal в нике — но не канал/анализ/банальный/analysis…
_NICK_ANAL_INNOCENT_RE = re.compile(
    r"(?i)(?:"
    r"канал|банальн|анализ|аналог|ананас|анатоли|"
    r"analy|analog|analyst|canal|kanal|banana|anatomy|anatol"
    r")"
)
_NICK_ANAL_HIT_RE = re.compile(r"(?i)(?:анал|anal)")

NICK_BAN_MSG = "Ник не соответствует правилам сервера. Смените ник."

VOID_OK = re.compile(
    r"(?i)^\s*(?:пиздец|бля+|блять|ёб+|еб+|нихуя|нахуй|нуб|лол|кек|ахах+)\s*[.!]*\s*$"
)

# Нытьё на технику/объекты игры — не оскорбление игрока
GAME_OBJECT_RE = re.compile(
    r"(?i)(?:"
    r"мином[её]т|mortar|танк\w*|tank|бтр|бмп|stryker|heli|хели|вертол|"
    r"logi|логи|техник\w*|машин\w*|фоб|fob|хаб|hab|мейн|main|"
    r"тикет|ticket|раг|лаг\b|пинг|fps|баг\w*|сервер|карта|раунд|матч|"
    r"спавн|респавн|артиллер|арта\b|гранат|мин[аы]\b|claymore|"
    r"вражеск\w*|enemy"
    r")"
)
GAME_VENT_MAT_RE = re.compile(
    r"(?i)(?:ебан\w*|ёбан\w*|заеб\w*|заёб\w*|заебал|заёбал|бляд\w*|пиздец|нихуя|нахуй)"
)


def is_game_vent_complaint(text: str) -> bool:
    """Мат про миномёт/танк/баг без адреса на человека — нытьё, не Kick."""
    raw = (text or "").strip()
    if not raw:
        return False
    if not GAME_OBJECT_RE.search(raw):
        return False
    if not GAME_VENT_MAT_RE.search(raw):
        return False
    # личные ярлыки (хуесос/пидор/…) — не нытьё
    if re.search(
        r"(?i)(?:хуе?сос|хуйло|пид[ао]?р|чмо\b|мудак|гандон|тварь|падл|"
        r"шлюх|дебил|даун\b|уебок|гнид)",
        raw,
    ):
        return False
    return True


# «ебаный гений / охуенный игрок» — мат как усилитель похвалы
MAT_PRAISE_RE = re.compile(
    r"(?i)(?:"
    r"(?:ебан\w*|ёбан\w*|охуен\w*|ахуен\w*|пиздат\w*|заеб\w*ист\w*)\s+"
    r"(?:гени\w*|красав\w*|красавчик|монстр\w*|бог\b|имба|машина|пушк\w*|"
    r"звер\w*|топ\b|легенд\w*|мастер\w*|про\b|кибер\w*|ивент\w*)|"
    r"(?:гени\w*|красав\w*|монстр\w*|имба|легенд\w*)\s+"
    r"(?:ебан\w*|ёбан\w*|охуен\w*|ахуен\w*|пиздат\w*)"
    r")"
)


def is_mat_praise(text: str) -> bool:
    """Мат + позитив = похвала, не оскорбление."""
    raw = (text or "").strip()
    if not raw or not MAT_PRAISE_RE.search(raw):
        return False
    if re.search(
        r"(?i)(?:хуе?сос|хуйло|пид[ао]?р|чмо\b|мудак|гандон|тварь|падл|"
        r"шлюх|дебил|даун\b|уебок|гнид|еблан)",
        raw,
    ):
        return False
    return True


# «я тебя ебанул» / «когда ебанул» = убил в игре (сленг), не секс-оск
_COMBAT_KILL_SLANG_RE = re.compile(
    r"(?i)(?:"
    r"(?:я\s+)?(?:тебя|его|её|ее|их)\s+ебанул\w*|"
    r"ебанул\w*\s+(?:тебя|его|её|ее|их)|"
    r"когда\s+(?:я\s+)?(?:тебя|его|её|ее)?\s*ебанул\w*|"
    r"ебанул\w*[^\n]{0,32}?(?:в\s+чат|писал\w*|убил\w*|нокнул\w*|killed)|"
    r"(?:в\s+чат|писал\w*|убил\w*|нокнул\w*)[^\n]{0,32}?ебанул\w*"
    r")"
)
_COMBAT_KILL_BLOCK_RE = re.compile(
    r"(?i)(?:хуе?сос|хуйло|пид[ао]?р|шлюх|мудак|чмо\b|дебил|уебок|"
    r"выбляд|пиздабол|пиздун|гандон|тварь|падл|еблан)"
)


def is_combat_kill_slang(text: str) -> bool:
    """Игровой сленг «ебанул» = убил. Не Kick."""
    raw = (text or "").strip()
    if not raw:
        return False
    if _COMBAT_KILL_BLOCK_RE.search(raw):
        return False
    return bool(_COMBAT_KILL_SLANG_RE.search(raw))


_TRANSLIT_CHUNKS = (
    (r"shly?u+h+a*", "шлюха"),
    (r"shly?u+h+", "шлюх"),
    (r"shalu?v+a*", "шалава"),
    (r"\bmat['`]?", "мать"),
    (r"\bmamka\b", "мамка"),
    (r"\bmama\b", "мама"),
    (r"pid[ao]?r+a*s*", "пидорас"),
    (r"huesos+", "хуесос"),
    (r"xyecos+", "хуесос"),
    (r"xyecoc+", "хуесос"),
    (r"\bchmo\b", "чмо"),
    (r"\bkys\b", "убейся"),
    (r"blyat+", "блять"),
    (r"\b(?:cyka|suka)\b", "сука"),
    (r"uebok+", "уебок"),
    (r"debil+", "дебил"),
)


# Латиница/юникод «похожие на кириллицу» вперемешку с русским (ебIаиiще)
_MIXED_LOOKALIKE = str.maketrans(
    {
        "i": "и",
        "ı": "и",
        "í": "и",
        "ì": "и",
        "ï": "и",
        "і": "и",  # укр.
        "ї": "и",
        "á": "а",
        "à": "а",
        "ä": "а",
        "ó": "о",
        "ò": "о",
        "ö": "о",
        "é": "е",
        "è": "е",
        "ü": "у",
        "ý": "у",
    }
)


def _normalize_toxic(text: str, *, phonetic: bool = False, leet_four: str = "а") -> str:
    """Lowercase, leet, снять точки/шифр, translit, visual/phonetic.

    leet_four: 'а' (SHLUH4→шлюха) или 'ч' (СУ4КА→сучка).
    """
    t = (text or "").lower().replace("ё", "е")
    t = t.replace("ь", "").replace("ъ", "")  # миньет→минет, еьать→еать
    t = t.translate(_MIXED_LOOKALIKE)  # ебIаиiще → ебиаиище
    # Цифра 4: два смысла — «а» и «ч»; выбирает leet_four
    if leet_four == "ч":
        t = t.replace("4", "ч")
    t = t.translate(_NICK_LEET)  # остальные leet; 4→а если ещё осталась
    # Ш.Л.Ю.Х.А / п*и*д*о*р → склеить буквы (пробелы слов не трогаем)
    t = re.sub(r"(?<=[a-zа-я])[.\-_*/\\|]+(?=[a-zа-я0-9])", "", t)
    t = t.replace("'", "").replace("`", "")
    for pat, rep in _TRANSLIT_CHUNKS:
        t = re.sub(pat, rep, t)
    for lat, cyr in (
        ("sh", "ш"),
        ("ch", "ч"),
        ("zh", "ж"),
        ("kh", "х"),
        ("yu", "ю"),
        ("ya", "я"),
        ("yo", "е"),
        ("ts", "ц"),
    ):
        t = t.replace(lat, cyr)
    t = t.translate(_PHONETIC if phonetic else _VISUAL)
    t = re.sub(r"[^a-zа-я0-9\s]+", "", t)
    t = re.sub(r"(.)\1{2,}", r"\1\1", t)
    t = re.sub(r"\s+", " ", t).strip()
    return t


def _toxic_norm_variants(text: str) -> list[str]:
    """Все нормализации для скана: visual/phonetic × 4→а/4→ч."""
    out: list[str] = []
    seen: set[str] = set()
    for four in ("а", "ч"):
        for phonetic in (False, True):
            n = _normalize_toxic(text, phonetic=phonetic, leet_four=four)
            if n and n not in seen:
                seen.add(n)
                out.append(n)
    return out


def _edit_distance(a: str, b: str, cap: int = 2) -> int:
    if abs(len(a) - len(b)) > cap:
        return cap + 1
    if a == b:
        return 0
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        row_min = i
        for j, cb in enumerate(b, 1):
            ins = cur[j - 1] + 1
            delete = prev[j] + 1
            sub = prev[j - 1] + (0 if ca == cb else 1)
            v = min(ins, delete, sub)
            cur.append(v)
            if v < row_min:
                row_min = v
        if row_min > cap:
            return cap + 1
        prev = cur
    return prev[-1]


def _consonant_skeleton(word: str) -> str:
    w = re.sub(r"(.)\1+", r"\1", (word or "").lower())
    return "".join(c for c in w if c.isalpha() and c not in _VOWELS)


# Скелеты согласных для устойчивых мат-корней (после normalize)
_INSULT_SKELETONS = {
    "пдрс",  # пидорас / пидрас / пидарас
    "пдр",  # пидор / пидар / пидр
    "пдк",  # педик
    "хсс",  # хуесос
    "хйл",  # хуйло
    "мдк",  # мудак
    "мдл",  # мудил
    "дбл",  # дебил
    "дрк",  # дурак
    "гндн",  # гандон
    "длбб",  # долбоеб (д л б б)
    "ск",  # сука — short, only with directed + word len
}

_HARD_SKELETONS = {
    "пдрс",
    "пдр",
    "пдк",
    "хсс",
    "хйл",
    "мдк",
    "мдл",
    "дбл",
    "дрк",
    "гндн",
    "длбб",
    "шлх",  # шлюха
    "тврь",  # тварь
    "пдл",  # падла
}


_STEM_ENDINGS = frozenset("аяиуеоыьймювхс")


def _stem_is_word_prefix(word: str, stem: str) -> bool:
    """Стем = целое слово или его начало (склонение), не mid-word («неплохо»≠лох)."""
    if not word or not stem:
        return False
    if word == stem:
        return True
    if not word.startswith(stem):
        return False
    rest = word[len(stem) :]
    if not rest:
        return True
    # «лох»/«чмо» — только короткие падежные хвосты (лоха, лохи), не «неплохо»
    if len(stem) <= 3:
        return len(rest) <= 2 and all(c in _STEM_ENDINGS for c in rest)
    # длинные стемы: пидора / мудаки / хуесосы
    return len(rest) <= 5 and all(c.isalpha() for c in rest)


def _fuzzy_against_stems(
    word: str, stems: tuple[str, ...], skeletons: set[str]
) -> bool:
    w = (word or "").lower()
    if len(w) < 3:
        return False
    w = re.sub(r"(.)\1{2,}", r"\1\1", w)
    w1 = re.sub(r"(.)\1+", r"\1", w)

    for stem in stems:
        # Никогда не ищем стем «внутри» слова (substring mid-word).
        if _stem_is_word_prefix(w, stem) or _stem_is_word_prefix(w1, stem):
            return True
        # edit-distance только для стемов ≥6: иначе голик≈гомик, ВЕРТ≈черт
        if len(stem) >= 6 and len(w1) >= 5:
            cap = 1 if max(len(stem), len(w1)) <= 7 else 2
            if abs(len(stem) - len(w1)) <= cap and _edit_distance(w1, stem, cap) <= cap:
                return True

    sk = _consonant_skeleton(w1)
    if sk in skeletons:
        if len(sk) <= 2:
            return len(w1) >= 4
        return True
    return False


def _fuzzy_insult_token(word: str) -> bool:
    return _fuzzy_against_stems(word, INSULT_STEMS, _INSULT_SKELETONS)


def _fuzzy_hard_token(word: str) -> bool:
    return _fuzzy_against_stems(word, HARD_INSULT_STEMS, _HARD_SKELETONS)


_HARD_LABEL_RE = re.compile(
    r"(?i)(?:"
    r"хуе?сос|хуйло|мудак|чмо\b|дебил|п[иые]?д+[аоуеы]?р|шлюх|долбо|долба|гандон|тварь|падл|уебок|"
    r"свин[ьияе]|черт|чёрт|вонюч|бездар|гнид|дыряв|еблан|"
    # ебище / ебIаиiще / уебище — гласные между еб и ищ
    r"еб[аеиоуыяі]*ищ|уеб[аеиоуыяі]*ищ|"
    r"выбляд[оа]?к|"
    r"пизд[ао]бол\w*|пиздун\w*|пиздеж|"
    r"сос(?:ал\w*|али|ала)|отсос(?:ал\w*)?|посос[иь]|отсос[иь]"
    r")"
)


# Ники/слова, которые фонетически рядом со слюрами, но не оскорбления
_FALSE_POSITIVE_TOKENS = frozenset(
    {
        "голик",
        "гоолик",
        "гулик",
        "goolik",
        "gulik",
        "golik",
        "golic",
        # «как водичка?» = упал в воду, не «вонючка»
        "водичка",
        "водички",
        "водичку",
        "водичкой",
        "водичке",
        "водичкой",
        "vodichka",
        # «тоже неплохо» — похвала, не ярлык «лох»
        "неплохо",
        "неплохой",
        "неплохая",
        "неплохое",
        "неплохие",
        "неплохих",
        "неплохим",
        "плохо",
        "плохой",
        "плохая",
        "плохое",
        "плохие",
        # «голосование кончено / всё кончено» = finished, не ярлык «конченый»
        "кончено",
        "кончена",
        "кончены",
        "кончен",
        "закончено",
        "закончена",
        "закончены",
        "закончен",
    }
)

# «Nick wp/gg» — похвала в чате, не токсик
_PRAISE_CHAT_RE = re.compile(
    r"(?is)^\s*"
    r"[a-zа-я0-9_\-\[\]【】『』`'.]{2,32}"
    r"\s+"
    r"(?:wp|gg|glhf|gj|nz|nice)\s*"
    r"[!.]*\s*$"
)


def _is_praise_chat(text: str) -> bool:
    t = (text or "").strip()
    if not t or len(t) > 48:
        return False
    return bool(_PRAISE_CHAT_RE.match(t))


def _scan_tokens(text: str, hard_only: bool = False) -> bool:
    raw = text or ""
    if _is_praise_chat(raw):
        return False
    if not hard_only and INSULT_RE.search(raw):
        return True
    if hard_only and _HARD_LABEL_RE.search(raw):
        return True
    for norm in _toxic_norm_variants(raw):
        if _is_praise_chat(norm):
            return False
        if not hard_only and INSULT_RE.search(norm):
            return True
        if hard_only and _HARD_LABEL_RE.search(norm):
            return True
        checker = _fuzzy_hard_token if hard_only else _fuzzy_insult_token
        for w in re.findall(r"[a-zа-я0-9]{3,}", norm):
            if w in _FALSE_POSITIVE_TOKENS or re.sub(r"(.)\1+", r"\1", w) in _FALSE_POSITIVE_TOKENS:
                continue
            if checker(w):
                return True
        # Только короткие склейки («х у й» / «со сал»). Целое предложение
        # без пробелов ловит ложные стемы («написало хз» → лох).
        glued = norm.replace(" ", "")
        if (
            4 <= len(glued) <= 18
            and glued not in _FALSE_POSITIVE_TOKENS
            and checker(glued)
        ):
            return True
    return False


# «спиздил технику» — мат-глагол кражи, не оскорбление
_THEFT_MAT_RE = re.compile(
    r"(?i)(?:с|у|по)пизд(?:ил\w*|ить|ят|енн?\w*)"
)
# «не ахуевайте» / «охуели» — мягкий «не борзей», не ярлык (хуесос)
_COLLOQUIAL_AHUY_RE = re.compile(r"(?i)[ао]хуе(?:ть|л[аои]?|ли|в\w*)")
# «чёрный юмор / рынок / цвет» — не расизм
_INNOCENT_BLACK_RE = re.compile(
    r"(?i)(?:"
    r"черн(?:ый|ая|ое|ые|ую)\s*"
    r"(?:юмор|рынок|список|цвет|квадрат|фон|дым|порох|хлеб|перец|"
    r"ящик|ход|день|кот|кофе|чай|экран|метал|флаг|скин|камуфл|краск|пиксель)|"
    r"(?:цвет|скин|камуфл|краск|покрас)\w*[^\n]{0,24}черн(?:ый|ое|ую|ые)|"
    r"(?:в|на)\s*черн(?:ый|ое|ую|ом)\b"
    r")"
)


def _mask_theft_mat(text: str) -> str:
    """Убрать спиздил/спиздить перед сканом мата."""
    return _THEFT_MAT_RE.sub(" взял ", text or "")


def _mask_soft_mat_noise(text: str) -> str:
    """Снять мягкий мат-шум перед сканом оскорблений."""
    t = _mask_theft_mat(text)
    return _COLLOQUIAL_AHUY_RE.sub(" ", t)


def _mask_innocent_black(text: str) -> str:
    """Убрать бытовое «чёрный …» перед hate-сканом."""
    return _INNOCENT_BLACK_RE.sub(" ", text or "")


def text_has_insult(text: str) -> bool:
    return _scan_tokens(_mask_soft_mat_noise(text), hard_only=False)


def text_has_hard_insult(text: str) -> bool:
    """Личные ярлыки (хуесос/пидрас/…) — Kick без «ты»."""
    return _scan_tokens(_mask_soft_mat_noise(text), hard_only=True)


def _nick_plain(name: str) -> str:
    """Ник/имя отряда без клан-тега, lower, ё→е. Без фонетики."""
    n = re.sub(r"^\[[^\]]*\]\s*", "", (name or "").strip())
    return n.lower().replace("ё", "е")


def _nick_token_forms(token: str) -> list[str]:
    """Варианты токена: как есть, leet, без хвостовых цифр."""
    t = (token or "").strip().lower().replace("ё", "е")
    if not t:
        return []
    forms = {t, t.translate(_NICK_LEET)}
    bare = re.sub(r"\d+$", "", t)
    if bare and bare != t:
        forms.add(bare)
        forms.add(bare.translate(_NICK_LEET))
    return [f for f in forms if len(f) >= 2]


def _nick_has_anal(form: str) -> bool:
    """Ник содержит анал/anal (не канал/анализ/analysis)."""
    f = (form or "").lower()
    if not f or not _NICK_ANAL_HIT_RE.search(f):
        return False
    if _NICK_ANAL_INNOCENT_RE.search(f):
        return False
    return True


def nick_is_forbidden(name: str) -> tuple[bool, str]:
    """Прямые слова: мат / slur / нацизм / террор / анал*. Без скрытых смыслов."""
    raw = (name or "").strip()
    if not raw:
        return False, ""
    if "1488" in re.sub(r"\D", "", raw):
        return True, "hate:1488"
    plain = _nick_plain(raw)
    # токены по разделителям; целиком ник без разделителей — отдельный токен
    parts = re.findall(r"[a-zа-я0-9]+", plain, flags=re.I)
    glued = re.sub(r"[^a-zа-я0-9]+", "", plain, flags=re.I)
    tokens = list(parts)
    if glued and glued not in tokens:
        tokens.append(glued)
    for tok in tokens:
        for form in _nick_token_forms(tok):
            if form in _NICK_BAN_WORDS:
                return True, f"word:{form}"
            if _nick_has_anal(form):
                return True, f"anal:{form[:24]}"
    return False, ""


def _plain_nick(nick: str) -> str:
    n = re.sub(r"^\[[^\]]+\]\s*", "", (nick or "").strip())
    n = re.sub(r"\s+", "", n)
    return _normalize_toxic(n)


# ЙЦУКЕН ↔ QWERTY (тот же ряд клавиш, другая раскладка). ` ↔ ё
_EN_KEYS = "`qwertyuiop[]asdfghjkl;'zxcvbnm,."
_RU_KEYS = "ёйцукенгшщзхъфывапролджэячсмитьбю"
assert len(_EN_KEYS) == len(_RU_KEYS) == 33
_LAYOUT_EN_RU = str.maketrans(
    _EN_KEYS + _EN_KEYS.upper(),
    _RU_KEYS + _RU_KEYS.upper(),
)
_LAYOUT_RU_EN = str.maketrans(
    _RU_KEYS + _RU_KEYS.upper(),
    _EN_KEYS + _EN_KEYS.upper(),
)


def _strip_nick_tag(nick: str) -> str:
    n = re.sub(r"^\[[^\]]+\]\s*", "", (nick or "").strip())
    return re.sub(r"\s+", "", n).lower().replace("ё", "е")


def _layout_flip(nick: str) -> list[str]:
    """Варианты ника при ошибочной раскладке (ghbdtn↔привет, skillex↔ыдшддуч)."""
    raw = _strip_nick_tag(nick)
    if not raw:
        return []
    out = [raw]
    for tr in (_LAYOUT_EN_RU, _LAYOUT_RU_EN):
        flipped = raw.translate(tr)
        if flipped and flipped != raw:
            out.append(flipped)
    return out


def _phonetic_nick_key(nick: str) -> str:
    """Скиллекс ↔ skillex: фонетика + x→кс (Max/SkiLLeX)."""
    t = _strip_nick_tag(nick)
    if not t:
        return ""
    # сначала digraphs латиницы
    for a, b in (
        ("sch", "щ"),
        ("sh", "ш"),
        ("ch", "ч"),
        ("zh", "ж"),
        ("kh", "х"),
        ("ts", "ц"),
        ("ya", "я"),
        ("yu", "ю"),
        ("yo", "е"),
        ("ye", "е"),
        ("je", "е"),
        ("jo", "е"),
        ("ju", "ю"),
        ("ja", "я"),
    ):
        t = t.replace(a, b)
    t = t.replace("x", "кс").replace("w", "в").replace("q", "к")
    t = t.translate(_PHONETIC)
    # кириллица «кс» уже ок; визуальные лат. хвосты
    t = t.translate(_VISUAL)
    t = re.sub(r"[^a-zа-я0-9]+", "", t)
    t = re.sub(r"(.)\1{2,}", r"\1\1", t)
    return t


def nick_match_keys(nick: str) -> set[str]:
    """Ключи для сравнения ников: plain, раскладка, фонетика."""
    keys: set[str] = set()
    for variant in _layout_flip(nick):
        keys.add(variant)
        keys.add(re.sub(r"[^a-zа-я0-9]+", "", variant))
        ph = _phonetic_nick_key(variant)
        if ph:
            keys.add(ph)
        # layout flip уже лат/кир; фонетика от flipped тоже
        for flipped in _layout_flip(variant):
            keys.add(flipped)
            ph2 = _phonetic_nick_key(flipped)
            if ph2:
                keys.add(ph2)
    keys.discard("")
    return keys


def nicks_equivalent(a: str, b: str) -> bool:
    """True если ники совпадают с учётом раскладки/фонетики/опечатки ≤1–2."""
    ka, kb = nick_match_keys(a), nick_match_keys(b)
    if not ka or not kb:
        return False
    if ka & kb:
        return True
    # короткие — только точное пересечение
    for x in ka:
        for y in kb:
            if len(x) < 4 or len(y) < 4:
                continue
            cap = 1 if max(len(x), len(y)) <= 6 else 2
            if abs(len(x) - len(y)) <= cap and _edit_distance(x, y, cap) <= cap:
                return True
    return False


def mentions_online_player(
    text: str, online_nicks: list[str] | None, self_name: str = ""
) -> bool:
    """True if message names someone online (опечатки: васерман≈vasserman)."""
    if not online_nicks:
        return False
    raw = text or ""
    norms = (
        _normalize_toxic(raw, phonetic=False),
        _normalize_toxic(raw, phonetic=True),
    )
    self_plain = _plain_nick(self_name)
    self_ph = _normalize_toxic(self_plain, phonetic=True)
    tokens: set[str] = set()
    for norm in norms:
        tokens.update(re.findall(r"[a-zа-я0-9]{3,}", norm))
        tokens.add(norm.replace(" ", ""))

    for nick in online_nicks:
        plain = _plain_nick(nick)
        if len(plain) < 3:
            continue
        plain_ph = _normalize_toxic(plain, phonetic=True)
        if plain in (self_plain, self_ph) or plain_ph in (self_plain, self_ph):
            continue
        for hay in norms:
            if plain and plain in hay:
                return True
            if plain_ph and plain_ph in hay:
                return True
        for tok in tokens:
            if len(tok) < 4:
                continue
            for target in (plain, plain_ph):
                if len(target) < 4:
                    continue
                cap = 2 if max(len(tok), len(target)) >= 7 else 1
                if abs(len(tok) - len(target)) <= cap and _edit_distance(
                    tok, target, cap
                ) <= cap:
                    return True
    return False

# Любые формулировки отказа / проигрыша / игнора ролла (п.11.4).
# Ствол «рол*» / «roll» + контекст отказа ИЛИ явные фразы про технику без ролла.
_ROLL_STEM_RE = re.compile(r"(?i)(?:рол+\w*|!?\s*roll\w*)")
_ROLL_REFUSE_CTX_RE = re.compile(
    r"(?i)(?:"
    r"отказ|отказал|отказыва|otkaz|"
    r"проигр|проигра|просра|слил|луз|lose|lost|defeat|"
    r"не\s*(?:хочет|хотел|кинул|бросил|сделал|выполнил|раскат|зарол)|"
    r"игнор|скип|skip|мимо|"
    r"не\s*зарол|не\s*рол|не\s*раскат|"
    r"refuse|declin|didn.?t\s*roll|no\s*roll|"
    r"без\s*(?:рол|!?\s*roll|тех)|сел\s*без|забрал\s*тех|украл\s*тех"
    r")"
)
ROLL_REASON_RE = re.compile(
    r"(?i)(?:"
    # явные шаблоны (кириллица + латиница/транслит)
    r"без\s*рол|"
    r"отказ\w*\s*(?:от\s*)?рол|"
    r"отказал\w*\s*(?:от\s*)?рол|"
    r"otkaz\w*\s*(?:ot\s*)?roll|"
    r"не\s*(?:хочет|хотел|кинул|бросил|сделал|выполнил)\s*рол|"
    r"не\s*рол|не\s*зарол|не\s*раскат|"
    r"проиграл\s*рол|рол+\w*\s*проигр|просра\w*\s*рол|слил\s*рол|"
    r"игнор\w*\s*рол|рол+\w*\s*игнор|скип\w*\s*рол|рол+\w*\s*скип|"
    r"забрал\s*тех|украл\s*тех|сел\s*без\s*рол|техник\w*\s*без\s*рол|"
    r"без\s*!?\s*roll|no\s*roll|didn.?t\s*roll|refuse(?:\s+to)?\s*roll|lost\s*roll|"
    r"луз\s*рол|lose\s*roll"
    r")"
)

# Соло-техника / без экипажа (п.11) — кик по кластеру ≥3
# Смысл: soloteh / СОЛОТЕХНИКА / один в технике / соло на техе
SOLO_VEHICLE_RE = re.compile(
    r"(?i)(?:"
    r"соло\s*тех|солотех|soloteh|solotech|solo\s*teh|"
    r"solo\s*(?:veh|tech|tank|heli|logi|vehicle)|"
    r"один\s*(?:в|на)\s*тех|один\s*(?:в\s*)?тех|один\s*в\s*(?:танк|лог|хели|машин)|"
    r"без\s*экипаж|неполн\w*\s*экипаж|экипаж\s*непол|"
    r"один\s*crew|solo\s*crew|1\/1\s*crew|без\s*crew|"
    r"выехал\s*один|уехал\s*один|танк\s*один|лог[иа]?\s*один|"
    r"одиноч\w*\s*тех|техник\w*\s*в\s*одиноч|технар|"
    r"соло\s*на\s*тех"
    r")"
)

# Оскорбление / дискредитация администрации или ЦМД (п.4 правил)
# Допускаем слова между «админы» и оскорблением: «админы, вы ебланы?»
_ADMIN_WORD = r"(?:цмд|cmd|админ\w*|модератор\w*|администрац\w*|staff)"
_ADMIN_SEX_PART = (
    r"(?:вял\w*|член\w*|хуй|хер|хуйчик|пистолет|банан|"
    r"детородн\w*(?:\s*орган\w*)?|половог\w*\s*орган\w*)"
)
_ADMIN_SLUR = (
    r"(?:туп\w*|даун\w*|дебил\w*|идиот\w*|чмо|мудак\w*|лох\w*|бездар\w*|"
    r"говн\w*|(?<![ао])ху[йе]\w*|еблан\w*|ебл\w*|инфузор\w*|мозг\w*|"
    r"п[иые]?д+[аоуеы]?р+[аоуеы]?с?\w*|"  # пидор / пидарас / пидоры…
    r"сос(?:ал\w*|али|ать|и|ёт|ет|ун\w*)|отсос\w*|мин[ьъ]?ет\w*|blowjob|"
    r"смокн\w*|затягн\w*|посос\w*|лизн\w*|принимающ\w*|"
    r"балбес\w*|дурак\w*|дура\b|"
    r"мраз\w*|урод\w*|мусор\w*|кретин\w*|имбецил\w*|"
    r"слеп\w*|слепошар\w*|сплепашар\w*|слепыш\w*|очк[оа]еб\w*)"
)
# завуалировано: «админ смокни моего вялого»
_ADMIN_VEILED_SEX = (
    r"(?:смокн\w*|затягн\w*|посос\w*|отсос\w*|лизн\w*|скушай)"
    r"[^\n]{0,24}?(?:мо[её]го|мой|моя)[^\n]{0,20}?"
    + _ADMIN_SEX_PART
)
# орал-секс рядом с контекстом (не путать с «цмд орал» = кричал)
_ORAL_SEX_CTX = (
    r"(?:люб\w*|окончан\w*|макияж\w*|соса\w*|мин[ьъ]?ет\w*|blowjob|"
    r"принимающ\w*|в\s*рот|глота\w*|проглот\w*)"
)
_SPERM = r"(?:сперм\w*|семен\w*|\bcum\b|конч(?:ой|ею|ей|у)\b)"
_FACE_TARGET = r"(?:глаз\w*|лиц\w*|рот\b|бров\w*|щек\w*|макияж\w*)"
# орал-метафора: не сплюнула / миньет / сперма в глаз / «какой орал любишь»
_ADMIN_VEILED_ORAL = (
    rf"(?:{_ADMIN_WORD}[^\n]{{0,72}}?(?:не\s*)?сплюн\w*|"
    rf"(?:не\s*)?сплюн\w*[^\n]{{0,72}}?{_ADMIN_WORD}|"
    rf"{_ADMIN_WORD}[^\n]{{0,40}}?(?:в\s*рот|глота\w*|проглот\w*|конч\w*\s*в)|"
    rf"(?:в\s*рот|глота\w*|проглот\w*)[^\n]{{0,40}}?{_ADMIN_WORD}|"
    rf"{_ADMIN_WORD}[^\n]{{0,64}}?(?:подавил\w*|поперх\w*)[^\n]{{0,48}}?{_ADMIN_SEX_PART}|"
    rf"(?:подавил\w*|поперх\w*)[^\n]{{0,48}}?{_ADMIN_SEX_PART}[^\n]{{0,40}}?{_ADMIN_WORD}|"
    rf"{_ADMIN_WORD}[^\n]{{0,48}}?{_ADMIN_SEX_PART}|"
    rf"{_ADMIN_SEX_PART}[^\n]{{0,48}}?{_ADMIN_WORD}|"
    rf"{_ADMIN_WORD}[^\n]{{0,72}}?оральн\w*|"
    rf"оральн\w*[^\n]{{0,48}}?{_ADMIN_WORD}|"
    rf"{_ADMIN_WORD}[^\n]{{0,72}}?орал\w*[^\n]{{0,48}}?{_ORAL_SEX_CTX}|"
    rf"орал\w*[^\n]{{0,48}}?{_ORAL_SEX_CTX}[^\n]{{0,48}}?{_ADMIN_WORD}|"
    rf"{_ADMIN_WORD}[^\n]{{0,72}}?{_ORAL_SEX_CTX}[^\n]{{0,48}}?орал\w*|"
    # «цмд тебе в глаз / спермой не попало»
    rf"{_ADMIN_WORD}[^\n]{{0,80}}?{_FACE_TARGET}[^\n]{{0,64}}?{_SPERM}|"
    rf"{_ADMIN_WORD}[^\n]{{0,80}}?{_SPERM}|"
    rf"{_SPERM}[^\n]{{0,64}}?{_ADMIN_WORD}|"
    rf"{_SPERM}[^\n]{{0,48}}?{_FACE_TARGET}[^\n]{{0,48}}?{_ADMIN_WORD}|"
    r"сплюн\w*[^\n]{0,48}?появил\w*[^\n]{0,24}?админ)"
)
# «шел мимо админа и фекалиями пахло» = админы говно
_ADMIN_VEILED_FILTH = (
    r"(?:фекал\w*|кал(?:ом|а|е)?\b|говн\w*|дерьм\w*|сральн\w*|перд\w*|вонюч\w*)"
)
ADMIN_DISCREDIT_RE = re.compile(
    r"(?i)(?:"
    rf"{_ADMIN_WORD}[^\n]{{0,48}}?{_ADMIN_SLUR}|"
    rf"{_ADMIN_SLUR}[^\n]{{0,48}}?{_ADMIN_WORD}|"
    rf"{_ADMIN_WORD}[^\n]{{0,48}}?{_ADMIN_VEILED_SEX}|"
    rf"{_ADMIN_VEILED_SEX}[^\n]{{0,48}}?{_ADMIN_WORD}|"
    rf"{_ADMIN_VEILED_ORAL}|"
    rf"{_ADMIN_WORD}[^\n]{{0,72}}?(?:пах\w*|воня\w*|запах\w*)[^\n]{{0,40}}?{_ADMIN_VEILED_FILTH}|"
    rf"{_ADMIN_WORD}[^\n]{{0,72}}?{_ADMIN_VEILED_FILTH}|"
    rf"{_ADMIN_VEILED_FILTH}[^\n]{{0,72}}?{_ADMIN_WORD}|"
    rf"(?:пах\w*|воня\w*|запах\w*)[^\n]{{0,40}}?{_ADMIN_VEILED_FILTH}[^\n]{{0,40}}?{_ADMIN_WORD}|"
    r"воспользуйся\s*мозг\w*\s*(?:цмд|cmd|админ)|"
    r"с\s*мозг\w*\s*(?:все\s*)?ок[^\n]{{0,24}}?(?:цмд|cmd|админ)|"
    r"(?:цмд|cmd|админ\w*)[^\n]{{0,24}}?с\s*мозг\w*|"
    r"дискредит\w*\s*(?:цмд|cmd|админ|сервер)|"
    r"оскорб\w*\s*(?:цмд|cmd|админ)"
    r")"
)

# Игнор / невыполнение приказов CMD
CMD_IGNORE_RE = re.compile(
    r"(?i)(?:"
    r"не\s*выполн\w*\s*приказ|невыполн\w*\s*приказ|"
    r"отказ\w*\s*выполн\w*\s*приказ|"
    r"игнор\w*\s*(?:цмд|cmd|приказ|команд)|"
    r"(?:цмд|cmd)\s*игнор|"
    r"не\s*слуша\w*\s*(?:цмд|cmd|приказ)|"
    r"не\s*подчин\w*|отказ\w*\s*(?:от\s*)?приказ|"
    r"ignore\s*(?:cmd|order)|disobey|не\s*идут?\s*(?:на\s*)?(?:приказ|цмд)|"
    r"похуй\s*(?:на\s*)?(?:цмд|cmd|приказ)|забил\s*(?:на\s*)?(?:цмд|cmd)"
    r")"
)

# Читы / баги / руин игры
CHEAT_RUIN_RE = re.compile(
    r"(?i)(?:"
    r"чит(?:ы|ер|еры|аки|ак)?\b|cheat|wallhack|aimbot|esp\b|speedhack|"
    r"баг(?:и|ить|ос)?\b|абуз\s*баг|bug\s*abuse|exploit|"
    r"руин(?:ер|ит|ят)?|ruin|слив\s*(?:игр|фоб|хаб|раунд)|"
    r"лома\w*\s*игр|вред\s*(?:команд|игр)|grief|"
    r"team\s*kill\s*фоб|тк\s*фоб|разруш\w*\s*фоб"
    r")"
)

# Сквадной / SL без микро / без связи
SL_NO_MIC_RE = re.compile(
    r"(?i)(?:"
    r"(?:сквадн|сл|sl|squad\s*lead)\w*\s*без\s*(?:микро|мика|связи|войс|voice|disc)|"
    r"без\s*(?:микро|мика|связи|войс)\s*(?:сквадн|сл|sl)|"
    r"sl\s*no\s*mic|no\s*mic\s*sl|mute\s*sl|"
    r"сл\s*молчит|сквадн\w*\s*молчит|не\s*говорит\s*(?:в\s*)?(?:сл|сквад)|"
    r"без\s*микрофон"
    r")"
)

CLUSTER_LABEL = {
    "roll_vehicle": "отказ от ролла / техника",
    "tk": "тимкилл",
    "toxic": "оскорбление / разжигание",
    "toxic_voice": "оскорбление в войсе",
    "admin_insult": "оскорбление админов/ЦМД (п.4)",
    "solo_vehicle": "соло техника",
    "cmd_ignore": "игнор приказов CMD",
    "cheat_ruin": "читы / баги / руин",
    "sl_no_mic": "сквадной без микро",
    "mixed": "кластер жалоб",
    "other": "кластер жалоб",
}

# Исключение ТК: только мины и артиллерия/миномёты (не гранаты, не РПГ)
MINE_ARTY_RE = re.compile(
    r"(?i)(?:"
    r"mine|claymore|tm[\-_]?62\w*|ied|c4|satchel|"
    r"mortar|hellcannon|artillery|howitzer|bm[\-_]?21|grad|ilas"
    r")"
)

WOUND_RE = re.compile(
    r"Wound\(\):\s*Player:(?P<victim>.+?)\s+KillingDamage=.*?steam:\s*(?P<ksteam>7656\d+)"
    r".*?caused by\s+(?P<weapon>\S+)",
    re.I,
)

# Фаза подготовки UI = Match State WaitingToStart (п.11.5: кто сел первым)
MATCH_STATE_RE = re.compile(
    r"Match State Changed from \w+ to (?P<state>"
    r"WaitingToStart|InProgress|WaitingPostMatch|LeavingMap|EnteringMap)\b",
    re.I,
)

# Короткие имена оружия для улик (остальное — очищенный BP_*)
_WEAPON_ALIASES = {
    "tw_338_sws": "снайперка TW .338 SWS",
    "ffv551_rocket_proj2": "ракета FFV551",
    "ffv551": "ракета FFV551",
    "rpg7": "РПГ-7",
    "m4": "M4",
    "ak74": "АК-74",
    "akm": "АКМ",
    "svd": "СВД",
    "mosin": "Мосин",
    "sks": "СКС",
    "m249": "M249",
    "pkm": "ПКМ",
    "rpk": "РПК",
    "m240": "M240",
    "frag": "осколочная граната",
    "grenade": "граната",
    "knife": "нож",
    "bayonet": "штык",
    "g3": "G3",
    "famas": "FAMAS",
    "l85": "L85",
    "scar": "SCAR",
}


def human_weapon(raw: str) -> str:
    """BP_TW_338_SWS_C_123 → читаемое имя для улик."""
    s = (raw or "").strip()
    if not s:
        return "неизвестно"
    key = s
    key = re.sub(r"_C_\d+$", "", key, flags=re.I)
    key = re.sub(r"^BP_", "", key, flags=re.I)
    key = re.sub(r"_+", "_", key).strip("_")
    low = key.lower()
    for needle, label in _WEAPON_ALIASES.items():
        if needle in low:
            return label
    nice = key.replace("_", " ").strip()
    return nice or s[:48]
TS_RE = re.compile(
    r"^\[(\d{4})\.(\d{2})\.(\d{2})-(\d{2})\.(\d{2})\.(\d{2}):(\d{3})\]"
)

PlayerLookup = Callable[[str], dict[str, Any]]
# returns {steamId, name, teamId, vehicle} from live roster


class Automod:
    def __init__(self, key: str = "PB1", host_dir: str | None = None) -> None:
        self.key = (key or "PB1").strip().upper()
        self.host_dir = (host_dir or AUTOMOD_HOSTS.get(self.key) or "TPUB1").strip()
        self.state_path = state_path_for(self.key)
        self.squad_log = squad_log_for(self.host_dir)
        self._lock = threading.RLock()
        self._state = self._load_state()
        self._log_pos = 0
        self._started = False
        # WaitingToStart = фаза подготовки; InProgress = матч
        self._match_state = "InProgress"
        # steam -> list[(ts, victim_steam|nick)]
        self._tk_hits: dict[str, list[tuple[float, str]]] = {}
        # recent reports: list[{ts, target_steam, target_nick, by_steam, reason, class}]
        self._reports: list[dict[str, Any]] = []
        # rolls: steam -> list[(ts, n)]
        self._rolls: dict[str, list[tuple[float, int]]] = {}
        # steam -> (since_ts, vehicle_name) — когда впервые увидели в этой технике
        self._vehicle_since: dict[str, tuple[float, str]] = {}
        # склейка коротких фрагментов чата: СО + САЛ → сосал
        self._chat_frags: dict[str, list[tuple[float, str]]] = {}
        # team:squadId -> since_ts (oversized ТЕХ/ДРГ)
        self._squad_over_since: dict[str, float] = {}
        # team:squadId -> уже варнули SL в этом окне 30с
        self._squad_over_warned: set[str] = set()
        # team:squadId -> since_ts (запрещённое имя отряда)
        self._squad_badname_since: dict[str, float] = {}
        self._squad_badname_warned: set[str] = set()
        # steam SL → время последнего расформа за кривое имя
        self._squad_badname_offenders: dict[str, float] = {}
        # team:squadId -> last disband ts
        self._squad_disband_ts: dict[str, float] = {}
        # action cooldown
        self._last_action: dict[str, float] = {}
        self._roster_fn: PlayerLookup | None = None
        self._rcon_fn: Callable[[str, str], str] | None = None
        self._announce_fn: Callable[[str, str], None] | None = None
        self._action_fn: Callable[[dict[str, Any]], None] | None = None
        self._nick_kick_ts: dict[str, float] = {}
        # локальный снимок ростера для ТК (не зависеть от пробелов в нике)
        self._roster_snap: dict[str, dict[str, Any]] = {}
        self._roster_by_nick: dict[str, str] = {}  # nick_key -> steamId
        # дедуп Wound + [TeamKill] на одну пару киллер/жертва
        self._tk_pair_dedupe: dict[str, float] = {}

    def bind(
        self,
        *,
        roster: PlayerLookup,
        rcon: Callable[[str, str], str],
        announce: Callable[[str, str], None],
        action_log: Callable[[dict[str, Any]], None],
    ) -> None:
        self._roster_fn = roster
        self._rcon_fn = rcon
        self._announce_fn = announce
        self._action_fn = action_log

    def start_log_tail(self) -> None:
        if self._started:
            return
        self._started = True
        if self.squad_log.is_file():
            try:
                self._seed_match_state()
                self._log_pos = self.squad_log.stat().st_size
            except Exception:
                self._log_pos = 0
        t = threading.Thread(
            target=self._tail_loop,
            name=f"{self.key.lower()}-automod-tail",
            daemon=True,
        )
        t.start()

    def _seed_match_state(self) -> None:
        """Последний Match State из хвоста лога (перед follow)."""
        try:
            size = self.squad_log.stat().st_size
            with self.squad_log.open("rb") as fh:
                fh.seek(max(0, size - 400_000))
                chunk = fh.read().decode("utf-8", "replace")
            state = None
            for m in MATCH_STATE_RE.finditer(chunk):
                state = m.group("state")
            if state:
                with self._lock:
                    self._match_state = state
        except Exception:
            pass

    def _in_preparation(self) -> bool:
        """Фаза подготовки (WaitingToStart) — п.11.5, !r ROLL не действует."""
        with self._lock:
            return self._match_state == "WaitingToStart"

    # ----- persistence -------------------------------------------------------

    def _load_state(self) -> dict[str, Any]:
        try:
            data = json.loads(self.state_path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return data
        except Exception:
            pass
        return {"ladder": {}, "updated": ""}

    def _save_state(self) -> None:
        try:
            self._state["updated"] = datetime.now(MSK).isoformat()
            self._state["key"] = self.key
            tmp = str(self.state_path) + ".tmp"
            with open(tmp, "w", encoding="utf-8") as fh:
                json.dump(self._state, fh, ensure_ascii=False, indent=2)
            os.replace(tmp, self.state_path)
        except Exception:
            pass

    def _append_log(self, row: dict[str, Any]) -> None:
        try:
            row = dict(row)
            row.setdefault("at", datetime.now(MSK).isoformat())
            row.setdefault("key", self.key)
            with _LOG_LOCK:
                with LOG_PATH.open("a", encoding="utf-8") as fh:
                    fh.write(json.dumps(row, ensure_ascii=False) + "\n")
                if LOG_PATH.stat().st_size > 3_000_000:
                    kept = LOG_PATH.read_text(encoding="utf-8", errors="replace").splitlines()[-1500:]
                    LOG_PATH.write_text("\n".join(kept) + "\n", encoding="utf-8")
        except Exception:
            pass

    # ----- helpers -----------------------------------------------------------

    def _immune(self, steam_id: str) -> bool:
        return (steam_id or "") in IMMUNE_STEAMS

    def _cd_ok(self, steam_id: str, kind: str) -> bool:
        key = f"{steam_id}:{kind}"
        now = time.time()
        prev = self._last_action.get(key, 0.0)
        cd = TOXIC_CD_SEC if kind == KIND_TOXIC else ACTION_CD_SEC
        if now - prev < cd:
            return False
        self._last_action[key] = now
        return True

    def _ladder_step(self, steam_id: str, kind: str) -> int:
        """Return next ladder index (0=kick,1=1d,2=3d,3=7d) and bump counter."""
        now = time.time()
        ladder = self._state.setdefault("ladder", {})
        row = ladder.get(steam_id) or {}
        hist = [float(x) for x in (row.get(kind) or []) if now - float(x) <= REPEAT_WINDOW_SEC]
        step = min(len(hist), len(LADDER_DAYS) - 1)
        hist.append(now)
        row[kind] = hist[-20:]
        ladder[steam_id] = row
        self._save_state()
        return step

    def _peek_step(self, steam_id: str, kind: str) -> int:
        now = time.time()
        row = (self._state.get("ladder") or {}).get(steam_id) or {}
        hist = [float(x) for x in (row.get(kind) or []) if now - float(x) <= REPEAT_WINDOW_SEC]
        return min(len(hist), len(LADDER_DAYS) - 1)

    @staticmethod
    def _is_roll_refusal_reason(reason: str) -> bool:
        """Любая похожая формулировка отказа/проигрыша/игнора ролла."""
        low = (reason or "").lower().strip()
        if not low:
            return False
        # опечатки/разорванные слова: «откахался», «ОТКА З ОТ РОЛА»
        low = re.sub(r"\s+", " ", low)
        low = low.replace("откахал", "отказал").replace("откза", "отказ")
        low = re.sub(r"\bотка\s+з\b", "отказ", low)
        if ROLL_REASON_RE.search(low):
            return True
        # «рол/roll» рядом с отказом/проигрышем в одной фразе
        if _ROLL_STEM_RE.search(low) and _ROLL_REFUSE_CTX_RE.search(low):
            return True
        return False

    @staticmethod
    def _reason_variants(reason: str) -> list[str]:
        """Варианты причины: как есть + без пробелов (soloteh / соло техника)."""
        low = (reason or "").lower().strip()
        low = re.sub(r"\s+", " ", low)
        # частые лат. опечатки teh/tex → tech смысл через отдельные паттерны
        glued = re.sub(r"[\s_\-./]+", "", low)
        out = [low]
        if glued and glued != low:
            out.append(glued)
        return out

    def _classify_reason(self, reason: str) -> str:
        variants = self._reason_variants(reason)
        low = variants[0] if variants else ""
        # Шорткаты правил с сервера (п.11 / П7 / ОСК …)
        if re.search(
            r"(?i)(?:^|[\s.])(?:п\.?\s*11\.4|p\.?\s*11\.4|11\.4)(?:\b|$)",
            low,
        ):
            return "roll_vehicle"
        if any(self._is_roll_refusal_reason(v) for v in variants):
            return "roll_vehicle"
        # «спиздил технику» / украл тех — спор за технику (п.11.4), не мат
        if any(
            re.search(r"(?i)(?:спизд\w*|украл\w*|утащил\w*).{0,20}тех", v)
            or re.search(r"(?i)тех.{0,20}(?:спизд\w*|украл\w*)", v)
            for v in variants
        ):
            return "roll_vehicle"
        if any(SOLO_VEHICLE_RE.search(v) for v in variants) or re.search(
            r"(?i)(?:^|[\s.])(?:п\.?\s*11(?!\.4)|p\.?\s*11(?!\.4))(?:\b|$)",
            low,
        ):
            return "solo_vehicle"
        if re.search(
            r"(?i)\b(tk|тк|тим\s*кил+|team\s*kill|тимкил+|френдли)\b",
            low,
        ):
            return "tk"
        if any(ADMIN_DISCREDIT_RE.search(v) for v in variants) or re.search(
            r"(?i)(?:^|[\s.])(?:п\.?\s*4|p\.?\s*4)(?:\b|$)",
            low,
        ):
            return "admin_insult"
        if any(CMD_IGNORE_RE.search(v) for v in variants):
            return "cmd_ignore"
        if SL_NO_MIC_RE.search(low):
            return "sl_no_mic"
        if CHEAT_RUIN_RE.search(low) or re.search(
            r"(?i)(?:^|[\s.])(?:п\.?\s*[69]|p\.?\s*[69]|п\.?\s*10|p\.?\s*10)(?:\b|$)",
            low,
        ):
            return "cheat_ruin"
        # Оск/мат в войсе — бот не слышит, только кластер !r
        if any(VOICE_INSULT_RE.search(v) for v in variants):
            return "toxic_voice"
        # п.7 / П7 / R7 / ОСК = жалоба НА оскорбление (не сам мат в причине)
        if re.search(
            r"(?i)(?:^|[\s.])(?:п\.?\s*7|p\.?\s*7|r\.?\s*7)(?:\b|$)",
            low,
        ):
            return "toxic"
        if re.search(
            r"(?i)\b(оск|ock|оскорб|мат\b|токсик|токсич|hate|разжиган)\b",
            low,
        ):
            return "toxic"
        # Голый мат в причине !r — это ор репортера, не класс «toxic» на цель
        return "other"

    @staticmethod
    def _reporter_flames_in_reason(reason: str) -> bool:
        """Мат/ярлык в тексте !r = оскорбил репортер (kick ему), не цель."""
        raw = (reason or "").strip()
        if not raw:
            return False
        # Чистые коды жалобы — ок: !r nick ОСК / оскорбление / п.7 / оск в войсе
        if re.fullmatch(
            r"(?i)[\s.]*"
            r"(?:(?:п|p|r)\.?\s*7|оск|ock|оскорб\w*|мат|токсик\w*|разжиган\w*|hate)"
            r"[\s.]*",
            raw,
        ):
            return False
        if VOICE_INSULT_RE.search(raw):
            return False
        norm = _normalize_toxic(raw)
        norm_ph = _normalize_toxic(raw, phonetic=True)
        if text_has_hard_insult(raw) or text_has_insult(raw):
            return True
        if (
            FAMILY_INSULT_RE.search(raw)
            or FAMILY_INSULT_RE.search(norm)
            or FAMILY_INSULT_RE.search(norm_ph)
        ):
            return True
        if HATE_RE.search(raw) or HATE_RE.search(norm):
            return True
        return False

    @staticmethod
    def _nick_key(name: str) -> str:
        """Срез тега + пробелы: '[BB]  SkiLLeX' → 'skillex'."""
        n = (name or "").lower().replace("ё", "е").strip()
        n = re.sub(r"^\[[^\]]*\]\s*", "", n)
        return re.sub(r"[^a-zа-я0-9]+", "", n)

    def _remember_roster(self, players: dict[str, dict[str, Any]]) -> None:
        with self._lock:
            self._roster_snap = {
                str((info or {}).get("steamId") or sid): dict(info or {})
                for sid, info in (players or {}).items()
                if str((info or {}).get("steamId") or sid)
            }
            by_nick: dict[str, str] = {}
            for sid, info in self._roster_snap.items():
                key = self._nick_key(str((info or {}).get("name") or ""))
                if key:
                    by_nick[key] = sid
            self._roster_by_nick = by_nick

    def _roster_player(self, steam_id: str = "", nick: str = "") -> dict[str, Any]:
        sid = (steam_id or "").strip()
        if sid:
            with self._lock:
                hit = self._roster_snap.get(sid)
            if hit:
                return hit
        key = self._nick_key(nick)
        if key:
            with self._lock:
                mapped = self._roster_by_nick.get(key) or ""
                hit = self._roster_snap.get(mapped) if mapped else None
            if hit:
                return hit
            # мягкий матч по нику (теги/пробелы/эквивалентность)
            with self._lock:
                snap = list(self._roster_snap.values())
            for info in snap:
                nm = str((info or {}).get("name") or "")
                if not nm:
                    continue
                if self._nick_key(nm) == key or nicks_equivalent(nm, nick):
                    return info
        if not self._roster_fn:
            return {}
        try:
            return self._roster_fn(steam_id or nick) or {}
        except Exception:
            return {}

    def _track_vehicle_occupancy(self, players: dict[str, dict[str, Any]]) -> None:
        """Запоминаем, с какого момента игрок в конкретной технике."""
        now = time.time()
        seen: set[str] = set()
        with self._lock:
            for sid, info in list(players.items()):
                steam = str((info or {}).get("steamId") or sid or "").strip()
                if not steam:
                    continue
                seen.add(steam)
                vehicle = str((info or {}).get("vehicle") or "").strip()
                in_veh = bool(vehicle) and vehicle.upper() not in (
                    "N/A",
                    "NA",
                    "NONE",
                    "-",
                    "",
                )
                if not in_veh:
                    self._vehicle_since.pop(steam, None)
                    continue
                prev = self._vehicle_since.get(steam)
                if not prev or prev[1] != vehicle:
                    self._vehicle_since[steam] = (now, vehicle)
            # оффлайн — сброс
            for steam in list(self._vehicle_since.keys()):
                if steam not in seen:
                    self._vehicle_since.pop(steam, None)

    def scan_roster(
        self,
        players: dict[str, dict[str, Any]] | None,
        squads_text: str = "",
    ) -> int:
        """Kick за запрещённый ник (п.1) + расформ переполненных ТЕХ/ДРГ."""
        if not players:
            return 0
        self._remember_roster(players)
        self._track_vehicle_occupancy(players)
        self._scan_squad_limits(players, squads_text or "")
        self._scan_squad_forbidden_names(players, squads_text or "")
        now = time.time()
        kicked = 0
        for sid, info in list(players.items()):
            steam = str((info or {}).get("steamId") or sid or "").strip()
            name = str((info or {}).get("name") or "").strip()
            if not steam or self._immune(steam):
                continue
            bad, evidence = nick_is_forbidden(name)
            if not bad:
                continue
            last = float(self._nick_kick_ts.get(steam) or 0)
            if now - last < NICK_KICK_CD_SEC:
                continue
            self._nick_kick_ts[steam] = now
            attempt_n = self._nick_attempt_bump(steam, now)
            ban = attempt_n >= NICK_BAN_AFTER_ATTEMPTS
            short = name[:48]
            if ban:
                reason = f"{NICK_BAN_MSG} (попытка {attempt_n})"
                broadcast = (
                    f"{PREFIX}: бан {NICK_BAN_DAYS}д {short} — {NICK_BAN_MSG}"
                )
            else:
                reason = NICK_BAN_MSG
                broadcast = f"{PREFIX}: Auto-kick {short} — {NICK_BAN_MSG}"
            ok = self._punish(
                steam_id=steam,
                name=short,
                kind=KIND_BAD_NICK,
                reason=reason,
                rule="§1 никнейм",
                evidence=(
                    f"{evidence}; nick={short}; attempt={attempt_n}"
                    f"{'/ban' if ban else ''}"
                ),
                allow_ban=ban,
                force_days=NICK_BAN_DAYS if ban else None,
                broadcast=broadcast,
            )
            if ok:
                kicked += 1
        return kicked

    def _scan_squad_limits(
        self, players: dict[str, dict[str, Any]], squads_text: str
    ) -> None:
        """ТЕХ >4 / ДРГ >5 в течение 30с → AdminDisbandSquad + Warn с причиной."""
        names = parse_list_squads(squads_text)
        # team -> squadId -> [players]
        buckets: dict[str, dict[str, list[dict[str, Any]]]] = {}
        for info in players.values():
            tid = str((info or {}).get("teamId") or "").strip()
            sq = str((info or {}).get("squadId") or "").strip()
            if tid not in ("1", "2") or not sq.isdigit() or sq in ("0",):
                continue
            buckets.setdefault(tid, {}).setdefault(sq, []).append(info)

        now = time.time()
        live_keys: set[str] = set()
        for tid, sqmap in buckets.items():
            for sqid, members in sqmap.items():
                sname = (names.get(tid) or {}).get(sqid) or ""
                kind = classify_special_squad(sname)
                if not kind:
                    continue
                limit = SQUAD_TECH_MAX if kind == "tech" else SQUAD_DRG_MAX
                n = len(members)
                key = f"{tid}:{sqid}"
                live_keys.add(key)
                if n <= limit:
                    self._squad_over_since.pop(key, None)
                    self._squad_over_warned.discard(key)
                    continue
                since = self._squad_over_since.get(key)
                if since is None:
                    self._squad_over_since[key] = now
                    self._warn_squad_sl_oversize(
                        kind=kind,
                        size=n,
                        limit=limit,
                        members=members,
                        squad_name=sname,
                    )
                    self._squad_over_warned.add(key)
                    self._append_log(
                        {
                            "event": "squad_oversize_watch",
                            "teamId": tid,
                            "squadId": sqid,
                            "squadName": sname[:48],
                            "kind": kind,
                            "size": n,
                            "limit": limit,
                        }
                    )
                    continue
                # повторный warn SL примерно в середине окна 30с
                if (
                    key not in self._squad_over_warned
                    or (now - since) >= SQUAD_OVERSIZE_SEC * 0.5
                ):
                    # один повторный пинг, если ещё не помечали mid-warn
                    mid_key = f"{key}:mid"
                    if mid_key not in self._squad_over_warned and (
                        now - since
                    ) >= SQUAD_OVERSIZE_SEC * 0.5:
                        self._warn_squad_sl_oversize(
                            kind=kind,
                            size=n,
                            limit=limit,
                            members=members,
                            squad_name=sname,
                        )
                        self._squad_over_warned.add(mid_key)
                if now - since < SQUAD_OVERSIZE_SEC:
                    continue
                last_db = float(self._squad_disband_ts.get(key) or 0)
                if now - last_db < SQUAD_DISBAND_CD_SEC:
                    continue
                self._disband_oversize_squad(
                    team_id=tid,
                    squad_id=sqid,
                    squad_name=sname,
                    kind=kind,
                    size=n,
                    limit=limit,
                    members=members,
                    since=since,
                )
                self._squad_disband_ts[key] = now
                self._squad_over_since.pop(key, None)
                self._squad_over_warned.discard(key)
                self._squad_over_warned.discard(f"{key}:mid")

        # отряды пропали / переименовались
        for key in list(self._squad_over_since.keys()):
            if key not in live_keys:
                self._squad_over_since.pop(key, None)
                self._squad_over_warned.discard(key)
                self._squad_over_warned.discard(f"{key}:mid")

    def _scan_squad_forbidden_names(
        self, players: dict[str, dict[str, Any]], squads_text: str
    ) -> None:
        """Имя отряда: мат / оск / нацизм / террор → warn SL → 30с → расформ.
        Повтор после недавнего расформа тем же SL → сразу расформ + kick."""
        meta = parse_list_squads_meta(squads_text)
        buckets: dict[str, dict[str, list[dict[str, Any]]]] = {}
        for info in players.values():
            tid = str((info or {}).get("teamId") or "").strip()
            sq = str((info or {}).get("squadId") or "").strip()
            if tid not in ("1", "2") or not sq.isdigit() or sq in ("0",):
                continue
            buckets.setdefault(tid, {}).setdefault(sq, []).append(info)

        now = time.time()
        # чистим старых нарушителей
        self._squad_badname_offenders = {
            s: t
            for s, t in self._squad_badname_offenders.items()
            if now - t <= SQUAD_BADNAME_REPEAT_SEC
        }
        live_keys: set[str] = set()
        for tid, sqmap in buckets.items():
            for sqid, members in sqmap.items():
                info_meta = (meta.get(tid) or {}).get(sqid) or {}
                sname = str(info_meta.get("name") or "")
                if not sname.strip():
                    continue
                # ТЕХ/ДРГ — отдельные правила лимита, не «запрет имени»
                if classify_special_squad(sname):
                    continue
                bad, evidence = nick_is_forbidden(sname)
                key = f"{tid}:{sqid}"
                live_keys.add(key)
                if not bad:
                    self._squad_badname_since.pop(key, None)
                    self._squad_badname_warned.discard(key)
                    self._squad_badname_warned.discard(f"{key}:mid")
                    continue
                sl = self._squad_sl(members)
                creator = str(info_meta.get("creatorSteam") or "").strip()
                offender = creator or str((sl or {}).get("steamId") or "").strip()
                repeat = bool(
                    offender
                    and not self._immune(offender)
                    and (now - float(self._squad_badname_offenders.get(offender) or 0))
                    <= SQUAD_BADNAME_REPEAT_SEC
                )
                if repeat:
                    last_db = float(self._squad_disband_ts.get(key) or 0)
                    if now - last_db < SQUAD_DISBAND_CD_SEC:
                        continue
                    self._disband_badname_squad(
                        team_id=tid,
                        squad_id=sqid,
                        squad_name=sname,
                        members=members,
                        evidence=evidence,
                        since=now,
                        kick_steam=offender,
                        kick_name=str(
                            (sl or {}).get("name")
                            or info_meta.get("creatorName")
                            or offender
                        )[:48],
                    )
                    self._squad_disband_ts[key] = now
                    self._squad_badname_since.pop(key, None)
                    self._squad_badname_warned.discard(key)
                    self._squad_badname_warned.discard(f"{key}:mid")
                    continue
                since = self._squad_badname_since.get(key)
                if since is None:
                    self._squad_badname_since[key] = now
                    self._warn_squad_sl_badname(
                        members=members,
                        squad_name=sname,
                        evidence=evidence,
                    )
                    self._squad_badname_warned.add(key)
                    self._append_log(
                        {
                            "event": "squad_badname_watch",
                            "teamId": tid,
                            "squadId": sqid,
                            "squadName": sname[:48],
                            "evidence": evidence[:80],
                        }
                    )
                    continue
                mid_key = f"{key}:mid"
                if (
                    mid_key not in self._squad_badname_warned
                    and (now - since) >= SQUAD_OVERSIZE_SEC * 0.5
                ):
                    self._warn_squad_sl_badname(
                        members=members,
                        squad_name=sname,
                        evidence=evidence,
                    )
                    self._squad_badname_warned.add(mid_key)
                if now - since < SQUAD_OVERSIZE_SEC:
                    continue
                last_db = float(self._squad_disband_ts.get(key) or 0)
                if now - last_db < SQUAD_DISBAND_CD_SEC:
                    continue
                self._disband_badname_squad(
                    team_id=tid,
                    squad_id=sqid,
                    squad_name=sname,
                    members=members,
                    evidence=evidence,
                    since=since,
                )
                self._squad_disband_ts[key] = now
                self._squad_badname_since.pop(key, None)
                self._squad_badname_warned.discard(key)
                self._squad_badname_warned.discard(mid_key)

        for key in list(self._squad_badname_since.keys()):
            if key not in live_keys:
                self._squad_badname_since.pop(key, None)
                self._squad_badname_warned.discard(key)
                self._squad_badname_warned.discard(f"{key}:mid")

    def _squad_sl(self, members: list[dict[str, Any]]) -> dict[str, Any] | None:
        sl = next(
            (
                m
                for m in members
                if (m or {}).get("isLeader")
                and str((m or {}).get("steamId") or "").strip()
            ),
            None,
        )
        if not sl and members:
            sl = members[0]
        return sl

    def _warn_squad_sl_badname(
        self,
        *,
        members: list[dict[str, Any]],
        squad_name: str,
        evidence: str,
    ) -> None:
        msg = _safe(
            f"{PREFIX}: имя отряда запрещено (мат/оск/нацизм/террор). "
            f"Переименуй «{(squad_name or '')[:20]}» за {int(SQUAD_OVERSIZE_SEC)}с, "
            f"иначе расформ",
            120,
        )
        sl = self._squad_sl(members)
        steam = str((sl or {}).get("steamId") or "").strip()
        if not steam or self._immune(steam):
            return
        self._warn(steam, msg)
        self._append_log(
            {
                "event": "squad_badname_sl_warn",
                "steamId": steam,
                "name": str((sl or {}).get("name") or "")[:48],
                "squadName": (squad_name or "")[:48],
                "evidence": (evidence or "")[:80],
            }
        )

    def _disband_badname_squad(
        self,
        *,
        team_id: str,
        squad_id: str,
        squad_name: str,
        members: list[dict[str, Any]],
        evidence: str,
        since: float,
        kick_steam: str = "",
        kick_name: str = "",
    ) -> None:
        repeat_kick = bool(kick_steam and not self._immune(kick_steam))
        reason = (
            "повтор запрещ. имени отряда — расформ + kick"
            if repeat_kick
            else "имя отряда запрещено — расформирован"
        )
        warn = _safe(
            f"{PREFIX}: {reason}. Не создавай отряд с матом/нацизмом/террором",
            120,
        )
        bcast = _safe(
            (
                f"{PREFIX}: Auto-kick {kick_name or kick_steam} — повтор запрещ. имени отряда"
                if repeat_kick
                else (
                    f"{PREFIX}: расформ «{(squad_name or '')[:28]}» "
                    f"(T{team_id}/SQ{squad_id}) — запрещ. имя / "
                    f"{int(SQUAD_OVERSIZE_SEC)}с"
                )
            ),
            180,
        )
        for info in members:
            steam = str((info or {}).get("steamId") or "").strip()
            if steam and not self._immune(steam):
                self._warn(steam, warn)
        if self._rcon_fn:
            try:
                self._rcon_fn(
                    self.key, f"AdminDisbandSquad {team_id} {squad_id}"
                )
            except Exception:
                pass
        # запомнить SL/создателя как нарушителя (для следующего раза)
        mark = kick_steam or str(
            ((self._squad_sl(members) or {}).get("steamId")) or ""
        ).strip()
        if mark and not self._immune(mark):
            self._squad_badname_offenders[mark] = time.time()
        if repeat_kick:
            self._punish(
                steam_id=kick_steam,
                name=(kick_name or kick_steam)[:48],
                kind=KIND_BAD_SQUAD_NAME,
                reason="повтор запрещённого имени отряда",
                rule="§1 имя отряда",
                evidence=(
                    f"team={team_id} squad={squad_id} "
                    f"name={squad_name[:40]} ev={evidence[:60]} repeat=1"
                ),
                allow_ban=False,
                broadcast=bcast,
            )
        elif self._announce_fn:
            try:
                self._announce_fn(self.key, bcast)
            except Exception:
                pass
        try:
            if self._action_fn and not repeat_kick:
                self._action_fn(
                    {
                        "kind": "disband",
                        "steamId": mark,
                        "name": (squad_name or "")[:48],
                        "reason": f"{PREFIX} · {reason}"[:200],
                        "byNick": PREFIX,
                        "bySteamId": "automod",
                        "source": "automod",
                        "rule": "§1 имя отряда",
                        "evidence": (
                            f"team={team_id} squad={squad_id} "
                            f"name={squad_name[:40]} ev={evidence[:60]} "
                            f"over_sec={int(time.time() - since)}"
                        ),
                    }
                )
        except Exception:
            pass
        self._append_log(
            {
                "event": (
                    "squad_disband_badname_kick"
                    if repeat_kick
                    else "squad_disband_badname"
                ),
                "teamId": team_id,
                "squadId": squad_id,
                "squadName": (squad_name or "")[:48],
                "evidence": (evidence or "")[:80],
                "kickSteam": kick_steam,
                "offender": mark,
                "members": [
                    str((m or {}).get("steamId") or "") for m in members
                ][:12],
            }
        )

    def _warn_squad_sl_oversize(
        self,
        *,
        kind: str,
        size: int,
        limit: int,
        members: list[dict[str, Any]],
        squad_name: str,
    ) -> None:
        """WARN командиру: превышен лимит ТЕХ/ДРГ — 30с на исправление."""
        label = "ТЕХ" if kind == "tech" else "ДРГ"
        rule = "п.11.1" if kind == "tech" else "правила ДРГ"
        msg = _safe(
            f"{PREFIX}: {label} — макс {limit} игроков ({rule}). "
            f"Сейчас {size}. Сократи за {int(SQUAD_OVERSIZE_SEC)}с, иначе расформ",
            120,
        )
        sl = self._squad_sl(members)
        steam = str((sl or {}).get("steamId") or "").strip()
        if not steam or self._immune(steam):
            return
        self._warn(steam, msg)
        self._append_log(
            {
                "event": "squad_oversize_sl_warn",
                "steamId": steam,
                "name": str((sl or {}).get("name") or "")[:48],
                "squadName": (squad_name or label)[:48],
                "kind": kind,
                "size": size,
                "limit": limit,
            }
        )

    def _disband_oversize_squad(
        self,
        *,
        team_id: str,
        squad_id: str,
        squad_name: str,
        kind: str,
        size: int,
        limit: int,
        members: list[dict[str, Any]],
        since: float,
    ) -> None:
        label = "ТЕХ" if kind == "tech" else "ДРГ"
        rule = "п.11.1" if kind == "tech" else "правила ДРГ"
        reason = f"{label} макс {limit} чел — отряд расформирован ({rule})"
        warn = _safe(f"{PREFIX}: {reason}", 120)
        bcast = _safe(
            f"{PREFIX}: расформ «{squad_name or label}» "
            f"(T{team_id}/SQ{squad_id}) — {size}>{limit} / {int(SQUAD_OVERSIZE_SEC)}с",
            180,
        )
        # Warn всем в отряде (обязательно с причиной), затем расформ
        for info in members:
            steam = str((info or {}).get("steamId") or "").strip()
            if steam and not self._immune(steam):
                self._warn(steam, warn)
        if self._rcon_fn:
            try:
                self._rcon_fn(
                    self.key, f"AdminDisbandSquad {team_id} {squad_id}"
                )
            except Exception:
                pass
        if self._announce_fn:
            try:
                self._announce_fn(self.key, bcast)
            except Exception:
                pass
        try:
            if self._action_fn:
                self._action_fn(
                    {
                        "kind": "disband",
                        "steamId": "",
                        "name": (squad_name or label)[:48],
                        "reason": f"{PREFIX} · {reason}"[:200],
                        "byNick": PREFIX,
                        "bySteamId": "automod",
                        "source": "automod",
                        "rule": rule,
                        "evidence": (
                            f"team={team_id} squad={squad_id} size={size} "
                            f"limit={limit} over_sec={int(time.time() - since)}"
                        ),
                    }
                )
        except Exception:
            pass
        self._append_log(
            {
                "event": "squad_disband_oversize",
                "teamId": team_id,
                "squadId": squad_id,
                "squadName": (squad_name or "")[:48],
                "kind": kind,
                "size": size,
                "limit": limit,
                "members": [
                    str((m or {}).get("steamId") or "") for m in members
                ][:12],
            }
        )

    def _nick_attempt_bump(self, steam_id: str, now: float | None = None) -> int:
        """Счётчик заходов с запрещённым ником; возвращает номер текущей попытки."""
        now = float(now if now is not None else time.time())
        store = self._state.setdefault("nick_attempts", {})
        hist = [
            float(x)
            for x in (store.get(steam_id) or [])
            if now - float(x) <= NICK_ATTEMPT_WINDOW_SEC
        ]
        hist.append(now)
        store[steam_id] = hist[-20:]
        self._save_state()
        return len(hist)

    def _daily_kick_bump(self, steam_id: str, now: float | None = None) -> int:
        """Счётчик автокиков за 24ч; возвращает номер текущего кика (после записи)."""
        now = float(now if now is not None else time.time())
        store = self._state.setdefault("daily_kicks", {})
        hist = [
            float(x)
            for x in (store.get(steam_id) or [])
            if now - float(x) <= DAILY_KICK_WINDOW_SEC
        ]
        hist.append(now)
        store[steam_id] = hist[-30:]
        self._save_state()
        return len(hist)

    def _punish(
        self,
        *,
        steam_id: str,
        name: str,
        kind: str,
        reason: str,
        rule: str,
        evidence: str,
        allow_ban: bool,
        broadcast: str,
        force_days: int | None = None,
    ) -> bool:
        if not steam_id or self._immune(steam_id):
            return False
        if not self._cd_ok(steam_id, kind):
            return False
        if force_days is not None and allow_ban and int(force_days) > 0:
            # Фиксированный срок (запрещённый ник с 3-й попытки) — без лестницы
            days = int(force_days)
            step = 1
            ladder = self._state.setdefault("ladder", {})
            row = ladder.get(steam_id) or {}
            hist = [
                float(x)
                for x in (row.get(kind) or [])
                if time.time() - float(x) <= REPEAT_WINDOW_SEC
            ]
            hist.append(time.time())
            row[kind] = hist[-20:]
            ladder[steam_id] = row
            self._save_state()
        else:
            step = self._ladder_step(steam_id, kind)
            days = LADDER_DAYS[step]
            # Canon: ban only with reports (кроме force_days / nick); мат в !r — никогда бан
            if kind == KIND_REPORT_FLAME or (days > 0 and not allow_ban):
                days = 0
                step = 0

        nick = (name or "")[:48]
        daily_kick_n = 0
        # 3-й автокик за 24ч → бан 1 сутки (счётчик сам истекает)
        if days <= 0:
            daily_kick_n = self._daily_kick_bump(steam_id)
            if daily_kick_n >= DAILY_KICK_BAN_AFTER:
                days = DAILY_KICK_BAN_DAYS
                step = max(step, 1)
                reason = (
                    f"{reason} · автокик #{daily_kick_n} за 24ч → бан {days}д"
                )
                broadcast = f"{PREFIX}: бан {days}д {nick} — {reason}"
                evidence = f"{evidence}; daily_kick={daily_kick_n}/24h"

        action = "kick" if days <= 0 else "ban"
        if action == "ban":
            # Срок всегда в жёлтом сообщении и в причине бана
            msg = _safe(f"{PREFIX}: бан {days}д {nick} — {reason}", 180)
            why = _safe(f"{PREFIX}: бан {days}д · {reason}", 100)
        else:
            msg = _safe(broadcast or f"{PREFIX}: Auto-kick {nick} — {reason}", 180)
            why = _safe(f"{PREFIX}: {reason}", 100)

        # Kick/ban FIRST, then yellow broadcast — otherwise announce steals RCON
        # and AdminKick can be dropped (seen: bambozy 07:16 broadcast-only).
        kick_ok = False
        kick_reply = ""
        try:
            if self._rcon_fn:
                if action == "ban":
                    self._rcon_fn(self.key, f"AdminBan {steam_id} {days} {why}")
                for attempt in range(3):
                    kick_reply = self._rcon_fn(
                        self.key, f"AdminKick {steam_id} {why}"
                    ) or ""
                    low = kick_reply.lower()
                    if "kicked" in low or "kick" in low or attempt == 2:
                        kick_ok = "kicked" in low or "kick" in low or bool(kick_reply)
                        break
                    time.sleep(0.35)
        except Exception as exc:
            self._append_log(
                {
                    "event": "punish_fail",
                    "steamId": steam_id,
                    "name": name,
                    "kind": kind,
                    "error": str(exc),
                }
            )
            return False

        try:
            if self._announce_fn:
                self._announce_fn(self.key, msg)
        except Exception:
            pass

        if not kick_ok:
            self._append_log(
                {
                    "event": "punish_fail",
                    "steamId": steam_id,
                    "name": name,
                    "kind": kind,
                    "error": f"kick_no_ack:{kick_reply[:120]}",
                }
            )

        row = {
            "kind": action,
            "key": self.key,
            "date": datetime.now(MSK).strftime("%Y-%m-%d"),
            "clock": datetime.now(MSK).strftime("%H:%M:%S"),
            "steamId": steam_id,
            "name": (name or "")[:48],
            "reason": f"{PREFIX} · {reason}"[:200],
            "duration": "" if days <= 0 else f"{days}d",
            "byNick": PREFIX,
            "bySteamId": "automod",
            "source": "automod",
            "rule": rule,
            "evidence": evidence[:300],
            "ladderStep": step,
            "dailyKick": daily_kick_n or None,
        }
        try:
            if self._action_fn:
                self._action_fn(row)
        except Exception:
            pass
        self._append_log({"event": "punish", **row})
        return True

    def _warn(self, steam_id: str, text: str) -> None:
        if not steam_id or not self._rcon_fn:
            return
        try:
            self._rcon_fn(self.key, f"AdminWarn {steam_id} {_safe(text, 120)}")
        except Exception:
            pass

    # ----- public hooks ------------------------------------------------------

    def on_chat(
        self,
        *,
        channel: str,
        steam_id: str,
        name: str,
        text: str,
        online_nicks: list[str] | None = None,
    ) -> None:
        if channel not in ("ChatAll", "ChatTeam", "всем", "команда"):
            return
        sid = (steam_id or "").strip()
        if not sid and name:
            # fallback: найти steam по нику в roster
            info = self._roster_player("", name)
            sid = str((info or {}).get("steamId") or "").strip()
        if not sid or self._immune(sid):
            return
        steam_id = sid
        raw = (text or "").strip()
        if not raw:
            return
        # «!vasserman xyecoc» — не команда бота, а ор; !r/!roll режет агент до вызова.
        # Не дропаем весь «!» — иначе латиница-мат после !ник не кикает.
        if VOID_OK.match(raw):
            return

        # Склейка обхода: «СО» + «САЛ» → сосал (окно 10с)
        now_frag = time.time()
        with self._lock:
            fr = self._chat_frags.setdefault(steam_id, [])
            fr.append((now_frag, raw))
            fr = [(t, x) for t, x in fr if now_frag - t <= 10.0][-10:]
            self._chat_frags[steam_id] = fr
            glued = re.sub(r"\s+", "", "".join(x for _, x in fr)).lower()
            spaced = " ".join(x for _, x in fr)
            # только короткие куски — иначе склеится мусор в ложный мат
            short_glued = re.sub(
                r"\s+", "", "".join(x for _, x in fr if len(x.strip()) <= 8)
            ).lower()

        # «ахуевайте» и т.п. — не считать матом-оскорблением
        scan = _mask_soft_mat_noise(raw)
        norm = _normalize_toxic(scan)
        norm_ph = _normalize_toxic(scan, phonetic=True)
        family = bool(
            FAMILY_INSULT_RE.search(raw)
            or FAMILY_INSULT_RE.search(norm)
            or FAMILY_INSULT_RE.search(norm_ph)
        )
        go_fuck = bool(
            GO_FUCK_RE.search(raw)
            or GO_FUCK_RE.search(norm)
            or GO_FUCK_RE.search(norm_ph)
        )
        directed = bool(
            DIRECT_RE.search(raw)
            or DIRECT_RE.search(norm)
            or DIRECT_RE.search(norm_ph)
            or family
            or go_fuck
        )
        if not directed and mentions_online_player(raw, online_nicks, name):
            directed = True
        hate_scan = _mask_innocent_black(raw)
        hate = bool(
            HATE_RE.search(hate_scan)
            or HATE_RE.search(_normalize_toxic(hate_scan))
            or HATE_RE.search(_normalize_toxic(hate_scan, phonetic=True))
        )
        # п.4 только если админ/цмд рядом со слюром в одном сообщении / spaced,
        # либо явный старт «админ»/«цмд» + хвост сосал (не любой старый «админ» в буфере)
        spaced_scan = _mask_soft_mat_noise(spaced)
        admin_hit = bool(
            ADMIN_DISCREDIT_RE.search(scan)
            or ADMIN_DISCREDIT_RE.search(norm)
            or ADMIN_DISCREDIT_RE.search(norm_ph)
            or ADMIN_DISCREDIT_RE.search(spaced_scan)
            or ADMIN_DISCREDIT_RE.search(_normalize_toxic(spaced_scan))
        )
        if not admin_hit:
            for i, (_, x) in enumerate(fr):
                if not re.search(
                    r"(?i)^(?:админ\w*|цмд|cmd)\s*[!?.]*$", (x or "").strip()
                ):
                    continue
                tail = re.sub(r"\s+", "", "".join(y for _, y in fr[i : i + 6]))
                if ADMIN_DISCREDIT_RE.search(tail):
                    admin_hit = True
                    break
        # «со»+«сал» без админа — hard-оск, не п.4
        split_sosal = bool(re.search(r"(?i)сос(?:ал\w*|али|ала)", short_glued))
        hard = text_has_hard_insult(scan) or (split_sosal and not admin_hit)
        insult = text_has_insult(scan) or family or go_fuck or hard or split_sosal
        # «ник + мат» без «ты» — всё равно в адрес
        if not directed and insult and mentions_online_player(raw, online_nicks, name):
            directed = True
        # «ебаный миномёт» — нытьё; «ебаный гений» — похвала;
        # «я тебя ебанул» — убил в игре. Не Kick.
        combat_slang = is_combat_kill_slang(raw)
        if (
            (is_game_vent_complaint(raw) or is_mat_praise(raw) or combat_slang)
            and not family
            and not hate
            and not admin_hit
            and not go_fuck
            and (
                combat_slang
                or not mentions_online_player(raw, online_nicks, name)
            )
        ):
            self._append_log(
                {
                    "event": (
                        "chat_combat_slang_skip"
                        if combat_slang
                        else (
                            "chat_mat_praise_skip"
                            if is_mat_praise(raw)
                            else "chat_game_vent_skip"
                        )
                    ),
                    "steamId": steam_id,
                    "name": (name or "")[:48],
                    "text": raw[:200],
                }
            )
            return
        # Жёсткий ярлык / родня / hate / дискредитация ЦМД·админов (п.4) —
        # Kick сразу. Мягкий мат — только в адрес.
        if not (
            hard
            or family
            or go_fuck
            or hate
            or admin_hit
            or (directed and insult)
        ):
            return

        if family:
            label = "оскорбление родни"
        elif admin_hit:
            label = "оскорбление админов/ЦМД (п.4)"
        elif hate:
            label = "разжигание/оскорбление"
        elif hard and not directed:
            label = "оскорбление в чате"
        else:
            label = "оскорбление в чате"
        # родня / жёсткий ярлык — без кулдауна
        if family or hard:
            self._last_action.pop(f"{steam_id}:{KIND_TOXIC}", None)
        self._punish(
            steam_id=steam_id,
            name=name,
            kind=KIND_TOXIC,
            reason=label,
            rule="§1 родня" if family else "§1 токсик",
            evidence=raw[:200],
            allow_ban=False,  # no report → kick only
            broadcast=f"{PREFIX}: Auto-kick {name} — {label}",
        )

    def on_roll(self, steam_id: str, name: str, n: int) -> None:
        if not steam_id:
            return
        now = time.time()
        with self._lock:
            hist = self._rolls.setdefault(steam_id, [])
            hist.append((now, int(n)))
            self._rolls[steam_id] = [(t, v) for t, v in hist if now - t < 600][-20:]

    def _team_id(self, steam_id: str) -> str:
        if not steam_id:
            return ""
        info = self._roster_player(steam_id)
        tid = str((info or {}).get("teamId") or "").strip()
        if tid.upper() in ("", "N/A", "NA", "NONE", "-"):
            return ""
        return tid

    def _same_team(self, a_steam: str, b_steam: str) -> bool | None:
        """True=одна команда, False=разные, None=неизвестно."""
        ta, tb = self._team_id(a_steam), self._team_id(b_steam)
        if not ta or not tb:
            return None
        return ta == tb

    def on_report(
        self,
        *,
        by_steam: str,
        by_name: str,
        target_nick: str,
        target_steam: str,
        reason: str,
    ) -> None:
        # Жалоба на себя — мимо
        if by_steam and target_steam and by_steam == target_steam:
            self._warn(by_steam, "Нельзя !r на себя")
            self._append_log(
                {
                    "event": "report_self_ignored",
                    "bySteam": by_steam,
                    "byNick": (by_name or "")[:48],
                    "reason": (reason or "")[:200],
                }
            )
            return
        if by_name and target_nick and nicks_equivalent(by_name, target_nick):
            if by_steam:
                self._warn(by_steam, "Нельзя !r на себя")
            self._append_log(
                {
                    "event": "report_self_ignored",
                    "bySteam": by_steam,
                    "byNick": (by_name or "")[:48],
                    "targetNick": (target_nick or "")[:48],
                    "reason": (reason or "")[:200],
                }
            )
            return

        # !r nick хуесос / ГАНДОН — орёт репортер → только Kick РЕПОРТЕРУ (без бана)
        if self._reporter_flames_in_reason(reason):
            if by_steam and not self._immune(by_steam):
                self._last_action.pop(f"{by_steam}:{KIND_REPORT_FLAME}", None)
                self._punish(
                    steam_id=by_steam,
                    name=by_name or by_steam,
                    kind=KIND_REPORT_FLAME,
                    reason="оскорбление в !r (мат в причине)",
                    rule="§1 токсик",
                    evidence=f"!r {target_nick} {reason}"[:200],
                    allow_ban=False,
                    broadcast=f"{PREFIX}: Auto-kick {by_name} — оскорбление в !r",
                )
            self._append_log(
                {
                    "event": "report_flame_reporter",
                    "bySteam": by_steam,
                    "byNick": (by_name or "")[:48],
                    "targetNick": (target_nick or "")[:48],
                    "reason": (reason or "")[:200],
                }
            )
            return

        cls = self._classify_reason(reason)
        # !r на чужую команду: только оскорбления/разжигание. Остальное — игнор действий.
        cross_team = self._same_team(by_steam, target_steam) is False
        if cross_team and cls != "toxic":
            if by_steam and not self._immune(by_steam):
                self._warn(
                    by_steam,
                    "Репорт на другую команду только за оскорбления. Ложный !r = бан 30д.",
                )
            self._append_log(
                {
                    "event": "report_cross_team_ignored",
                    "bySteam": by_steam,
                    "byNick": (by_name or "")[:48],
                    "targetSteam": target_steam,
                    "targetNick": (target_nick or "")[:48],
                    "class": cls,
                    "reason": (reason or "")[:200],
                }
            )
            return

        # п.11.5: на фазе подготовки техника = кто сел первым; !r ROLL не принимаем
        if cls == "roll_vehicle" and self._in_preparation():
            if by_steam and not self._immune(by_steam):
                self._warn(
                    by_steam,
                    "На подготовке !r за ROLL не действует (п.11.5: кто сел первым).",
                )
            self._append_log(
                {
                    "event": "report_roll_prep_ignored",
                    "bySteam": by_steam,
                    "byNick": (by_name or "")[:48],
                    "targetSteam": target_steam,
                    "targetNick": (target_nick or "")[:48],
                    "reason": (reason or "")[:200],
                    "matchState": "WaitingToStart",
                }
            )
            return

        # Warn reporter every time (п.5)
        if by_steam and not self._immune(by_steam):
            self._warn(
                by_steam,
                "Ложный !r = бан 30 дней. Репорт принят.",
            )

        now = time.time()
        # «other» (не пункт правил) — не копим в кластер и не прогресс 1/3
        if cls == "other":
            if by_steam and not self._immune(by_steam):
                self._warn(
                    by_steam,
                    "Укажите причину из правил (соло-тех, отказ ролла, ТК, CMD…)",
                )
            self._append_log(
                {
                    "event": "report_other_ignored",
                    "bySteam": by_steam,
                    "targetSteam": target_steam,
                    "targetNick": (target_nick or "")[:48],
                    "reason": (reason or "")[:200],
                }
            )
            return

        with self._lock:
            self._reports.append(
                {
                    "ts": now,
                    "target_steam": target_steam or "",
                    "target_nick": (target_nick or "")[:48],
                    "by_steam": by_steam or "",
                    "reason": (reason or "")[:200],
                    "class": cls,
                }
            )
            # prune
            self._reports = [r for r in self._reports if now - float(r["ts"]) < 3600]

        # Roll + vehicle. «!r 12 без ролла» — всегда номер отряда своей команды,
        # не ник (даже если в ростере есть игрок «5» / «[35hp]…»).
        # Иначе ложный steam перекрывает squad-kick и пилот КАС уходит без кика.
        squad_num = (target_nick or "").strip()
        if cls == "roll_vehicle" and re.fullmatch(r"\d{1,2}", squad_num):
            self._maybe_roll_squad_kick(
                reporter_steam=by_steam or "",
                squad_id=squad_num,
                reason=reason,
            )
        elif cls == "roll_vehicle" and target_steam:
            self._maybe_roll_vehicle_kick(
                target_steam=target_steam,
                target_nick=target_nick,
                reason=reason,
                has_report=True,
                reporter_steam=by_steam or "",
            )

        # ТК + !r: ≥2 нока своих в логе за 5 мин (интервал любой) → Kick/бан
        if cls == "tk" and target_steam:
            self._maybe_tk_kick(
                target_steam,
                target_nick or target_steam,
                allow_ban=True,
                min_hits=TK_KICK_N,
                require_burst=False,
            )

        # !r nick ОСК / оскорбление / п.7 → Kick ЦЕЛИ (жалоба на его оскорбления)
        if cls == "toxic" and target_steam:
            step = self._peek_step(target_steam, KIND_TOXIC)
            allow_ban = step > 0
            self._punish(
                steam_id=target_steam,
                name=target_nick,
                kind=KIND_TOXIC,
                reason="оскорбление/разжигание (!r ОСК)",
                rule="§1 токсик",
                evidence=reason[:200],
                allow_ban=allow_ban,
                broadcast=(
                    f"{PREFIX}: бан {target_nick} — оскорбление (повтор)"
                    if allow_ban
                    else f"{PREFIX}: Auto-kick {target_nick} — оскорбление (!r)"
                ),
            )

        self._maybe_report_cluster(target_steam, target_nick, cls)

    def _maybe_report_cluster(
        self, target_steam: str, target_nick: str, cls: str
    ) -> None:
        if not target_steam:
            return
        if cls not in CLUSTER_COUNT_CLASSES:
            return
        now = time.time()
        with self._lock:
            same = [
                r
                for r in self._reports
                if r.get("target_steam") == target_steam
                and r.get("class") == cls
                and r.get("class") in CLUSTER_COUNT_CLASSES
                and now - float(r["ts"]) <= REPORT_CLUSTER_SEC
            ]
            any_cls = [
                r
                for r in self._reports
                if r.get("target_steam") == target_steam
                and r.get("class") in CLUSTER_COUNT_CLASSES
                and now - float(r["ts"]) <= REPORT_CLUSTER_SEC
            ]
            by_same = {r.get("by_steam") for r in same if r.get("by_steam")}
            by_any = {r.get("by_steam") for r in any_cls if r.get("by_steam")}
        n_prog = len(by_any)
        # Пока <3 — warn цели И всем отправителям: прогресс до кика
        if 0 < n_prog < REPORT_CLUSTER_N:
            left = REPORT_CLUSTER_N - n_prog
            why = CLUSTER_LABEL.get(cls, "жалоба")
            nick = (target_nick or "игрок")[:24]
            msg_target = (
                f"На вас !r {n_prog}/{REPORT_CLUSTER_N} ({why}). Ещё {left} — Kick"
            )
            msg_reporter = (
                f"!r на {nick}: {n_prog}/{REPORT_CLUSTER_N} ({why}). Ещё {left} — Kick"
            )
            if not self._immune(target_steam):
                self._warn(target_steam, msg_target)
            warned_rep: list[str] = []
            for sid in sorted(by_any):
                if not sid or sid == target_steam or self._immune(sid):
                    continue
                self._warn(sid, msg_reporter)
                warned_rep.append(sid)
            self._append_log(
                {
                    "event": "report_progress_warn",
                    "steamId": target_steam,
                    "name": (target_nick or "")[:48],
                    "n": n_prog,
                    "need": REPORT_CLUSTER_N,
                    "class": cls,
                    "warnedReporters": warned_rep,
                }
            )
        # Однотипные ≥3 ИЛИ любые ≥3 от разных людей
        if len(by_same) >= REPORT_CLUSTER_N:
            tag = cls
            by = by_same
        elif len(by_any) >= REPORT_CLUSTER_N:
            tag = "mixed"
            by = by_any
        else:
            return
        step = self._peek_step(target_steam, KIND_REPORT_CLUSTER)
        allow_ban = step > 0
        why = CLUSTER_LABEL.get(tag, "кластер жалоб")
        if step == 0:
            label = f"Auto-kick {target_nick}"
        else:
            label = f"бан {LADDER_DAYS[min(step, 3)]}д {target_nick}"
        self._punish(
            steam_id=target_steam,
            name=target_nick,
            kind=KIND_REPORT_CLUSTER,
            reason=f"кластер !r ({why})",
            rule="§3 кластер !r",
            evidence=f"reporters={len(by)} class={tag}",
            allow_ban=allow_ban,
            broadcast=f"{PREFIX}: {label} — {why}",
        )

    def _maybe_roll_squad_kick(
        self,
        *,
        reporter_steam: str,
        squad_id: str,
        reason: str,
    ) -> None:
        """!r <номер отряда> — кик только SL своей команды, если он только что сел в технику."""
        if not reporter_steam or not squad_id:
            return
        if self._in_preparation():
            self._warn(
                reporter_steam,
                "На подготовке !r за ROLL не действует (п.11.5: кто сел первым).",
            )
            return
        now = time.time()
        with self._lock:
            reporter_rolls = [
                (t, n)
                for t, n in self._rolls.get(reporter_steam, [])
                if now - t <= ROLL_REPORT_WINDOW_SEC
            ]
        if not reporter_rolls:
            self._warn(
                reporter_steam,
                "Отказ от ролла: !r только в течение 1 мин после своего !roll",
            )
            return

        rep = self._roster_player(reporter_steam)
        team = str((rep or {}).get("teamId") or "").strip()
        if team.upper() in ("", "N/A", "NA", "NONE", "-"):
            self._warn(reporter_steam, "Не вижу вашу команду — !r по номеру отряда не принят")
            return

        sl: dict[str, Any] | None = None
        saw_squad = False
        with self._lock:
            snap = list(self._roster_snap.values())
            occupied = dict(self._vehicle_since)
        for info in snap:
            if str((info or {}).get("teamId") or "") != team:
                continue
            if str((info or {}).get("squadId") or "") != squad_id:
                continue
            saw_squad = True
            if bool((info or {}).get("isLeader")):
                sl = info
                break

        if not saw_squad:
            self._warn(reporter_steam, f"Отряда {squad_id} на вашей команде нет")
            return
        if not sl:
            self._warn(reporter_steam, f"У отряда {squad_id} не вижу командира")
            return

        steam = str(sl.get("steamId") or "").strip()
        if not steam or steam == reporter_steam or self._immune(steam):
            return
        vehicle = str(sl.get("vehicle") or "").strip()
        in_veh = bool(vehicle) and vehicle.upper() not in ("N/A", "NA", "NONE", "-", "")
        if not in_veh:
            self._warn(reporter_steam, f"Командир отряда {squad_id} не в технике")
            return
        occupy = occupied.get(steam)
        if (
            occupy
            and occupy[1] == vehicle
            and now - float(occupy[0]) > VEHICLE_OCCUPY_GRACE_SEC
        ):
            self._warn(
                reporter_steam,
                f"Командир отряда {squad_id} уже >1 мин в технике — отказ от ролла не применяется",
            )
            return

        self._append_log(
            {
                "event": "roll_squad_targets",
                "squadId": squad_id,
                "teamId": team,
                "bySteam": reporter_steam,
                "targets": [str(sl.get("name") or "")[:32]],
                "slOnly": True,
                "reason": (reason or "")[:120],
            }
        )
        self._maybe_roll_vehicle_kick(
            target_steam=steam,
            target_nick=str(sl.get("name") or ""),
            reason=reason,
            has_report=True,
            reporter_steam=reporter_steam,
        )

    def _maybe_roll_vehicle_kick(
        self,
        *,
        target_steam: str,
        target_nick: str,
        reason: str,
        has_report: bool,
        reporter_steam: str = "",
    ) -> None:
        if not has_report or not target_steam:
            return
        if self._in_preparation():
            if reporter_steam:
                self._warn(
                    reporter_steam,
                    "На подготовке !r за ROLL не действует (п.11.5: кто сел первым).",
                )
            return
        info = self._roster_player(target_steam)
        vehicle = str(info.get("vehicle") or "").strip()
        in_vehicle = bool(vehicle) and vehicle.upper() not in ("N/A", "NA", "NONE", "-")
        name = str(info.get("name") or target_nick or "")[:48]
        now = time.time()

        # Обновим таймер техники по текущему roster (если scan ещё не видел)
        if in_vehicle:
            with self._lock:
                prev = self._vehicle_since.get(target_steam)
                if not prev or prev[1] != vehicle:
                    self._vehicle_since[target_steam] = (now, vehicle)
        else:
            with self._lock:
                self._vehicle_since.pop(target_steam, None)

        with self._lock:
            # !r за отказ — только ≤1 мин после ролла репортера
            reporter_rolls = []
            if reporter_steam:
                reporter_rolls = [
                    (t, n)
                    for t, n in self._rolls.get(reporter_steam, [])
                    if now - t <= ROLL_REPORT_WINDOW_SEC
                ]
            my_rolls = [
                (t, n) for t, n in self._rolls.get(target_steam, []) if now - t < 600
            ]
            others = []
            for sid, hist in self._rolls.items():
                if sid == target_steam:
                    continue
                for t, n in hist:
                    if now - t < 600:
                        others.append((sid, t, n))
            occupy = self._vehicle_since.get(target_steam)

        if not reporter_rolls:
            if reporter_steam:
                self._warn(
                    reporter_steam,
                    "Отказ от ролла: !r только в течение 1 мин после своего !roll",
                )
            return

        # Давно сидит в той же технике (>1 мин) — скорее занял до ролла, не кикаем
        if (
            in_vehicle
            and occupy
            and occupy[1] == vehicle
            and now - float(occupy[0]) > VEHICLE_OCCUPY_GRACE_SEC
        ):
            if reporter_steam:
                self._warn(
                    reporter_steam,
                    "Цель уже >1 мин в технике — отказ от ролла не применяется",
                )
            self._append_log(
                {
                    "event": "roll_skip_long_occupy",
                    "steamId": target_steam,
                    "name": name,
                    "vehicle": vehicle,
                    "occupySec": int(now - float(occupy[0])),
                    "reason": (reason or "")[:120],
                }
            )
            return

        won = False
        lost_to_reporter = False
        if my_rolls:
            my_best = max(n for _, n in my_rolls)
            higher = [o for o in others if o[2] > my_best]
            won = not higher
            if reporter_steam:
                for sid, _t, n in others:
                    if sid == reporter_steam and n > my_best:
                        lost_to_reporter = True
                        break
        else:
            won = False
            # Цель не роллилась, репортер роллился → отказ от ролла
            if reporter_steam and any(sid == reporter_steam for sid, _t, _n in others):
                lost_to_reporter = True

        # В технике без выигранного ролла — Kick.
        # Или не роллился / проиграл репортеру (даже если уже вышел из техники).
        if won:
            return
        if not in_vehicle and not lost_to_reporter and my_rolls:
            # роллился, не проиграл конкретно репортеру, не в технике
            return
        if not in_vehicle and not my_rolls and not lost_to_reporter:
            return

        if not my_rolls:
            detail = "без ролла"
        elif lost_to_reporter or (my_rolls and not won):
            detail = "проиграл ролл" if my_rolls else "без ролла"
        else:
            detail = "без ролла"
        occupy_sec = (
            int(now - float(occupy[0])) if occupy and occupy[1] == vehicle else 0
        )
        self._punish(
            steam_id=target_steam,
            name=name,
            kind=KIND_ROLL_VEHICLE,
            reason=f"техника {detail} (п.11.4)",
            rule="§2 ролл+техника",
            evidence=(
                f"vehicle={vehicle or 'N/A'}; occupy={occupy_sec}s; "
                f"lost_to_reporter={lost_to_reporter}; {reason[:100]}"
            ),
            allow_ban=False,
            broadcast=f"{PREFIX}: Auto-kick {name} — техника без ролла (п.11.4)",
        )

    def _maybe_tk_kick(
        self,
        steam_id: str,
        name: str,
        allow_ban: bool,
        min_hits: int | None = None,
        require_burst: bool = True,
    ) -> None:
        """Авто: ≥3 ТК за матч (любой интервал / >30с) ИЛИ ≥2 с интервалом ≤30с.
        По !r: ≥min_hits за окно (без burst). Мины/арта не считаются."""
        need = TK_KICK_N if min_hits is None else max(1, int(min_hits))
        now = time.time()
        with self._lock:
            # копим за сессию; для burst смотрим короткое окно
            all_hits = [
                (t, v)
                for t, v in self._tk_hits.get(steam_id, [])
                if now - t <= TK_ACCUM_SEC
            ]
            self._tk_hits[steam_id] = all_hits
            n_all = len(all_hits)
            recent = [(t, v) for t, v in all_hits if now - t <= TK_WINDOW_SEC]
            n_recent = len(recent)
            times_recent = sorted(t for t, _ in recent)

        # ≥3 ТК за матч — кик даже с большим интервалом
        if require_burst and n_all >= TK_ACCUM_KICK_N:
            note = f", накоплено ≥{TK_ACCUM_KICK_N}"
            evidence = f"n={n_all} accum>={TK_ACCUM_KICK_N} window={TK_ACCUM_SEC}s"
            self._punish(
                steam_id=steam_id,
                name=name,
                kind=KIND_TK,
                reason=f"ТК ({n_all} своих ноков{note})",
                rule="§4 ТК",
                evidence=evidence,
                allow_ban=allow_ban,
                broadcast=f"{PREFIX}: Auto-kick {name} — ТК ({n_all} своих ноков{note})",
            )
            return

        n = n_recent
        times = times_recent
        if n < need:
            return
        if require_burst:
            burst = any(
                times[i] - times[i - 1] <= TK_BURST_SEC for i in range(1, len(times))
            )
            if not burst:
                return
            note = f", интервал ≤{TK_BURST_SEC}с"
            evidence = f"n={n} burst<={TK_BURST_SEC}s window={TK_WINDOW_SEC}s"
        else:
            note = " + !r"
            evidence = f"n={n} window={TK_WINDOW_SEC}s min={need} via=!r"
        self._punish(
            steam_id=steam_id,
            name=name,
            kind=KIND_TK,
            reason=f"ТК ({n} своих ноков{note})",
            rule="§4 ТК",
            evidence=evidence,
            allow_ban=allow_ban,
            broadcast=f"{PREFIX}: Auto-kick {name} — ТК ({n} своих ноков{note})",
        )

    # ----- log tail (Wound / TK) ---------------------------------------------

    def _tail_loop(self) -> None:
        while True:
            try:
                self._tail_once()
            except Exception:
                pass
            time.sleep(0.8)

    def _tail_once(self) -> None:
        if not self.squad_log.is_file():
            return
        size = self.squad_log.stat().st_size
        if size < self._log_pos:
            self._log_pos = 0
        if size == self._log_pos:
            return
        with self.squad_log.open("rb") as fh:
            fh.seek(self._log_pos)
            chunk = fh.read()
            self._log_pos = fh.tell()
        if not chunk:
            return
        text = chunk.decode("utf-8", "replace")
        for line in text.splitlines():
            self._on_log_line(line)

    def on_teamkill_message(
        self,
        *,
        killer_nick: str,
        victim_nick: str,
        killer_steam: str = "",
    ) -> None:
        """Официальный RCON «Nick [TeamKill] Victim» — Squad уже подтвердил ТК."""
        kn = (killer_nick or "").strip()[:48]
        vn = (victim_nick or "").strip()[:48]
        if not kn or not vn or nicks_equivalent(kn, vn):
            return
        killer = self._roster_player(killer_steam, kn)
        ksteam = str(
            (killer or {}).get("steamId") or (killer_steam or "").strip()
        )
        if not ksteam or self._immune(ksteam):
            # steam неизвестен — всё равно пробуем резолв по нику
            if not ksteam:
                self._append_log(
                    {
                        "event": "tk_skip",
                        "reason": "no_killer_steam",
                        "killer": kn,
                        "victim": vn,
                        "source": "teamkill_msg",
                    }
                )
            return
        victim = self._roster_player("", vn)
        self._register_tk_hit(
            ksteam=ksteam,
            kname=str((killer or {}).get("name") or kn)[:48],
            victim_nick=vn,
            victim=victim,
            weapon="",
            source="teamkill_msg",
            require_same_team=False,
        )

    def _register_tk_hit(
        self,
        *,
        ksteam: str,
        kname: str,
        victim_nick: str,
        victim: dict[str, Any] | None,
        weapon: str = "",
        source: str,
        require_same_team: bool,
    ) -> bool:
        """Пишет tk_hit + копит счётчик. False если отфильтровано/дедуп."""
        if not ksteam or self._immune(ksteam):
            return False
        victim = victim or {}
        vsteam = str(victim.get("steamId") or "").strip()
        vname = (
            str(victim.get("name") or "").strip()
            or (victim_nick or "").strip()
            or "—"
        )[:48]
        if vsteam and vsteam == ksteam:
            return False
        if require_same_team:
            killer = self._roster_player(ksteam)
            kt = self._team_id(ksteam) or str(
                (killer or {}).get("teamId") or ""
            ).strip()
            if kt.upper() in ("", "N/A", "NA", "NONE", "-"):
                kt = ""
            vt = self._team_id(vsteam) if vsteam else ""
            if not vt:
                raw_vt = str(victim.get("teamId") or "").strip()
                vt = (
                    ""
                    if raw_vt.upper() in ("", "N/A", "NA", "NONE", "-")
                    else raw_vt
                )
            if not kt or not vt or kt != vt:
                self._append_log(
                    {
                        "event": "tk_skip",
                        "reason": "team_mismatch_or_unknown",
                        "steamId": ksteam,
                        "name": kname[:48],
                        "victim": vname,
                        "killerTeam": kt,
                        "victimTeam": vt,
                        "source": source,
                    }
                )
                return False

        now = time.time()
        pair_key = f"{ksteam}|{self._nick_key(vname) or vsteam or victim_nick}"
        with self._lock:
            last = float(self._tk_pair_dedupe.get(pair_key) or 0)
            if now - last < 4.0:
                return False
            self._tk_pair_dedupe[pair_key] = now
            # чистка старых ключей
            if len(self._tk_pair_dedupe) > 400:
                self._tk_pair_dedupe = {
                    k: t
                    for k, t in self._tk_pair_dedupe.items()
                    if now - t < 120
                }

            vid = vsteam or self._nick_key(vname) or vname
            hits = self._tk_hits.setdefault(ksteam, [])
            hits.append((now, vid))
            self._tk_hits[ksteam] = [
                (t, v) for t, v in hits if now - t <= TK_ACCUM_SEC
            ]
            n_all = len(self._tk_hits[ksteam])
            n_burst = sum(
                1 for t, _ in self._tk_hits[ksteam] if now - t <= TK_BURST_SEC
            )

        killer = self._roster_player(ksteam)
        kt = self._team_id(ksteam) or str((killer or {}).get("teamId") or "")
        sqid = str((killer or {}).get("squadId") or "").strip()
        wh = human_weapon(weapon) if weapon else "—"
        clock = datetime.now(MSK).strftime("%H:%M:%S")
        where = (
            f"отряд #{sqid}, команда {kt}" if sqid else (f"команда {kt}" if kt else "—")
        )
        summary = (
            f"ТК-улика {n_all}/{TK_ACCUM_KICK_N} "
            f"(быстрые {n_burst}/{TK_KICK_N} за {TK_BURST_SEC}с)\n"
            f"Когда: {clock} МСК\n"
            f"Кто бил: {kname}\n"
            f"Кого нокнул: {vname}\n"
            f"Где: {where}\n"
            f"Оружие: {wh}"
        )
        self._append_log(
            {
                "event": "tk_hit",
                "steamId": ksteam,
                "name": kname[:48],
                "victim": vname[:48],
                "weapon": (weapon or "")[:80],
                "weaponHuman": wh[:80],
                "team": kt,
                "squad": sqid[:16],
                "count": n_all,
                "need": TK_ACCUM_KICK_N,
                "burstCount": n_burst,
                "burstNeed": TK_KICK_N,
                "source": source,
                "summary": summary,
            }
        )
        self._maybe_tk_kick(ksteam, kname, allow_ban=False, require_burst=True)
        return True

    def _reset_tk_counters(self, reason: str) -> None:
        """Обнулить накопленные ТК у всех (новый раунд/карта)."""
        with self._lock:
            n_players = len(self._tk_hits)
            n_hits = sum(len(v) for v in self._tk_hits.values())
            self._tk_hits.clear()
            self._tk_pair_dedupe.clear()
        if n_hits or n_players:
            self._append_log(
                {
                    "event": "tk_reset",
                    "reason": reason[:80],
                    "players": n_players,
                    "hits": n_hits,
                }
            )

    def _on_log_line(self, line: str) -> None:
        if "Match State Changed" in line:
            ms = MATCH_STATE_RE.search(line)
            if ms:
                state = ms.group("state")
                with self._lock:
                    prev = self._match_state
                    self._match_state = state
                if state in TK_RESET_MATCH_STATES and prev != state:
                    self._reset_tk_counters(f"match:{prev}->{state}")
            return
        if "Wound():" not in line:
            return
        m = WOUND_RE.search(line)
        if not m:
            return
        weapon = m.group("weapon") or ""
        if MINE_ARTY_RE.search(weapon):
            return
        ksteam = m.group("ksteam")
        victim_nick = (m.group("victim") or "").strip()[:48]
        if not ksteam or self._immune(ksteam):
            return

        killer = self._roster_player(ksteam)
        victim = self._roster_player("", victim_nick)
        kname = str(killer.get("name") or "")[:48] or ksteam
        self._register_tk_hit(
            ksteam=ksteam,
            kname=kname,
            victim_nick=victim_nick,
            victim=victim,
            weapon=weapon,
            source="wound",
            require_same_team=True,
        )


def _safe(s: str, limit: int = 180) -> str:
    t = re.sub(r"[\r\n\x00]+", " ", str(s or "")).strip()
    return t[:limit]


_LIST_SQUAD_RE = re.compile(
    r"ID:\s*(\d+)\s*\|\s*Name:\s*(.*?)\s*\|\s*Size:\s*(\d+)\s*\|\s*Locked:\s*(True|False)",
    re.I,
)
_LIST_TEAM_RE = re.compile(
    r"Team ID:\s*(\d+)\s*\((.+?)\)\s*-\s*Tickets:\s*(\d+)", re.I
)
_LIST_SQUAD_CREATOR_RE = re.compile(
    r"Creator Name:\s*(.*?)\s*\|\s*Creator Online IDs:.*?steam:\s*(7656\d+)",
    re.I,
)


def parse_list_squads(text: str) -> dict[str, dict[str, str]]:
    """ListSquads → teamId -> {squadId: name}."""
    meta = parse_list_squads_meta(text)
    return {
        tid: {sid: str((info or {}).get("name") or "") for sid, info in sm.items()}
        for tid, sm in meta.items()
    }


def parse_list_squads_meta(
    text: str,
) -> dict[str, dict[str, dict[str, str]]]:
    """ListSquads → teamId -> squadId -> {name, creatorSteam, creatorName}."""
    teams: dict[str, dict[str, dict[str, str]]] = {"1": {}, "2": {}}
    cur: str | None = None
    for line in (text or "").splitlines():
        tm = _LIST_TEAM_RE.search(line)
        if tm:
            cur = tm.group(1)
            continue
        sm = _LIST_SQUAD_RE.search(line)
        if not (sm and cur in teams):
            continue
        cm = _LIST_SQUAD_CREATOR_RE.search(line)
        teams[cur][sm.group(1)] = {
            "name": (sm.group(2) or "").strip(),
            "creatorSteam": (cm.group(2) if cm else ""),
            "creatorName": (cm.group(1).strip() if cm else ""),
        }
    return teams


def classify_special_squad(name: str) -> str | None:
    """'tech' | 'drg' | None — по имени отряда."""
    n = (name or "").lower().replace("ё", "е").strip()
    n = re.sub(r"^\[[^\]]*\]\s*", "", n)
    n = re.sub(r"\s+", "", n)
    # TEX / ТЕХ / TECH / teh / техника (кириллица и латиница)
    if re.fullmatch(r"(?:тех|teh|tex|tech|техника)\d*", n):
        return "tech"
    if re.fullmatch(r"(?:дрг|drg)\d*", n):
        return "drg"
    return None


def parse_roster_blob(blob: str) -> dict[str, dict[str, Any]]:
    """steam -> {steamId, name, teamId, squadId, isLeader, vehicle}"""
    out: dict[str, dict[str, Any]] = {}
    for block in re.split(r"\n(?=ID:\s*\d+)", blob or ""):
        if "steam:" not in block:
            continue
        sm = re.search(r"steam:\s*(7656\d+)", block, re.I)
        nm = re.search(r"Name:\s*(.+?)(?:\s*\|\s*Team|\s*$)", block, re.I | re.M)
        tm = re.search(r"Team ID:\s*(\d+|N/A)", block, re.I)
        sq = re.search(r"Squad ID:\s*(\d+|N/A)", block, re.I)
        ld = re.search(r"Is Leader:\s*(True|False)", block, re.I)
        vm = re.search(r"Vehicle:\s*([^\n|]+)", block, re.I)
        if not sm:
            continue
        sid = sm.group(1)
        squad_raw = (sq.group(1) if sq else "").strip()
        out[sid] = {
            "steamId": sid,
            "name": (nm.group(1).strip() if nm else "")[:48],
            "teamId": (tm.group(1) if tm else ""),
            "squadId": squad_raw if squad_raw.isdigit() else "",
            "isLeader": bool(ld and ld.group(1).lower() == "true"),
            "vehicle": (vm.group(1).strip() if vm else "N/A"),
        }
    return out


def get_automod(key: str) -> Automod | None:
    """Return PB1/PB2 automod instance or None."""
    k = (key or "").strip().upper()
    return INSTANCES.get(k)


# Singletons used by agent (AUTOMOD = PB1 for backward compat)
INSTANCES: dict[str, Automod] = {
    k: Automod(k, host) for k, host in AUTOMOD_HOSTS.items()
}
AUTOMOD = INSTANCES["PB1"]
