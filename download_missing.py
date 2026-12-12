#!/usr/bin/env python3
"""Tải audio (mp3) cho các bài có status "THIẾU" bằng yt-dlp.

Với mỗi dòng THIẾU chưa có file mp3 hợp lệ trong thư mục đích:
  1. Tải trực tiếp theo sourceUrl (tùy chọn --cookies: file cookie Netscape do chính bạn xuất).
  2. Nếu thất bại (VIP/quyền truy cập, lỗi extractor, ...), tìm trên YouTube bằng nhiều biến thể truy vấn
     (đủ tên bài + nghệ sĩ, bỏ phần trong ngoặc như "(Remix)", "(Lofi Version)", "(Beat)", "(feat. ...)", rút gọn nghệ sĩ).
     Mỗi truy vấn lấy nhiều kết quả; chỉ nhận video có thời lượng nằm trong --duration-tolerance so với durationSeconds
     của CSV và có tiêu đề khớp tên bài, bỏ qua karaoke/beat/instrumental/reaction... (trừ khi chính bài đó là bản đó).
     Cookie không được gửi ở bước này.
  3. Lỗi tạm thời (HTTP 403/429/5xx, timeout, mất kết nối) tự thử lại với thời gian chờ tăng dần; video không khả dụng
     thì chuyển sang kết quả kế tiếp thay vì thử lại.
Bài vẫn thất bại được ghi vào missing_failed.csv kèm cột `reason` nêu rõ lý do.

Không bao giờ ghi đè file mp3 hợp lệ (đọc được bằng ffprobe, đủ dài, thời lượng hợp lý); file hỏng/cụt thì tải lại.
Chạy lại được: có thể ngắt (Ctrl+C) rồi chạy tiếp; chỉ chạy lại các bài thất bại lần trước bằng --retry-failed.
"""
from __future__ import annotations

import argparse
import csv
import importlib.util
import json
import os
import re
import shutil
import subprocess
import sys
import time
import unicodedata
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parent
CSV_FILE = ROOT / "missing_songs.csv"
OUT_DIR = ROOT / "downloads_missing"
FAILED_FILE = ROOT / "missing_failed.csv"
LOG_FILE = ROOT / "download_missing.log"

MISSING_STATUS = "THIẾU"
REQUIRED_COLUMNS = ("status", "zingId", "title", "artists", "sourceUrl")
YTDLP_TIMEOUT = 300  # giây cho mỗi lần gọi yt-dlp
SEARCH_TIMEOUT = 90  # giây cho mỗi lần tìm kiếm
MAX_NAME_LEN = 150  # giữ đường dẫn dưới giới hạn 260 ký tự của Windows
MAX_REASON_LEN = 600
MIN_DURATION_SLACK = 15  # giây; sai lệch thời lượng tối thiểu luôn được chấp nhận ở bước fallback
MIN_VALID_BYTES = 20_000
MIN_VALID_SECONDS = 30

# Lỗi vĩnh viễn: thử lại cùng một video vô ích (kiểm tra trước nhóm lỗi tạm thời).
PERMANENT_ERROR_MARKERS = (
    "not available", "video unavailable", "private video", "has been removed", "copyright", "sign in to confirm",
    "members-only", "members only", "age-restricted", "only for vip", "geo-restrict", "geo restrict", "in your country",
    "blocked it", "does not pass filter",
    "no video formats", "requested format is not available",
)
# Lỗi tạm thời: đáng thử lại sau một lúc.
TRANSIENT_ERROR_MARKERS = (
    "http error 403", "http error 429", "http error 5", "timed out", "timeout", "connection", "temporarily",
    "unable to download", "ssl", "reset by peer", "incomplete read", "try again", "remote end closed",
)

