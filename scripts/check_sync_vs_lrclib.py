#!/usr/bin/env python3
"""Đối chiếu mốc canh lời của mình với LRC trên web (LRCLIB) chỉ để KIỂM TRA độ lệch.

Không lưu hay phân phối lời từ LRCLIB: kết quả chỉ in ra số liệu sai lệch (giây).
Chỉ so với bản LRCLIB có thời lượng khớp audio (<= --max-duration-delta giây) để tránh so nhầm bản thu khác.

  python scripts/check_sync_vs_lrclib.py --sync-dir public/lyrics-sync --songs hen-uoc-tu-hu-vo ...
"""

from __future__ import annotations

import argparse
import json
import re
import statistics
import subprocess
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from lyric_align import tokenize  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
USER_AGENT = "lichptv-sync-check/1.0 (personal karaoke alignment verification)"
LRC_LINE = re.compile(r"\[(\d+):(\d+(?:\.\d+)?)\](.*)")


def song_catalog() -> dict[str, dict]:
    script = (
        "import { UNIQUE_KARAOKE_SONGS as s } from './karaoke-data.js';"
        "console.log(JSON.stringify(s.map(({songId,title,artist})=>({songId,title,artist:artist||''}))));"
    )
    out = subprocess.run(["node", "--input-type=module", "-e", script], cwd=ROOT, capture_output=True, text=True, encoding="utf-8", check=True)
    return {item["songId"]: item for item in json.loads(out.stdout)}


def lrclib_search(title: str, artist: str) -> list[dict]:
    query = urllib.parse.urlencode({"track_name": title, **({"artist_name": artist} if artist else {})})
    request = urllib.request.Request(f"https://lrclib.net/api/search?{query}", headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=25) as response:
        return json.load(response)


def parse_lrc(text: str) -> list[tuple[float, str]]:
    rows = []
    for line in text.splitlines():
        match = LRC_LINE.match(line.strip())
        if match and match.group(3).strip():
            rows.append((int(match.group(1)) * 60 + float(match.group(2)), match.group(3).strip()))
    return rows


def token_overlap(left: list[str], right: list[str]) -> float:
    if not left or not right:
        return 0.0
    common = len(set(left) & set(right))
    return common / max(len(set(left)), len(set(right)))


def compare(song_id: str, catalog: dict[str, dict], sync_dir: Path, max_delta: float) -> dict | None:
    sync_path = sync_dir / f"{song_id}.json"
    if not sync_path.exists():
        return {"songId": song_id, "result": "chưa có file canh lời"}
    ours = json.loads(sync_path.read_text(encoding="utf-8"))
    duration = ours.get("audioDuration")
    meta = catalog.get(song_id, {})
    try:
        candidates = lrclib_search(meta.get("title", song_id), meta.get("artist", ""))
    except Exception as error:  # noqa: BLE001
        return {"songId": song_id, "result": f"lỗi gọi LRCLIB: {error}"}
    usable = [c for c in candidates if c.get("syncedLyrics") and duration and abs(float(c.get("duration") or 0) - duration) <= max_delta]
    if not usable:
        return {"songId": song_id, "result": "không có bản LRCLIB cùng thời lượng để đối chiếu"}
    best = None
    for candidate in usable:
        reference = parse_lrc(candidate["syncedLyrics"])
        errors = []
        used: set[int] = set()
        for ref_time, ref_text in reference:
            ref_tokens = tokenize(ref_text)
            options = [
                (abs(line["start"] - ref_time), index, line) for index, line in enumerate(ours["lines"])
                if index not in used and token_overlap(tokenize(line["text"]), ref_tokens) >= 0.6 and abs(line["start"] - ref_time) < 20
            ]
            if options:
                _, index, line = min(options, key=lambda item: item[0])
                used.add(index)
                errors.append(line["start"] - ref_time)
        if errors and (best is None or len(errors) > len(best[1])):
            best = (candidate, errors)
    if not best:
        return {"songId": song_id, "result": "không ghép được dòng nào với LRCLIB"}
    candidate, errors = best
    absolute = sorted(abs(e) for e in errors)
    return {
        "songId": song_id,
        "result": "ok",
        "lrclibDuration": candidate.get("duration"),
        "compared": len(errors),
        "medianSigned": round(statistics.median(errors), 2),
        "meanAbs": round(statistics.mean(absolute), 2),
        "p90Abs": round(absolute[int(0.9 * (len(absolute) - 1))], 2),
        "within0.5": round(sum(1 for e in absolute if e <= 0.5) / len(absolute), 2),
        "within1.0": round(sum(1 for e in absolute if e <= 1.0) / len(absolute), 2),
        "errors": [round(e, 2) for e in errors],
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sync-dir", default=str(ROOT / "public" / "lyrics-sync"))
    parser.add_argument("--songs", nargs="+", required=True)
    parser.add_argument("--max-duration-delta", type=float, default=2.5)
    parser.add_argument("--json", help="Ghi chi tiết ra file JSON")
    args = parser.parse_args()
    catalog = song_catalog()
    results = []
    for song_id in args.songs:
        result = compare(song_id, catalog, Path(args.sync_dir), args.max_duration_delta)
        results.append(result)
        if result["result"] == "ok":
            print(f"{song_id:38s} n={result['compared']:3d} trung vị {result['medianSigned']:+.2f}s  |sai| tb {result['meanAbs']:.2f}s  "
                  f"p90 {result['p90Abs']:.2f}s  ≤0.5s {result['within0.5']:.0%}  ≤1s {result['within1.0']:.0%}", flush=True)
        else:
            print(f"{song_id:38s} {result['result']}", flush=True)
        time.sleep(0.4)  # nhẹ nhàng với dịch vụ miễn phí
    ok = [r for r in results if r["result"] == "ok"]
    if ok:
        all_errors = [e for r in ok for e in r["errors"]]
        print(f"\nTổng {len(ok)} bài, {len(all_errors)} dòng: trung vị {statistics.median(all_errors):+.2f}s, "
              f"|sai| tb {statistics.mean(abs(e) for e in all_errors):.2f}s, "
              f"≤0.5s {sum(abs(e) <= 0.5 for e in all_errors) / len(all_errors):.0%}, ≤1s {sum(abs(e) <= 1 for e in all_errors) / len(all_errors):.0%}")
    if args.json:
        Path(args.json).write_text(json.dumps(results, ensure_ascii=False, indent=1), encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
