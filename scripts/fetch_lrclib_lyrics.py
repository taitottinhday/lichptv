#!/usr/bin/env python3
"""Lấy lời cho các bài mới (reports/karaoke-new-songs.json) từ LRCLIB và lưu thành public/lyrics/<songId>.txt.

Chỉ nhận kết quả khi: tên bài khớp (không phân biệt dấu), có ít nhất một nghệ sĩ trùng, không phải bản nhạc không lời,
và thời lượng lệch không quá --tolerance giây so với thời lượng bản Zing trong CSV hoặc so với file audio đang dùng.
Không bao giờ ghi đè file lời đã có. Lời có đúng với bản thu hay không sẽ được kiểm tra lại ở bước canh lời theo audio
(scripts/align_lyrics.py): bài lệch nhiều sẽ không được đánh dấu "verified" nên app vẫn hiển thị lời tĩnh.

Chạy thử (không ghi):   python scripts/fetch_lrclib_lyrics.py
Ghi file lời:           python scripts/fetch_lrclib_lyrics.py --apply
Nguồn từng bài được ghi vào reports/new-songs-lyrics-sources.json (chỉ siêu dữ liệu, không chứa lời).
LRCLIB là dịch vụ công cộng nên script dùng User-Agent chung, nghỉ giữa các yêu cầu và lùi lại khi bị giới hạn.
"""
from __future__ import annotations

import argparse
import csv
import json
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import download_missing as dm  # noqa: E402

STATE = ROOT / "reports" / "karaoke-new-songs.json"
MANIFEST = ROOT / "public" / "audio-manifest.json"
LYRICS_DIR = ROOT / "public" / "lyrics"
SOURCES = ROOT / "reports" / "new-songs-lyrics-sources.json"
USER_AGENT = "LichCuaVy-Karaoke/1.0 (private karaoke app)"
SHOW_WORDS = {"anh", "trai", "say", "hi", "tinh", "ha", "em", "xinh", "vuot", "ngan", "chong", "gai", "nhieu", "nghe", "si"}
SKIP_ARTIST_TOKENS = {"feat", "ft", "x", "and", "the"}


def clean_lyrics(value: str) -> str:
    """Giống cleanLyrics trong scripts/clean-imported-lyrics.mjs: bỏ BOM/ký tự ẩn, NFC, LF, cắt khoảng trắng cuối dòng."""
    text = (value or "").replace("﻿", "")
    text = re.sub(r"[​-‍⁠]", "", text)
    text = unicodedata.normalize("NFC", text).replace("\r\n", "\n").replace("\r", "\n")
    text = "\n".join(line.rstrip(" \t") for line in text.split("\n"))
    text = re.sub(r"^\s*\n+|\n+\s*$", "", text)
    return re.sub(r"\n{3,}", "\n\n", text)


def artist_tokens(text: str) -> set[str]:
    return {t for t in dm.fold(text).split() if len(t) > 1 and t not in SKIP_ARTIST_TOKENS and t not in SHOW_WORDS}


def http_json(url: str):
    for attempt in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": USER_AGENT}), timeout=25) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            if error.code in (429, 503):
                time.sleep(5 * (attempt + 1))
                continue
            return []
        except (urllib.error.URLError, TimeoutError, ValueError):
            time.sleep(2 * (attempt + 1))
    return []


def best_match(song: dict, row: dict, audio_seconds: float, tolerance: float) -> dict | None:
    title = dm.strip_brackets(song["title"]) or song["title"]
    wanted_artists = artist_tokens(f"{song.get('artist', '')} {row.get('artists', '')}")
    csv_seconds = float(row.get("durationSeconds") or 0)
    first_artist = (dm.split_artists(song.get("artist", "")) or [""])[0]
    queries = [{"track_name": title, "artist_name": first_artist}, {"track_name": title}, {"q": f"{title} {first_artist}".strip()}]
    seen: set[int] = set()
    for query in queries:
        query = {k: v for k, v in query.items() if v}
        results = http_json("https://lrclib.net/api/search?" + urllib.parse.urlencode(query))
        time.sleep(0.6)
        matches = []
        for item in results or []:
            if item.get("id") in seen:
                continue
            seen.add(item.get("id"))
            if not item.get("plainLyrics") or item.get("instrumental"):
                continue
            duration = item.get("duration") or 0
            near = min(abs(duration - csv_seconds) if csv_seconds else 1e9, abs(duration - audio_seconds) if audio_seconds else 1e9)
            if near > tolerance:
                continue
            if dm.title_match_ratio(title, item.get("trackName") or "") < 0.8:
                continue
            if wanted_artists and not (wanted_artists & artist_tokens(item.get("artistName") or "")):
                continue
            matches.append((near, item))
        if matches:
            matches.sort(key=lambda pair: pair[0])
            return matches[0][1]
    return None


VERSION_WORDS = re.compile(r"\b(remix|lo-?fi|version|ver|beat|acoustic|solo|piano|meme|new|thienchill|chill)\b", re.I)


def base_title(title: str) -> str:
    """Tên bài gốc của một bản phối lại: bỏ phần trong ngoặc và các từ chỉ phiên bản."""
    plain = re.sub(r"[\(\[].*?[\)\]]+", " ", title)
    plain = VERSION_WORDS.sub(" ", plain)
    return re.sub(r"\s+", " ", plain).strip(" -–") or title


