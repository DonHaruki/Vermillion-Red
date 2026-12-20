# -*- coding: utf-8 -*-
"""
Vermillion-Red · 朱红音志 — 本地只读数据同步与打包脚本 (sync.py)

严格原则：
1. foobar2000 的 metadb.sqlite 与 config.sqlite 仅以 URI ?mode=ro 只读打开，
   绝不修改、创建或写入数据库及源音乐目录任何文件。
2. 所有本机路径与个人脱敏词表读取自 .gitignore 忽略的 .sync.local.json
   （示例见 .sync.local.example.json），公开仓库零个人标识残留。
3. 输出至 docs/ 的 JSON 与封面哈希不含任何本地路径、盘符、用户名、UID、邮箱或完整版权歌词。
"""
from __future__ import annotations

import hashlib
import html
import io
import json
import os
import re
import sqlite3
import struct
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import mutagen
from PIL import Image, ImageOps

REPO_ROOT = Path(__file__).resolve().parent
DOCS_DIR = REPO_ROOT / "docs"
DATA_DIR = DOCS_DIR / "data"
PLATES_DIR = DOCS_DIR / "assets" / "plates"
COVERS_DIR = DOCS_DIR / "assets" / "covers"

def _load_sync_config() -> dict[str, Any]:
    cfg_path = REPO_ROOT / ".sync.local.json"
    if cfg_path.exists():
        return json.loads(cfg_path.read_text(encoding="utf-8"))
    appdata = os.environ.get("APPDATA", "")
    return {
        "db_path": str(Path(appdata) / "foobar2000-v2" / "metadb.sqlite") if appdata else "",
        "config_db_path": str(Path(appdata) / "foobar2000-v2" / "config.sqlite") if appdata else "",
        "music_root": os.environ.get("VR_MUSIC_ROOT", ""),
        "work_dir": os.environ.get("VR_WORK_DIR", ""),
        "obsidian_attach": os.environ.get("VR_ATTACH_DIR", ""),
        "report_dir": os.environ.get("VR_REPORT_DIR", ""),
        "extra_scrub_patterns": [],
    }


LOCAL_CFG = _load_sync_config()
DB_PATH = Path(LOCAL_CFG["db_path"])
CONFIG_DB_PATH = Path(LOCAL_CFG["config_db_path"])
STATS_GUID = "C653739F_14B3_4EF2_819B_A3E2883230AE"
MUSIC_ROOT = str(LOCAL_CFG["music_root"])

WORK_DIR = Path(LOCAL_CFG["work_dir"])
CORPUS_JSON = WORK_DIR / "lyric_corpus_stats_20261219.json"
RHYTHM_JSON = WORK_DIR / "lyric_rhythm_stats_20261219.json"
MOTIFS_JSON = WORK_DIR / "lyric_motifs_20261219.json"

OBSIDIAN_ATTACH = Path(LOCAL_CFG["obsidian_attach"])
REPORT_DIR = Path(LOCAL_CFG["report_dir"])

TZ_CN = timezone(timedelta(hours=8))

SKIP_TOP_DIRS = {
    "$RECYCLE.BIN",
    "System Volume Information",
    ".agents",
    ".workbuddy-ai",
    "ASR_Models",
    "曲库工作台",
    "电报下载",
    "Vermillion-Red",
}

COMPILATION_TOP = {
    "歌谣曲",
    "歌",
    "続・青春歌年鑑 '89 PLUS (TOCT-10850)",
    "青春歌年鑑 80年代 総集編 (MHCL-436～7)",
    "青春歌年鑑デラックス '85-'89 (PCCA-03305)",
}

SCATTER_TOP = {"歌谣曲", "歌"}

ARTIST_NORM = {
    "中山美穗": "中山美穂",
    "中山美穂": "中山美穂",
    "NAKAYAMA MIHO": "中山美穂",
    "Miho Nakayama": "中山美穂",
    "松田圣子": "松田聖子",
    "松田聖子": "松田聖子",
    "Seiko Matsuda": "松田聖子",
    "山口 百恵": "山口百恵",
    "山口百恵": "山口百恵",
    "山口百惠": "山口百恵",
    "邓丽君": "鄧麗君",
    "鄧麗君": "鄧麗君",
    "Teresa Teng": "鄧麗君",
    "中森明菜": "中森明菜",
    "Akina Nakamori": "中森明菜",
    "菊池桃子": "菊池桃子",
    "Momoko Kikuchi": "菊池桃子",
    "浅香唯": "浅香唯",
    "Yui Asaka": "浅香唯",
    "本田美奈子": "本田美奈子",
    "本田美奈子.": "本田美奈子",
    "工藤静香": "工藤静香",
    "久保田早紀": "久保田早紀",
    "中島みゆき": "中島みゆき",
    "宇多田ヒカル": "宇多田ヒカル",
    "松原みき": "松原みき",
    "安室奈美恵": "安室奈美恵",
    "稲垣潤一": "稲垣潤一",
    "稻垣润一": "稲垣潤一",
    "田中律子": "田中律子",
    "亜蘭知子": "亜蘭知子",
    "亚兰知子": "亜蘭知子",
    "渡辺美里": "渡辺美里",
    "渡边美里": "渡辺美里",
    "薬師丸ひろ子": "薬師丸ひろ子",
    "药师丸博子": "薬師丸ひろ子",
}

TOP5_ARTISTS = ["中山美穂", "菊池桃子", "中森明菜", "松田聖子", "浅香唯"]

PLATE_STEMS = [
    "showa_object_phone_2026",
    "showa_object_window_2026",
    "showa_object_cup_2026",
    "showa_object_clock_2026",
    "showa_object_keepsake_2026",
    "showa_palette_white_2026",
    "showa_palette_blue_2026",
    "showa_palette_red_2026",
    "showa_palette_metal_black_2026",
]

MOTIF_PLATE_MAP = {
    "obj_phone": "assets/plates/showa_object_phone_2026.webp",
    "obj_window": "assets/plates/showa_object_window_2026.webp",
    "obj_cup": "assets/plates/showa_object_cup_2026.webp",
    "obj_clock": "assets/plates/showa_object_clock_2026.webp",
    "obj_keepsake_travel": "assets/plates/showa_object_keepsake_2026.webp",
    "col_white": "assets/plates/showa_palette_white_2026.webp",
    "col_blue": "assets/plates/showa_palette_blue_2026.webp",
    "col_red": "assets/plates/showa_palette_red_2026.webp",
    "col_metal_black": "assets/plates/showa_palette_metal_black_2026.webp",
}

MOTIF_HIGHLIGHT_RE = {
    "obj_phone": r"(電話|でんわ|受話器|テレフォン|ベル|midnight\s+call|ring\s+my\s+bell|telephone)",
    "obj_window": r"(ガラス|硝子|窓|鏡|かがみ|扉|ドア|回転ドア|鍵|カーテン|部屋|へや)",
    "obj_cup": r"(コーヒー|珈琲|ワイン|林檎酒|果実酒|シャンパン|カクテル|グラス|カフェ|バー|煙草|タバコ|たばこ)",
    "obj_clock": r"(時計|とけい|腕時計|砂時計|レコードの針|秒針)",
    "obj_keepsake_travel": r"(指輪|リング|レインコート|コート|シャツ|パラソル|スカーフ|靴|花瓶|卒業写真|写真|手紙|カレンダー|汽車|駅|ホーム|クーペ|ハイウェイ|ルーフ)",
    "col_white": r"(白い|白く|真っ白|snow\s*white|白雪)",
    "col_blue": r"(青い|蒼い|青く|蒼く|ブルー|blue)",
    "col_red": r"(赤い|紅い|赤く|紅く|真っ赤|ルージュ|口紅|薔薇|ローズ|red|rose)",
    "col_metal_black": r"(金色|黄金色|銀色|黒い|黒く|繻子)",
}

