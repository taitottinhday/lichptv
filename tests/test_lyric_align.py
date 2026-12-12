"""Kiểm thử bộ canh lời (scripts/lyric_align.py). Chạy: python -m unittest discover -s tests -p "test_*.py" """

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

from lyric_align import (  # noqa: E402
    AsrWord,
    align_lines,
    drop_collapsed_words,
    guess_language,
    is_singable_line,
    normalize_token,
    split_lyric_lines,
    tokenize,
)


def words(text: str, start: float, step: float = 0.4) -> list[AsrWord]:
    """Sinh các từ ASR liên tiếp, mỗi từ `step` giây, bắt đầu từ `start`."""
    return [AsrWord(round(start + i * step, 3), round(start + i * step + step * 0.9, 3), token) for i, token in enumerate(text.split())]


LYRICS = "\n".join([
    "[Verse 1]",
    "Mình không tìm nhau",
    "Mà vô tình vương vấn",
    "",
    "[Chorus]",
    "Hay là đôi ta",
    "Hẹn ước từ hư vô",
    "",
    "Hay là đôi ta",
    "Hẹn ước từ hư vô",
])


class TokenizeTests(unittest.TestCase):
    def test_normalize_removes_tone_marks_and_case(self):
        self.assertEqual(normalize_token("Đừng"), "dung")
        self.assertEqual(normalize_token("HƯ"), "hu")
        self.assertEqual(normalize_token("vô,"), "vo")

    def test_tokenize_splits_syllables(self):
        self.assertEqual(tokenize("Mình không tìm nhau!"), ["minh", "khong", "tim", "nhau"])
        self.assertEqual(tokenize("   "), [])

    def test_singable_line_skips_blank_and_section_labels(self):
        self.assertFalse(is_singable_line(""))
        self.assertFalse(is_singable_line("   "))
        self.assertFalse(is_singable_line("[Verse 1]"))
        self.assertFalse(is_singable_line("[Điệp khúc]"))
        self.assertTrue(is_singable_line("Hay là đôi ta"))

    def test_split_matches_app_behaviour(self):
        # app.js: text.replace(/\r\n?/g, '\n').split('\n') - chỉ số dòng phải trùng khớp với app.
        self.assertEqual(split_lyric_lines("a\r\nb\rc\n\nd"), ["a", "b", "c", "", "d"])

    def test_language_guess(self):
        self.assertEqual(guess_language("Mình không tìm nhau, vô tình vương vấn"), "vi")
        self.assertEqual(guess_language("Take me to the river tonight"), "en")