# Từ khóa cho thấy video KHÔNG phải bản thu gốc của bài (karaoke, nhảy cover, bản tăng tốc, remix/lofi khi bài gốc không phải...):
# loại hẳn, trừ khi chính bài trong CSV (tên hoặc nghệ sĩ) mang từ đó, ví dụ "Hoa Lưu Ly (Lofi Version)" vẫn nhận bản lofi.
HARD_REJECT_WORDS = (
    "karaoke", "instrumental", "beat", "reaction", "playlist", "tong hop", "nonstop", "1 hour", "1 gio",
    "10 hours", "nightcore", "slowed", "sped up", "speed up", "speedup", "8d audio", "tutorial", "hoc hat",
    "dance cover", "dance practice", "choreography", "cover", "remix", "lofi", "acoustic", "mashup",
)
# Từ khóa nên tránh nếu còn lựa chọn khác (trừ khi bài trong CSV mang từ đó): trừ điểm thay vì loại.
SOFT_PENALTY_WORDS = ("live", "reverb", "version", "ver")
PREFERRED_WORDS = ("official", "audio", "lyric", "lyrics", "visualizer", "mv")


def clean_filename(name: str) -> str:
    name = re.sub(r'[\\/:*?"<>|\x00-\x1f]+', "_", name)
    name = re.sub(r"\s+", " ", name).strip()
    return name[:MAX_NAME_LEN].rstrip(" .")


def is_valid_url(url: str) -> bool:
    parsed = urlparse(url)
    return parsed.scheme in ("http", "https") and bool(parsed.netloc)


def find_ytdlp() -> list[str]:
    binary = shutil.which("yt-dlp")
    if binary:
        return [binary]
    if importlib.util.find_spec("yt_dlp"):
        return [sys.executable, "-m", "yt_dlp"]
    raise RuntimeError("Không tìm thấy yt-dlp. Cài bằng: py -3.11 -m pip install -U yt-dlp")


def last_error(output: str) -> str:
    lines = [line.strip() for line in (output or "").splitlines() if line.strip()]
    errors = [line for line in lines if line.startswith("ERROR")]
    text = errors[-1] if errors else (lines[-1] if lines else "unknown error")
    return text[:MAX_REASON_LEN]


def short_error(error: str) -> str:
    """Rút gọn thông báo lỗi yt-dlp cho cột reason (bỏ phần 'please report this issue...')."""
    text = re.sub(r";?\s*please report this issue.*$", "", error or "", flags=re.IGNORECASE | re.DOTALL).strip()
    return re.sub(r"^ERROR:\s*", "", text)[:200]


def is_permanent_error(error: str) -> bool:
    low = (error or "").lower()
    return any(marker in low for marker in PERMANENT_ERROR_MARKERS)


def is_transient_error(error: str) -> bool:
    low = (error or "").lower()
    if is_permanent_error(low):
        return False
    return any(marker in low for marker in TRANSIENT_ERROR_MARKERS)


# ---------------------------------------------------------------------------------------------
# Chuẩn hóa văn bản, truy vấn tìm kiếm, chấm điểm kết quả (thuần, không gọi mạng)
# ---------------------------------------------------------------------------------------------

def fold(text: str) -> str:
    """Bỏ dấu, đ->d, chữ thường, ký tự lạ thành khoảng trắng — để so khớp tiêu đề không phân biệt dấu."""
    text = unicodedata.normalize("NFKD", text or "").replace("đ", "d").replace("Đ", "D")
    text = "".join(ch for ch in text if unicodedata.category(ch) != "Mn")
    folded = re.sub(r"[^0-9a-z]+", " ", text.lower()).strip()
    return re.sub(r"\blo fi\b", "lofi", folded)  # "Lo-Fi" và "Lofi" là một


def contains_word(haystack_folded: str, word: str) -> bool:
    return f" {word} " in f" {haystack_folded} "


def strip_brackets(title: str) -> str:
    """Bỏ nội dung trong ngoặc ( ) [ ] { } và đuôi 'feat./ft. ...' không ngoặc, ví dụ 'Hoa Lưu Ly (Lofi Version)' -> 'Hoa Lưu Ly'."""
    text = re.sub(r"[\(\[\{][^\)\]\}]*[\)\]\}]", " ", title or "")
    text = re.sub(r"\s+(?:feat|ft)\.?\s+.*$", " ", text, flags=re.IGNORECASE)
    text = re.sub(r"\s+[-–—]\s*$", "", text)
    return re.sub(r"\s+", " ", text).strip()


