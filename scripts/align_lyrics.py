#!/usr/bin/env python3
"""Canh thời gian lời karaoke theo đúng file audio mà app đang phát.

Quy trình cho mỗi bài:
  1. Nhận dạng giọng hát bằng faster-whisper (có mốc thời gian từng từ), lưu cache để chạy lại không tốn thời gian.
  2. Ghép tuần tự các từ nhận dạng được vào lời tĩnh ``public/lyrics/<songId>.txt`` (xem lyric_align.py).
  3. Ghi ``public/lyrics-sync/<songId>.json`` cho bài đủ độ phủ và ``public/lyrics-sync/index.json`` cho cả thư viện.

Ví dụ:
  node --env-file=.env scripts/fetch-alignment-audio.mjs <thư-mục-audio>
  python scripts/align_lyrics.py --audio-dir <thư-mục-audio>
  python scripts/align_lyrics.py --audio-dir <thư-mục-audio> --songs hen-uoc-tu-hu-vo --force
  python scripts/align_lyrics.py --audio-dir <thư-mục-audio> --realign-only   # chỉ ghép lại từ cache ASR
"""

from __future__ import annotations

import argparse
import glob
import json
import os
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from lyric_align import AsrWord, align_lines, guess_language, split_lyric_lines  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
SCHEMA_VERSION = 1


def load_asr_cache(path: Path) -> dict | None:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def transcribe(model, audio_path: Path, language: str, beam_size: int) -> dict:
    segments, info = model.transcribe(
        str(audio_path),
        language=language,
        word_timestamps=True,
        vad_filter=False,
        condition_on_previous_text=False,
        beam_size=beam_size,
    )
    words = []
    for segment in segments:
        for word in segment.words or []:
            text = word.word.strip()
            if text:
                words.append([round(float(word.start), 3), round(float(word.end), 3), text])
    return {"language": language, "duration": round(float(info.duration), 3), "words": words}