PALETTE_GROUPS = [
    {
        "motif_id": "col_white",
        "kicker": "色相志 · 其一",
        "title": "白",
        "plate": "assets/plates/showa_palette_white_2026.webp",
        "swatches": [
            {"id": "sw_white_1", "name": "碎云白", "hex": "#ECEFF3", "ja": "白い雲 ちぎれて", "artist": "菊池桃子", "song": "南回帰線", "note": "独处房间里窗外散开的轻云，湿润而轻盈。"},
            {"id": "sw_white_2", "name": "窗框白", "hex": "#F4F1E8", "ja": "白い開き窓", "artist": "菊池桃子", "song": "カレンダーにイニシャル", "note": "推开时带风声的暖白木窗，是阳光最先落脚处。"},
            {"id": "sw_white_3", "name": "漆白", "hex": "#E6E2D8", "ja": "君の白いクーペ", "artist": "稲垣潤一", "song": "夏のクラクション", "note": "海岸弯道上带金属烤漆反光的夏末轿跑车。"},
            {"id": "sw_white_4", "name": "粉雪白", "hex": "#DFE7EE", "ja": "白い粉雪 舞い散る窓", "artist": "中森明菜", "song": "MIND GAME", "note": "透着微蓝寒意的细雪，覆在深夜未关严的窗外。"},
        ],
    },
    {
        "motif_id": "col_blue",
        "kicker": "色相志 · 其二",
        "title": "青与蓝",
        "plate": "assets/plates/showa_palette_blue_2026.webp",
        "swatches": [
            {"id": "sw_blue_1", "name": "笔痕青", "hex": "#2C5E8A", "ja": "青いペンで書いてた", "artist": "菊池桃子", "song": "卒業 -GRADUATION-", "note": "校服口袋与毕业册里，停在四月光影下的钢笔墨迹。"},
            {"id": "sw_blue_2", "name": "疾风苍", "hex": "#2A6B78", "ja": "蒼く 早く 駆け抜ける", "artist": "浅香唯", "song": "STAR", "note": "高速穿行城市夜色时的青苍残影，锐利而年轻。"},
            {"id": "sw_blue_3", "name": "勿忘蓝", "hex": "#6C9BD2", "ja": "ブルー忘れな草は", "artist": "浅香唯", "song": "虹のDreamer", "note": "清朗微凉的淡蓝花色，留住不愿褪色的夏秋梦境。"},
            {"id": "sw_blue_4", "name": "寒室蓝", "hex": "#1E324A", "ja": "青い部屋は寒いの", "artist": "松田聖子", "song": "Blue", "note": "把离别后室温骤降的整间屋子都浸入深蓝。"},
        ],
    },
    {
        "motif_id": "col_red",
        "kicker": "色相志 · 其三",
        "title": "赤与绯",
        "plate": "assets/plates/showa_palette_red_2026.webp",
        "swatches": [
            {"id": "sw_red_1", "name": "豌豆绯", "hex": "#D84E5F", "ja": "赤いスイートピー", "artist": "松田聖子", "song": "赤いスイートピー", "note": "春色列车终点站外，略带羞涩却无比坚定的花绯。"},
            {"id": "sw_red_2", "name": "莓果赤", "hex": "#C7333C", "ja": "赤いイチゴ 君にあげるわ", "artist": "中山美穂", "song": "スウェーデンの城", "note": "童话城堡里明艳欲滴、带着甜味与微酸的果赤。"},
            {"id": "sw_red_3", "name": "唇膏绛", "hex": "#9E2538", "ja": "ルージュの口びる", "artist": "中森明菜", "song": "少女A", "note": "青春叛逆期镜前涂抹的第一抹锋利绛红。"},
            {"id": "sw_red_4", "name": "蝎星赤", "hex": "#7C1B28", "ja": "さそり座の赤い星", "artist": "中山美穂", "song": "「C」", "note": "暗夜天蝎座星芒般的深酒红，压着试探与危险。"},
        ],
    },
    {
        "motif_id": "col_metal_black",
        "kicker": "色相志 · 其四",
        "title": "金、银与黑",
        "plate": "assets/plates/showa_palette_metal_black_2026.webp",
        "swatches": [
            {"id": "sw_metal_1", "name": "流金砂", "hex": "#C89B4B", "ja": "金色の砂をひとつまみ", "artist": "中山美穂", "song": "黄金海岸", "note": "黄昏沙滩上随指缝漏落的暖金颗粒，闪着旧梦光泽。"},
            {"id": "sw_metal_2", "name": "机翼银", "hex": "#BFC7CF", "ja": "銀色に 光る翼が", "artist": "菊池桃子", "song": "Ocean Side", "note": "晴空远方划过海平面的一道冷银反光，轻捷而遥远。"},
            {"id": "sw_metal_3", "name": "繻子黑", "hex": "#1B1A20", "ja": "黒い繻子の靴から", "artist": "中森明菜", "song": "TANGO NOIR", "note": "暗夜舞步中自带丝缎光泽的浓黑，冷峻华丽。"},
            {"id": "sw_metal_4", "name": "薄纱墨", "hex": "#34323B", "ja": "黒いヴェール", "artist": "松田聖子", "song": "Marrakech", "note": "异域晚风里半透明的炭墨薄纱，藏着未说破的往事。"},
        ],
    },
]

NETEASE_SNAPSHOT_DATE = "2026-11-16"
NETEASE_CACHE_DATE = "2026-11-25"
NETEASE_TOP100_PLAYS = 18069
NETEASE_TOP100_HOURS = 1200.9

NETEASE_HOURLY_COUNTS = [
    14, 11, 0, 0, 0, 0, 1, 5, 10, 25,
    13, 8, 11, 28, 29, 26, 25, 10, 6, 12,
    13, 13, 14, 26,
]

DUAL_TRACK_REFS = [
    {"title": "さよならの向う側", "artist": "山口百恵", "netease": 133, "match": ["さよならの向う側"], "match_mode": "sum", "note": "极致离别曲：云端反复重温，本地精选集审慎留白"},
    {"title": "難破船", "artist": "中森明菜", "netease": 220, "match": ["難破船"], "match_mode": "sum", "note": "情绪温差典型：凄绝悲歌留驻流媒体，本地聚焦都会专辑"},
    {"title": "恋人たちのイリュージョン", "artist": "田中律子", "netease": 960, "match": ["恋人たちのイリュージョン"], "match_mode": "sum", "note": "本地快速追赶中，已升格为无损 FLAC"},
    {"title": "夏色片想い", "artist": "菊池桃子", "netease": 319, "match": ["夏色片想い"], "match_mode": "sum", "note": "林哲司作曲单曲精选高频循环，本地持续补听"},
    {"title": "Midnight Pretenders", "artist": "亜蘭知子", "netease": 263, "match": ["Midnight Pretenders"], "match_mode": "max", "note": "1983 City Pop 核心代表作，两栖夜色标杆"},
    {"title": "夏のクラクション", "artist": "稲垣潤一", "netease": 454, "match": ["夏のクラクション"], "match_mode": "max", "note": "双端通吃夏末 AOR 名曲（林哲司作曲）"},
    {"title": "Adventure", "artist": "菊池桃子", "netease": 306, "match": ["Adventure"], "match_mode": "max", "note": "双端核心主打，本地融于整专、云端独立高播"},
    {"title": "SWEET MEMORIES", "artist": "松田聖子", "netease": 151, "match": ["SWEET MEMORIES"], "match_mode": "max", "note": "双端均衡共鸣经典"},
    {"title": "WAKU WAKUさせて", "artist": "中山美穂", "netease": 90, "match": ["WAKU WAKUさせて"], "match_mode": "sum", "note": "高度趋同代表：无损与流媒同步高频"},
    {"title": "卒業 -GRADUATION-", "artist": "菊池桃子", "netease": 101, "match": ["卒業"], "match_mode": "sum", "note": "双端倍率最接近的合流曲目，正逼平云端历史计数"},
]

DUAL_CLUSTERS = [
    {"cluster": "昭和女偶像", "local_tracks": 756, "local_plays": 5791, "ne_tracks": 16, "ne_plays": 3495, "overlap": 15, "filter_shelf": "歌手专架", "role": "核心双栖主轴：本地整专精藏，云端头部循环"},
    {"cluster": "动漫/特摄 OST", "local_tracks": 0, "local_plays": 0, "ne_tracks": 22, "ne_plays": 5105, "overlap": 0, "filter_shelf": "", "role": "纯云端少年图腾：零落盘、随身热血燃料"},
    {"cluster": "华语流行", "local_tracks": 18, "local_plays": 72, "ne_tracks": 16, "ne_plays": 2532, "overlap": 0, "filter_artist": "鄧麗君", "role": "情绪书签支流：本地仅存鄧麗君，云端散点寄情"},
    {"cluster": "J-Pop 主流", "local_tracks": 21, "local_plays": 190, "ne_tracks": 11, "ne_plays": 1700, "overlap": 2, "filter_artist": "宇多田ヒカル", "role": "跨世代金曲：宇多田ヒカル / ZARD / 安室奈美恵"},
    {"cluster": "City Pop", "local_tracks": 15, "local_plays": 35, "ne_tracks": 10, "ne_plays": 1391, "overlap": 1, "filter_artist": "松原みき", "role": "都会夜色延伸：亜蘭知子 / 松原みき / 荒井由実"},
    {"cluster": "昭和男声/乐队", "local_tracks": 1, "local_plays": 42, "ne_tracks": 7, "ne_plays": 1232, "overlap": 1, "filter_artist": "稲垣潤一", "role": "海风与摇滚名曲：稲垣潤一 / 安全地帯"},
    {"cluster": "其他/细分补完", "local_tracks": 0, "local_plays": 0, "ne_tracks": 6, "ne_plays": 896, "overlap": 0, "filter_shelf": "", "role": "林哲司/爵士暗线：児島未散 / 阿川泰子"},
    {"cluster": "游戏/同人音乐", "local_tracks": 0, "local_plays": 0, "ne_tracks": 4, "ne_plays": 619, "overlap": 0, "filter_shelf": "", "role": "二次元叙事：HOYO-MiX / 东方系"},
    {"cluster": "欧美舞曲", "local_tracks": 0, "local_plays": 0, "ne_tracks": 5, "ne_plays": 619, "overlap": 0, "filter_shelf": "", "role": "Eurobeat 原典：Michael Fortunati / Eighth Wonder"},
    {"cluster": "昭和女声流行", "local_tracks": 2, "local_plays": 29, "ne_tracks": 2, "ne_plays": 345, "overlap": 0, "filter_artist": "渡辺美里", "role": "时代律动：渡辺美里 / 石井明美"},
    {"cluster": "昭和创作歌手", "local_tracks": 35, "local_plays": 84, "ne_tracks": 1, "ne_plays": 135, "overlap": 0, "filter_artist": "中島みゆき", "role": "文学民谣：中島みゆき / 久保田早紀 / 森田童子"},
    {"cluster": "群星合辑", "local_tracks": 89, "local_plays": 119, "ne_tracks": 0, "ne_plays": 0, "overlap": 0, "filter_shelf": "编年合辑", "role": "编年史资料库：《青春歌年鑑》70s~80s 典藏"},
    {"cluster": "古典", "local_tracks": 3, "local_plays": 7, "ne_tracks": 0, "ne_plays": 0, "overlap": 0, "filter_shelf": "歌谣散架", "role": "严肃交响点缀：贝多芬 / 柴可夫斯基"},
]

