"""Canh lời bài hát theo đúng file audio bằng cách ghép lời tĩnh với kết quả nhận dạng giọng hát.

Module thuần (không phụ thuộc whisper) để có thể kiểm thử:
- ``tokenize``: tách lời thành âm tiết đã chuẩn hóa (bỏ dấu, chữ thường).
- ``align_lines``: ghép tuần tự (Needleman–Wunsch) các từ ASR có mốc thời gian vào từng dòng lời.

Không có mốc thời gian nào được bịa: dòng không có từ nào khớp chỉ được nội suy giữa hai dòng đã khớp
và luôn được đánh dấu ``estimated``. Bài không đủ độ phủ sẽ có trạng thái ``unsynced`` và app không tô sáng.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass
from difflib import SequenceMatcher
from functools import lru_cache
from typing import Iterable, Sequence

SECTION_LABEL = re.compile(r"^\[(verse|chorus|pre-chorus|bridge|điệp khúc|đoạn)\s*[^\]]*\]$", re.I)
WORD = re.compile(r"[^\W_]+", re.UNICODE)

MATCH_EXACT = 3.0
MATCH_FUZZY = 1.0
MISMATCH = -1.5
GAP = -1.0
AVERAGE_SYLLABLE_SECONDS = 0.32
END_PADDING_SECONDS = 0.45

MIN_LINE_MATCH_RATIO = 0.4
MAX_ANCHOR_SPREAD_SECONDS = 4.0

# Ngưỡng chất lượng. Chọn bảo thủ: thà không tô sáng còn hơn tô sai dòng.
VERIFIED_MIN_LINE_COVERAGE = 0.72
VERIFIED_MIN_TOKEN_COVERAGE = 0.45
PARTIAL_MIN_LINE_COVERAGE = 0.45

# Whisper đôi khi lặp lại một câu và dồn cả cụm từ về cùng một mốc, độ dài 0 (mốc không đáng tin).
COLLAPSED_MIN_RUN = 3
COLLAPSED_EPSILON = 0.011


def normalize_token(value: str) -> str:
    decomposed = unicodedata.normalize("NFD", value.replace("đ", "d").replace("Đ", "D"))
    stripped = "".join(ch for ch in decomposed if unicodedata.category(ch) != "Mn")
    return re.sub(r"[^0-9a-z]", "", stripped.lower())


def tokenize(text: str) -> list[str]:
    return [token for token in (normalize_token(match) for match in WORD.findall(text)) if token]


def split_lyric_lines(text: str) -> list[str]:
    """Phải giống ``karaokeStaticLyricsLines`` trong app.js: thay CR/CRLF bằng LF rồi cắt theo LF."""
    return text.replace("\r\n", "\n").replace("\r", "\n").split("\n")


def is_singable_line(line: str) -> bool:
    stripped = line.strip()
    return bool(stripped) and not SECTION_LABEL.match(stripped) and bool(tokenize(stripped))


def guess_language(text: str) -> str:
    letters = [ch for ch in text if ch.isalpha()]
    if not letters:
        return "vi"
    vietnamese_only = set("ăâđêôơưĂÂĐÊÔƠƯ")
    marked = sum(1 for ch in letters if ch in vietnamese_only or unicodedata.normalize("NFD", ch)[1:2] in {"̉", "̣", "̃"})
    return "vi" if marked / len(letters) > 0.02 else "en"


@dataclass(frozen=True)
class AsrWord:
    start: float
    end: float
    text: str

    @property
    def token(self) -> str:
        return normalize_token(self.text)


def drop_collapsed_words(words: Sequence[AsrWord]) -> list[AsrWord]:
    """Bỏ các cụm từ ASR liên tiếp có cùng mốc và độ dài 0 (thường là câu bị lặp/ảo giác, mốc không thật).

    Nếu giữ lại, bộ ghép có thể chọn nhầm lần lặp đó thay cho lần hát thật đứng trước và đẩy dòng lời đi xa vài giây.
    Dòng lời chỉ còn cụm này làm chứng cứ sẽ không có mốc (được nội suy và đánh dấu estimated), không bị bịa mốc.
    """
    kept: list[AsrWord] = []
    index = 0
    while index < len(words):
        last = index
        while (
            last + 1 < len(words)
            and abs(words[last + 1].start - words[index].start) < COLLAPSED_EPSILON
            and abs(words[last + 1].end - words[index].end) < COLLAPSED_EPSILON
            and words[index].end - words[index].start < COLLAPSED_EPSILON
        ):
            last += 1
        if last - index + 1 < COLLAPSED_MIN_RUN:
            kept.extend(words[index:last + 1])
        index = last + 1
    return kept


@lru_cache(maxsize=200_000)
def _similarity(left: str, right: str) -> float:
    if left == right:
        return 1.0
    if min(len(left), len(right)) < 3:
        return 0.0
    return SequenceMatcher(None, left, right).ratio()


def _score(asr_token: str, lyric_token: str) -> float:
    if asr_token == lyric_token:
        return MATCH_EXACT
    return MATCH_FUZZY if _similarity(asr_token, lyric_token) >= 0.67 else MISMATCH


def _needleman_wunsch(lyric_tokens: Sequence[str], asr_tokens: Sequence[str]) -> list[tuple[int, int]]:
    """Trả về các cặp (chỉ số lời, chỉ số ASR) khớp nhau, theo thứ tự tăng dần."""
    rows, cols = len(lyric_tokens), len(asr_tokens)
    if not rows or not cols:
        return []
    score = [[0.0] * (cols + 1) for _ in range(rows + 1)]
    move = [bytearray(cols + 1) for _ in range(rows + 1)]  # 1 chéo, 2 bỏ từ lời, 3 bỏ từ ASR
    for i in range(1, rows + 1):
        move[i][0] = 2
        score[i][0] = i * GAP
    for j in range(1, cols + 1):
        move[0][j] = 3
        score[0][j] = j * GAP
    for i in range(1, rows + 1):
        lyric = lyric_tokens[i - 1]
        previous_row = score[i - 1]
        row = score[i]
        for j in range(1, cols + 1):
            diagonal = previous_row[j - 1] + _score(asr_tokens[j - 1], lyric)
            skip_lyric = previous_row[j] + GAP
            skip_asr = row[j - 1] + GAP
            if diagonal >= skip_lyric and diagonal >= skip_asr:
                row[j] = diagonal
                move[i][j] = 1
            elif skip_lyric >= skip_asr:
                row[j] = skip_lyric
                move[i][j] = 2
            else:
                row[j] = skip_asr
                move[i][j] = 3
    pairs: list[tuple[int, int]] = []
    i, j = rows, cols
    while i > 0 or j > 0:
        step = move[i][j]
        if step == 1:
            if _score(asr_tokens[j - 1], lyric_tokens[i - 1]) > 0:
                pairs.append((i - 1, j - 1))
            i -= 1
            j -= 1
        elif step == 2:
            i -= 1
        else:
            j -= 1
    pairs.reverse()
    return pairs


def _monotonic_anchors(candidates: list[tuple[float, int]]) -> list[tuple[float, int]]:
    """Giữ các mốc có thời gian không giảm (loại mốc lạc do ASR ghép nhầm)."""
    # Dãy con không giảm dài nhất theo thời gian: một mốc ghép nhầm xa không làm hỏng các mốc đúng phía sau.
    count = len(candidates)
    if count < 2:
        return list(candidates)
    best = [1] * count
    parent = [-1] * count
    for i in range(count):
        for j in range(i):
            if candidates[j][0] <= candidates[i][0] + 0.05 and best[j] + 1 > best[i]:
                best[i] = best[j] + 1
                parent[i] = j
    index = max(range(count), key=lambda position: best[position])
    chain: list[tuple[float, int]] = []
    while index != -1:
        chain.append(candidates[index])
        index = parent[index]
    chain.reverse()
    return chain


def align_lines(lines: Sequence[str], words: Iterable[AsrWord], duration: float | None = None) -> dict:
    """Canh từng dòng lời. ``lines`` giữ nguyên cả dòng trống/nhãn đoạn để chỉ số khớp với app."""
    asr = drop_collapsed_words([word for word in words if word.token])
    singable = [index for index, line in enumerate(lines) if is_singable_line(line)]
    lyric_tokens: list[str] = []
    token_line: list[int] = []
    token_pos: list[int] = []
    for index in singable:
        for position, token in enumerate(tokenize(lines[index])):
            lyric_tokens.append(token)
            token_line.append(index)
            token_pos.append(position)

    pairs = _needleman_wunsch(lyric_tokens, [word.token for word in asr])

    # Gom các từ khớp theo dòng: (vị trí từ trong dòng, từ ASR).
    matches_by_line: dict[int, list[tuple[int, AsrWord]]] = {}
    for lyric_index, asr_index in pairs:
        matches_by_line.setdefault(token_line[lyric_index], []).append((token_pos[lyric_index], asr[asr_index]))

    first_anchor: dict[int, tuple[float, int]] = {}  # dòng -> (thời gian của từ mốc, vị trí từ đó trong dòng)
    last_end: dict[int, float] = {}
    for line, matches in matches_by_line.items():
        token_count = max(1, len(tokenize(lines[line])))
        # Một dòng chỉ được tin làm mốc khi khớp đủ nhiều từ; khớp lẻ một từ phổ biến ("em", "anh") rất dễ nhầm dòng.
        trusted = len(matches) >= 2 or token_count <= 2 or len(matches) / token_count >= MIN_LINE_MATCH_RATIO
        if not trusted:
            continue
        anchor = matches[0]
        # Từ mốc đầu tiên mà từ khớp kế tiếp cách quá xa thì nhiều khả năng là khớp nhầm: dùng từ khớp sau.
        if len(matches) >= 2 and matches[1][1].start - anchor[1].start > MAX_ANCHOR_SPREAD_SECONDS:
            anchor = matches[1]
        first_anchor[line] = (anchor[1].start, anchor[0])
        last_end[line] = max(word.end for _, word in matches)

    # Thời gian bắt đầu dòng = thời gian từ khớp đầu tiên trừ các âm tiết đứng trước nó trong dòng.
    anchored: list[tuple[float, int]] = []
    for line in singable:
        if line in first_anchor:
            start, position = first_anchor[line]
            anchored.append((max(0.0, start - position * AVERAGE_SYLLABLE_SECONDS), line))
    anchored = _monotonic_anchors(anchored)
    anchored_lines = {line for _, line in anchored}
    start_by_line = {line: start for start, line in anchored}

    # Nội suy các dòng không có từ nào khớp, theo số âm tiết giữa hai mốc kề nhau.
    estimated_lines: set[int] = set()
    weight = {line: max(1, len(tokenize(lines[line]))) for line in singable}
    anchor_order = sorted(anchored_lines)
    for before, after in zip(anchor_order, anchor_order[1:]):
        gap_lines = [line for line in singable if before < line < after]
        if not gap_lines:
            continue  # Không có hai mốc kẹp hai bên thì không đoán (dòng đầu/cuối chưa khớp bị bỏ).
        total = weight[before] + sum(weight[line] for line in gap_lines)
        span = start_by_line[after] - start_by_line[before]
        elapsed = weight[before]
        for line in gap_lines:
            start_by_line[line] = start_by_line[before] + span * elapsed / total
            estimated_lines.add(line)
            elapsed += weight[line]

    ordered = [line for line in singable if line in start_by_line]
    result_lines = []
    for position, line in enumerate(ordered):
        start = start_by_line[line]
        next_start = start_by_line[ordered[position + 1]] if position + 1 < len(ordered) else None
        if line in last_end and line not in estimated_lines:
            end = last_end[line] + END_PADDING_SECONDS
        else:
            end = (next_start if next_start is not None else start + 4.0)
        if next_start is not None:
            end = min(end, next_start)
        if duration:
            end = min(end, duration)
        end = max(end, start + 0.4)
        result_lines.append({
            "i": line,
            "text": lines[line].strip(),
            "start": round(start, 2),
            "end": round(end, 2),
            **({"estimated": True} if line in estimated_lines else {}),
        })

    total_tokens = len(lyric_tokens)
    matched_tokens = len(pairs)
    line_coverage = len(anchored_lines) / len(singable) if singable else 0.0
    token_coverage = matched_tokens / total_tokens if total_tokens else 0.0
    if line_coverage >= VERIFIED_MIN_LINE_COVERAGE and token_coverage >= VERIFIED_MIN_TOKEN_COVERAGE:
        status = "verified"
    elif line_coverage >= PARTIAL_MIN_LINE_COVERAGE:
        status = "partial"
    else:
        status = "unsynced"
    return {
        "status": status,
        "lineCoverage": round(line_coverage, 3),
        "tokenCoverage": round(token_coverage, 3),
        "singableLines": len(singable),
        "anchoredLines": len(anchored_lines),
        "estimatedLines": len(estimated_lines),
        "lines": result_lines,
    }