def enable_cuda_libs(directory: str) -> None:
    """Thêm thư mục chứa cublas/cudnn (cài bằng `pip install --target <dir> nvidia-cublas-cu12 nvidia-cudnn-cu12`) vào đường dẫn nạp DLL."""
    for folder in glob.glob(os.path.join(directory, "nvidia", "*", "bin")):
        os.add_dll_directory(folder)
        os.environ["PATH"] = folder + os.pathsep + os.environ.get("PATH", "")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--audio-dir", required=True, help="Thư mục chứa <songId>.mp3 (tạo bằng fetch-alignment-audio.mjs)")
    parser.add_argument("--lyrics-dir", default=str(ROOT / "public" / "lyrics"))
    parser.add_argument("--out-dir", default=str(ROOT / "public" / "lyrics-sync"))
    parser.add_argument("--asr-cache", default=str(ROOT / ".align-cache"))
    parser.add_argument("--songs", nargs="*", help="Chỉ xử lý các songId này")
    parser.add_argument("--model", default="small", help="Mô hình faster-whisper (small, medium, large-v3...)")
    parser.add_argument("--device", default="cpu", choices=["cpu", "cuda"])
    parser.add_argument("--compute-type", default=None, help="Mặc định: int8 cho CPU, float16 cho GPU")
    parser.add_argument("--cuda-lib-dir", default=os.environ.get("ALIGN_CUDA_LIB_DIR"), help="Thư mục chứa gói nvidia-cublas/cudnn khi dùng GPU")
    parser.add_argument("--threads", type=int, default=8)
    parser.add_argument("--beam-size", type=int, default=1)
    parser.add_argument("--reverse", action="store_true", help="xử lý từ cuối danh sách, để chạy song song với một tiến trình khác chạy xuôi")
    parser.add_argument("--force", action="store_true", help="Nhận dạng lại dù đã có cache ASR")
    parser.add_argument("--realign-only", action="store_true", help="Chỉ ghép lại từ cache, không chạy whisper")
    args = parser.parse_args()
    if args.cuda_lib_dir:
        enable_cuda_libs(args.cuda_lib_dir)
    compute_type = args.compute_type or ("float16" if args.device == "cuda" else "int8")

    audio_dir = Path(args.audio_dir)
    lyrics_dir = Path(args.lyrics_dir)
    out_dir = Path(args.out_dir)
    cache_dir = Path(args.asr_cache)
    out_dir.mkdir(parents=True, exist_ok=True)
    cache_dir.mkdir(parents=True, exist_ok=True)

    audio_files = {path.stem: path for path in audio_dir.glob("*.mp3")}
    candidates = sorted(song_id for song_id in audio_files if (lyrics_dir / f"{song_id}.txt").exists())
    if args.songs:
        candidates = [song_id for song_id in candidates if song_id in set(args.songs)]
    if args.reverse:
        candidates.reverse()
    print(f"{len(candidates)} bài có cả audio lẫn lời.", flush=True)

    model = None
    index_path = out_dir / "index.json"
    try:
        index = json.loads(index_path.read_text(encoding="utf-8")).get("songs", {})
    except (OSError, ValueError):
        index = {}

    started = time.time()
    for position, song_id in enumerate(candidates, start=1):
        text = (lyrics_dir / f"{song_id}.txt").read_text(encoding="utf-8")
        lines = split_lyric_lines(text)
        cache_path = cache_dir / f"{song_id}.json"
        asr = None if args.force else load_asr_cache(cache_path)
        if asr is None:
            if args.realign_only:
                print(f"[{position}/{len(candidates)}] {song_id}: chưa có cache ASR, bỏ qua", flush=True)
                continue
            if model is None:
                from faster_whisper import WhisperModel

                model = WhisperModel(args.model, device=args.device, compute_type=compute_type, cpu_threads=args.threads)
            tick = time.time()
            try:
                asr = transcribe(model, audio_files[song_id], guess_language(text), args.beam_size)
            except Exception as error:  # noqa: BLE001 - ghi lại và đi tiếp bài sau
                print(f"[{position}/{len(candidates)}] {song_id}: lỗi ASR: {error}", flush=True)
                continue
            asr["model"] = args.model
            cache_path.write_text(json.dumps(asr, ensure_ascii=False), encoding="utf-8")
            took = f"ASR {time.time() - tick:.0f}s"
        else:
            took = "cache"

        words = [AsrWord(float(start), float(end), word) for start, end, word in asr["words"]]
        result = align_lines(lines, words, asr.get("duration"))
        song_path = out_dir / f"{song_id}.json"
        if result["status"] != "verified":
            # App chỉ tô sáng bài đã kiểm chứng; bài còn lại giữ lời tĩnh, và xóa file cũ nếu có.
            song_path.unlink(missing_ok=True)
        else:
            song_path.write_text(json.dumps({
                "schemaVersion": SCHEMA_VERSION,
                "songId": song_id,
                "status": result["status"],
                "audioDuration": asr.get("duration"),
                "source": f"asr-align/{asr.get('model', args.model)}",
                "generatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                "lineCoverage": result["lineCoverage"],
                "tokenCoverage": result["tokenCoverage"],
                "lines": result["lines"],
            }, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        index[song_id] = {
            "status": result["status"],
            "lineCoverage": result["lineCoverage"],
            "tokenCoverage": result["tokenCoverage"],
            "audioDuration": asr.get("duration"),
        }
        elapsed = time.time() - started
        print(f"[{position}/{len(candidates)}] {song_id}: {result['status']} "
              f"dòng {result['lineCoverage']:.0%} từ {result['tokenCoverage']:.0%} ({took}, tổng {elapsed / 60:.1f} phút)", flush=True)
        index_path.write_text(json.dumps({
            "schemaVersion": SCHEMA_VERSION,
            "generatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "songs": dict(sorted(index.items())),
        }, ensure_ascii=False, indent=1), encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