ERA_RESTORATION = [
    {"era": "1979 及以前", "meta_tracks": 1, "meta_pct": 0.9, "real_tracks": 9, "real_plays": 2150, "real_plays_pct": 11.9, "real_hours": 93.7, "note": "昭和特摄五部曲 / 森田童子 / 松原みき"},
    {"era": "1980s", "meta_tracks": 16, "meta_pct": 13.7, "real_tracks": 41, "real_plays": 7155, "real_plays_pct": 39.6, "real_hours": 514.7, "note": "昭和女偶像 / 林哲司系 AOR / City Pop"},
    {"era": "1990s", "meta_tracks": 17, "meta_pct": 14.3, "real_tracks": 21, "real_plays": 4172, "real_plays_pct": 23.1, "real_hours": 297.1, "note": "平成三部曲 / ZARD / 90s 华语经典"},
    {"era": "2000s–2020s", "meta_tracks": 58, "meta_pct": 58.0, "real_tracks": 29, "real_plays": 4592, "real_plays_pct": 25.4, "real_hours": 295.4, "note": "HOYO-MiX / 新生代特摄 / 现代华语"},
]

ESSAY_SPECS = [
    {
        "id": "imagery",
        "volume": "卷一",
        "filename": "私人曲库常听歌词词频与意象主题图谱 (2026).md",
        "title": "暗夜里的微距与微光",
        "subtitle": "私人曲库常听歌词意象与词境随笔",
        "date": "2026-12-19",
        "summary": "撤掉旋律之后，六百余首歌的纸面上既不是彩灯舞池，也不是凄绝苦情——而是被推到睫毛前的微距镜头，与带着色温的夜。",
    },
    {
        "id": "rhythm",
        "volume": "卷二",
        "filename": "私人曲库听觉呼吸与叙事节奏报告：前奏、间奏留白与词密度 (2026).md",
        "title": "二十一秒的门槛与六秒的体温",
        "subtitle": "私人曲库听觉呼吸与节奏随笔",
        "date": "2026-12-19",
        "summary": "从《花瓶》开头那六十六秒无声的门廊说起，衡量你的耳朵如何在前奏的耐心、尾奏的克制与音拍疏密之间安顿呼吸。",
    },
    {
        "id": "motifs",
        "volume": "卷三",
        "filename": "昭和旧物与色相志：私人曲库微观风物笔记 (2026).md",
        "title": "昭和旧物与色相志",
        "subtitle": "私人曲库微观风物笔记（附九幅和纸展签）",
        "date": "2026-12-19",
        "summary": "用电话、窗棂、杯盏、钟表与旧物记年，以碎云白、笔痕青、豌豆绯与繻子黑校准八十年代流行歌词里的文学世界。",
    },
]

SENSITIVE_SCRUB = [
    (re.compile(r"[A-Za-z]:\\[^\s`'\"）)）]+"), "[本地路径]"),
    (re.compile(r"file:///[^\s`'\"）)]+"), ""),
]
for _item in LOCAL_CFG.get("extra_scrub_patterns", []):
    _flags = re.I if _item.get("ignore_case") else 0
    SENSITIVE_SCRUB.append((re.compile(_item["pattern"], _flags), _item.get("replacement", "")))

# LRC 轻量解析正则（用于补全单曲呼吸指标与五大歌姬十等分波形）
TS_LINE_RE = re.compile(r"^((?:\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\])+)(.*)$")
TS_TAG_RE = re.compile(r"\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]")
FURI_RE = re.compile(r"[\(（][\u3040-\u30ff\uff66-\uff9fa-zA-Zー・･\s]+[\)）]")
CREDIT_RE = re.compile(r"(作詞|作词|作曲|編曲|编曲|訳詞|译词|Produced|Arrangement|Music\s*by|Lyrics\s*by|純音楽|纯音乐|Instrumental)", re.I)
MARK_INTRO_RE = re.compile(r"(前奏|intro)", re.I)
MARK_INTER_RE = re.compile(r"(間奏|间奏|interlude|solo|ギター|サックス)", re.I)
MARK_OUTRO_RE = re.compile(r"(尾奏|outro|ending)", re.I)
TN_PATS = [
    re.compile(r"^\(?0*(\d+)\)?[\s.\-_]"),
    re.compile(r"^\d+[-_.]0*(\d+)(?:[\s.\-_]|$)"),
]
IMG_EXTS = (".jpg", ".jpeg", ".png", ".webp", ".bmp")
BAD_COVER_TOKENS = ("back", "cd.", "-cd", "_cd", "disc", "tray", "obi", "booklet", "inlay")


def ft_to_dt(ft: int) -> datetime | None:
    if not ft or ft < 116444736000000000:
        return None
    ts = (ft - 116444736000000000) / 1e7
    return datetime.fromtimestamp(ts, TZ_CN)


def norm_artist(raw: str) -> str:
    s = (raw or "").strip()
    if s in ARTIST_NORM:
        return ARTIST_NORM[s]
    s2 = re.sub(r"\s+", " ", s)
    return ARTIST_NORM.get(s2, s)


def norm_title_key(s: str) -> str:
    t = re.sub(r"\s*[\(（<＜\[【].*?[\)）>＞\]】]\s*", "", s or "")
    t = re.sub(r"[\s\-－–—~〜・･'\"「」『』.,!?！？]+", "", t)
    return t.lower().strip()


def parse_track_num(filename: str) -> int | None:
    for p in TN_PATS:
        m = p.match(filename)
        if m:
            return int(m.group(1))
    return None


def parse_info_tags(info: bytes) -> dict[str, str]:
    if not info or len(info) < 28:
        return {}
    parts = info[24:].split(b"\x00")
    out: dict[str, str] = {}
    i = 0
    while i < len(parts):
        k = parts[i].decode("utf-8", "ignore").strip().lower()
        if not k:
            i += 1
            continue
        if i + 1 < len(parts):
            v = parts[i + 1].decode("utf-8", "ignore")
            if "lyric" not in k and len(v) <= 240:
                out[k] = v.strip()
            i += 2
        else:
            break
    return out


def infer_format(ext: str, tags: dict[str, str]) -> str:
    codec = (tags.get("codec") or "").upper()
    if "DSD" in codec or ext == ".iso" or ext == ".dsf":
        return "DSD64"
    if "FLAC" in codec or ext == ".flac":
        return "FLAC"
    if "MONKEY" in codec or "APE" in codec or ext == ".ape":
        return "APE"
    if "ALAC" in codec or (ext == ".m4a" and tags.get("encoding", "").lower() == "lossless"):
        return "ALAC"
    if "PCM" in codec or ext == ".wav":
        return "PCM"
    if "AAC" in codec or ext == ".m4a":
        return "AAC"
    if "MP3" in codec or ext == ".mp3":
        return "MP3"
    return codec or ext.lstrip(".").upper() or "OTHER"


def parse_year(raw: str) -> int | None:
    m = re.search(r"(19[5-9]\d|20[0-2]\d)", raw or "")
    return int(m.group(1)) if m else None


def read_total_time_played() -> float:
    con = sqlite3.connect(f"file:{CONFIG_DB_PATH}?mode=ro", uri=True)
    try:
        row = con.execute(
            "SELECT value FROM configReals WHERE name = 'core.totalTimePlayed'"
        ).fetchone()
        return float(row[0]) if row else 0.0
    finally:
        con.close()


