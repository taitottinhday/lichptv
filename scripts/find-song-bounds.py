#!/usr/bin/env python3
"""Tìm chỗ bài hát thật sự bắt đầu và kết thúc trong file tải từ YouTube (MV, sân khấu, video lời...).

Video thường có đoạn không phải bài hát ở đầu và cuối: lời thoại trong MV, MC giới thiệu, tiếng vỗ tay,
nhạc hiệu của kênh, cảnh hậu trường, khoảng lặng. Cắt các đoạn đó trước khi tải nhạc lên R2 để Vy bấm phát là
nghe bài ngay, và bộ canh lời không bị lời thoại làm nhiễu.

Cách nhận ra (cùng mô hình tách giọng htdemucs với scripts/vocal_align.py, chỉ tách phần đầu và cuối file):
  * Bài hát có nhạc nền liên tục. Điểm đầu = chỗ mở ra đoạn nhạc nền liền mạch đầu tiên đủ dài (nhạc hiệu
    kênh, tiếng vỗ tay ngắn có khoảng nghỉ phía sau nên bị bỏ qua); điểm cuối tương tự từ cuối file.
  * Đoạn chỉ có giọng mà không có nhạc trước điểm đầu (hoặc sau điểm cuối) có thể là lời thoại/MC, nhưng
    cũng có thể là câu hát không nhạc mở đầu bài. Nhận dạng đoạn đó bằng Whisper rồi so với lời bài hát:
    giống lời thì giữ lại, không giống thì cắt. Bài không có lời để so thì giữ (không đoán).
  * Không dựa vào mốc lời đã canh trên file cũ: bộ canh có thể đã ép câu đầu vào chính đoạn lời thoại
    (gặp ở "Để Mị nói cho mà nghe"). Bài nào bị cắt thì phải canh lời lại trên file mới.

  .venv-align/Scripts/python scripts/find-song-bounds.py <file-ra.json> <songId>=<đường-dẫn-audio> ...

Mỗi bài ghi: start/end đề xuất (giây), kết luận về đoạn chỉ có giọng, và dòng thời gian từng giây để duyệt:
  "." yên lặng   "v" chỉ có giọng   "m" chỉ có nhạc   "B" có cả hai.
"""
from __future__ import annotations

import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

from lyric_align import guess_language, tokenize  # noqa: E402

HEAD_SECONDS = 150.0   # tìm điểm bắt đầu trong ngần này giây đầu
TAIL_SECONDS = 100.0   # tìm điểm kết thúc trong ngần này giây cuối
FRAME = 0.1            # độ phân giải đo năng lượng
MUSIC_BELOW_LOUD_DB = 24.0   # nhạc nền "có mặt" khi to hơn (mức to của bài - ngần này)
VOICE_BELOW_LOUD_DB = 22.0
SUSTAIN_SECONDS = 8.0  # đoạn nhạc phải kéo dài ngần này (cho phép hụt ngắn) mới tính là bài hát
SUSTAIN_FILL = 0.85
GAP_SECONDS = 0.6      # khoảng hụt nhạc ngắn hơn ngần này vẫn tính là liền mạch
LEAD_IN = 0.35         # giữ thêm chút trước nốt đầu
TAIL_OUT = 1.8         # giữ phần ngân/vang sau nốt cuối
MIN_VOICE_SECONDS = 1.5  # đoạn chỉ có giọng ngắn hơn ngần này không cần xét
MIN_HEAD_CUT = 1.0     # cắt ít hơn ngần này thì giữ nguyên (không đáng đổi file)
MIN_TAIL_CUT = 2.0
HALLUCINATION = re.compile(r"subscribe|ghiền mì gõ|đón xem|theo dõi kênh|đăng ký kênh|cảm ơn các bạn đã", re.IGNORECASE)


def decode(path: Path, rate: int, start: float, length: float):
    import numpy as np
    import torch

    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-nostdin", "-i", str(path), "-ss", f"{start:.3f}", "-t", f"{length:.3f}",
         "-f", "f32le", "-ac", "2", "-ar", str(rate), "-"],
        capture_output=True, check=True,
    ).stdout
    data = np.frombuffer(raw, dtype=np.float32).copy()
    return torch.from_numpy(data.reshape(-1, 2).T)


def duration_of(path: Path) -> float:
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)],
                         capture_output=True, text=True, check=True).stdout
    return float(out.strip())


