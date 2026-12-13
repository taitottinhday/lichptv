#!/usr/bin/env python3
"""Quyết định bài nào được chạy lời theo nhạc và xuất dữ liệu vào app (public/lyrics-sync/).

Mốc thời gian lấy từ forced alignment trên giọng hát đã tách (scripts/vocal_align.py). Một bài chỉ được
đánh dấu "verified" khi mốc được hai nguồn độc lập ủng hộ: điểm tin cậy của mô hình CTC và bản nhận dạng Whisper.

  python scripts/publish_sync.py                      # chạy thử: chỉ in thống kê
  python scripts/publish_sync.py --apply              # ghi public/lyrics-sync/ và lời ứng viên đã được xác nhận
"""
from __future__ import annotations

import argparse
import collections
import json
import statistics
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

from lyric_align import AsrWord, align_lines, is_singable_line, split_lyric_lines  # noqa: E402

SCHEMA_VERSION = 1
AGREE_SECONDS = 1.0          # hai nguồn coi là trùng nhau nếu lệch không quá ngần này
TRUSTED_SCORE = 0.55         # điểm CTC đủ cao để tin một dòng khi không có mốc Whisper
MIN_SCORE_WITH_WHISPER = 0.2  # dưới mức này CTC gần như đoán: nhường cho mốc Whisper nếu có
FAR_SECONDS = 2.0            # CTC không chắc mà hai nguồn lệch quá ngần này: CTC thường đã bắt nhầm chỗ
BOUND_SLACK_SECONDS = 0.5    # mốc Whisper phải nằm giữa hai dòng chắc chắn trước và sau (nới ngần này)
VERIFIED_GOOD_LINES = 0.75
VERIFIED_AGREEMENT = 0.5
VERIFIED_MEDIAN = 0.45
PARTIAL_GOOD_LINES = 0.55
LEAD_SECONDS = 0.2           # tô sáng sớm một chút (đo trên bài đối chiếu: mốc CTC muộn hơn LRC trung vị 0,18 giây)
MIN_HOLD_SECONDS = 6.0
HOLD_PER_SYLLABLE = 0.9      # giới hạn độ dài một dòng, để đoạn hát không có trong lời không giữ một câu sáng mãi