# ───────────────────────── 封面提取与去重压缩 ─────────────────────────
class CoverStore:
    def __init__(self, out_dir: Path):
        self.out_dir = out_dir
        self.out_dir.mkdir(parents=True, exist_ok=True)
        self.dir_cache: dict[str, str | None] = {}
        self.saved_hashes: set[str] = set()
        self.used_files: set[str] = set()
        self.failed_count = 0

    def _save_bytes(self, raw: bytes | None) -> str | None:
        if not raw or len(raw) < 512:
            return None
        h = hashlib.sha1(raw).hexdigest()[:10]
        fname = f"{h}.webp"
        out_path = self.out_dir / fname
        if h not in self.saved_hashes:
            try:
                with Image.open(io.BytesIO(raw)) as im:
                    rgb = im.convert("RGB")
                    fitted = ImageOps.fit(rgb, (440, 440), method=Image.Resampling.LANCZOS)
                    fitted.save(out_path, format="WEBP", quality=82, method=6)
                self.saved_hashes.add(h)
            except Exception:
                self.failed_count += 1
                return None
        self.used_files.add(fname)
        return f"assets/covers/{fname}"

    def _extract_embedded(self, audio_path: str) -> bytes | None:
        ext = os.path.splitext(audio_path)[1].lower()
        if ext in (".cue", ".iso", ".wav"):
            return None
        try:
            mf = mutagen.File(audio_path)
            if not mf:
                return None
            pics = getattr(mf, "pictures", None)
            if pics:
                return pics[0].data
            tags = mf.tags
            if not tags:
                return None
            for k in list(tags.keys()):
                kl = str(k).lower()
                if kl.startswith("apic"):
                    return bytes(tags[k].data)
                if kl == "covr" and tags[k]:
                    return bytes(tags[k][0])
                if "cover art (front)" in kl:
                    val = tags[k].value
                    if isinstance(val, (bytes, bytearray)):
                        # APEv2 cover art starts with filename\0 + image bytes
                        idx = val.find(b"\x00")
                        return bytes(val[idx + 1:] if idx >= 0 else val)
        except Exception:
            return None
        return None

    def _pick_folder_image(self, folder: str) -> str | None:
        try:
            files = [f for f in os.listdir(folder) if f.lower().endswith(IMG_EXTS)]
        except OSError:
            return None
        if not files:
            return None

        def score(name: str) -> tuple[int, int]:
            nl = name.lower()
            stem = os.path.splitext(nl)[0]
            if any(b in nl for b in BAD_COVER_TOKENS):
                return (99, len(nl))
            if stem in ("cover", "folder", "front"):
                return (0, len(nl))
            if "cover" in nl or "front" in nl:
                return (1, len(nl))
            return (2, len(nl))

        files.sort(key=score)
        best = files[0]
        if score(best)[0] >= 99:
            return None
        return os.path.join(folder, best)

    def get_cover_for_track(self, audio_path: str, top_folder: str) -> str | None:
        d = os.path.dirname(audio_path)
        stem = os.path.splitext(os.path.basename(audio_path))[0]

        # 1. 同目录同名图片（如 歌谣曲 单曲封面）
        for ext in IMG_EXTS:
            cand = os.path.join(d, stem + ext)
            if os.path.isfile(cand):
                try:
                    return self._save_bytes(Path(cand).read_bytes())
                except OSError:
                    pass

        # 2. 散轨目录优先读内嵌封面
        if top_folder in SCATTER_TOP:
            emb = self._extract_embedded(audio_path)
            if emb:
                return self._save_bytes(emb)

        # 3. 目录级缓存封面
        if d in self.dir_cache:
            return self.dir_cache[d]

        img_path = self._pick_folder_image(d)
        # 4. Disc 子目录向上查一层（禁止越界至歌手根目录或盘符）
        if not img_path:
            parent = os.path.dirname(d)
            if parent.upper() != "G:\\" and os.path.basename(parent) != top_folder and os.path.basename(parent) not in SKIP_TOP_DIRS:
                img_path = self._pick_folder_image(parent)

        res = None
        if img_path:
            try:
                res = self._save_bytes(Path(img_path).read_bytes())
            except OSError:
                res = None

        # 5. 目录无图则尝试内嵌封面（例如 COLLECTION I）
        if not res:
            emb = self._extract_embedded(audio_path)
            if emb:
                res = self._save_bytes(emb)

        self.dir_cache[d] = res
        return res

    def prune_unused(self) -> int:
        removed = 0
        for p in self.out_dir.glob("*.webp"):
            if p.name not in self.used_files:
                p.unlink(missing_ok=True)
                removed += 1
        return removed


# ───────────────────────── LRC 轻量呼吸解析 ─────────────────────────
def find_lrc_for_track(audio_path: str, subsong: int) -> str | None:
    d = os.path.dirname(audio_path)
    if subsong == 0:
        cand = os.path.splitext(audio_path)[0] + ".lrc"
        return cand if os.path.isfile(cand) else None
    try:
        for f in os.listdir(d):
            if f.lower().endswith(".lrc") and parse_track_num(f) == subsong:
                return os.path.join(d, f)
    except OSError:
        return None
    return None


def estimate_lrc_breath(lrc_path: str, dur: float) -> dict[str, Any] | None:
    if dur < 30.0:
        return None
    try:
        raw = Path(lrc_path).read_text(encoding="utf-8-sig", errors="ignore")
    except OSError:
        return None

    grp: dict[float, list[str]] = defaultdict(list)
    for ln in raw.splitlines():
        s = ln.strip()
        m = TS_LINE_RE.match(s)
        if not m:
            continue
        body = m.group(2).strip()
        if not body or CREDIT_RE.search(body):
            continue
        for tm in TS_TAG_RE.finditer(m.group(1)):
            mm, ss, fr = int(tm.group(1)), int(tm.group(2)), tm.group(3) or "0"
            sec = round(mm * 60 + ss + int(fr) / (10 ** len(fr)), 2)
            if sec > dur + 5:
                continue
            grp[sec].append(body)

    if len(grp) < 4:
        return None

    vocal_lines: list[tuple[float, float]] = []  # (sec, approx_moras)
    for sec in sorted(grp):
        body = grp[sec][0]
        if "♪" in body or "♫" in body:
            continue
        if MARK_INTRO_RE.search(body) or MARK_INTER_RE.search(body) or MARK_OUTRO_RE.search(body):
            continue
        if sec <= 5.0 and re.search(r"\s[-－–—]\s", body):
            continue
        clean = FURI_RE.sub("", body)
        clean = re.sub(r"[\s,.!?！？・「」『』()（）\-－–—~〜]+", "", clean)
        if not clean:
            continue
        # 轻量音拍估算：假名≈1，汉字≈1.85，英文字母≈0.42
        kana = len(re.findall(r"[\u3040-\u309f\u30a0-\u30ffー]", clean))
        kanji = len(re.findall(r"[\u4e00-\u9fff]", clean))
        alpha = len(re.findall(r"[A-Za-z]", clean))
        moras = kana + kanji * 1.85 + alpha * 0.42
        if moras > 0:
            vocal_lines.append((sec, moras))

    if len(vocal_lines) < 3:
        return None

    intro = max(0.0, min(vocal_lines[0][0], dur * 0.65))
    # 估算末句唱完时刻：末句起点 + min(6.5, approx_moras / 2.8)
    last_sec, last_mora = vocal_lines[-1]
    last_end = min(dur, last_sec + min(7.0, max(2.2, last_mora / 2.8)))
    outro = max(0.0, dur - last_end)

    interlude = 0.0
    for i in range(1, len(vocal_lines)):
        gap = vocal_lines[i][0] - vocal_lines[i - 1][0]
        if gap >= 14.0:
            # 扣去前一句大致演唱时间
            est_len = min(7.5, max(2.5, vocal_lines[i - 1][1] / 2.6))
            interlude += max(0.0, gap - est_len)

    blank_ratio = max(0.0, min(0.85, (intro + interlude + outro) / dur))
    vocal_dur = max(15.0, dur - intro - interlude - outro)
    tot_moras = sum(m for _, m in vocal_lines)
    mora_density = round(min(7.5, tot_moras / vocal_dur), 2)

    # 十等分呼吸波形 (音拍/秒)
    bin_dur = dur / 10.0
    bins = [0.0] * 10
    for sec, moras in vocal_lines:
        idx = min(9, max(0, int(sec / bin_dur)))
        bins[idx] += moras
    waveform = [round(b / bin_dur, 3) for b in bins]

    return {
        "intro": round(intro, 1),
        "interlude": round(interlude, 1),
        "outro": round(outro, 1),
        "blank": round(blank_ratio * 100, 1),
        "mora": mora_density,
        "waveform": waveform,
    }