def split_artists(artists: str) -> list[str]:
    parts = re.split(r"\s*(?:,|&|;|/|\b(?:feat|ft)\b\.?|\bx\b)\s*", (artists or "").replace('"', ""), flags=re.IGNORECASE)
    return [part.strip() for part in parts if part.strip()]


def query_variants(title: str, artists: str) -> list[str]:
    """Các truy vấn tìm kiếm, từ sát bản gốc nhất tới đã lược bớt; không trùng lặp."""
    title = (title or "").strip()
    artists = (artists or "").strip()
    core = strip_brackets(title) or title
    people = split_artists(artists)
    first = people[0] if people else ""
    # Với show chung ("ANH TRAI SAY HI"...), nghệ sĩ đầu có thể chỉ là tên chương trình: lấy thêm người thứ hai.
    first_two = " ".join(people[:2])
    candidates = [
        f"{title} {artists}",
        f"{core} {first_two}",
        f"{core} {first}",
        f"{core} official audio",
        core,
    ]
    seen: set[str] = set()
    result = []
    for query in candidates:
        query = re.sub(r"\s+", " ", query).strip()
        key = fold(query)
        if query and key not in seen:
            seen.add(key)
            result.append(query)
    return result


def expected_seconds(row: dict) -> float:
    try:
        return max(0.0, float(row.get("durationSeconds") or 0))
    except ValueError:
        return 0.0


def duration_window(seconds: float, tolerance: float) -> tuple[float, float] | None:
    if tolerance <= 0 or seconds <= 0:
        return None
    slack = max(MIN_DURATION_SLACK, seconds * tolerance)
    return max(0.0, seconds - slack), seconds + slack


def title_match_ratio(wanted_title: str, video_title: str, channel: str = "") -> float:
    """Tỉ lệ từ của tên bài (đã bỏ ngoặc) xuất hiện trong tiêu đề video + kênh, không phân biệt dấu."""
    wanted = fold(strip_brackets(wanted_title) or wanted_title).split()
    if not wanted:
        return 1.0
    pool = set(fold(f"{video_title} {channel}").split())
    return sum(1 for token in wanted if token in pool) / len(wanted)


def evaluate_candidate(row: dict, candidate: dict, tolerance: float, min_title_match: float) -> tuple[float | None, str]:
    """Trả về (điểm, '') nếu video chấp nhận được, hoặc (None, lý do loại)."""
    title = (row.get("title") or "")
    wanted_context = fold(f"{title} {row.get('artists') or ''}")
    video_title = candidate.get("title") or ""
    folded_video = fold(f"{video_title} {candidate.get('channel') or ''}")
    seconds = expected_seconds(row)
    window = duration_window(seconds, tolerance)
    duration = candidate.get("duration")

    if window:
        if not isinstance(duration, (int, float)) or duration <= 0:
            return None, "không rõ thời lượng"
        if not (window[0] <= duration <= window[1]):
            return None, f"lệch thời lượng ({duration:.0f}s so với {seconds:.0f}s)"
    for word in HARD_REJECT_WORDS:
        if contains_word(folded_video, word) and not contains_word(wanted_context, word):
            return None, f"là bản '{word}'"
    ratio = title_match_ratio(title, video_title, candidate.get("channel") or "")
    if ratio < min_title_match:
        return None, f"tiêu đề không khớp ({ratio:.0%})"

    score = 3.0 * ratio
    if isinstance(duration, (int, float)) and seconds > 0:
        score += 1.0 - min(1.0, abs(duration - seconds) / seconds)
    for word in SOFT_PENALTY_WORDS:
        if contains_word(folded_video, word) and not contains_word(wanted_context, word):
            score -= 0.8
    for word in PREFERRED_WORDS:
        if contains_word(folded_video, word):
            score += 0.15
    return score, ""


# ---------------------------------------------------------------------------------------------
# Kiểm tra file mp3
# ---------------------------------------------------------------------------------------------

