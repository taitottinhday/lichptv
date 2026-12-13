#!/usr/bin/env python3
"""Canh lời theo GIỌNG HÁT đã tách khỏi nhạc (forced alignment), chính xác hơn so khớp với bản nhận dạng.

Với mỗi bài:
  1. Tách giọng hát bằng demucs (htdemucs) -> .align-vocals/<songId>.flac (16 kHz, mono)
     và phần nhạc không giọng (cho phòng karaoke) -> .instrumentals/<songId>.mp3 (44,1 kHz, stereo).
  2. Ép từng ký tự của lời vào giọng hát bằng mô hình CTC (wav2vec2 tiếng Việt; bài tiếng Anh dùng MMS_FA)
     -> mốc bắt đầu/kết thúc, độ tin cậy cho MỌI dòng và mốc từng chữ -> .align-ctc/<songId>.json.
  3. Bài chưa có bản nhận dạng Whisper thì nhận dạng trên giọng đã tách (-> .align-cache/) để có nguồn đối chiếu độc lập.

Script này KHÔNG ghi vào app. Bước quyết định và xuất dữ liệu là scripts/publish_sync.py.

Mặc định chạy 3 bước lần lượt (vocals -> align -> asr), mỗi bước một tiến trình và chỉ nạp một loại mô hình,
và tự khởi động lại sau mỗi BATCH_SONGS bài vì bộ nhớ phình dần, để máy ít RAM (8 GB) và GPU 4 GB không bị
tráo bộ nhớ.

Cần môi trường có PyTorch CUDA (xem README):  .venv-align/Scripts/python scripts/vocal_align.py --songs ...
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import subprocess
import sys
import time
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

from lyric_align import guess_language, is_singable_line, split_lyric_lines  # noqa: E402

VI_MODEL = "nguyenvulebinh/wav2vec2-base-vi-vlsp2020"
SAMPLE_RATE = 16000
FRAME_SAMPLES = 320  # wav2vec2: 20 ms mỗi khung
CHUNK_SECONDS = 20
CONTEXT_SECONDS = 2
MAX_SONG_SECONDS = 20 * 60
END_PADDING_SECONDS = 0.3
BATCH_SONGS = 30
RESTART = 3  # mã thoát: "còn việc, khởi động lại tiến trình"
CTC_FORMAT = 2  # tăng khi đổi cấu trúc .align-ctc để canh lại
INSTRUMENTAL_BITRATE = "128k"  # CBR để tua chính xác theo lời

DIGITS = "không một hai ba bốn năm sáu bảy tám chín".split()


def number_to_vietnamese(value: int) -> str:
    """Đọc số nguyên không âm (đủ dùng cho số trong lời bài hát)."""
    if value < 10:
        return DIGITS[value]
    if value < 100:
        tens, unit = divmod(value, 10)
        head = "mười" if tens == 1 else f"{DIGITS[tens]} mươi"
        if unit == 0:
            return head
        tail = "lăm" if unit == 5 else "mốt" if unit == 1 and tens > 1 else DIGITS[unit]
        return f"{head} {tail}"
    if value < 1000:
        hundreds, rest = divmod(value, 100)
        head = f"{DIGITS[hundreds]} trăm"
        if rest == 0:
            return head
        return f"{head} linh {DIGITS[rest]}" if rest < 10 else f"{head} {number_to_vietnamese(rest)}"
    for size, word in ((1_000_000_000, "tỷ"), (1_000_000, "triệu"), (1000, "nghìn")):
        if value >= size:
            high, rest = divmod(value, size)
            head = f"{number_to_vietnamese(high)} {word}"
            return head if rest == 0 else f"{head} {number_to_vietnamese(rest)}"
    return " ".join(DIGITS[int(d)] for d in str(value))


def spoken_words(line: str, allowed: set[str], language: str) -> list[str]:
    """Đổi một dòng lời thành các từ chỉ gồm ký tự mà mô hình có."""
    text = unicodedata.normalize("NFC", line).lower().replace("’", "'")
    if language == "vi":
        out = []
        number = ""
        for char in text + " ":
            if char.isdigit():
                number += char
                continue
            if number:
                out.append(f" {number_to_vietnamese(int(number)) if len(number) < 10 else ' '.join(DIGITS[int(d)] for d in number)} ")
                number = ""
            out.append(char)
        text = "".join(out)
    else:
        text = "".join(c for c in unicodedata.normalize("NFD", text.replace("đ", "d")) if unicodedata.category(c) != "Mn")
    cleaned = "".join(char if char in allowed else " " for char in text)
    return [word for word in (w.strip("'") for w in cleaned.split()) if word]


def decode_audio(path: Path, rate: int, channels: int):
    import numpy as np
    import torch

    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-nostdin", "-i", str(path), "-f", "f32le", "-ac", str(channels), "-ar", str(rate), "-"],
        capture_output=True, check=True,
    ).stdout
    data = np.frombuffer(raw, dtype=np.float32).copy()
    return torch.from_numpy(data.reshape(-1, channels).T)


def encode_pcm(pcm: bytes, rate: int, channels: int, codec: list[str], path: Path) -> None:
    """Nén PCM f32le bằng ffmpeg, qua tệp tạm chứ không qua stdin.

    Trên Windows, khi thiếu bộ nhớ, lệnh ghi vào ống có thể hỏng mà subprocess lặng lẽ bỏ qua: ffmpeg vẫn thoát 0
    với tệp không có tiếng. Vì vậy còn đo lại tệp vừa nén trước khi nhận.
    """
    raw = path.with_suffix(".tmp.f32le")
    temporary = path.with_suffix(f".tmp{path.suffix}")
    try:
        raw.write_bytes(pcm)
        subprocess.run(
            ["ffmpeg", "-v", "error", "-nostdin", "-y", "-f", "f32le", "-ac", str(channels), "-ar", str(rate),
             "-i", str(raw), *codec, str(temporary)],
            check=True,
        )
        expected = len(pcm) / (4 * channels * rate)
        if abs(recording_seconds({}, temporary) - expected) > 0.5:
            raise RuntimeError(f"tệp nén ra bị cụt: {path.name}")
        temporary.replace(path)
    finally:
        raw.unlink(missing_ok=True)
        temporary.unlink(missing_ok=True)


def save_flac(path: Path, mono, rate: int) -> None:
    encode_pcm(mono.clamp(-1, 1).numpy().tobytes(), rate, 1, ["-c:a", "flac"], path)


def save_mp3(path: Path, stereo, rate: int) -> None:
    encode_pcm(stereo.T.contiguous().numpy().tobytes(), rate, 2, ["-c:a", "libmp3lame", "-b:a", INSTRUMENTAL_BITRATE], path)


def separate(model, audio_path: Path, device: str):
    """Trả về (giọng hát 16 kHz mono, nhạc không giọng stereo ở tần số của mô hình)."""
    import torch
    import torchaudio
    from demucs.apply import apply_model

    wav = decode_audio(audio_path, model.samplerate, 2)
    reference = wav.mean(0)
    mean, std = reference.mean(), reference.std() + 1e-8
    with torch.no_grad():
        sources = apply_model(model, ((wav - mean) / std)[None], split=True, overlap=0.1, shifts=0, device=device)[0]
    stems = sources.cpu() * std
    vocals = stems[model.sources.index("vocals")] + mean
    instrumental = sum(stems[i] for i, name in enumerate(model.sources) if name != "vocals") + mean
    peak = float(instrumental.abs().max())
    if peak > 0.99:  # cộng các nhạc cụ lại có thể vượt đỉnh: hạ cả bài thay vì để vỡ tiếng
        instrumental = instrumental * (0.99 / peak)
    return torchaudio.functional.resample(vocals.mean(0), model.samplerate, SAMPLE_RATE), instrumental


def load_vietnamese_ctc(device: str):
    """Mô hình của nguyenvulebinh có thêm khối ``feature_transform`` trước lớp đầu ra (xem model_handling.py của tác giả).

    Nạp bằng Wav2Vec2ForCTC mặc định sẽ lặng lẽ bỏ khối này và cho ra kết quả vô nghĩa, nên dựng lại đúng cấu trúc
    rồi nạp ở chế độ strict.
    """
    from collections import OrderedDict

    import torch
    from huggingface_hub import hf_hub_download
    from torch import nn
    from transformers import Wav2Vec2Config, Wav2Vec2Model, Wav2Vec2Processor

    config = Wav2Vec2Config.from_pretrained(VI_MODEL)
    processor = Wav2Vec2Processor.from_pretrained(VI_MODEL)
    layers = OrderedDict()
    for number in (1, 2, 3):
        layers[f"linear{number}"] = nn.Linear(config.hidden_size, config.hidden_size)
        layers[f"bn{number}"] = nn.BatchNorm1d(config.hidden_size)
        layers[f"activation{number}"] = nn.LeakyReLU()

    class Model(nn.Module):
        def __init__(self):
            super().__init__()
            self.wav2vec2 = Wav2Vec2Model(config)
            self.feature_transform = nn.Sequential(layers)
            self.lm_head = nn.Linear(config.hidden_size, config.vocab_size)

        def forward(self, values):
            hidden = self.wav2vec2(values)[0]
            batch, frames, size = hidden.shape
            return self.lm_head(self.feature_transform(hidden.reshape(batch * frames, size))).reshape(batch, frames, -1)

    model = Model()
    weights = torch.load(hf_hub_download(VI_MODEL, "pytorch_model.bin"), map_location="cpu", weights_only=True)
    model.load_state_dict(weights, strict=True)
    return model.eval().to(device), processor


class CtcModel:
    """Trả về log-xác suất theo khung 20 ms cho cả bài (cắt đoạn có chồng lấn để không tốn bộ nhớ)."""

    def __init__(self, language: str, device: str):
        import torch

        self.device = device
        if language == "vi":
            self.model, processor = load_vietnamese_ctc(device)
            self.vocab = processor.tokenizer.get_vocab()
            self.blank = processor.tokenizer.pad_token_id
            self.delimiter = self.vocab["|"]
            self.forward = lambda x: self.model((x - x.mean()) / torch.sqrt(x.var() + 1e-7))
            self.name = "wav2vec2-vi"
        else:
            import torchaudio

            bundle = torchaudio.pipelines.MMS_FA
            self.model = bundle.get_model(with_star=False).eval().to(device)
            self.vocab = bundle.get_dict(star=None)
            self.blank = 0
            self.delimiter = None
            self.forward = lambda x: self.model(x)[0]
            self.name = "mms-fa"
        self.letters = {key for key in self.vocab if len(key) == 1 and (key.isalpha() or key == "'")}

    def emissions(self, mono):
        import torch

        core = CHUNK_SECONDS * SAMPLE_RATE
        context = CONTEXT_SECONDS * SAMPLE_RATE
        pieces = []
        for start in range(0, mono.numel(), core):
            end = min(mono.numel(), start + core)
            left = max(0, start - context)
            segment = mono[left:min(mono.numel(), end + context)]
            if segment.numel() < 4000:
                segment = torch.nn.functional.pad(segment, (0, 4000 - segment.numel()))
            with torch.no_grad():
                log_probs = torch.log_softmax(self.forward(segment[None].to(self.device)), dim=-1)[0].cpu()
            skip = (start - left) // FRAME_SAMPLES
            keep = max(1, round((end - start) / FRAME_SAMPLES))
            piece = log_probs[skip:skip + keep]
            if piece.shape[0] < keep:  # khung cuối của đoạn bị hụt do lớp tích chập
                piece = torch.cat([piece, piece[-1:].repeat(keep - piece.shape[0], 1)])
            pieces.append(piece)
        return torch.cat(pieces)


def forced_align_lines(log_probs, lines: list[str], ctc: CtcModel, language: str) -> list[dict]:
    """Ghép lời (theo đúng thứ tự dòng) vào chuỗi khung.

    Mỗi dòng hát được có mốc, điểm tin cậy và ``words``: mốc [bắt đầu, kết thúc] cho từng chữ hiển thị
    (tách theo khoảng trắng), dùng để tô chữ dần trong phòng karaoke.
    """
    import torch
    import torchaudio

    targets: list[int] = []
    spans_by_line: list[tuple[int, list[tuple[int, int] | None]]] = []  # (chỉ số dòng, khoảng target của từng chữ)
    for index, line in enumerate(lines):
        if not is_singable_line(line):
            continue
        tokens = [spoken_words(token, ctc.letters, language) for token in line.split()]
        if not any(tokens):
            continue
        ranges: list[tuple[int, int] | None] = []
        for words in tokens:
            first = None
            for word in words:
                if targets and ctc.delimiter is not None:
                    targets.append(ctc.delimiter)
                if first is None:
                    first = len(targets)
                targets.extend(ctc.vocab[char] for char in word)
            ranges.append(None if first is None else (first, len(targets)))
        spans_by_line.append((index, ranges))
    if not targets or log_probs.shape[0] < len(targets) * 1.2:
        return []

    aligned, scores = torchaudio.functional.forced_align(log_probs[None], torch.tensor([targets], dtype=torch.int32), blank=ctc.blank)
    token_spans = torchaudio.functional.merge_tokens(aligned[0], scores[0].exp(), blank=ctc.blank)
    if len(token_spans) != len(targets):
        return []
    seconds = FRAME_SAMPLES / SAMPLE_RATE
    result = []
    for index, ranges in spans_by_line:
        used = [item for item in ranges if item]
        spans = [span for span in token_spans[used[0][0]:used[-1][1]] if span.token != ctc.delimiter]
        frames = sum(span.end - span.start for span in spans)
        score = sum(span.score * (span.end - span.start) for span in spans) / max(1, frames)
        start = round(spans[0].start * seconds, 2)
        words, previous = [], start
        for item in ranges:  # chữ không đọc được (dấu, ký hiệu) lấy mốc của chữ liền trước
            word = [previous, previous] if item is None else [
                round(token_spans[item[0]].start * seconds, 2), round(token_spans[item[1] - 1].end * seconds, 2)]
            words.append(word)
            previous = word[1]
        result.append({
            "i": index,
            "text": lines[index].strip(),
            "start": start,
            "end": round(spans[-1].end * seconds + END_PADDING_SECONDS, 2),
            "score": round(float(score), 3),
            "words": words,
        })
    for current, following in zip(result, result[1:]):
        current["end"] = round(max(current["start"] + 0.2, min(current["end"], following["start"])), 2)
    return result


def lyrics_hash(lines: list[str]) -> str:
    return hashlib.sha1("\n".join(lines).encode("utf-8")).hexdigest()[:16]


def is_aligned(output: Path, digest: str) -> bool:
    """Đã có kết quả canh (đúng cấu trúc hiện tại) cho đúng lời này chưa."""
    try:
        data = json.loads(output.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return False
    return data.get("lyricsHash") == digest and data.get("format") == CTC_FORMAT


def resolve_audio(song_id: str, manifest: dict) -> Path | None:
    copy = ROOT / ".align-audio" / f"{song_id}.mp3"
    if copy.is_file():
        return copy
    source = manifest.get(song_id, {}).get("sourceFile")
    path = ROOT / source if source else None
    return path if path and path.is_file() else None


def recording_seconds(entry: dict, audio_path: Path) -> float:
    """Độ dài bản ghi. Bài chỉ có trên máy không nằm trong manifest nên phải đo từ chính tệp âm thanh."""
    if entry.get("durationSeconds"):
        return float(entry["durationSeconds"])
    probe = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(audio_path)],
        capture_output=True, text=True,
    )
    try:
        return float(probe.stdout.strip())
    except ValueError:
        return 0.0  # tệp hỏng: để bước xử lý báo lỗi cụ thể


def resolve_lyrics(song_id: str, extra_dirs: list[Path]) -> Path | None:
    for folder in [ROOT / "public" / "lyrics", *extra_dirs]:
        path = folder / f"{song_id}.txt"
        if path.is_file():
            return path
    return None


def main() -> int:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--songs", nargs="*", help="songId cần xử lý, theo đúng thứ tự ưu tiên (mặc định: mọi bài có lời)")
    parser.add_argument("--songs-file", type=Path, help="tệp liệt kê songId, mỗi dòng một bài")
    parser.add_argument("--candidates", nargs="*", type=Path, default=[], help="thư mục lời ứng viên (chưa đưa vào app)")
    parser.add_argument("--device", default="cuda", choices=["cpu", "cuda"])
    parser.add_argument("--force", action="store_true", help="canh lại dù đã có kết quả cho đúng lời này")
    parser.add_argument("--asr-language", choices=["vi", "en"],
                        help="ép ngôn ngữ cho bước nhận dạng (mặc định đoán theo lời; bài Việt tên tiếng Anh hay bị đoán sai)")
    parser.add_argument("--stage", default="all", choices=["all", "vocals", "align", "asr"])
    parser.add_argument("--batch", type=int, default=0, help="thoát sau ngần này bài để giải phóng bộ nhớ (0 = không giới hạn)")
    args = parser.parse_args()

    if args.stage == "all":
        for stage in ("vocals", "align", "asr"):
            print(f"== Bước {stage}", flush=True)
            command = [sys.executable, "-W", "ignore::UserWarning", __file__, *sys.argv[1:], "--stage", stage, "--batch", str(BATCH_SONGS)]
            while (code := subprocess.call(command)) == RESTART:
                pass
            if code:
                return code
        print("XONG", flush=True)
        return 0

    import torch

    if args.device == "cuda":
        if not torch.cuda.is_available():
            print("PyTorch trong môi trường này không dùng được GPU; dùng .venv-align hoặc --device cpu.")
            return 2
        # ctranslate2 (faster-whisper) dùng chung thư viện CUDA đi kèm PyTorch.
        library = Path(torch.__file__).parent / "lib"
        os.add_dll_directory(str(library))
        os.environ["PATH"] = f"{library}{os.pathsep}{os.environ.get('PATH', '')}"

    manifest = json.loads((ROOT / "public" / "audio-manifest.json").read_text(encoding="utf-8"))["entries"]
    vocals_dir, ctc_dir, asr_dir = ROOT / ".align-vocals", ROOT / ".align-ctc", ROOT / ".align-cache"
    instrumental_dir = ROOT / ".instrumentals"
    for folder in (vocals_dir, ctc_dir, asr_dir, instrumental_dir):
        folder.mkdir(exist_ok=True)
    song_ids = list(args.songs or [])
    if args.songs_file:
        song_ids += args.songs_file.read_text(encoding="utf-8").split()
    if not song_ids:
        song_ids = sorted(manifest)

    separator = None
    ctc_models: dict[str, CtcModel] = {}
    whisper = None
    started = time.time()
    attempted = succeeded = 0
    for position, song_id in enumerate(song_ids, start=1):
        label = f"[{position}/{len(song_ids)}] {song_id}"
        lyrics_path = resolve_lyrics(song_id, args.candidates)
        audio_path = resolve_audio(song_id, manifest)
        if not lyrics_path or not audio_path:
            if args.stage == "vocals":
                print(f"{label}: bỏ qua ({'thiếu lời' if not lyrics_path else 'thiếu audio'})", flush=True)
            continue
        lines = split_lyric_lines(lyrics_path.read_text(encoding="utf-8"))
        digest = lyrics_hash(lines)
        output, vocals_path, asr_path = ctc_dir / f"{song_id}.json", vocals_dir / f"{song_id}.flac", asr_dir / f"{song_id}.json"
        need_align = args.force or not is_aligned(output, digest)
        need_asr = not asr_path.is_file()
        instrumental_path = instrumental_dir / f"{song_id}.mp3"
        need_vocals = (need_align or need_asr) and not vocals_path.is_file()
        needed = {"vocals": need_vocals or not instrumental_path.is_file(), "align": need_align, "asr": need_asr}
        if not needed[args.stage]:
            continue
        if recording_seconds(manifest.get(song_id, {}), audio_path) > MAX_SONG_SECONDS:
            if args.stage == "vocals":
                print(f"{label}: bỏ qua (bản ghi dài hơn {MAX_SONG_SECONDS // 60} phút)", flush=True)
            continue
        # Chỉ khởi động lại khi đợt này có tiến triển, để bài lỗi không làm lặp mãi.
        if args.batch and attempted >= args.batch and succeeded:
            print(f"== Khởi động lại bước {args.stage} để giải phóng bộ nhớ", flush=True)
            return RESTART
        attempted += 1
        try:
            if args.stage == "vocals":
                if separator is None:
                    from demucs.pretrained import get_model

                    separator = get_model("htdemucs").eval()
                vocals, instrumental = separate(separator, audio_path, args.device)
                save_mp3(instrumental_path, instrumental, separator.samplerate)
                save_flac(vocals_path, vocals, SAMPLE_RATE)
                succeeded += 1
                print(f"{label}: đã tách giọng (tổng {(time.time() - started) / 60:.1f} phút)", flush=True)
                continue
            if not vocals_path.is_file():
                print(f"{label}: bỏ qua (chưa tách được giọng)", flush=True)
                continue
            language = guess_language("\n".join(lines))
            if args.stage == "asr":
                if whisper is None:
                    from faster_whisper import WhisperModel

                    whisper = WhisperModel("small", device=args.device, compute_type="float16" if args.device == "cuda" else "int8")
                from align_lyrics import transcribe

                asr = transcribe(whisper, vocals_path, args.asr_language or language, 1)
                asr["model"] = "small-vocals"
                asr_path.write_text(json.dumps(asr, ensure_ascii=False), encoding="utf-8")
                succeeded += 1
                print(f"{label}: đã nhận dạng {len(asr['words'])} từ (tổng {(time.time() - started) / 60:.1f} phút)", flush=True)
                continue
            mono = decode_audio(vocals_path, SAMPLE_RATE, 1)[0]
            if language not in ctc_models:
                ctc_models[language] = CtcModel("vi" if language == "vi" else "en", args.device)
            ctc = ctc_models[language]
            aligned = forced_align_lines(ctc.emissions(mono), lines, ctc, "vi" if language == "vi" else "en")
            output.write_text(json.dumps({
                "format": CTC_FORMAT,
                "songId": song_id,
                "lyricsHash": digest,
                "language": language,
                "model": ctc.name,
                "audioDuration": round(mono.numel() / SAMPLE_RATE, 3),
                "lines": aligned,
            }, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
            succeeded += 1
        except Exception as error:  # noqa: BLE001 - ghi lại và đi tiếp bài sau
            print(f"{label}: LỖI {type(error).__name__}: {error}", flush=True)
            if args.device == "cuda":
                torch.cuda.empty_cache()
            continue
        scores = sorted(line["score"] for line in aligned)
        median = scores[len(scores) // 2] if scores else 0
        print(f"{label}: {len(aligned)} dòng, tin cậy giữa {median:.2f} (tổng {(time.time() - started) / 60:.1f} phút)", flush=True)
    print(f"== Hết bước {args.stage}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