def load_foobar_tracks(cover_store: CoverStore) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    mtime_before = os.path.getmtime(DB_PATH)
    con = sqlite3.connect(f"file:{DB_PATH}?mode=ro", uri=True)
    try:
        stats_map: dict[str, tuple[int, datetime | None, datetime | None]] = {}
        for fn, val in con.execute(
            f"SELECT i.filename, d.value FROM metadb_index_{STATS_GUID} i "
            f"LEFT JOIN metadb_index_{STATS_GUID}_data d ON i.key = d.key"
        ).fetchall():
            if val and len(val) == 40:
                u = struct.unpack("<5Q", val)
                stats_map[fn] = (int(u[0]), ft_to_dt(u[1]), ft_to_dt(u[2]))

        rows = con.execute(
            "SELECT name, info FROM metadb WHERE name LIKE '%G:\\%'"
        ).fetchall()
    finally:
        con.close()

    mtime_after = os.path.getmtime(DB_PATH)
    ro_status = "unchanged" if mtime_before == mtime_after else "external_update"

    dir_has_container: dict[str, bool] = {}
    records: list[dict[str, Any]] = []
    skipped_containers = 0
    skipped_missing = 0
    skipped_bad_dur = 0

    for nm, info in rows:
        if "+" in nm and nm.split("+", 1)[1].startswith("file://"):
            subsong = int(nm.split("+", 1)[0])
            path = nm.split("+", 1)[1][7:]
        elif nm.startswith("file://"):
            subsong = 0
            path = nm[7:]
        else:
            continue

        if not path.upper().startswith("G:\\"):
            continue
        if not os.path.exists(path):
            skipped_missing += 1
            continue

        rel = os.path.relpath(path, MUSIC_ROOT)
        top_folder = rel.split(os.sep)[0]
        if top_folder in SKIP_TOP_DIRS:
            continue

        d = os.path.dirname(path)
        ext = os.path.splitext(path)[1].lower()
        if d not in dir_has_container:
            try:
                dir_has_container[d] = any(
                    f.lower().endswith((".cue", ".iso")) for f in os.listdir(d)
                )
            except OSError:
                dir_has_container[d] = False
        if subsong == 0 and ext in (".ape", ".wav", ".flac") and dir_has_container[d]:
            skipped_containers += 1
            continue

        if not info or len(info) < 8:
            skipped_bad_dur += 1
            continue
        dur = struct.unpack_from("<d", info, 0)[0]
        if not (10.0 <= dur <= 3600.0):
            skipped_bad_dur += 1
            continue

        tags = parse_info_tags(info)
        plays, first_dt, last_dt = stats_map.get(nm, (0, None, None))

        raw_title = tags.get("title") or ""
        if not raw_title:
            stem = os.path.splitext(os.path.basename(path))[0]
            raw_title = re.sub(r"^\d+[\s.\-_]+", "", stem)
        raw_title = re.sub(r"^RitsukoTS\d+[a-z]?-", "", raw_title).strip()

        tag_artist = tags.get("artist") or tags.get("album artist") or tags.get("performer") or ""
        if top_folder in COMPILATION_TOP:
            artist = norm_artist(tag_artist) if tag_artist else "群星合辑"
            shelf = "编年合辑" if "青春歌年鑑" in top_folder else "歌谣散架"
        else:
            artist = norm_artist(top_folder)
            shelf = "歌手专架"

        album = (tags.get("album") or os.path.basename(d) or "未命名专辑").strip()
        year = parse_year(tags.get("date") or album or os.path.basename(d))
        fmt = infer_format(ext, tags)
        sr = int(tags["samplerate"]) if tags.get("samplerate", "").isdigit() else 0
        bps = int(tags["bitspersample"]) if tags.get("bitspersample", "").isdigit() else 0
        br = int(tags["bitrate"]) if tags.get("bitrate", "").isdigit() else 0

        cover = cover_store.get_cover_for_track(path, top_folder)
        lrc_path = find_lrc_for_track(path, subsong)
        est_breath = estimate_lrc_breath(lrc_path, float(dur)) if lrc_path else None

        records.append({
            "title": raw_title,
            "norm_title": norm_title_key(raw_title),
            "artist": artist,
            "album": album,
            "shelf": shelf,
            "year": year,
            "dur": round(float(dur), 1),
            "plays": int(plays),
            "first_dt": first_dt,
            "last_dt": last_dt,
            "first": first_dt.strftime("%Y-%m-%d %H:%M") if first_dt else None,
            "last": last_dt.strftime("%Y-%m-%d %H:%M") if last_dt else None,
            "fmt": fmt,
            "lossless": fmt in ("FLAC", "DSD64", "APE", "ALAC", "PCM"),
            "sr": sr,
            "bps": bps,
            "br": br,
            "cover": cover,
            "intro": est_breath["intro"] if est_breath else None,
            "interlude": est_breath["interlude"] if est_breath else None,
            "outro": est_breath["outro"] if est_breath else None,
            "blank": est_breath["blank"] if est_breath else None,
            "mora": est_breath["mora"] if est_breath else None,
            "_waveform": est_breath["waveform"] if est_breath else None,
            "motifs": [],
            "quote": None,
        })

    records.sort(key=lambda r: (r["artist"], r["album"], -r["plays"], r["title"]))
    for idx, r in enumerate(records, start=1):
        r["id"] = f"VR-{idx:04d}"

    diag = {
        "ro_status": ro_status,
        "skipped_containers": skipped_containers,
        "skipped_missing": skipped_missing,
        "skipped_bad_dur": skipped_bad_dur,
        "db_mtime_iso": datetime.fromtimestamp(mtime_after, TZ_CN).strftime("%Y-%m-%d %H:%M:%S"),
    }
    return records, diag


def flatten_rhythm_stats(obj: dict[str, Any]) -> dict[str, Any]:
    """将 lyric_rhythm_stats 中的 {median, mean} 嵌套对象统一展平为数值标量。"""
    out: dict[str, Any] = {}
    for k, v in obj.items():
        if isinstance(v, dict) and "median" in v:
            med = float(v["median"])
            if k == "breath_ratio":
                out[k] = round(med * 100.0, 1)
            elif k in ("mora_per_sec_vocal", "mora_per_sec_total"):
                out[k] = round(med, 2)
            else:
                out[k] = round(med, 1)
        else:
            out[k] = v
    return out


def enrich_with_analysis(records: list[dict[str, Any]]) -> tuple[dict[str, Any], dict[str, Any], dict[str, Any]]:
    corpus = json.loads(CORPUS_JSON.read_text(encoding="utf-8"))
    rhythm = json.loads(RHYTHM_JSON.read_text(encoding="utf-8"))
    motifs = json.loads(MOTIFS_JSON.read_text(encoding="utf-8"))

    by_at: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    by_t: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for r in records:
        by_at[(r["artist"], r["norm_title"])].append(r)
        by_t[r["norm_title"]].append(r)

    def apply_rhythm_item(item: dict[str, Any]):
        art = norm_artist(item.get("artist", ""))
        nt = norm_title_key(item.get("title", ""))
        cands = by_at.get((art, nt)) or by_t.get(nt) or []
        if not cands:
            return None
        target_p = int(item.get("plays", 0))
        best = min(cands, key=lambda c: abs(c["plays"] - target_p))
        best["intro"] = round(float(item.get("intro_sec", 0)), 1)
        best["interlude"] = round(float(item.get("interlude_sec", 0)), 1)
        best["outro"] = round(float(item.get("outro_sec", 0)), 1)
        best["blank"] = round(float(item.get("breath_ratio", 0)), 1)
        best["mora"] = round(float(item.get("mora_per_sec_vocal", 0)), 2)
        return best

    # 用精确节奏 JSON 覆盖高价值代表曲目
    quadrant_points = []
    seen_q_ids = set()
    for q_label, q_obj in rhythm.get("quadrants", {}).items():
        short_q = q_label.split(" ", 1)[0]
        for s in q_obj.get("top_songs", []):
            best = apply_rhythm_item(s)
            vid = best["id"] if best else None
            if vid and vid in seen_q_ids:
                continue
            if vid:
                seen_q_ids.add(vid)
            quadrant_points.append({
                "id": vid,
                "q": short_q,
                "title": s.get("title", ""),
                "artist": norm_artist(s.get("artist", "")),
                "plays": int(s.get("plays", 0)),
                "dur": round(float(s.get("duration", 0)), 1),
                "intro": round(float(s.get("intro_sec", 0)), 1),
                "interlude": round(float(s.get("interlude_sec", 0)), 1),
                "outro": round(float(s.get("outro_sec", 0)), 1),
                "blank": round(float(s.get("breath_ratio", 0)), 1),
                "mora": round(float(s.get("mora_per_sec_vocal", 0)), 2),
                "cover": best["cover"] if best else None,
            })

    # 扩展四象限散点池至约 85 个高播有呼吸数据曲目（按象限均衡视觉密度）
    extra_cands = [
        r for r in records
        if r["id"] not in seen_q_ids and r["plays"] >= 15 and r["blank"] is not None and r["mora"] is not None
        and 0.8 <= r["mora"] <= 6.2 and 5.0 <= r["blank"] <= 72.0
    ]
    extra_cands.sort(key=lambda r: -r["plays"])
    for r in extra_cands[:72]:
        if r["blank"] >= 30 and r["mora"] >= 2.04:
            q = "Q1"
        elif r["blank"] >= 30 and r["mora"] < 2.04:
            q = "Q2"
        elif r["blank"] < 30 and r["mora"] < 2.04:
            q = "Q3"
        else:
            q = "Q4"
        quadrant_points.append({
            "id": r["id"],
            "q": q,
            "title": r["title"],
            "artist": r["artist"],
            "plays": r["plays"],
            "dur": r["dur"],
            "intro": r["intro"],
            "interlude": r["interlude"],
            "outro": r["outro"],
            "blank": r["blank"],
            "mora": r["mora"],
            "cover": r["cover"],
        })

    extremes_out: dict[str, list[dict[str, Any]]] = {}
    for ex_key, ex_list in rhythm.get("extremes", {}).items():
        arr = []
        for s in ex_list:
            best = apply_rhythm_item(s)
            arr.append({
                "id": best["id"] if best else None,
                "title": s.get("title", ""),
                "artist": norm_artist(s.get("artist", "")),
                "plays": int(s.get("plays", 0)),
                "dur": round(float(s.get("duration", 0)), 1),
                "intro": round(float(s.get("intro_sec", 0)), 1),
                "interlude": round(float(s.get("interlude_sec", 0)), 1),
                "outro": round(float(s.get("outro_sec", 0)), 1),
                "blank": round(float(s.get("breath_ratio", 0)), 1),
                "mora": round(float(s.get("mora_per_sec_vocal", 0)), 2),
                "cover": best["cover"] if best else None,
            })
        extremes_out[ex_key] = arr

    # 计算五大歌姬加权十等分呼吸波形
    artist_waveforms: dict[str, list[float]] = {}
    for ar in TOP5_ARTISTS:
        ar_tracks = [r for r in records if r["artist"] == ar and r["_waveform"] and r["plays"] > 0]
        if not ar_tracks:
            ar_tracks = [r for r in records if r["artist"] == ar and r["_waveform"]]
        wsum = [0.0] * 10
        wtot = 0.0
        for r in ar_tracks:
            w = float(r["plays"] if r["plays"] > 0 else 1)
            for i in range(10):
                wsum[i] += r["_waveform"][i] * w
            wtot += w
        artist_waveforms[ar] = [round(v / wtot, 3) for v in wsum] if wtot > 0 else [0.0] * 10

    # 挂接风物/色相标签与引句
    motif_cabinet = []
    for m in motifs.get("motifs", []):
        mid = m["id"]
        cleaned_quotes = []
        for q in m.get("quotes", []):
            art = norm_artist(q.get("artist", ""))
            nt = norm_title_key(q.get("title", ""))
            cands = by_at.get((art, nt)) or by_t.get(nt) or []
            vid = None
            cover = None
            if cands:
                best = max(cands, key=lambda c: c["plays"])
                vid = best["id"]
                cover = best["cover"]
                if mid not in best["motifs"]:
                    best["motifs"].append(mid)
                if not best["quote"] and q.get("orig"):
                    best["quote"] = {
                        "orig": q["orig"],
                        "trans": q.get("trans", ""),
                        "sec": round(float(q.get("sec", 0)), 1),
                        "motif": mid,
                    }
            cleaned_quotes.append({
                "id": vid,
                "artist": art,
                "title": q.get("title", ""),
                "plays": int(q.get("plays", 0)),
                "sec": round(float(q.get("sec", 0)), 1),
                "orig": q.get("orig", ""),
                "trans": q.get("trans", ""),
                "hits": int(q.get("hit_count", 1)),
                "cover": cover,
            })

        motif_cabinet.append({
            "id": mid,
            "group": m["group"],
            "name": m["name"],
            "plate": MOTIF_PLATE_MAP.get(mid, ""),
            "highlight_re": MOTIF_HIGHLIGHT_RE.get(mid, ""),
            "uniq_titles": int(m.get("uniq_titles", 0)),
            "matched_tracks": int(m.get("matched_tracks", 0)),
            "total_plays": int(m.get("total_plays", 0)),
            "top_artists": {norm_artist(k): v for k, v in m.get("top_artists", {}).items()},
            "quotes": cleaned_quotes,
        })

    corpus_out = {
        "ja_top_30": corpus.get("ja_top_40", [])[:30],
        "en_top_15": corpus.get("en_top_25", [])[:15],
        "lift_top_16": corpus.get("lift_top_20", [])[:16],
        "lift_bottom_15": corpus.get("lift_bottom_15", [])[:15],
        "themes": [
            {
                "theme": t["theme"],
                "df": t["df"],
                "wte_pct": t["wte_pct"],
                "wtf": t["wtf"],
                "lift": t["lift"],
                "core_pct": t["core_pct"],
                "lib_pct": t["lib_pct"],
                "top_words": t.get("top_words", [])[:8],
            }
            for t in corpus.get("theme_summary", [])
        ],
        "total_themed_wtf": corpus.get("total_themed_wtf", 0),
        "artist_profiles": {
            norm_artist(k): v for k, v in corpus.get("artist_profiles", {}).items()
        },
        "zh_tracks": corpus.get("zh_slice", {}).get("tracks", 0),
        "zh_plays": corpus.get("zh_slice", {}).get("plays", 0),
        "en_tracks": corpus.get("en_only_slice", {}).get("tracks", 0),
        "en_plays": corpus.get("en_only_slice", {}).get("plays", 0),
    }

    rhythm_out = {
        "tiers": {k: flatten_rhythm_stats(v) for k, v in rhythm.get("tiers", {}).items()},
        "spearman": rhythm.get("spearman_vs_log_plays", {}),
        "buckets": rhythm.get("buckets", {}),
        "waveform": rhythm.get("waveform", {}),
        "artist_waveforms": artist_waveforms,
        "quadrant_summary": [
            {
                "key": k.split(" ", 1)[0],
                "label": k,
                "tracks": v["tracks"],
                "tracks_pct": v["tracks_pct"],
                "plays": v["plays"],
                "plays_pct": v["plays_pct"],
                "ratio": v["ratio"],
            }
            for k, v in rhythm.get("quadrants", {}).items()
        ],
        "quadrant_points": quadrant_points,
        "artist_rhythm": {
            norm_artist(k): flatten_rhythm_stats(v) for k, v in rhythm.get("artist_rhythm", {}).items()
        },
        "extremes": extremes_out,
    }

    return corpus_out, rhythm_out, {"motifs": motif_cabinet, "palettes": PALETTE_GROUPS}