def probe_duration(path: Path) -> float | None:
    ffprobe = shutil.which("ffprobe")
    if not ffprobe:
        return None
    try:
        res = subprocess.run([ffprobe, "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", str(path)],
                             capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=60, check=False)
    except (subprocess.TimeoutExpired, OSError):
        return None
    try:
        return float(res.stdout.strip())
    except ValueError:
        return None


def mp3_problem(path: Path, expected: float = 0.0) -> str | None:
    """None nếu file mp3 hợp lệ; ngược lại là lý do (file không tồn tại, rỗng, hỏng, quá ngắn, thời lượng bất thường)."""
    try:
        size = path.stat().st_size
    except OSError:
        return "không tồn tại"
    if size < MIN_VALID_BYTES:
        return f"dung lượng quá nhỏ ({size} byte)"
    if not shutil.which("ffprobe"):
        return None  # không có ffprobe: chỉ kiểm tra dung lượng
    duration = probe_duration(path)
    if duration is None:
        return "ffprobe không đọc được (file hỏng/cụt)"
    floor = min(MIN_VALID_SECONDS, expected * 0.5) if expected > 0 else MIN_VALID_SECONDS
    if duration < floor:
        return f"quá ngắn ({duration:.0f}s)"
    if expected > 0 and duration > max(expected * 2.5, expected + 120):
        return f"dài bất thường ({duration:.0f}s so với {expected:.0f}s)"
    return None


def find_existing_mp3(out_dir: Path, song_id: str, base_name: str) -> list[Path]:
    paths = {out_dir / f"{base_name}.mp3"}
    if song_id:
        paths.update(out_dir.glob(f"{glob_escape(song_id)} - *.mp3"))
    return sorted(path for path in paths if path.exists())


def glob_escape(text: str) -> str:
    return re.sub(r"([\[\]*?])", r"[\1]", text)


# ---------------------------------------------------------------------------------------------
# yt-dlp
# ---------------------------------------------------------------------------------------------

def fetch_audio(ytdlp: list[str], target: str, base_name: str, out_dir: Path, cookies: Path | None = None,
                match_filter: str | None = None) -> str | None:
    """Chạy yt-dlp cho `target` (URL hoặc ytsearch1:...). Trả về None nếu có file mp3 đích, ngược lại là nguyên nhân lỗi."""
    final = out_dir / f"{base_name}.mp3"
    # '%' trong tên bài (vd "100% Love") sẽ bị yt-dlp hiểu là định dạng output nếu không nhân đôi.
    template = str(out_dir / f"{base_name.replace('%', '%%')}.%(ext)s")
    cmd = [*ytdlp, "-x", "--audio-format", "mp3", "--audio-quality", "0", "--no-playlist", "-o", template]
    if cookies:
        cmd += ["--cookies", str(cookies)]
    if match_filter:
        cmd += ["--match-filter", match_filter]
    cmd.append(target)
    env = {**os.environ, "PYTHONIOENCODING": "utf-8", "PYTHONUTF8": "1"}
    try:
        res = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace",
                             timeout=YTDLP_TIMEOUT, env=env, check=False)
    except subprocess.TimeoutExpired:
        return f"timeout sau {YTDLP_TIMEOUT}s"
    if res.returncode != 0:
        return last_error(res.stderr or res.stdout)
    if not final.exists() or final.stat().st_size == 0:
        # Video bị --match-filter loại thì yt-dlp vẫn thoát mã 0 mà không tải gì.
        if match_filter and "does not pass filter" in f"{res.stdout}\n{res.stderr}":
            return f"kết quả tìm kiếm đầu tiên lệch thời lượng so với CSV ({match_filter})"
        return "yt-dlp báo thành công nhưng không có file mp3 đầu ra"
    return None


def with_retries(action, retries: int, backoff: float, log, label: str):
    """Gọi action() -> None (thành công) hoặc chuỗi lỗi; thử lại lỗi tạm thời với thời gian chờ tăng dần (tối đa 30s)."""
    error = action()
    attempt = 0
    while error is not None and attempt < retries and is_transient_error(error):
        wait = min(30.0, backoff * (2 ** attempt))
        attempt += 1
        log(f"[RETRY {attempt}/{retries}] {label}: {short_error(error)} — chờ {wait:.0f}s")
        time.sleep(wait)
        error = action()
    return error


