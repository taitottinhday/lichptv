"""Kiểm thử phần thuần của quy trình canh theo giọng hát. Chạy: python -m unittest discover -s tests -p "test_*.py" """

import sys
import tempfile
import unittest
import wave
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

from publish_sync import judge, keep_previous_sync  # noqa: E402
from vocal_align import encode_pcm, number_to_vietnamese, recording_seconds, spoken_words  # noqa: E402

LETTERS = set("abcdefghijklmnopqrstuvwxyz'àáâãèéêìíòóôõùúýăđĩũơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ")


def ctc(i, start, score):
    return {"i": i, "text": f"dòng {i}", "start": start, "end": start + 2.0, "score": score}


def whisper(i, start, estimated=False):
    return {"i": i, "start": start, **({"estimated": True} if estimated else {})}


class SpokenWordsTests(unittest.TestCase):
    def test_reads_numbers_the_vietnamese_way(self):
        self.assertEqual(number_to_vietnamese(50), "năm mươi")
        self.assertEqual(number_to_vietnamese(21), "hai mươi mốt")
        self.assertEqual(number_to_vietnamese(15), "mười lăm")
        self.assertEqual(number_to_vietnamese(105), "một trăm linh năm")
        self.assertEqual(number_to_vietnamese(2000), "hai nghìn")

    def test_strips_punctuation_and_expands_digits(self):
        self.assertEqual(spoken_words("50 cuộc gọi, nhỡ!", LETTERS, "vi"), ["năm", "mươi", "cuộc", "gọi", "nhỡ"])

    def test_english_lines_lose_diacritics_and_symbols(self):
        self.assertEqual(spoken_words("Don’t stop – café ♪", set("abcdefghijklmnopqrstuvwxyz'"), "en"), ["don't", "stop", "cafe"])


class JudgeTests(unittest.TestCase):
    def test_two_sources_agreeing_is_verified(self):
        result = judge([ctc(0, 10.0, 0.8), ctc(1, 14.0, 0.7), ctc(2, 18.0, 0.9)], [whisper(0, 10.3), whisper(1, 13.8), whisper(2, 18.2)])
        self.assertEqual(result["status"], "verified")
        self.assertEqual(result["agreement"], 1.0)
        self.assertFalse(any(line.get("estimated") for line in result["lines"]))

    def test_wrong_lyrics_are_never_verified(self):
        # Lời không phải của bài: điểm CTC thấp và Whisper chẳng khớp dòng nào.
        result = judge([ctc(0, 10.0, 0.05), ctc(1, 14.0, 0.04), ctc(2, 18.0, 0.1)], [])
        self.assertEqual(result["status"], "unsynced")

    def test_confident_but_contradicted_by_whisper_is_not_verified(self):
        result = judge([ctc(0, 10.0, 0.8), ctc(1, 14.0, 0.8), ctc(2, 18.0, 0.8)], [whisper(0, 40.0), whisper(1, 44.0), whisper(2, 48.0)])
        self.assertNotEqual(result["status"], "verified")

    def test_a_weak_line_falls_back_to_the_whisper_time_and_order_stays_sorted(self):
        result = judge([ctc(0, 10.0, 0.8), ctc(1, 10.4, 0.05), ctc(2, 18.0, 0.8), ctc(3, 22.0, 0.8), ctc(4, 26.0, 0.8)],
                       [whisper(0, 10.1), whisper(1, 14.0), whisper(2, 18.1), whisper(3, 22.1), whisper(4, 26.1)])
        starts = [line["start"] for line in result["lines"]]
        self.assertAlmostEqual(starts[1], 14.0, places=2)  # đúng mốc Whisper (mốc này vốn đã sớm)
        self.assertEqual(starts, sorted(starts))
        for current, following in zip(result["lines"], result["lines"][1:]):
            self.assertLessEqual(current["end"], following["start"] + 1e-6)

    def test_a_line_is_not_held_through_a_long_unlisted_section(self):
        lines = [ctc(0, 10.0, 0.8) | {"end": 45.0}, ctc(1, 50.0, 0.8)]
        result = judge(lines, [whisper(0, 10.0), whisper(1, 50.0)])
        self.assertLessEqual(result["lines"][0]["end"], 16.0 + 1e-6)
        self.assertAlmostEqual(result["lines"][0]["start"], 9.8, places=2)

    def test_an_unsure_line_far_from_whisper_takes_the_whisper_time_but_stays_estimated(self):
        result = judge([ctc(0, 10.0, 0.8), ctc(1, 11.0, 0.4), ctc(2, 20.0, 0.8)],
                       [whisper(0, 10.0), whisper(1, 15.0), whisper(2, 20.0)])
        self.assertAlmostEqual(result["lines"][1]["start"], 15.0, places=2)
        self.assertTrue(result["lines"][1]["estimated"])

    def test_an_unsure_line_close_to_whisper_keeps_the_ctc_time(self):
        result = judge([ctc(0, 10.0, 0.8), ctc(1, 14.0, 0.4), ctc(2, 20.0, 0.8)],
                       [whisper(0, 10.0), whisper(1, 15.5), whisper(2, 20.0)])
        self.assertAlmostEqual(result["lines"][1]["start"], 13.8, places=2)

    def test_a_whisper_time_outside_the_surrounding_sure_lines_is_ignored(self):
        # Whisper bắt nhầm đoạn lặp ở cuối bài: không được kéo dòng này (và các dòng sau) lệch theo.
        result = judge([ctc(0, 10.0, 0.8), ctc(1, 12.0, 0.05), ctc(2, 14.0, 0.8)],
                       [whisper(0, 10.0), whisper(1, 60.0), whisper(2, 14.0)])
        self.assertEqual([line["start"] for line in result["lines"]], [9.8, 11.8, 13.8])
        self.assertTrue(result["lines"][1]["estimated"])

    def test_estimated_whisper_lines_are_not_evidence(self):
        result = judge([ctc(0, 10.0, 0.1), ctc(1, 14.0, 0.1)], [whisper(0, 10.0, estimated=True), whisper(1, 14.0, estimated=True)])
        self.assertEqual(result["status"], "unsynced")

    def test_no_line_runs_past_the_end_of_the_recording(self):
        result = judge([ctc(0, 10.0, 0.8), ctc(1, 14.0, 0.8) | {"end": 17.0}], [whisper(0, 10.0), whisper(1, 14.0)], 15.508)
        self.assertLessEqual(result["lines"][-1]["end"], 15.51)
        self.assertLess(result["lines"][-1]["start"], result["lines"][-1]["end"])