def judge(ctc_lines: list[dict], whisper_lines: list[dict], duration: float | None = None) -> dict:
    """Hàm thuần: ghép mốc CTC với mốc Whisper và chấm trạng thái của bài.

    ``whisper_lines`` là kết quả ``align_lines`` (chỉ các dòng không bị nội suy mới được coi là bằng chứng).
    Mốc từng chữ (``words`` của CTC) được xuất thành ``w``: [bắt đầu, kết thúc, ...] tính bằng 1/100 giây
    so với đầu dòng; dòng không chắc thì bỏ để app tô đều theo độ dài chữ.
    """
    anchors = {line["i"]: line["start"] for line in whisper_lines if not line.get("estimated")}

    def agrees_with_whisper(line: dict) -> bool:
        anchor = anchors.get(line["i"])
        return anchor is not None and abs(anchor - line["start"]) <= AGREE_SECONDS

    sure = [agrees_with_whisper(line) or line["score"] >= TRUSTED_SCORE for line in ctc_lines]
    next_sure = [float("inf")] * len(ctc_lines)  # đầu dòng chắc chắn gần nhất phía sau
    for position in range(len(ctc_lines) - 2, -1, -1):
        next_sure[position] = ctc_lines[position + 1]["start"] if sure[position + 1] else next_sure[position + 1]

    merged: list[dict] = []
    good = agreed = comparable = 0
    previous_sure = 0.0
    for position, line in enumerate(ctc_lines):
        start, end, score = line["start"], line["end"], line["score"]
        anchor = anchors.get(line["i"])
        words = line.get("words")
        if anchor is not None:
            comparable += 1
            agreed += agrees_with_whisper(line)
        estimated = False
        if sure[position]:
            good += 1
            previous_sure = start
        elif (anchor is not None and (score < MIN_SCORE_WITH_WHISPER or abs(anchor - start) > FAR_SECONDS)
              and previous_sure - BOUND_SLACK_SECONDS <= anchor <= next_sure[position] + BOUND_SLACK_SECONDS):
            moved = anchor + LEAD_SECONDS  # mốc Whisper vốn đã sớm hơn giọng hát: không đẩy sớm thêm
            words = [[a + moved - start, b + moved - start] for a, b in words] if words else None
            end = moved + max(0.4, end - start)
            start = moved
            if score < MIN_SCORE_WITH_WHISPER:
                good += 1
            else:  # lấy mốc tốt hơn để chạy, nhưng vẫn coi là chưa chắc
                estimated = True
                words = None
        else:
            estimated = True
            words = None
        end = min(end, start + max(MIN_HOLD_SECONDS, len(line["text"].split()) * HOLD_PER_SYLLABLE))
        start = max(0.0, start - LEAD_SECONDS)
        merged.append({"i": line["i"], "text": line["text"], "start": round(start, 2), "end": round(end, 2),
                       **({"estimated": True} if estimated else {}), **({"words": words} if words else {})})

    # Mốc thay từ Whisper không được phá thứ tự tăng dần.
    for position, line in enumerate(merged):
        floor = merged[position - 1]["start"] if position else 0.0
        line["start"] = round(max(line["start"], floor), 2)
    for current, following in zip(merged, merged[1:]):
        current["end"] = round(max(current["start"] + 0.2, min(current["end"], following["start"])), 2)
    if merged:
        merged[-1]["end"] = round(max(merged[-1]["end"], merged[-1]["start"] + 0.4), 2)
    if duration:  # không dòng nào được kéo dài quá cuối file audio
        for line in merged:
            line["end"] = round(min(line["end"], duration), 2)
            line["start"] = round(min(line["start"], max(0.0, line["end"] - 0.1)), 2)

    for line in merged:  # mốc từng chữ: theo đầu dòng đã chốt, không vượt quá cuối dòng
        words = line.pop("words", None)
        if not words:
            continue
        length = max(0, round((line["end"] - line["start"]) * 100))
        relative, previous = [], 0
        for word_start, word_end in words:
            a = min(length, max(previous, round((word_start - LEAD_SECONDS - line["start"]) * 100)))
            b = min(length, max(a, round((word_end - LEAD_SECONDS - line["start"]) * 100)))
            relative += [a, b]
            previous = b
        line["w"] = relative

    good_ratio = good / len(merged) if merged else 0.0
    agreement = agreed / comparable if comparable else 0.0
    median = statistics.median(line["score"] for line in ctc_lines) if ctc_lines else 0.0
    supported = agreement >= VERIFIED_AGREEMENT or (median >= VERIFIED_MEDIAN and agreement >= VERIFIED_AGREEMENT / 2)
    if len(merged) >= 2 and good_ratio >= VERIFIED_GOOD_LINES and supported:
        status = "verified"
    elif good_ratio >= PARTIAL_GOOD_LINES:
        status = "partial"
    else:
        status = "unsynced"
    return {"status": status, "goodLines": round(good_ratio, 3), "agreement": round(agreement, 3),
            "medianScore": round(median, 3), "lines": merged}