def search_youtube(ytdlp: list[str], query: str, count: int) -> tuple[list[dict], str | None]:
    """Tìm `count` kết quả (không tải). Trả về (danh sách {id,title,duration,channel,url}, lỗi)."""
    cmd = [*ytdlp, "--flat-playlist", "--dump-json", "--no-warnings", "--skip-download", f"ytsearch{count}:{query}"]
    env = {**os.environ, "PYTHONIOENCODING": "utf-8", "PYTHONUTF8": "1"}
    try:
        res = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace",
                             timeout=SEARCH_TIMEOUT, env=env, check=False)
    except subprocess.TimeoutExpired:
        return [], f"timeout tìm kiếm sau {SEARCH_TIMEOUT}s"
    results = []
    for line in (res.stdout or "").splitlines():
        line = line.strip()
        if not line.startswith("{"):
            continue
        try:
            item = json.loads(line)
        except ValueError:
            continue
        video_id = item.get("id")
        if not video_id:
            continue
        results.append({
            "id": video_id,
            "title": item.get("title") or "",
            "duration": item.get("duration"),
            "channel": item.get("channel") or item.get("uploader") or "",
            "url": item.get("webpage_url") or item.get("url") or f"https://www.youtube.com/watch?v={video_id}",
        })
    if res.returncode != 0 and not results:
        return [], last_error(res.stderr or res.stdout)
    return results, None


def write_failed(path: Path, fieldnames: list[str], rows: list[dict]) -> None:
    with path.open("w", encoding="utf-8-sig", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=fieldnames, extrasaction="ignore")
        writer.writeheader()
        writer.writerows(rows)


def read_rows(path: Path) -> tuple[list[str], list[tuple[int, dict]]]:
    with path.open("r", encoding="utf-8-sig", newline="") as fh:
        reader = csv.DictReader(fh)
        missing_cols = [c for c in REQUIRED_COLUMNS if c not in (reader.fieldnames or [])]
        if missing_cols:
            raise ValueError(f"{path.name} thiếu cột: {', '.join(missing_cols)}")
        fieldnames = [c for c in reader.fieldnames if c != "reason"] + ["reason"]
        rows = [(idx, row) for idx, row in enumerate(reader, start=2)]
    return fieldnames, rows


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--input", type=Path, default=CSV_FILE,
                        help="CSV nguồn, cần cột status/zingId/title/artists/sourceUrl (mặc định missing_songs.csv; "
                             "reports/audio-status-new.csv cũng dùng được)")
    parser.add_argument("--out-dir", type=Path, default=OUT_DIR, help="Thư mục lưu mp3 (mặc định downloads_missing)")
    parser.add_argument("--failed", type=Path, default=FAILED_FILE, help="CSV ghi các bài thất bại (mặc định missing_failed.csv)")
    parser.add_argument("--log", type=Path, default=LOG_FILE, help="File log, ghi nối tiếp (mặc định download_missing.log)")
    parser.add_argument("--cookies", type=Path, help="File cookie Netscape (cookies.txt) của tài khoản của bạn, chỉ dùng cho bước tải theo sourceUrl")
    parser.add_argument("--duration-tolerance", type=float, default=0.2,
                        help="Bước fallback chỉ nhận kết quả tìm kiếm có thời lượng lệch durationSeconds trong CSV "
                             "tối đa max(15s, tỉ lệ này); mặc định 0.2, đặt 0 để tắt")
    parser.add_argument("--limit", type=int, default=0, help="Chỉ xử lý tối đa N bài cần tải, không tính bài đã có file (0 = tất cả)")
    parser.add_argument("--delay", type=float, default=1.0, help="Giây nghỉ giữa hai bài (mặc định 1)")
    parser.add_argument("--retry-failed", action="store_true",
                        help="Chỉ chạy lại các bài đang nằm trong file --failed (mặc định missing_failed.csv), "
                             "thay vì quét toàn bộ CSV nguồn; file --failed được ghi lại chỉ còn các bài vẫn lỗi")
    parser.add_argument("--retries", type=int, default=2, help="Số lần thử lại thêm cho lỗi tạm thời (403/429/5xx/timeout), mặc định 2")
    parser.add_argument("--backoff", type=float, default=3.0, help="Giây chờ trước lần thử lại đầu tiên, nhân đôi mỗi lần (mặc định 3, tối đa 30)")
    parser.add_argument("--search-results", type=int, default=6, help="Số kết quả YouTube xét cho mỗi truy vấn (mặc định 6)")
    parser.add_argument("--max-downloads", type=int, default=3, help="Số video tối đa thử tải cho mỗi bài ở bước fallback (mặc định 3)")
    parser.add_argument("--min-title-match", type=float, default=0.6,
                        help="Tỉ lệ từ trong tên bài phải xuất hiện trong tiêu đề video (không phân biệt dấu); mặc định 0.6, đặt 0 để tắt")
    parser.add_argument("--dry-run", action="store_true", help="Chỉ liệt kê bài sẽ được xử lý, không tải")
    return parser.parse_args(argv)