def separate(model, wav, device: str):
    """(mức dB từng khung của giọng, của nhạc nền, giọng hát 16 kHz mono để nhận dạng)."""
    import torch
    import torchaudio
    from demucs.apply import apply_model

    reference = wav.mean(0)
    mean, std = reference.mean(), reference.std() + 1e-8
    with torch.no_grad():
        sources = apply_model(model, ((wav - mean) / std)[None], split=True, overlap=0.1, shifts=0, device=device)[0]
    stems = sources.cpu() * std
    vocals = stems[model.sources.index("vocals")].mean(0)
    music = sum(stems[i] for i, name in enumerate(model.sources) if name != "vocals").mean(0)
    hop = int(model.samplerate * FRAME)
    frames = vocals.shape[-1] // hop

    def db(signal):
        blocks = signal[: frames * hop].reshape(frames, hop)
        return (20 * torch.log10(blocks.pow(2).mean(1).sqrt() + 1e-6)).tolist()

    voice16k = torchaudio.functional.resample(vocals, model.samplerate, 16000).numpy().astype("float32")
    return db(vocals), db(music), voice16k


def sustained_from(active: list[bool], index: int, step: int) -> bool:
    """Từ khung index đi theo hướng step, SUSTAIN_SECONDS kế tiếp có đủ nhạc không."""
    span = int(SUSTAIN_SECONDS / FRAME)
    window = active[index:index + span] if step > 0 else active[max(0, index - span + 1):index + 1]
    return len(window) >= span * 0.6 and sum(window) / max(1, len(window)) >= SUSTAIN_FILL


def timeline(voice: list[bool], music: list[bool], offset: float, length: float) -> str:
    per = int(1 / FRAME)
    chars = []
    for second in range(int(length)):
        lo, hi = second * per, (second + 1) * per
        v = sum(voice[lo:hi]) >= per * 0.3
        m = sum(music[lo:hi]) >= per * 0.5
        chars.append("B" if v and m else "m" if m else "v" if v else ".")
    return f"[{offset:.0f}s] " + "".join(chars)


class LyricCheck:
    """Đoạn chỉ có giọng là câu hát (giống lời bài) hay lời nói."""

    def __init__(self):
        self.model = None

    def transcript(self, voice16k, start: float, end: float, language: str) -> str:
        if self.model is None:
            from faster_whisper import WhisperModel

            # Chạy trên CPU: đoạn ngắn, và để GPU 4 GB cho demucs.
            self.model = WhisperModel("small", device="cpu", compute_type="int8")
        piece = voice16k[int(max(0.0, start) * 16000):int(end * 16000)]
        if len(piece) < 16000 * 0.5:
            return ""
        segments, _ = self.model.transcribe(piece, language=language, vad_filter=False,
                                            condition_on_previous_text=False, beam_size=1)
        return " ".join(segment.text.strip() for segment in segments).strip()

    @staticmethod
    def verdict(text: str, lyrics: str, music_share: float) -> str:
        """sung: giống lời bài, giữ.  talk: nói thành câu khác lời, cắt.
        noise: không ra chữ và gần như không có nhạc (vỗ tay, hò reo), cắt.
        unclear: không ra chữ nhưng có nhạc xen (ngân "ooh", tag nhà sản xuất...), giữ cho an toàn."""
        if HALLUCINATION.search(text):
            text = ""  # câu Whisper hay "nghe" ra ở đoạn lặng/nhạc dạo, không phải lời thật
        heard = tokenize(text)
        if len(heard) < 3:
            return "noise" if music_share < 0.2 else "unclear"
        words = tokenize(lyrics)
        pairs = {(a, b) for a, b in zip(words, words[1:])}
        heard_pairs = list(zip(heard, heard[1:]))
        matched = sum(1 for pair in heard_pairs if pair in pairs) / len(heard_pairs)
        return "sung" if matched >= 0.3 else "talk"


def first_voice(active: list[bool], lo: int, hi: int) -> int | None:
    """Khung đầu tiên trong [lo, hi) mở ra ít nhất 0,5 giây có giọng trong 2 giây kế tiếp."""
    for i in range(lo, hi):
        if active[i] and sum(active[i:i + 20]) >= 5:
            return i
    return None


def last_voice(active: list[bool], lo: int, hi: int) -> int | None:
    for i in range(hi - 1, lo - 1, -1):
        if active[i] and sum(active[max(0, i - 19):i + 1]) >= 5:
            return i
    return None