def convert_plates() -> list[str]:
    PLATES_DIR.mkdir(parents=True, exist_ok=True)
    generated = []
    for stem in PLATE_STEMS:
        src = OBSIDIAN_ATTACH / f"{stem}.png"
        dst = PLATES_DIR / f"{stem}.webp"
        if not src.exists():
            raise FileNotFoundError(f"Missing plate image: {src}")
        with Image.open(src) as im:
            im.convert("RGB").save(dst, format="WEBP", quality=90, method=6)
        generated.append(dst.name)
    return generated


def scrub_text(text: str) -> str:
    for rx, rep in SENSITIVE_SCRUB:
        text = rx.sub(rep, text)
    return text


def build_track_lookup(records: list[dict[str, Any]]) -> dict[str, list[dict[str, Any]]]:
    lut: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for r in records:
        k = r["norm_title"]
        if len(k) >= 2:
            lut[k].append(r)
        # 完整标题去空格版也入索引
        k_full = re.sub(r"\s+", "", r["title"]).lower()
        if len(k_full) >= 2 and k_full != k:
            lut[k_full].append(r)
    for k in lut:
        lut[k].sort(key=lambda x: -x["plays"])
    return lut


BOOKTITLE_RE = re.compile(r"《([^《》]{1,44})》")


def md_inline(text: str, track_lookup: dict[str, list[dict[str, Any]]] | None = None, link_songs: bool = False) -> tuple[str, int]:
    text = re.sub(r"\[\[([^\]|]+)\|([^\]]+)\]\]", r"《\2》", text)
    text = re.sub(r"\[\[([^\]]+)\]\]", lambda m: f"《{m.group(1).split('/')[-1]}》", text)
    text = scrub_text(text)

    linked = 0
    placeholders: dict[str, str] = {}

    if link_songs and track_lookup:
        def repl_song(m: re.Match[str]) -> str:
            nonlocal linked
            raw_title = m.group(1).strip()
            keys = [norm_title_key(raw_title), re.sub(r"\s+", "", raw_title).lower()]
            cands = None
            for k in keys:
                if k in track_lookup:
                    cands = track_lookup[k]
                    break
            if not cands:
                return m.group(0)
            # 若前文 42 字内出现了候选歌手名，优先匹配该歌手的版本
            ctx = text[max(0, m.start() - 42): m.start()]
            chosen = cands[0]
            for c in cands:
                if c["artist"] in ctx or (c["artist"] == "中山美穂" and "中山美穗" in ctx) or (c["artist"] == "松田聖子" and "松田圣子" in ctx):
                    chosen = c
                    break
            token = f"__VR_LINK_{len(placeholders)}__"
            placeholders[token] = (
                f'<button type="button" class="essay-track-link" '
                f'data-open-track="{chosen["id"]}" '
                f'title="{html.escape(chosen["artist"])} · 播 {chosen["plays"]} 次（点击检视藏品）">'
                f'《{html.escape(raw_title)}》</button>'
            )
            linked += 1
            return token

        text = BOOKTITLE_RE.sub(repl_song, text)

    s = html.escape(text, quote=False)
    s = re.sub(r"`([^`]+)`", r"<code>\1</code>", s)
    s = re.sub(r"\*\*([^*]+)\*\*", r"<strong>\1</strong>", s)
    s = re.sub(r"\*([^*]+)\*", r"<em>\1</em>", s)
    for token, btn_html in placeholders.items():
        s = s.replace(token, btn_html)
    return s, linked


def parse_md_table(lines: list[str]) -> str:
    rows = []
    for ln in lines:
        cells = [c.strip() for c in ln.strip().strip("|").split("|")]
        rows.append(cells)
    if len(rows) < 2:
        return ""
    header = rows[0]
    body = [r for r in rows[2:]] if re.match(r"^[:\-\s]+$", "".join(rows[1])) else rows[1:]
    parts = ['<div class="essay-table-wrap"><table class="essay-table"><thead><tr>']
    for h in header:
        hh, _ = md_inline(h)
        parts.append(f"<th>{hh}</th>")
    parts.append("</tr></thead><tbody>")
    for r in body:
        parts.append("<tr>")
        for c in r:
            cc, _ = md_inline(c)
            parts.append(f"<td>{cc}</td>")
        parts.append("</tr>")
    parts.append("</tbody></table></div>")
    return "".join(parts)


