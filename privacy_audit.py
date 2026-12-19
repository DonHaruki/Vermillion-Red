# -*- coding: utf-8 -*-
"""
Vermillion-Red · 朱红音志 — 公开仓库隐私脱敏与完整性审计脚本 (privacy_audit.py)

设计：
- 仅将通用结构性正则（盘符路径、file:///、AppData、邮箱、未转换双链）写入公开代码；
- 个人标识黑名单自 .gitignore 忽略的 .privacy_patterns.local.json 动态加载；
- 同时审计 docs/ 与仓库根目录全部公开文本文件，杜绝隐私词表回流。
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent
DOCS_DIR = REPO_ROOT / "docs"
DATA_DIR = DOCS_DIR / "data"
PLATES_DIR = DOCS_DIR / "assets" / "plates"
LOCAL_PATTERNS_FILE = REPO_ROOT / ".privacy_patterns.local.json"

GENERIC_FORBIDDEN = [
    ("Windows drive path", re.compile(r"(?<![A-Za-z0-9])[A-Za-z]:\\")),
    ("file:// URI", re.compile(r"file:///", re.I)),
    ("AppData path", re.compile(r"AppData[/\\]+Roaming", re.I)),
    ("Email address", re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")),
    ("Unconverted Obsidian embed", re.compile(r"!\[\[")),
    ("Unconverted Wiki link", re.compile(r"\[\[[^\]]+\]\]")),
]

EXPECTED_PLATES = [
    "showa_object_phone_2026.webp",
    "showa_object_window_2026.webp",
    "showa_object_cup_2026.webp",
    "showa_object_clock_2026.webp",
    "showa_object_keepsake_2026.webp",
    "showa_palette_white_2026.webp",
    "showa_palette_blue_2026.webp",
    "showa_palette_red_2026.webp",
    "showa_palette_metal_black_2026.webp",
]

ROOT_PUBLIC_FILES = [
    "README.md",
    "LICENSE",
    "sync.py",
    "privacy_audit.py",
    "sync_and_publish.ps1",
    ".gitignore",
    ".privacy_patterns.local.example.json",
    ".sync.local.example.json",
]


def load_local_patterns() -> list[tuple[str, re.Pattern[str]]]:
    if not LOCAL_PATTERNS_FILE.exists():
        return []
    raw = json.loads(LOCAL_PATTERNS_FILE.read_text(encoding="utf-8"))
    out: list[tuple[str, re.Pattern[str]]] = []
    for item in raw:
        flags = re.I if item.get("ignore_case") else 0
        out.append((item["label"], re.compile(item["pattern"], flags)))
    return out


def main() -> int:
    errors: list[str] = []
    local_patterns = load_local_patterns()
    docs_patterns = GENERIC_FORBIDDEN + local_patterns

    # 1. 扫描 docs/ 下所有文本与 JSON 文件
    text_exts = {".html", ".css", ".js", ".json", ".svg", ".txt", ".md", ".webmanifest"}
    scanned = 0
    for fp in sorted(DOCS_DIR.rglob("*")):
        if not fp.is_file() or fp.suffix.lower() not in text_exts:
            continue
        scanned += 1
        content = fp.read_text(encoding="utf-8", errors="replace")
        for label, rx in docs_patterns:
            m = rx.search(content)
            if m:
                snippet = content[max(0, m.start() - 16): m.end() + 16].replace("\n", " ")
                errors.append(f"[PRIVACY] docs/{fp.relative_to(DOCS_DIR)} matched {label}: ...{snippet}...")

        if fp.suffix.lower() == ".json" and re.search(r"\bNaN\b|\bInfinity\b", content):
            errors.append(f"[JSON] {fp.name} contains NaN/Infinity")

    # 2. 扫描公开根目录脚本与文档（防止个人隐私词表被意外提交）
    root_scanned = 0
    for fname in ROOT_PUBLIC_FILES:
        rp = REPO_ROOT / fname
        if not rp.is_file():
            continue
        root_scanned += 1
        content = rp.read_text(encoding="utf-8", errors="replace")
        for label, rx in local_patterns:
            if rx.search(content):
                errors.append(f"[PUBLIC_ROOT] {fname} matched local private rule: {label}")

    # 3. 校验 4 份 JSON 完整性与量级
    required_jsons = ["summary.json", "catalog.json", "cabinet.json", "essays.json"]
    parsed = {}
    for name in required_jsons:
        p = DATA_DIR / name
        if not p.exists() or p.stat().st_size == 0:
            errors.append(f"[DATA] Missing or empty {name}")
            continue
        try:
            parsed[name] = json.loads(p.read_text(encoding="utf-8"))
        except Exception as exc:
            errors.append(f"[JSON] Failed to parse {name}: {exc}")

    if "summary.json" in parsed:
        s = parsed["summary.json"]
        if s.get("tracks", 0) < 500:
            errors.append(f"[SANITY] tracks too low: {s.get('tracks')}")
        if s.get("total_plays", 0) < 5000:
            errors.append(f"[SANITY] total_plays too low: {s.get('total_plays')}")
        if s.get("total_hours", 0) < 400:
            errors.append(f"[SANITY] total_hours too low: {s.get('total_hours')}")

    if "catalog.json" in parsed:
        cat = parsed["catalog.json"]
        if len(cat.get("tracks", [])) < 500 or len(cat.get("albums", [])) < 30:
            errors.append("[SANITY] catalog tracks/albums unexpectedly small")

    # 4. 校验 9 张 WebP 展签图存在且体积合理
    for pname in EXPECTED_PLATES:
        pp = PLATES_DIR / pname
        if not pp.exists():
            errors.append(f"[PLATE] Missing {pname}")
        elif pp.stat().st_size < 20_000:
            errors.append(f"[PLATE] Suspiciously small {pname}: {pp.stat().st_size} bytes")

    # 5. 校验引用的所有 plates/*.webp 与 covers/*.webp
    plate_ref_rx = re.compile(r"assets/plates/([A-Za-z0-9_.-]+\.webp)")
    cover_ref_rx = re.compile(r"assets/covers/([A-Za-z0-9_.-]+\.webp)")
    covers_dir = DOCS_DIR / "assets" / "covers"
    cover_files = list(covers_dir.glob("*.webp")) if covers_dir.exists() else []
    if len(cover_files) < 50:
        errors.append(f"[COVERS] Expected >= 50 cover WebPs, found {len(cover_files)}")
    for jname in ("summary.json", "catalog.json", "cabinet.json", "essays.json"):
        jp = DATA_DIR / jname
        if not jp.exists():
            continue
        txt = jp.read_text(encoding="utf-8")
        for ref in sorted(set(plate_ref_rx.findall(txt))):
            if not (PLATES_DIR / ref).exists():
                errors.append(f"[REF] {jname} references missing plate: {ref}")
        for cref in sorted(set(cover_ref_rx.findall(txt))):
            cp = covers_dir / cref
            if not cp.exists():
                errors.append(f"[REF] {jname} references missing cover: {cref}")
            elif cp.stat().st_size < 1500:
                errors.append(f"[COVER] Suspiciously small cover {cref}: {cp.stat().st_size} bytes")

    # 6. 校验 rhythm 标量字段与五大歌姬波形
    scalar_fields = ("duration", "intro_sec", "outro_sec", "breath_ratio", "mora_per_sec_vocal")
    if "cabinet.json" in parsed:
        rh = parsed["cabinet.json"].get("rhythm", {})
        for grp_name in ("tiers", "artist_rhythm"):
            for k, obj in rh.get(grp_name, {}).items():
                for sf in scalar_fields:
                    val = obj.get(sf)
                    if val is not None and not isinstance(val, (int, float)):
                        errors.append(f"[TYPE] rhythm.{grp_name}.{k}.{sf} is {type(val).__name__}, expected number")
        aw = rh.get("artist_waveforms", {})
        if len(aw) < 5:
            errors.append(f"[WAVEFORM] Expected 5 artist waveforms, got {len(aw)}")
        for ar, arr in aw.items():
            if not isinstance(arr, list) or len(arr) != 10:
                errors.append(f"[WAVEFORM] {ar} waveform length invalid")

    # 7. 校验随笔行内歌名直连 ID 有效性
    if "essays.json" in parsed and "catalog.json" in parsed:
        valid_ids = {t["id"] for t in parsed["catalog.json"].get("tracks", [])}
        link_rx = re.compile(r'data-open-track="(VR-\d{4})"')
        all_links = []
        for e in parsed["essays.json"].get("essays", []):
            all_links.extend(link_rx.findall(e.get("html", "")))
        if len(all_links) < 40:
            errors.append(f"[ESSAYS] Too few inline song links: {len(all_links)}")
        bad_ids = [lid for lid in set(all_links) if lid not in valid_ids]
        if bad_ids:
            errors.append(f"[ESSAYS] Invalid track IDs referenced: {bad_ids[:5]}")

    # 8. 校验明/暗双调氛围背景 WebP
    backdrops_dir = DOCS_DIR / "assets" / "backdrops"
    for bname in ("backdrop_day.webp", "backdrop_night.webp"):
        bp = backdrops_dir / bname
        if not bp.exists():
            errors.append(f"[BACKDROP] Missing {bname}")
        else:
            sz = bp.stat().st_size
            if sz < 10_000 or sz > 600_000:
                errors.append(f"[BACKDROP] Unexpected size for {bname}: {sz} bytes")

    # 9. 校验 BGM 曲单 JSON 与「本地零音频残留」
    bgm_json_path = DATA_DIR / "bgm.json"
    if bgm_json_path.exists():
        try:
            bgm_data = json.loads(bgm_json_path.read_text(encoding="utf-8"))
        except Exception as exc:
            errors.append(f"[JSON] Failed to parse bgm.json: {exc}")
            bgm_data = None
        if bgm_data is not None:
            bgm_tracks = bgm_data.get("tracks", [])
            if not isinstance(bgm_tracks, list) or not bgm_tracks:
                errors.append("[BGM] bgm.json tracks must be a non-empty list")
            valid_ids = {t["id"] for t in parsed["catalog.json"].get("tracks", [])} if "catalog.json" in parsed else set()
            for tr in bgm_tracks:
                for req_key in ("id", "title", "artist", "src", "cover"):
                    if not tr.get(req_key):
                        errors.append(f"[BGM] Track missing required field '{req_key}': {tr.get('id')}")
                src_val = str(tr.get("src", ""))
                if not src_val.startswith("assets/bgm/") or ".." in src_val or not src_val.endswith(".m4a"):
                    errors.append(f"[BGM] Invalid relative src path: {src_val}")
                cov_val = str(tr.get("cover", ""))
                if cov_val and not (DOCS_DIR / cov_val).exists():
                    errors.append(f"[BGM] Missing cover referenced by bgm.json: {cov_val}")
                if valid_ids and tr.get("id") and tr["id"] not in valid_ids:
                    errors.append(f"[BGM] Unknown catalog track ID in bgm.json: {tr['id']}")

    local_bgm_files = [
        p for p in DOCS_DIR.rglob("*")
        if p.is_file() and p.suffix.lower() in {".m4a", ".mp3", ".aac", ".flac", ".ape", ".wav", ".ogg"}
    ]
    if local_bgm_files:
        names = ", ".join(str(p.relative_to(DOCS_DIR)) for p in local_bgm_files[:5])
        errors.append(f"[BGM_LOCAL] Audio files must NOT be stored locally in docs/: {names}")

    if errors:
        print(f"AUDIT FAILED ({len(errors)} issues):")
        for e in errors:
            print("  -", e)
        return 1

    s = parsed["summary.json"]
    print(
        f"AUDIT PASS: scanned {scanned} docs + {root_scanned} root files "
        f"(local_rules={len(local_patterns)}) | "
        f"{s['tracks']} tracks / {s['albums_count']} albums / "
        f"{s['total_plays']} plays / {s['total_hours']}h | "
        f"{len(EXPECTED_PLATES)} plates + {len(cover_files)} covers + 2 backdrops verified | "
        f"0 privacy leaks"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