def main() -> int:
    if len(sys.argv) < 3:
        print(__doc__)
        return 2
    import torch
    from demucs.pretrained import get_model

    out_path = Path(sys.argv[1])
    results = json.loads(out_path.read_text(encoding="utf-8")) if out_path.is_file() else {}
    device = "cuda" if torch.cuda.is_available() else "cpu"
    model = get_model("htdemucs").eval()
    checker = LyricCheck()
    for item in sys.argv[2:]:
        song_id, path = item.split("=", 1)
        path = Path(path)
        total = duration_of(path)
        if song_id in results and results[song_id].get("file") == str(path) and results[song_id].get("duration") == round(total, 2):
            continue
        lyrics_path = ROOT / "public" / "lyrics" / f"{song_id}.txt"
        lyrics = lyrics_path.read_text(encoding="utf-8") if lyrics_path.is_file() else ""
        language = guess_language(lyrics) if lyrics else "vi"
        sync = (ROOT / "public" / "lyrics-sync" / f"{song_id}.json").is_file()

        head_len = min(HEAD_SECONDS, total)
        tail_start = max(0.0, total - TAIL_SECONDS)
        head_v, head_m, head_voice = separate(model, decode(path, model.samplerate, 0.0, head_len), device)
        tail_v, tail_m, tail_voice = separate(model, decode(path, model.samplerate, tail_start, total - tail_start), device)
        # Mức "to" của bài: phân vị 90 trong cả hai đoạn (gần như luôn rơi vào phần đang hát).
        loud_m = sorted(head_m + tail_m)[int(0.9 * (len(head_m) + len(tail_m)))]
        loud_v = sorted(head_v + tail_v)[int(0.9 * (len(head_v) + len(tail_v)))]
        hm = [level > loud_m - MUSIC_BELOW_LOUD_DB for level in head_m]
        tm = [level > loud_m - MUSIC_BELOW_LOUD_DB for level in tail_m]
        hv = [level > loud_v - VOICE_BELOW_LOUD_DB for level in head_v]
        tv = [level > loud_v - VOICE_BELOW_LOUD_DB for level in tail_v]
        gap_frames = int(GAP_SECONDS / FRAME)

        # Điểm đầu theo nhạc nền: khung mở ra đoạn nhạc đủ dài, lùi qua các khoảng hụt ngắn.
        i = next((k for k in range(len(hm)) if hm[k] and sustained_from(hm, k, 1)), 0)
        while True:
            earlier = [k for k in range(max(0, i - gap_frames), i) if hm[k]]
            if not earlier:
                break
            i = earlier[0]
        start = max(0.0, i * FRAME - LEAD_IN)
        head_note = {"verdict": "none"}
        voice_at = first_voice(hv, 0, i)
        if voice_at is not None and (i - voice_at) * FRAME >= MIN_VOICE_SECONDS:
            share = sum(hm[voice_at:i]) / max(1, i - voice_at)
            text = checker.transcript(head_voice, voice_at * FRAME - 0.3, i * FRAME, language) if lyrics else ""
            verdict = checker.verdict(text, lyrics, share) if lyrics else "kept-no-lyrics"
            head_note = {"verdict": verdict, "from": round(voice_at * FRAME, 1), "heard": text[:160]}
            if verdict not in ("talk", "noise"):
                start = max(0.0, voice_at * FRAME - LEAD_IN)

        # Điểm cuối theo nhạc nền: khung khép lại đoạn nhạc đủ dài, tiến qua các khoảng hụt ngắn.
        j = next((k for k in range(len(tm) - 1, -1, -1) if tm[k] and sustained_from(tm, k, -1)), len(tm) - 1)
        while True:
            later = [k for k in range(j + 1, min(len(tm), j + 1 + gap_frames)) if tm[k]]
            if not later:
                break
            j = later[-1]
        end = min(total, tail_start + (j + 1) * FRAME + TAIL_OUT)
        tail_note = {"verdict": "none"}
        voice_end = last_voice(tv, j + 1, len(tv))
        if voice_end is not None and (voice_end - j) * FRAME >= MIN_VOICE_SECONDS:
            share = sum(tm[j + 1:voice_end + 1]) / max(1, voice_end - j)
            text = checker.transcript(tail_voice, (j + 1) * FRAME, voice_end * FRAME + 0.3, language) if lyrics else ""
            verdict = checker.verdict(text, lyrics, share) if lyrics else "kept-no-lyrics"
            tail_note = {"verdict": verdict, "to": round(tail_start + voice_end * FRAME, 1), "heard": text[:160]}
            if verdict not in ("talk", "noise"):
                end = min(total, tail_start + (voice_end + 1) * FRAME + TAIL_OUT)

        if start < MIN_HEAD_CUT:
            start = 0.0
        if total - end < MIN_TAIL_CUT:
            end = total
        results[song_id] = {
            "file": str(path), "duration": round(total, 2), "start": round(start, 2), "end": round(end, 2),
            "hasLyrics": bool(lyrics), "hasSync": bool(sync), "headVoice": head_note, "tailVoice": tail_note,
            "head": timeline(hv, hm, 0, min(head_len, max(start, i * FRAME) + 15)),
            "tail": timeline(tv, tm, tail_start, total - tail_start),
        }
        out_path.write_text(json.dumps(results, ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"{song_id}: {start:.1f}s → {end:.1f}s / {total:.1f}s  đầu:{head_note['verdict']} cuối:{tail_note['verdict']}", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