def describe_rejections(rejections: dict[str, int]) -> str:
    return ", ".join(f"{reason}: {count}" for reason, count in sorted(rejections.items(), key=lambda kv: -kv[1])[:4])


def fallback_search(row: dict, base_name: str, args, ytdlp: list[str], log) -> tuple[str | None, str | None]:
    """Tìm và tải bản thay thế. Trả về (đường dẫn thông tin video đã tải | None, lý do thất bại | None)."""
    song_id = (row.get("zingId") or "").strip()
    seconds = expected_seconds(row)
    window = duration_window(seconds, args.duration_tolerance)
    seen_ids: set[str] = set()
    tried_downloads = 0
    rejections: dict[str, int] = {}
    nearest: tuple[float, str] | None = None
    last_failure = ""
    queries = query_variants(row.get("title") or "", row.get("artists") or "")

    for query in queries:
        log(f"[SEARCH] {song_id}: {query}")
        holder: dict = {}

        def do_search():
            results, error = search_youtube(ytdlp, query, args.search_results)
            holder["results"] = results
            return error

        error = with_retries(do_search, args.retries, args.backoff, log, f"{song_id} tìm kiếm")
        if error:
            last_failure = f"tìm kiếm lỗi: {short_error(error)}"
            log(f"[SEARCH FAIL] {song_id}: {last_failure}")
            continue

        scored = []
        for candidate in holder.get("results", []):
            if candidate["id"] in seen_ids:
                continue
            seen_ids.add(candidate["id"])
            score, reason = evaluate_candidate(row, candidate, args.duration_tolerance, args.min_title_match)
            if score is None:
                key = re.sub(r"\(.*?\)", "", reason).strip() or reason
                rejections[key] = rejections.get(key, 0) + 1
                duration = candidate.get("duration")
                if window and isinstance(duration, (int, float)) and duration > 0 and seconds > 0:
                    gap = abs(duration - seconds)
                    if nearest is None or gap < nearest[0]:
                        nearest = (gap, f"{duration:.0f}s")
                continue
            scored.append((score, candidate))
        scored.sort(key=lambda item: item[0], reverse=True)

        for score, candidate in scored:
            if tried_downloads >= args.max_downloads:
                break
            tried_downloads += 1
            log(f"[CANDIDATE] {song_id}: {candidate['id']} {candidate.get('duration')}s «{candidate['title'][:70]}» ({candidate['channel'][:25]}) điểm {score:.2f}")
            download_error = with_retries(
                lambda: fetch_audio(ytdlp, candidate["url"], base_name, args.out_dir),
                args.retries, args.backoff, log, f"{song_id} {candidate['id']}")
            if download_error is None:
                problem = mp3_problem(args.out_dir / f"{base_name}.mp3", seconds)
                if problem is None:
                    return f"{candidate['id']} «{candidate['title'][:60]}»", None
                (args.out_dir / f"{base_name}.mp3").unlink(missing_ok=True)
                last_failure = f"video {candidate['id']} tải về nhưng không hợp lệ: {problem}"
                log(f"[BAD FILE] {song_id}: {last_failure}")
            else:
                last_failure = f"video {candidate['id']}: {short_error(download_error)}"
                log(f"[DOWNLOAD FAIL] {song_id}: {last_failure}")
        if tried_downloads >= args.max_downloads:
            break

    parts = []
    if rejections:
        parts.append(f"loại {sum(rejections.values())} kết quả ({describe_rejections(rejections)})")
    if nearest:
        parts.append(f"thời lượng gần nhất {nearest[1]} so với {seconds:.0f}s")
    if last_failure:
        parts.append(f"lỗi cuối: {last_failure}")
    if not parts:
        parts.append("tìm kiếm không có kết quả")
    return None, f"{len(queries)} truy vấn, {tried_downloads} video đã thử; " + "; ".join(parts)