def load_json(path: Path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


SAME_FILE_SECONDS = 0.5      # cùng một file thì thời lượng đo lại gần như trùng khít


def keep_previous_sync(previous: dict | None, new_status: str, audio_duration: float) -> bool:
    """Giữ bản canh đã đạt từ trước khi kết quả mới kém hơn, nhưng chỉ khi nó đo trên đúng file audio này.

    Chặt hơn ngưỡng của app: hai bản thu lệch nhau 1-3 giây (khác đoạn dạo đầu) vẫn đủ làm lời chạy lệch.
    """
    if new_status == "verified" or not previous or previous.get("status") != "verified":
        return False
    expected = float(previous.get("audioDuration") or 0)
    return expected > 0 and abs(expected - audio_duration) <= SAME_FILE_SECONDS


def main() -> int:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--apply", action="store_true", help="ghi vào app (mặc định chỉ thống kê)")
    parser.add_argument("--candidates", nargs="*", type=Path, default=[], help="thư mục lời ứng viên chưa có trong app")
    parser.add_argument("--report", type=Path, help="ghi chi tiết từng bài ra file JSON")
    parser.add_argument("--songs", nargs="*", help="chỉ chấm/xuất các songId này (mặc định: mọi bài đã canh)")
    args = parser.parse_args()
    only = set(args.songs or [])

    from vocal_align import lyrics_hash, resolve_lyrics

    lyrics_dir, out_dir = ROOT / "public" / "lyrics", ROOT / "public" / "lyrics-sync"
    index_path = out_dir / "index.json"
    index = (load_json(index_path) or {}).get("songs", {})
    report: dict[str, dict] = {}
    for ctc_path in sorted((ROOT / ".align-ctc").glob("*.json")):
        ctc = load_json(ctc_path)
        asr = load_json(ROOT / ".align-cache" / ctc_path.name)
        song_id = ctc_path.stem
        if only and song_id not in only:
            continue
        lyrics_path = resolve_lyrics(song_id, args.candidates)
        if not ctc or not asr or not lyrics_path:
            continue
        lines = split_lyric_lines(lyrics_path.read_text(encoding="utf-8"))
        if lyrics_hash(lines) != ctc.get("lyricsHash"):
            continue  # lời đã đổi sau khi canh: bỏ qua, cần chạy lại vocal_align.py
        words = [AsrWord(float(a), float(b), text) for a, b, text in asr["words"]]
        result = judge(ctc["lines"], align_lines(lines, words, asr.get("duration"))["lines"], ctc["audioDuration"])
        singable = sum(1 for line in lines if is_singable_line(line))
        candidate = lyrics_path.parent != lyrics_dir
        previous = index.get(song_id, {}).get("status")
        keep_previous = keep_previous_sync(load_json(out_dir / f"{song_id}.json"), result["status"], ctc["audioDuration"])
        report[song_id] = {k: v for k, v in result.items() if k != "lines"} | {
            "lines": len(result["lines"]), "singable": singable, "candidate": candidate, "previous": previous,
            "keptPrevious": keep_previous,
        }
        if not args.apply:
            continue
        if candidate:
            # Lời ứng viên chỉ được đưa vào app khi khớp với giọng hát; lời sai bài sẽ không qua được.
            if result["status"] != "verified":
                continue
            (lyrics_dir / f"{song_id}.txt").write_text(lyrics_path.read_text(encoding="utf-8"), encoding="utf-8", newline="\n")
        if keep_previous:
            continue  # bản canh cũ đã đạt: không thay bằng bản kém hơn
        target = out_dir / f"{song_id}.json"
        if result["status"] == "verified":
            target.write_text(json.dumps({
                "schemaVersion": SCHEMA_VERSION, "songId": song_id, "status": "verified",
                "audioDuration": ctc["audioDuration"], "source": f"vocal-align/{ctc['model']}",
                "generatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                "agreement": result["agreement"], "medianScore": result["medianScore"], "lines": result["lines"],
            }, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        else:
            target.unlink(missing_ok=True)
        index[song_id] = {"status": result["status"], "goodLines": result["goodLines"], "agreement": result["agreement"],
                          "audioDuration": ctc["audioDuration"]}

    if args.apply:
        index_path.write_text(json.dumps({
            "schemaVersion": SCHEMA_VERSION,
            "generatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "songs": dict(sorted(index.items())),
        }, ensure_ascii=False, indent=1), encoding="utf-8")
    if args.report:
        args.report.write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")
    counts = collections.Counter(item["status"] for item in report.values())
    print(f"Đã chấm {len(report)} bài: {dict(counts)}; ứng viên đạt: "
          f"{sum(1 for v in report.values() if v['candidate'] and v['status'] == 'verified')}/{sum(1 for v in report.values() if v['candidate'])}; "
          f"giữ bản cũ: {sum(1 for v in report.values() if v['keptPrevious'])}" + ("" if args.apply else "  (chưa ghi)"))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