class AlignTests(unittest.TestCase):
    def setUp(self):
        self.lines = split_lyric_lines(LYRICS)

    def asr_for_whole_song(self):
        return (
            words("Mình không tìm nhau", 20.0)
            + words("Mà vô tình vương vấn", 24.0)
            + words("Hay là đôi ta", 40.0)
            + words("Hẹn ước từ hư vô", 43.0)
            + words("Hay là đôi ta", 100.0)
            + words("Hẹn ước từ hư vô", 103.0)
        )

    def test_indexes_follow_the_displayed_lines_including_blank_and_labels(self):
        result = align_lines(self.lines, self.asr_for_whole_song(), 150)
        self.assertEqual([line["i"] for line in result["lines"]], [1, 2, 5, 6, 8, 9])
        self.assertEqual(result["status"], "verified")
        self.assertEqual(result["lineCoverage"], 1.0)

    def test_repeated_chorus_maps_to_the_right_repetition(self):
        result = {line["i"]: line for line in align_lines(self.lines, self.asr_for_whole_song(), 150)["lines"]}
        self.assertAlmostEqual(result[5]["start"], 40.0, delta=0.5)
        self.assertAlmostEqual(result[8]["start"], 100.0, delta=0.5)
        self.assertAlmostEqual(result[9]["start"], 103.0, delta=0.5)

    def test_start_times_never_go_backwards(self):
        starts = [line["start"] for line in align_lines(self.lines, self.asr_for_whole_song(), 150)["lines"]]
        self.assertEqual(starts, sorted(starts))

    def test_end_is_between_start_and_next_start_and_within_duration(self):
        result = align_lines(self.lines, self.asr_for_whole_song(), 106)["lines"]
        for current, following in zip(result, result[1:]):
            self.assertGreater(current["end"], current["start"])
            self.assertLessEqual(current["end"], following["start"] + 1e-6)
        self.assertLessEqual(result[-1]["end"], 106)

    def test_accent_errors_and_one_wrong_word_still_align(self):
        asr = (
            words("Minh khong tim nhau", 20.0)  # ASR bỏ dấu
            + words("Ma vo tinh vuong van", 24.0)
            + words("Hay la doi ta", 40.0)
            + words("Hen uoc tu hu vo", 43.0)
            + words("Hay la doi ta", 100.0)
            + words("Hen uoc tu hu vo", 103.0)
        )
        result = align_lines(self.lines, asr, 150)
        self.assertEqual(result["status"], "verified")
        self.assertEqual(result["lineCoverage"], 1.0)

    def test_misheard_words_do_not_shift_lines(self):
        asr = (
            words("Mình không xinh nhau", 20.0)  # nghe nhầm một từ
            + words("Mà vô tình vương vấn", 24.0)
            + words("Hay là đôi ta", 40.0)
            + words("Hẹn ước từ hư vô", 43.0)
            + words("Hay là đôi ta", 100.0)
            + words("Hẹn ước từ hư vô", 103.0)
        )
        result = {line["i"]: line for line in align_lines(self.lines, asr, 150)["lines"]}
        self.assertAlmostEqual(result[1]["start"], 20.0, delta=0.6)
        self.assertAlmostEqual(result[2]["start"], 24.0, delta=0.6)

    def test_line_without_any_match_is_interpolated_and_flagged(self):
        lines = ["Một hai ba bốn", "Năm sáu bảy tám", "Chín mười mười một mười hai"]
        asr = words("Một hai ba bốn", 10.0) + words("Chín mười mười một mười hai", 30.0)
        result = align_lines(lines, asr, 60)
        by_index = {line["i"]: line for line in result["lines"]}
        self.assertTrue(by_index[1].get("estimated"))
        self.assertGreater(by_index[1]["start"], by_index[0]["start"])
        self.assertLess(by_index[1]["start"], by_index[2]["start"])
        self.assertNotIn("estimated", by_index[0])

    def test_no_guessing_for_unmatched_first_or_last_lines(self):
        lines = ["Câu đầu không ai hát", "Một hai ba bốn", "Năm sáu bảy tám", "Câu cuối không ai hát"]
        asr = words("Một hai ba bốn", 10.0) + words("Năm sáu bảy tám", 14.0)
        indexes = [line["i"] for line in align_lines(lines, asr, 60)["lines"]]
        self.assertEqual(indexes, [1, 2], "dòng đầu/cuối không có hai mốc kẹp thì bỏ, không đoán")

    def test_unrelated_audio_is_unsynced(self):
        asr = words("this is a completely different english song with other words entirely", 5.0)
        result = align_lines(self.lines, asr, 100)
        self.assertEqual(result["status"], "unsynced")

    def test_empty_asr_is_unsynced_and_empty_lyrics_do_not_crash(self):
        self.assertEqual(align_lines(self.lines, [], 100)["status"], "unsynced")
        empty = align_lines(["", "[Verse]"], words("xin chào", 1.0), 10)
        self.assertEqual(empty["status"], "unsynced")
        self.assertEqual(empty["lines"], [])

    def test_a_single_spurious_late_match_does_not_drag_the_whole_song(self):
        # Một từ "ta" ở cuối bài khớp nhầm với dòng 5: dãy mốc tăng dần dài nhất phải giữ các dòng đúng.
        asr = self.asr_for_whole_song() + [AsrWord(1.0, 1.3, "ta")]
        result = {line["i"]: line for line in align_lines(self.lines, asr, 150)["lines"]}
        self.assertAlmostEqual(result[1]["start"], 20.0, delta=0.6)
        self.assertAlmostEqual(result[9]["start"], 103.0, delta=0.6)

    def test_weak_single_word_matches_are_not_trusted_as_anchors(self):
        lines = ["Em ơi anh nhớ em nhiều lắm", "Hãy về bên anh đêm nay", "Ngày mai trời sẽ nắng"]
        # Chỉ khớp lẻ một từ phổ biến ("em") ở sai chỗ cho dòng 0; dòng 1 và 2 khớp tốt.
        asr = [AsrWord(2.0, 2.2, "em")] + words("Hãy về bên anh đêm nay", 20.0) + words("Ngày mai trời sẽ nắng", 26.0)
        result = align_lines(lines, asr, 60)
        by_index = {line["i"]: line for line in result["lines"]}
        self.assertNotIn(0, by_index, "dòng đầu chỉ khớp một từ phổ biến nên không được dùng làm mốc")
        self.assertAlmostEqual(by_index[1]["start"], 20.0, delta=0.6)


class CollapsedWordTests(unittest.TestCase):
    def collapsed(self, text: str, at: float) -> list[AsrWord]:
        return [AsrWord(at, at, token) for token in text.split()]

    def test_drops_runs_of_zero_length_words_sharing_one_timestamp(self):
        sample = words("một hai", 1.0) + self.collapsed("ba bốn năm sáu", 9.0) + words("bảy tám", 12.0)
        self.assertEqual([word.text for word in drop_collapsed_words(sample)], ["một", "hai", "bảy", "tám"])

    def test_keeps_short_runs_and_normal_words(self):
        sample = words("một hai ba", 1.0) + self.collapsed("bốn năm", 9.0)
        self.assertEqual(len(drop_collapsed_words(sample)), 5)

    def test_repeated_line_with_collapsed_timestamps_does_not_pull_the_line_later(self):
        # Whisper hát đúng ở 51.7s rồi lặp lại cả câu dồn về 57.7s: dòng lời phải ở 51.7s chứ không phải 57.7s.
        lines = ["Khi dòng xe nối đuôi nhau", "Là lúc nỗi nhớ ùa về"]
        asr = words("Khi dòng xe nối đuôi nhau", 51.7) + self.collapsed("Khi dòng xe nối đuôi nhau", 57.7) + words("Là lúc nỗi nhớ ùa về", 65.0)
        by_index = {line["i"]: line for line in align_lines(lines, asr, 120)["lines"]}
        self.assertAlmostEqual(by_index[0]["start"], 51.7, delta=0.6)
        self.assertAlmostEqual(by_index[1]["start"], 65.0, delta=0.6)

    def test_line_supported_only_by_a_collapsed_run_gets_no_invented_time(self):
        lines = ["Khi dòng xe nối đuôi nhau"]
        result = align_lines(lines, self.collapsed("Khi dòng xe nối đuôi nhau", 30.0), 120)
        self.assertEqual(result["lines"], [])
        self.assertEqual(result["status"], "unsynced")


if __name__ == "__main__":
    unittest.main()