def main(argv: list[str] | None = None) -> int:
    # Windows PowerShell có thể dùng code page cũ, không in được tiếng Việt.
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")
    args = parse_args(argv)

    source = args.failed if args.retry_failed else args.input
    if not source.is_file():
        if args.retry_failed:
            print(f"ERROR: không thấy file bài thất bại: {source} (chưa có gì để chạy lại).", file=sys.stderr)
        else:
            print(f"ERROR: không thấy file CSV: {source}\n"
                  "Truyền --input <file.csv> (vd: --input reports\\audio-status-new.csv; script tự lọc status = THIẾU).", file=sys.stderr)
        return 2
    if args.cookies and not args.cookies.is_file():
        print(f"ERROR: không thấy file cookie: {args.cookies}", file=sys.stderr)
        return 2
    if not shutil.which("ffmpeg"):
        print("ERROR: thiếu ffmpeg trong PATH (cần để chuyển sang mp3).", file=sys.stderr)
        return 2
    try:
        ytdlp = find_ytdlp()
    except RuntimeError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2

    try:
        fieldnames, all_rows = read_rows(source)
    except ValueError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    if args.retry_failed:
        rows = all_rows  # file thất bại chỉ chứa bài cần chạy lại (status vẫn là THIẾU)
        previous_reasons = {(row.get("zingId") or "").strip(): row.get("reason") or "" for _, row in rows}
    else:
        rows = [(idx, row) for idx, row in all_rows if (row.get("status") or "").strip() == MISSING_STATUS]
        previous_reasons = {}

    args.out_dir.mkdir(parents=True, exist_ok=True)
    log_fh = args.log.open("a", encoding="utf-8")

    def log(message: str = "") -> None:
        print(message, flush=True)
        log_fh.write(f"{time.strftime('%Y-%m-%d %H:%M:%S')} {message}\n")
        log_fh.flush()

    # Lọc trước: bài nào đã có mp3 hợp lệ thì không đụng tới; file hỏng/cụt bị xóa để tải lại.
    todo: list[tuple[int, dict, str]] = []
    already = 0
    for idx, row in rows:
        song_id = (row.get("zingId") or "").strip()
        title = (row.get("title") or "").strip()
        artists = (row.get("artists") or "").strip()
        base_name = clean_filename(f"{song_id} - {title} - {artists}")
        valid = None
        for path in find_existing_mp3(args.out_dir, song_id, base_name):
            problem = mp3_problem(path, expected_seconds(row))
            if problem is None:
                valid = path
                break
            if not args.dry_run:
                log(f"[BAD EXISTING] {song_id}: {path.name} không hợp lệ ({problem}) — xóa để tải lại")
                path.unlink(missing_ok=True)
        if valid is not None:
            already += 1
            log(f"[EXISTS] dòng {idx} ({song_id}) {title}: đã có {valid.name}")
        else:
            todo.append((idx, row, base_name))

    log(f"=== Bắt đầu{' (chạy lại bài thất bại)' if args.retry_failed else ''}: {len(rows)} dòng THIẾU trong {source} -> {args.out_dir}; "
        f"đã có mp3 hợp lệ {already}, cần tải {len(todo)} (cookies: {'có' if args.cookies else 'không'}) ===")
    if args.dry_run:
        for idx, row, _ in todo:
            log(f"[DRY] dòng {idx} ({row.get('zingId')}) {row.get('title')} - {row.get('artists')} ({row.get('durationSeconds')}s)")
        log_fh.close()
        return 0

    if args.retry_failed and args.failed.exists() and args.failed.stat().st_size > 0:
        shutil.copyfile(args.failed, args.failed.with_name(args.failed.name + ".bak"))

    failed_rows: list[dict] = []
    counts = {"direct": 0, "fallback": 0, "skipped": already}
    attempted = 0

    try:
        for idx, row, base_name in todo:
            song_id = (row.get("zingId") or "").strip()
            title = (row.get("title") or "").strip()
            artists = (row.get("artists") or "").strip()
            url = (row.get("sourceUrl") or "").strip()
            label = f"dòng {idx} ({song_id}) {title} - {artists}"
            final = args.out_dir / f"{base_name}.mp3"

            if not is_valid_url(url):
                log(f"[SKIP] {label}: thiếu/sai sourceUrl")
                failed_rows.append({**row, "reason": "missing_sourceUrl"})
                continue

            if args.limit and attempted >= args.limit:
                break
            attempted += 1
            if attempted > 1 and args.delay > 0:
                time.sleep(args.delay)

            log(f"[RUN] {label}")
            if args.retry_failed and "only for VIP" in previous_reasons.get(song_id, "") and not args.cookies:
                direct_error = "bỏ qua bước trực tiếp: lần trước Zing báo chỉ dành cho tài khoản VIP"
            else:
                direct_error = with_retries(lambda: fetch_audio(ytdlp, url, base_name, args.out_dir, args.cookies),
                                            args.retries, args.backoff, log, f"{song_id} trực tiếp")
            if direct_error is None and mp3_problem(final, expected_seconds(row)) is None:
                counts["direct"] += 1
                log(f"[OK] {song_id}: tải trực tiếp -> {final.name}")
                continue
            if direct_error is None:
                direct_error = f"file tải trực tiếp không hợp lệ ({mp3_problem(final, expected_seconds(row))})"
                final.unlink(missing_ok=True)
            log(f"[DIRECT FAIL] {song_id}: {short_error(direct_error)}")

            if not title:
                failed_rows.append({**row, "reason": f"direct: {short_error(direct_error)}; fallback: thiếu title"})
                log(f"[FAIL] {song_id}: không thể fallback vì thiếu title")
                continue
            picked, fallback_error = fallback_search(row, base_name, args, ytdlp, log)
            if picked is not None:
                counts["fallback"] += 1
                log(f"[OK] {song_id}: fallback tìm kiếm ({picked}) -> {final.name}")
            else:
                log(f"[FAIL] {song_id}: {fallback_error}")
                failed_rows.append({**row, "reason": f"direct: {short_error(direct_error)}; fallback: {fallback_error}"[:MAX_REASON_LEN * 2]})
    except KeyboardInterrupt:
        log("Đã dừng theo yêu cầu; có thể chạy lại để tiếp tục (file đã tải sẽ được bỏ qua).")
    finally:
        if args.retry_failed:
            # Bài chưa kịp xử lý (do --limit hoặc Ctrl+C) phải còn trong danh sách thất bại, không được biến mất.
            handled = {(r.get("zingId") or "").strip() for r in failed_rows}
            for _, row, base_name in todo:
                song_id = (row.get("zingId") or "").strip()
                if song_id not in handled and mp3_problem(args.out_dir / f"{base_name}.mp3", expected_seconds(row)) is not None:
                    failed_rows.append({**row, "reason": previous_reasons.get(song_id) or "chưa xử lý"})
                    handled.add(song_id)
        write_failed(args.failed, fieldnames, failed_rows)
        log(f"=== Xong: tải trực tiếp {counts['direct']}, fallback {counts['fallback']}, "
            f"đã có sẵn {counts['skipped']}, thất bại {len(failed_rows)} -> {args.failed} ===")
        log_fh.close()
    return 1 if failed_rows else 0


if __name__ == "__main__":
    raise SystemExit(main())
