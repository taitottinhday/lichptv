#!/usr/bin/env python3
"""Đưa các bài trong missing_songs.csv vào app Lịch của Vy.

Với mỗi dòng CSV:
  * skip    — bài đã có trong app (trùng tên) và đã có âm thanh: giữ nguyên bản đang dùng.
  * attach  — bài đã có trong app nhưng chưa gắn âm thanh, và CSV có file khớp tên trong thư mục dự án: chỉ gắn âm thanh.
  * add     — bài mới: thêm vào karaoke-new-songs.js (được karaoke-data.js nhập vào), chép mp3 vào thư mục dự án
              (đúng quy ước sourceFile của audio-manifest.json) và thêm mục vào public/audio-manifest.json.

Mặc định chỉ in kế hoạch. Thêm --apply để ghi file. Chạy lại được: bài đã thêm lần trước được giữ nguyên.
Tải lên R2 làm riêng bằng scripts/upload-audio-to-r2.mjs (có kiểm tra, không ghi đè).

  python scripts/add_new_songs.py --csv ../missing_songs.csv            # xem kế hoạch
  python scripts/add_new_songs.py --csv ../missing_songs.csv --apply    # ghi
"""
from __future__ import annotations

import argparse
import csv
import json
import re
import shutil
import subprocess
import sys
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import download_missing as dm  # noqa: E402  (dùng lại ffprobe, split_artists, clean_filename)

MANIFEST = ROOT / "public" / "audio-manifest.json"
OVERRIDES = ROOT / "reports" / "karaoke-local-audio-overrides.json"
STATE = ROOT / "reports" / "karaoke-new-songs.json"
JS_OUT = ROOT / "karaoke-new-songs.js"
CATALOG = ROOT / "data (1)" / "zing-crawl" / "catalog-new.csv"
DOWNLOADS = ROOT / "downloads_missing"

SHOW_LABELS = {"anh trai say hi", "tinh ha say hi", "em xinh say hi", "anh trai vuot ngan chong gai", "nhieu nghe si"}
VIETNAMESE_MARKS = re.compile(r"[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]", re.IGNORECASE)


def slugify(title: str) -> str:
    text = unicodedata.normalize("NFD", title)
    text = "".join(ch for ch in text if not unicodedata.combining(ch)).replace("đ", "d").replace("Đ", "D").lower()
    return re.sub(r"[^a-z0-9]+", "-", text).strip("-")