def relaxed_match(title: str, artist: str, audio_seconds: float) -> dict | None:
    """Tìm rộng: không ràng buộc thời lượng khi nghệ sĩ trùng. Kết quả chỉ là ỨNG VIÊN, phải qua bước canh theo giọng hát."""
    wanted_title = base_title(title)
    wanted_artists = artist_tokens(artist)
    first_artist = (dm.split_artists(artist) or [""])[0]
    queries = [{"track_name": wanted_title, "artist_name": first_artist}, {"track_name": wanted_title},
               {"q": f"{wanted_title} {first_artist}".strip()}]
    pool: dict[int, tuple[float, dict]] = {}
    for query in queries:
        query = {k: v for k, v in query.items() if v}
        results = http_json("https://lrclib.net/api/search?" + urllib.parse.urlencode(query))
        time.sleep(0.6)
        for item in results or []:
            if not item.get("plainLyrics") or item.get("instrumental"):
                continue
            if dm.title_match_ratio(wanted_title, base_title(item.get("trackName") or "")) < 0.85:
                continue
            near = abs((item.get("duration") or 0) - audio_seconds)
            same_artist = bool(wanted_artists & artist_tokens(item.get("artistName") or ""))
            if wanted_artists and not same_artist:
                continue
            if not wanted_artists and near > 30:
                continue
            pool[item.get("id")] = (near, item)
        if pool:
            break
    return min(pool.values(), key=lambda pair: pair[0])[1] if pool else None


def fetch_relaxed(out_dir: Path, song_ids: list[str] | None) -> int:
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))["entries"]
    out_dir.mkdir(parents=True, exist_ok=True)
    have = {path.stem for path in LYRICS_DIR.glob("*.txt")}
    # Bản phối lại dùng được lời của bài gốc đã có trong app (vẫn phải qua bước canh theo giọng hát).
    local = {dm.fold(base_title(e.get("title", ""))): sid for sid, e in manifest.items() if sid in have}
    found = 0
    for song_id, entry in manifest.items():
        if song_id in have or (song_ids and song_id not in song_ids):
            continue
        title, artist = entry.get("title") or song_id, entry.get("artist") or ""
        if re.search(r"\b(beat|instrumental|interlude)\b", title, re.I):
            continue  # không có lời hát
        target = out_dir / f"{song_id}.txt"
        sibling = local.get(dm.fold(base_title(title)))
        if sibling and base_title(title) != title:
            target.write_text((LYRICS_DIR / f"{sibling}.txt").read_text(encoding="utf-8"), encoding="utf-8", newline="\n")
            found += 1
            continue
        match = relaxed_match(title, artist, float(entry.get("durationSeconds") or 0))
        if match and (text := clean_lyrics(match["plainLyrics"])):
            target.write_text(text + "\n", encoding="utf-8", newline="\n")
            found += 1
            print(f"  ứng viên: {song_id} <- {match.get('artistName')} — {match.get('trackName')}", flush=True)
    print(f"Ứng viên lời (chưa đưa vào app): {found} trong {out_dir}")
    return 0


def main() -> int:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--csv", type=Path, default=ROOT.parent / "missing_songs.csv")
    parser.add_argument("--tolerance", type=float, default=6.0, help="độ lệch thời lượng tối đa (giây), mặc định 6")
    parser.add_argument("--apply", action="store_true", help="ghi file lời (mặc định chỉ thống kê)")
    parser.add_argument("--songs", nargs="*", help="chỉ xử lý các songId này")
    parser.add_argument("--relaxed-to", type=Path, help="tìm rộng cho mọi bài chưa có lời, ghi ỨNG VIÊN vào thư mục này (không ghi vào app)")
    args = parser.parse_args()
    if args.relaxed_to:
        return fetch_relaxed(args.relaxed_to, args.songs)

    state = json.loads(STATE.read_text(encoding="utf-8"))["songs"]
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))["entries"]
    rows = {r["zingId"]: r for r in csv.DictReader(args.csv.open(encoding="utf-8-sig", newline=""))}
    sources = json.loads(SOURCES.read_text(encoding="utf-8")) if SOURCES.exists() else {}
    found = missing = existing = 0
    for index, song in enumerate(state, start=1):
        song_id = song["songId"]
        if args.songs and song_id not in args.songs:
            continue
        target = LYRICS_DIR / f"{song_id}.txt"
        if target.exists():
            existing += 1
            continue
        match = best_match(song, rows.get(song["zingId"], {}), float(manifest.get(song_id, {}).get("durationSeconds") or 0), args.tolerance)
        if not match:
            missing += 1
            sources[song_id] = {"status": "not-found"}
            continue
        found += 1
        sources[song_id] = {"status": "found", "lrclibId": match["id"], "trackName": match.get("trackName"), "artistName": match.get("artistName"),
                            "duration": match.get("duration"), "hasSyncedLyrics": bool(match.get("syncedLyrics"))}
        if args.apply:
            text = clean_lyrics(match["plainLyrics"])
            if text:
                target.write_text(text + "\n", encoding="utf-8", newline="\n")
        if index % 25 == 0:
            print(f"  {index}/{len(state)} …", flush=True)
    if args.apply:
        SOURCES.write_text(json.dumps(sources, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
    print(f"Có lời: {found} | không tìm thấy: {missing} | đã có file lời từ trước: {existing} | tổng bài mới: {len(state)}"
          + ("" if args.apply else "  (chưa ghi; thêm --apply)"))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