class WordTimingTests(unittest.TestCase):
    def line(self, i, start, score):
        return ctc(i, start, score) | {"words": [[start, start + 0.5], [start + 0.6, start + 1.2]]}

    def test_word_times_are_relative_to_the_line_in_centiseconds(self):
        result = judge([self.line(0, 10.0, 0.8), self.line(1, 14.0, 0.8)], [whisper(0, 10.0), whisper(1, 14.0)])
        # dòng bắt đầu sớm 0,2 giây, chữ cũng vậy
        self.assertEqual(result["lines"][0]["w"], [0, 50, 60, 120])
        self.assertNotIn("words", result["lines"][0])

    def test_words_follow_a_line_moved_to_the_whisper_time(self):
        result = judge([self.line(0, 10.0, 0.05), self.line(1, 14.0, 0.8)], [whisper(0, 12.0), whisper(1, 14.0)])
        self.assertAlmostEqual(result["lines"][0]["start"], 12.0, places=2)
        self.assertEqual(result["lines"][0]["w"], [0, 50, 60, 120])

    def test_uncertain_lines_have_no_word_times(self):
        result = judge([self.line(0, 10.0, 0.3), self.line(1, 14.0, 0.8)], [whisper(1, 14.0)])
        self.assertTrue(result["lines"][0]["estimated"])
        self.assertNotIn("w", result["lines"][0])

    def test_words_never_run_past_the_line(self):
        long_words = [ctc(0, 10.0, 0.8) | {"words": [[10.0, 10.5], [10.6, 40.0]], "end": 45.0}, self.line(1, 50.0, 0.8)]
        result = judge(long_words, [whisper(0, 10.0), whisper(1, 50.0)])
        line = result["lines"][0]
        self.assertLessEqual(line["w"][-1], round((line["end"] - line["start"]) * 100))


class RecordingLengthTests(unittest.TestCase):
    def test_uses_the_manifest_duration_when_it_has_one(self):
        self.assertEqual(recording_seconds({"durationSeconds": 200.5}, Path("missing.mp3")), 200.5)

    def test_measures_the_file_of_a_song_missing_from_the_manifest(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "silence.wav"
            with wave.open(str(path), "wb") as silence:
                silence.setnchannels(1)
                silence.setsampwidth(2)
                silence.setframerate(8000)
                silence.writeframes(b"\0\0" * 16000)
            self.assertAlmostEqual(recording_seconds({}, path), 2.0, places=1)


class EncodeTests(unittest.TestCase):
    def test_writes_the_whole_recording_and_leaves_no_temporary_files(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "beat.mp3"
            encode_pcm(b"\0" * (4 * 2 * 8000 * 3), 8000, 2, ["-c:a", "libmp3lame", "-b:a", "32k"], path)
            self.assertAlmostEqual(recording_seconds({}, path), 3.0, delta=0.3)
            self.assertEqual([item.name for item in Path(folder).iterdir()], ["beat.mp3"])

    def test_refuses_an_output_without_sound(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "beat.mp3"
            # -t 0 cho ra tệp chỉ có phần đầu, như khi dữ liệu không tới được ffmpeg
            with self.assertRaises(RuntimeError):
                encode_pcm(b"\0" * (4 * 2 * 8000 * 3), 8000, 2, ["-t", "0", "-c:a", "libmp3lame"], path)
            self.assertEqual(list(Path(folder).iterdir()), [])


class KeepPreviousTests(unittest.TestCase):
    previous = {"status": "verified", "audioDuration": 240.0}

    def test_keeps_an_earlier_verified_sync_of_the_same_recording(self):
        self.assertTrue(keep_previous_sync(self.previous, "partial", 240.2))

    def test_drops_it_when_it_was_measured_on_another_recording(self):
        # Bản trên máy đã đổi (bỏ đoạn dạo đầu) thì mốc cũ không còn dùng được cho bản đang phát.
        self.assertFalse(keep_previous_sync(self.previous, "partial", 201.0))
        # Lệch chừng 2 giây (khác đoạn dạo đầu) cũng đủ làm lời chạy sớm/muộn.
        self.assertFalse(keep_previous_sync(self.previous, "partial", 242.3))

    def test_a_new_verified_result_always_replaces(self):
        self.assertFalse(keep_previous_sync(self.previous, "verified", 240.0))
        self.assertFalse(keep_previous_sync(None, "partial", 240.0))


if __name__ == "__main__":
    unittest.main()