def app_songs() -> list[dict]:
    """Đọc danh sách bài thật sự mà app dùng (không phân tích JS bằng regex)."""
    js = ("import { UNIQUE_KARAOKE_SONGS } from './karaoke-data.js';"
          "console.log(JSON.stringify(UNIQUE_KARAOKE_SONGS.map(({title,songId,category,show})=>({title,songId,category,show}))));")
    out = subprocess.run(["node", "--input-type=module", "--eval", js], cwd=ROOT, check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def display_title(raw: str) -> str:
    """Bỏ '(feat. ...)' (nghệ sĩ đưa sang trường artist), chuẩn hóa nháy, đổi tên viết hoa toàn bộ thành chữ hoa đầu từ."""
    title = (raw or "").replace("’", "'").replace("‘", "'")
    title = re.sub(r"\s*[\(\[]\s*(?:feat|ft|with)\b[^\)\]]*[\)\]]", "", title, flags=re.IGNORECASE)
    title = re.sub(r"\s+", " ", title).strip()
    letters = [ch for ch in title if ch.isalpha()]
    if letters and all(ch.isupper() for ch in letters):
        title = re.sub(r"(?<![\w'])(\w)(\w*)", lambda m: m.group(1).upper() + m.group(2).lower(), title)
    return title


def clean_artist(artists: str) -> str:
    people = [p for p in dm.split_artists(artists) if dm.fold(p) not in SHOW_LABELS]
    seen, unique = set(), []
    for person in people:
        key = dm.fold(person)
        if key and key not in seen:
            seen.add(key)
            unique.append(person)
    return ", ".join(unique[:3])


def pick_group(row: dict, meta: dict, title: str) -> tuple[str, str | None]:
    """(category, show) theo thể loại/album Zing; chỉ để xếp nhóm trong app, tìm kiếm vẫn thấy mọi bài."""
    genres = (meta.get("genres") or "").lower()
    album = dm.fold(meta.get("album") or "")
    artists = dm.fold(row.get("artists") or "")
    folded_title = dm.fold(title)
    show = None
    if "em xinh" in album or "em xinh" in artists:
        show = "exsh"
    elif "tinh ha" in album or "tinh ha" in artists:
        show = "thsh"
    elif ("anh trai" in album or "anh trai" in artists) and "say hi" in f"{album} {artists}":
        show = "atsh-2024" if "2024" in album else "atsh-2025"
    if ("âu mỹ" in genres or "hàn quốc" in genres) and not VIETNAMESE_MARKS.search(title):
        category = "international"
    elif "dân ca" in genres and "trữ tình" not in genres:
        category = "country"
    elif "trữ tình" in genres or "bolero" in genres:
        category = "bolero"
    elif "lofi" in folded_title or "lo fi" in folded_title:
        category = "mood"
    elif any(k in genres for k in ("rap", "edm", "dance", "rock")) or "remix" in folded_title:
        category = "fun"
    else:
        category = "love"
    return category, show


def probe(path: Path) -> float | None:
    return dm.probe_duration(path)


def duration_ok(length: float | None, expected: float) -> bool:
    """Thời lượng file phải gần thời lượng bài trong CSV (bản MV chính thức thường dài hơn 10-15% vì có đoạn dạo)."""
    return bool(length) and (expected <= 0 or abs(length - expected) <= max(30.0, expected * 0.25))


def is_mp3(path: Path) -> bool:
    try:
        with path.open("rb") as fh:
            head = fh.read(3)
    except OSError:
        return False
    return head == b"ID3" or (len(head) >= 2 and head[0] == 0xFF and head[1] in (0xFB, 0xF3, 0xF2))


def choose_audio(row: dict, zing_id: str, expected: float) -> tuple[Path | None, str]:
    """Chọn file mp3 đầu tiên hợp lệ cho bài: file CSV đã khớp tên trong thư mục dự án, rồi file tải về trong downloads_missing.
    Trả về (đường dẫn, '') hoặc (None, lý do không dùng được)."""
    candidates: list[Path] = []
    named = (row.get("file khớp") or "").strip()
    if named:
        candidates.append(ROOT / named)
    candidates += sorted(DOWNLOADS.glob(f"{dm.glob_escape(zing_id)} - *.mp3"))
    reasons = []
    for path in candidates:
        if not path.exists():
            reasons.append(f"{path.name[:30]}: không tồn tại")
            continue
        problem = dm.mp3_problem(path, expected)
        if problem or not is_mp3(path):
            reasons.append(f"{path.name[:30]}: {problem or 'sai định dạng'}")
            continue
        length = probe(path)
        if not duration_ok(length, expected):
            reasons.append(f"{path.name[:30]}: thời lượng {length:.0f}s so với {expected:.0f}s")
            continue
        return path, ""
    return None, "; ".join(reasons) or "không có file mp3"


def js_string(value: str) -> str:
    return json.dumps(value, ensure_ascii=False)


def write_js(entries: list[dict]) -> None:
    lines = [
        "// Tạo bởi scripts/add_new_songs.py từ reports/karaoke-new-songs.json — đừng sửa tay.",
        "// Các bài này được karaoke-data.js gộp vào danh sách chung (songId = tên bài không dấu).",
        "export const NEW_KARAOKE_SONGS = [",
    ]
    for index, entry in enumerate(entries):
        parts = [f"title: {js_string(entry['title'])}"]
        if entry.get("artist"):
            parts.append(f"artist: {js_string(entry['artist'])}")
        parts.append(f"category: {js_string(entry['category'])}")
        if entry.get("show"):
            parts.append(f"show: {js_string(entry['show'])}")
        lines.append("  { " + ", ".join(parts) + " }" + ("," if index < len(entries) - 1 else ""))
    lines.append("];")
    JS_OUT.write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")


def main() -> int:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--csv", type=Path, default=ROOT.parent / "missing_songs.csv")
    parser.add_argument("--apply", action="store_true", help="ghi file (mặc định chỉ in kế hoạch)")
    args = parser.parse_args()

    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    overrides = json.loads(OVERRIDES.read_text(encoding="utf-8")).get("entries", {}) if OVERRIDES.exists() else {}
    state = json.loads(STATE.read_text(encoding="utf-8")) if STATE.exists() else {"songs": []}
    ours = {song["zingId"]: song for song in state["songs"]}
    existing = app_songs()
    existing_ids = {song["songId"] for song in existing}
    app_by_id = {song["songId"]: song for song in existing}
    # Bài của lần chạy trước đã nằm trong karaoke-data.js; không coi là "bài có sẵn của người dùng".
    foreign_ids = existing_ids - {song["songId"] for song in ours.values()}
    catalog = {r["id"]: r for r in csv.DictReader(CATALOG.open(encoding="utf-8-sig", newline=""))}
    rows = list(csv.DictReader(args.csv.open(encoding="utf-8-sig", newline="")))

    plan, used_ids = [], set(foreign_ids)
    for row in rows:
        zing_id = row["zingId"].strip()
        duration = float(row.get("durationSeconds") or 0)
        if zing_id in ours:
            plan.append({"action": "keep", "row": row, "song": ours[zing_id]})
            used_ids.add(ours[zing_id]["songId"])
            continue
        title = display_title(row["title"])
        song_id = slugify(title)
        in_app = song_id in foreign_ids
        has_audio = song_id in manifest["entries"] or song_id in overrides
        local, local_note = choose_audio(row, zing_id, duration)
        if in_app:
            if has_audio:
                plan.append({"action": "skip", "row": row, "why": "đã có trong app và đã có âm thanh", "songId": song_id})
                continue
            # Bài đã có trong app nhưng chưa gắn âm thanh. Chỉ gắn khi chắc chắn cùng bài:
            #  - bài của show Say Hi (tên trùng + CSV ghi nghệ sĩ Anh Trai "Say Hi"), hoặc
            #  - file có sẵn trong thư mục dự án mà CSV đã khớp tên (CÓ FILE).
            app_song = app_by_id[song_id]
            verified = bool(app_song.get("show")) and "say hi" in dm.fold(row["artists"])
            verified = verified or (local is not None and local.parent == ROOT and (row.get("status") or "").startswith("CÓ FILE"))
            length = probe(local) if local else None
            if verified and local:
                plan.append({"action": "attach", "row": row, "songId": song_id, "local": local, "duration": length})
                continue
            plan.append({"action": "skip", "row": row, "why": "tên đã có trong app nhưng chưa chắc cùng bản thu", "songId": song_id})
            continue
        if song_id in used_ids:  # trùng tên với bài mới khác trong cùng đợt: thêm tên nghệ sĩ cho khác nhau
            artist = clean_artist(row["artists"]).split(",")[0].strip()
            title = f"{title} ({artist})" if artist else f"{title} ({zing_id})"
            song_id = slugify(title)
        if local is None:
            plan.append({"action": "skip", "row": row, "why": local_note, "songId": song_id})
            continue
        length = probe(local)
        category, show = pick_group(row, catalog.get(zing_id, {}), title)
        used_ids.add(song_id)
        plan.append({"action": "add", "row": row, "songId": song_id, "title": title, "artist": clean_artist(row["artists"]),
                     "category": category, "show": show, "local": local, "duration": length})

    counts = {}
    for item in plan:
        counts[item["action"]] = counts.get(item["action"], 0) + 1
    print("Kế hoạch:", counts, "| tổng", len(plan))
    for item in plan:
        if item["action"] in ("skip",):
            print(f"  [skip]   {item['row']['zingId']} {item['row']['title'][:40]}: {item['why']}")
        elif item["action"] == "attach":
            print(f"  [attach] {item['songId']}  <- {item['local'].name[:60]}")
    for item in plan:
        if item["action"] == "add":
            print(f"  [add]    {item['songId'][:38].ljust(38)} {item['category'].ljust(13)} {str(item['show'] or '-').ljust(10)} {item['artist'][:28]}")
    if not args.apply:
        print("\n(Chưa ghi gì. Thêm --apply để áp dụng.)")
        return 0

    new_entries = [dict(song) for song in state["songs"]]
    for item in plan:
        if item["action"] == "skip" or item["action"] == "keep":
            continue
        row, local = item["row"], item["local"]
        target = ROOT / local.name
        if local.parent != ROOT and not target.exists():
            shutil.copyfile(local, target)
        method = "csv-local-file-match" if item["action"] == "attach" or local.parent == ROOT else "csv-youtube-fallback-download"
        entry = {
            "songId": item["songId"], "objectKey": f"audio/{item['songId']}.mp3", "mimeType": "audio/mpeg",
            "title": item.get("title") or item["songId"], "artist": item.get("artist") or clean_artist(row["artists"]),
            "sourceFile": target.name, "matchMethod": method, "durationSeconds": round(item["duration"], 2),
        }
        manifest["entries"][item["songId"]] = entry
        if item["action"] == "add":
            new_entries.append({"zingId": row["zingId"], "songId": item["songId"], "title": item["title"], "artist": item["artist"],
                                "category": item["category"], "show": item["show"]})
    MANIFEST.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    STATE.write_text(json.dumps({"songs": new_entries}, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
    write_js(new_entries)
    print(f"\nĐã ghi: {len(new_entries)} bài mới trong {JS_OUT.name}, manifest có {len(manifest['entries'])} mục.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