def convert_markdown_essay(md_text: str, essay_id: str, track_lookup: dict[str, list[dict[str, Any]]]) -> tuple[str, list[dict[str, str]], int, int]:
    if md_text.startswith("---"):
        parts = md_text.split("---", 2)
        if len(parts) == 3:
            md_text = parts[2]

    lines = md_text.splitlines()
    blocks: list[str] = []
    toc: list[dict[str, str]] = []
    in_appendix = False
    appendix_buf: list[str] = []
    plain_chars = 0
    total_links = 0
    sec_idx = 0
    i = 0

    def emit(chunk: str):
        if in_appendix:
            appendix_buf.append(chunk)
        else:
            blocks.append(chunk)

    while i < len(lines):
        raw = lines[i]
        s = raw.strip()
        if not s:
            i += 1
            continue

        if re.match(r"^-{3,}$", s):
            emit('<hr class="essay-rule" />')
            i += 1
            continue

        m_img = re.match(r"^!\[\[([^\]]+)\]\]$", s)
        if m_img:
            fname = m_img.group(1).strip()
            stem = Path(fname).stem
            plate_url = f"assets/plates/{stem}.webp"
            alt = stem.replace("showa_object_", "旧物志 · ").replace("showa_palette_", "色相志 · ").replace("_2026", "")
            emit(
                f'<figure class="plate-figure">'
                f'<button type="button" class="plate-zoom-btn" data-plate="{plate_url}" aria-label="放大查看展签图">'
                f'<img src="{plate_url}" alt="{html.escape(alt)}" loading="lazy" />'
                f'<span class="plate-zoom-hint">放大展签</span>'
                f'</button>'
                f'</figure>'
            )
            i += 1
            continue

        m_h = re.match(r"^(#{2,3})\s+(.+)$", s)
        if m_h:
            level = len(m_h.group(1))
            title_txt = re.sub(r"\[\[([^\]]+)\]\]", r"\1", m_h.group(2)).strip()
            if level == 2 and ("附记" in title_txt or "数据底本" in title_txt or "附表" in title_txt or "核验" in title_txt):
                in_appendix = True
            sec_idx += 1
            hid = f"{essay_id}-sec-{sec_idx}"
            t_html, _ = md_inline(title_txt)
            if level == 2:
                toc.append({"id": hid, "text": title_txt, "level": 2})
                emit(f'<h2 id="{hid}">{t_html}</h2>')
            else:
                toc.append({"id": hid, "text": title_txt, "level": 3})
                emit(f'<h3 id="{hid}">{t_html}</h3>')
            i += 1
            continue

        if s.startswith(">"):
            q_lines = []
            while i < len(lines) and lines[i].strip().startswith(">"):
                q_lines.append(re.sub(r"^>\s?", "", lines[i].strip()))
                i += 1
            first = q_lines[0] if q_lines else ""
            is_note = bool(re.match(r"^\[!NOTE\]", first, re.I))
            if is_note:
                note_title = re.sub(r"^\[!NOTE\]\s*", "", first, flags=re.I).strip()
                note_title = re.sub(r"[🕯️🤖📌📊🔬]", "", note_title).strip()
                parts_inner = []
                for ln in q_lines[1:]:
                    if ln.strip():
                        ih, lc = md_inline(ln, track_lookup, link_songs=False)
                        parts_inner.append(f"<p>{ih}</p>")
                        total_links += lc
                nt_html, _ = md_inline(note_title or "档案题记")
                emit(f'<aside class="essay-note"><div class="essay-note-title">{nt_html}</div>{"".join(parts_inner)}</aside>')
            else:
                parts_inner = []
                for ln in q_lines:
                    if ln.strip():
                        ih, lc = md_inline(ln, track_lookup, link_songs=True)
                        parts_inner.append(f"<p>{ih}</p>")
                        total_links += lc
                emit(f'<blockquote class="essay-quote">{"".join(parts_inner)}</blockquote>')
            continue

        if s.startswith("|") and "|" in s[1:]:
            t_lines = []
            while i < len(lines) and lines[i].strip().startswith("|"):
                t_lines.append(lines[i])
                i += 1
            emit(parse_md_table(t_lines))
            continue

        if re.match(r"^[-*]\s+", s):
            items = []
            while i < len(lines) and re.match(r"^[-*]\s+", lines[i].strip()):
                it_txt = re.sub(r"^[-*]\s+", "", lines[i].strip())
                ih, lc = md_inline(it_txt, track_lookup, link_songs=not in_appendix)
                items.append(f"<li>{ih}</li>")
                total_links += lc
                i += 1
            emit("<ul>" + "".join(items) + "</ul>")
            continue

        para_lines = [s]
        i += 1
        while i < len(lines):
            nxt = lines[i].strip()
            if not nxt or nxt.startswith(("#", ">", "|", "![[")) or re.match(r"^-{3,}$", nxt) or re.match(r"^[-*]\s+", nxt):
                break
            para_lines.append(nxt)
            i += 1
        para_text = "".join(para_lines)
        plain_chars += len(para_text)
        p_html, lc = md_inline(para_text, track_lookup, link_songs=not in_appendix)
        total_links += lc
        emit(f"<p>{p_html}</p>")

    full_html = "\n".join(blocks)
    if appendix_buf:
        app_html = "\n".join(appendix_buf)
        full_html += (
            '\n<details class="appendix-block">'
            '<summary>展开附记与核验底本</summary>'
            f'<div class="appendix-inner">{app_html}</div>'
            "</details>"
        )
    return full_html, toc, plain_chars, total_links


def build_essays(records: list[dict[str, Any]]) -> tuple[dict[str, Any], int]:
    track_lookup = build_track_lookup(records)
    items = []
    tot_links = 0
    for spec in ESSAY_SPECS:
        path = REPORT_DIR / spec["filename"]
        raw = path.read_text(encoding="utf-8")
        rendered_html, toc, chars, lc = convert_markdown_essay(raw, spec["id"], track_lookup)
        tot_links += lc
        items.append({
            "id": spec["id"],
            "volume": spec["volume"],
            "title": spec["title"],
            "subtitle": spec["subtitle"],
            "date": spec["date"],
            "summary": spec["summary"],
            "chars": chars,
            "links": lc,
            "toc": toc,
            "html": rendered_html,
        })
    return {"essays": items}, tot_links


def build_albums(records: list[dict[str, Any]]) -> list[dict[str, Any]]:
    groups: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    for r in records:
        # 编年合辑（如《青春歌年鑑》）按整张合辑聚合，不拆散成单曲卡
        grp_artist = "群星合辑" if r["shelf"] == "编年合辑" else r["artist"]
        groups[(grp_artist, r["album"])].append(r)

    albums = []
    for (artist, album), trks in groups.items():
        plays = sum(t["plays"] for t in trks)
        played_cnt = sum(1 for t in trks if t["plays"] > 0)
        tot_dur = sum(t["dur"] for t in trks)
        listen_sec = sum(t["dur"] * t["plays"] for t in trks)
        years = [t["year"] for t in trks if t["year"]]
        fmts = Counter(t["fmt"] for t in trks)
        covers = Counter(t["cover"] for t in trks if t["cover"])
        last_dts = [t["last"] for t in trks if t["last"]]
        albums.append({
            "artist": artist,
            "album": album,
            "shelf": trks[0]["shelf"],
            "year": min(years) if years else None,
            "tracks": len(trks),
            "played": played_cnt,
            "plays": plays,
            "dur": round(tot_dur, 1),
            "hours": round(listen_sec / 3600.0, 2),
            "fmt": fmts.most_common(1)[0][0],
            "cover": covers.most_common(1)[0][0] if covers else None,
            "last": max(last_dts) if last_dts else None,
            "track_ids": [t["id"] for t in trks],
        })
    albums.sort(key=lambda a: (-a["plays"], -a["hours"], a["artist"], a["album"]))
    return albums


def build_dual_section(records: list[dict[str, Any]]) -> dict[str, Any]:
    dual_tracks = []
    for ref in DUAL_TRACK_REFS:
        hits = []
        for r in records:
            if r["artist"] != ref["artist"] and ref["artist"] not in ("亜蘭知子", "稲垣潤一", "田中律子"):
                continue
            if any(m.lower() in r["title"].lower() for m in ref["match"]):
                if ref["title"] == "卒業 -GRADUATION-" and "卒業" not in r["title"]:
                    continue
                hits.append(r)
        local_p = sum(h["plays"] for h in hits) if ref["match_mode"] == "sum" else max((h["plays"] for h in hits), default=0)
        ratio = round(ref["netease"] / local_p, 1) if local_p > 0 else None
        primary = max(hits, key=lambda h: h["plays"]) if hits else None
        dual_tracks.append({
            "id": primary["id"] if primary else None,
            "title": ref["title"],
            "artist": ref["artist"],
            "local_plays": local_p,
            "versions": len(hits),
            "netease_plays": ref["netease"],
            "ratio": ratio,
            "note": ref["note"],
            "cover": primary["cover"] if primary else None,
        })

    return {
        "snapshot_date": NETEASE_SNAPSHOT_DATE,
        "cache_date": NETEASE_CACHE_DATE,
        "netease_top100_plays": NETEASE_TOP100_PLAYS,
        "netease_top100_hours": NETEASE_TOP100_HOURS,
        "clusters": DUAL_CLUSTERS,
        "tracks": dual_tracks,
        "eras": ERA_RESTORATION,
        "merge_stats": {
            "longterm_overlap_pct": 19.0,
            "longterm_overlap_count": 19,
            "recent_week_overlap_pct": 78.7,
            "recent_week_overlap_count": 59,
            "recent_week_total": 75,
            "recent_week_plays_pct": 79.2,
        },
        "ultraman_note": "云端长期榜 Top100 含 21 首圆谷特摄曲目，合计 4,913 次播放（占榜 27.2%）、262.7 小时，横跨昭和一期至令和新生代零断代。",
    }


def main():
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    now_iso = datetime.now(TZ_CN).strftime("%Y-%m-%d %H:%M")

    # 1. 转换 9 张和纸展签图
    plates = convert_plates()
    print(f"[1/5] Converted {len(plates)} plates -> docs/assets/plates/*.webp")

    # 2. 只读读取 foobar2000 + 提取去重压缩封面 + 轻量 LRC 呼吸指标
    cover_store = CoverStore(COVERS_DIR)
    total_sec = read_total_time_played()
    records, diag = load_foobar_tracks(cover_store)
    pruned = cover_store.prune_unused()
    covered_tracks = sum(1 for r in records if r["cover"])
    cov_mb = sum(p.stat().st_size for p in COVERS_DIR.glob("*.webp")) / (1024 * 1024)
    print(
        f"[2/5] Loaded {len(records)} tracks, covers={covered_tracks}/{len(records)} "
        f"({len(cover_store.used_files)} unique WebP, {cov_mb:.2f} MB, pruned={pruned}, fail={cover_store.failed_count}), "
        f"total_plays={sum(r['plays'] for r in records)}, ro_status={diag['ro_status']}"
    )

    # 3. 融合三大分析 JSON（展平嵌套统计 + 五大歌姬十等分波形）
    corpus_out, rhythm_out, motifs_out = enrich_with_analysis(records)
    with_breath = sum(1 for r in records if r["intro"] is not None)
    print(
        f"[3/5] Enriched {len(motifs_out['motifs'])} motifs, {with_breath}/{len(records)} tracks with breath data, "
        f"{len(rhythm_out['quadrant_points'])} quadrant pts, {len(rhythm_out['artist_waveforms'])} artist waveforms"
    )

    # 4. 聚合 summary 与 albums
    albums = build_albums(records)
    played_tracks = [r for r in records if r["plays"] > 0]
    unplayed_tracks = [r for r in records if r["plays"] == 0]
    total_plays = sum(r["plays"] for r in records)
    weighted_hours = round(sum(r["dur"] * r["plays"] for r in records) / 3600.0, 2)
    unplayed_hours = round(sum(r["dur"] for r in unplayed_tracks) / 3600.0, 2)
    lossless_cnt = sum(1 for r in records if r["lossless"])

    fmt_counter = Counter(r["fmt"] for r in records)
    formats = [
        {"fmt": k, "tracks": v, "pct": round(v * 100.0 / len(records), 1)}
        for k, v in fmt_counter.most_common()
    ]

    local_hourly = [0] * 24
    for r in played_tracks:
        if r["last_dt"]:
            local_hourly[r["last_dt"].hour] += 1

    first_months: Counter[str] = Counter()
    last_months: Counter[str] = Counter()
    last_plays_months: Counter[str] = Counter()
    for r in played_tracks:
        if r["first_dt"]:
            first_months[r["first_dt"].strftime("%Y-%m")] += 1
        if r["last_dt"]:
            mk = r["last_dt"].strftime("%Y-%m")
            last_months[mk] += 1
            last_plays_months[mk] += r["plays"]

    all_months = sorted(set(first_months) | set(last_months))
    monthly = [
        {
            "month": m,
            "first": first_months.get(m, 0),
            "last": last_months.get(m, 0),
            "plays": last_plays_months.get(m, 0),
        }
        for m in all_months
    ]

    artist_agg: dict[str, dict[str, Any]] = defaultdict(lambda: {"tracks": 0, "played": 0, "plays": 0, "sec": 0.0})
    for r in records:
        a = artist_agg[r["artist"]]
        a["tracks"] += 1
        if r["plays"] > 0:
            a["played"] += 1
        a["plays"] += r["plays"]
        a["sec"] += r["dur"] * r["plays"]
    top_artists = [
        {
            "artist": k,
            "tracks": v["tracks"],
            "played": v["played"],
            "plays": v["plays"],
            "hours": round(v["sec"] / 3600.0, 2),
        }
        for k, v in sorted(artist_agg.items(), key=lambda kv: (-kv[1]["plays"], -kv[1]["sec"]))[:14]
    ]

    recent_sorted = sorted(
        [r for r in played_tracks if r["last"]],
        key=lambda r: r["last"],
        reverse=True,
    )[:14]
    top_duration_sorted = sorted(
        played_tracks,
        key=lambda r: -(r["dur"] * r["plays"]),
    )[:12]

    raw_first = min((r for r in played_tracks if r["first_dt"]), key=lambda r: r["first_dt"])
    same_song = [
        r for r in played_tracks
        if r["artist"] == raw_first["artist"] and r["title"] == raw_first["title"]
    ]
    # 若初播命中仅听过极少次的精选辑版本，自动归并至同曲最高播的主专辑版本（如中森明菜《駅》-> CRIMSON）
    first_ever = max(same_song, key=lambda r: (r["plays"], r.get("sr", 0))) if same_song else raw_first
    latest_ever = max((r for r in played_tracks if r["last_dt"]), key=lambda r: r["last_dt"])

    def brief_track(r: dict[str, Any]) -> dict[str, Any]:
        return {
            "id": r["id"],
            "title": r["title"],
            "artist": r["artist"],
            "album": r["album"],
            "plays": r["plays"],
            "dur": r["dur"],
            "hours": round(r["dur"] * r["plays"] / 3600.0, 2),
            "last": r["last"],
            "fmt": r["fmt"],
            "cover": r["cover"],
        }

    catalog_tracks = []
    for r in records:
        catalog_tracks.append({
            "id": r["id"],
            "title": r["title"],
            "artist": r["artist"],
            "album": r["album"],
            "shelf": r["shelf"],
            "year": r["year"],
            "dur": r["dur"],
            "plays": r["plays"],
            "first": r["first"],
            "last": r["last"],
            "fmt": r["fmt"],
            "lossless": r["lossless"],
            "sr": r["sr"],
            "bps": r["bps"],
            "br": r["br"],
            "cover": r["cover"],
            "intro": r["intro"],
            "interlude": r["interlude"],
            "outro": r["outro"],
            "blank": r["blank"],
            "mora": r["mora"],
            "motifs": r["motifs"],
            "quote": r["quote"],
        })

    dual = build_dual_section(records)

    summary = {
        "generated_at": now_iso,
        "db_snapshot": diag["db_mtime_iso"],
        "total_hours": round(total_sec / 3600.0, 2),
        "total_days": round(total_sec / 86400.0, 2),
        "total_seconds": round(total_sec, 1),
        "weighted_hours": weighted_hours,
        "tracks": len(records),
        "played_tracks": len(played_tracks),
        "unplayed_tracks": len(unplayed_tracks),
        "unplayed_hours": unplayed_hours,
        "unique_titles": len({r["norm_title"] for r in records}),
        "artists_count": len(artist_agg),
        "albums_count": len(albums),
        "total_plays": total_plays,
        "avg_plays": round(total_plays / max(1, len(played_tracks)), 1),
        "lossless_tracks": lossless_cnt,
        "lossless_pct": round(lossless_cnt * 100.0 / max(1, len(records)), 1),
        "covers_count": len(cover_store.used_files),
        "formats": formats,
        "first_ever": {
            "date": first_ever["first"],
            "title": first_ever["title"],
            "artist": first_ever["artist"],
            "id": first_ever["id"],
            "cover": first_ever["cover"],
        },
        "latest_ever": {
            "date": latest_ever["last"],
            "title": latest_ever["title"],
            "artist": latest_ever["artist"],
            "plays": latest_ever["plays"],
            "id": latest_ever["id"],
            "cover": latest_ever["cover"],
        },
        "circadian": {
            "local_counts": local_hourly,
            "local_total": sum(local_hourly),
            "netease_counts": NETEASE_HOURLY_COUNTS,
            "netease_total": sum(NETEASE_HOURLY_COUNTS),
        },
        "monthly": monthly,
        "top_artists": top_artists,
        "recent_tracks": [brief_track(r) for r in recent_sorted],
        "top_duration": [brief_track(r) for r in top_duration_sorted],
        "dual": dual,
        "plates_count": len(plates),
    }

    catalog = {
        "generated_at": now_iso,
        "tracks": catalog_tracks,
        "albums": albums,
    }

    cabinet = {
        "generated_at": now_iso,
        "motifs": motifs_out["motifs"],
        "palettes": motifs_out["palettes"],
        "corpus": corpus_out,
        "rhythm": rhythm_out,
    }

    # 5. 解析三卷随笔（自动挂载《歌名》直连藏品抽屉）
    essays, song_links = build_essays(records)
    print(f"[4/5] Parsed {len(essays['essays'])} essays with {song_links} inline song links")

    outputs = {
        "summary.json": summary,
        "catalog.json": catalog,
        "cabinet.json": cabinet,
        "essays.json": essays,
    }
    for fname, obj in outputs.items():
        p = DATA_DIR / fname
        p.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        print(f"  wrote {fname}: {p.stat().st_size / 1024:.1f} KB")

    print("[5/5] SYNC v2 COMPLETE (read-only verified)")


if __name__ == "__main__":
    main()
