"""Kiểm thử download_missing.py (không gọi mạng). Chạy: python -m unittest discover -s tests -p "test_*.py" """

import csv
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import download_missing as dm  # noqa: E402

HAS_FFMPEG = bool(shutil.which("ffmpeg") and shutil.which("ffprobe"))


def make_mp3(path: Path, seconds: int = 40) -> None:
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "anullsrc=r=22050:cl=mono", "-t", str(seconds),
                    "-q:a", "9", str(path)], check=True)


class TextHelpersTest(unittest.TestCase):
    def test_strip_brackets_removes_version_and_feat_parts(self):
        self.assertEqual(dm.strip_brackets("Hoa Lưu Ly (Lofi Version)"), "Hoa Lưu Ly")
        self.assertEqual(dm.strip_brackets("NGÁO NGƠ (feat. HIEUTHUHAI, ERIK)"), "NGÁO NGƠ")
        self.assertEqual(dm.strip_brackets("Song Name [Beat] (Remix)"), "Song Name")
        self.assertEqual(dm.strip_brackets("Em ft. Anh"), "Em")
        self.assertEqual(dm.strip_brackets("Không ngoặc"), "Không ngoặc")

    def test_fold_is_accent_insensitive_and_handles_fancy_unicode(self):
        self.assertEqual(dm.fold("Đừng Biến Mất Hôm Nay"), "dung bien mat hom nay")
        self.assertEqual(dm.fold("𝙆𝙝𝙤́𝙞 Blues"), "khoi blues")

    def test_split_artists_handles_feat_and_separators(self):
        self.assertEqual(dm.split_artists('ANH TRAI "SAY HI", RHYDER & Captain feat. Wean'),
                         ["ANH TRAI SAY HI", "RHYDER", "Captain", "Wean"])

    def test_query_variants_are_unique_and_include_stripped_forms(self):
        variants = dm.query_variants("Hoa Lưu Ly (Lofi Version)", "HaoPham, Thịnh Qino, BMZ")
        self.assertEqual(variants[0], "Hoa Lưu Ly (Lofi Version) HaoPham, Thịnh Qino, BMZ")
        self.assertIn("Hoa Lưu Ly HaoPham Thịnh Qino", variants)
        self.assertIn("Hoa Lưu Ly HaoPham", variants)
        self.assertIn("Hoa Lưu Ly", variants)
        self.assertEqual(len(variants), len({dm.fold(v) for v in variants}))

    def test_query_variants_without_brackets_do_not_duplicate(self):
        variants = dm.query_variants("Kho Báu", "(S)TRONG")
        self.assertEqual(len(variants), len({dm.fold(v) for v in variants}))
        self.assertTrue(all(v.strip() for v in variants))


class ErrorClassificationTest(unittest.TestCase):
    def test_transient_vs_permanent(self):
        self.assertTrue(dm.is_transient_error("ERROR: unable to download video data: HTTP Error 403: Forbidden"))
        self.assertTrue(dm.is_transient_error("timeout sau 300s"))
        self.assertTrue(dm.is_transient_error("HTTP Error 503: Service Unavailable"))
        self.assertFalse(dm.is_transient_error("ERROR: [youtube] abc: This video is not available"))
        self.assertTrue(dm.is_permanent_error("ERROR: [youtube] abc: This video is not available"))
        self.assertFalse(dm.is_transient_error("ERROR: [zingmp3] X: The song is only for VIP accounts."))

    def test_with_retries_retries_transient_only_with_backoff(self):
        calls = []
        sleeps = []

        def flaky():
            calls.append(1)
            return "ERROR: unable to download video data: HTTP Error 403: Forbidden" if len(calls) < 3 else None

        with mock.patch.object(dm.time, "sleep", side_effect=sleeps.append):
            self.assertIsNone(dm.with_retries(flaky, retries=2, backoff=3, log=lambda m: None, label="x"))
        self.assertEqual(len(calls), 3)
        self.assertEqual(sleeps, [3, 6])

    def test_with_retries_gives_up_after_limit_and_skips_permanent(self):
        calls = []
        with mock.patch.object(dm.time, "sleep"):
            result = dm.with_retries(lambda: calls.append(1) or "HTTP Error 403: Forbidden", 2, 1, lambda m: None, "x")
            self.assertIn("403", result)
            self.assertEqual(len(calls), 3)
            calls.clear()
            result = dm.with_retries(lambda: calls.append(1) or "This video is not available", 2, 1, lambda m: None, "x")
            self.assertIn("not available", result)
            self.assertEqual(len(calls), 1)


class CandidateEvaluationTest(unittest.TestCase):
    ROW = {"title": "REGRET (feat. Quân A.P, Pháp Kiều)", "artists": "Quân A.P, Pháp Kiều", "durationSeconds": "252"}

    def evaluate(self, **candidate):
        base = {"id": "x", "title": "REGRET - Quân A.P, Pháp Kiều", "duration": 252, "channel": "Vie Channel"}
        return dm.evaluate_candidate(self.ROW, {**base, **candidate}, 0.2, 0.6)

    def test_accepts_matching_candidate(self):
        score, reason = self.evaluate()
        self.assertIsNotNone(score)
        self.assertEqual(reason, "")

    def test_rejects_duration_outside_window_with_reason(self):
        score, reason = self.evaluate(duration=541)
        self.assertIsNone(score)
        self.assertIn("lệch thời lượng", reason)

    def test_rejects_missing_duration_when_filtering(self):
        score, reason = self.evaluate(duration=None)
        self.assertIsNone(score)
        self.assertIn("thời lượng", reason)

    def test_duration_filter_can_be_disabled(self):
        score, _ = dm.evaluate_candidate(self.ROW, {"id": "x", "title": "REGRET Quân A.P", "duration": 999, "channel": ""}, 0, 0.6)
        self.assertIsNotNone(score)

    def test_rejects_karaoke_unless_wanted(self):
        score, reason = self.evaluate(title="[KARAOKE] REGRET - Quân A.P, Pháp Kiều")
        self.assertIsNone(score)
        self.assertIn("karaoke", reason)
        wanted = {**self.ROW, "title": "REGRET (Karaoke)"}
        score, _ = dm.evaluate_candidate(wanted, {"id": "x", "title": "[KARAOKE] REGRET", "duration": 252, "channel": ""}, 0.2, 0.6)
        self.assertIsNotNone(score)

    def test_rejects_other_versions_unless_the_song_is_that_version(self):
        for bad in ("[SPEED UP] REGRET - Quân A.P, Pháp Kiều", "REGRET - Quân A.P (Dance Cover by X)",
                    "REGRET Quân A.P, Pháp Kiều「Cukak Remix」", "REGRET - Quân A.P, Pháp Kiều「Lo-Fi Version」"):
            score, reason = self.evaluate(title=bad)
            self.assertIsNone(score, bad)
            self.assertIn("là bản", reason)
        lofi_row = {"title": "Ánh Chiều Tàn (Lofi Version)", "artists": "1 9 6 7", "durationSeconds": "176"}
        score, _ = dm.evaluate_candidate(lofi_row, {"id": "x", "title": "Ánh Chiều Tàn - Lo - Fi Version", "duration": 177, "channel": "1 9 6 7"}, 0.2, 0.6)
        self.assertIsNotNone(score)
        remix_row = {"title": "Chất Gây Hại (Remix)", "artists": "1 9 6 7", "durationSeconds": "281"}
        score, reason = dm.evaluate_candidate(remix_row, {"id": "x", "title": "Chất Gây Hại 「Lofi」", "duration": 251, "channel": ""}, 0.2, 0.6)
        self.assertIsNone(score)
        self.assertIn("lofi", reason)

    def test_rejects_wrong_song_by_title(self):
        score, reason = self.evaluate(title="Cười xỉu Ali Hoàng Dương bị 3 anh em ăn hiếp")
        self.assertIsNone(score)
        self.assertIn("tiêu đề không khớp", reason)

    def test_prefers_closer_duration_and_penalizes_live(self):
        good, _ = self.evaluate(title="REGRET - Quân A.P, Pháp Kiều (Official Audio)", duration=252)
        live, _ = self.evaluate(title="REGRET LIVE - Quân A.P, Pháp Kiều", duration=252)
        far, _ = self.evaluate(duration=290)
        self.assertGreater(good, live)
        self.assertGreater(good, far)

    def test_duration_window_has_minimum_slack(self):
        self.assertEqual(dm.duration_window(60, 0.2), (45.0, 75.0))
        self.assertIsNone(dm.duration_window(60, 0))
        self.assertIsNone(dm.duration_window(0, 0.2))


@unittest.skipUnless(HAS_FFMPEG, "cần ffmpeg và ffprobe")
class Mp3ValidationTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)

    def test_valid_file_passes_and_bad_files_fail(self):
        good = self.tmp / "good.mp3"
        make_mp3(good, 40)
        self.assertIsNone(dm.mp3_problem(good, 40))
        self.assertIn("không tồn tại", dm.mp3_problem(self.tmp / "none.mp3"))
        empty = self.tmp / "empty.mp3"
        empty.write_bytes(b"")
        self.assertIn("quá nhỏ", dm.mp3_problem(empty))
        garbage = self.tmp / "garbage.mp3"
        garbage.write_bytes(b"not an mp3 " * 5000)
        self.assertIsNotNone(dm.mp3_problem(garbage))
        short = self.tmp / "short.mp3"
        make_mp3(short, 5)
        self.assertIsNotNone(dm.mp3_problem(short, 0))

    def test_unexpected_duration_is_flagged(self):
        long_file = self.tmp / "long.mp3"
        make_mp3(long_file, 300)
        self.assertIn("dài bất thường", dm.mp3_problem(long_file, 60) or "")
        self.assertIsNone(dm.mp3_problem(long_file, 280))


@unittest.skipUnless(HAS_FFMPEG, "cần ffmpeg và ffprobe")
class MainFlowTest(unittest.TestCase):
    FIELDS = ["zingId", "title", "artists", "durationSeconds", "category", "status", "file khớp", "sourceUrl"]

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.sample = self.tmp / "sample.mp3"
        make_mp3(self.sample, 40)
        self.out = self.tmp / "out"
        self.csv = self.tmp / "songs.csv"
        self.failed = self.tmp / "failed.csv"
        self.log = self.tmp / "run.log"

    def write_csv(self, path, rows, extra=()):
        fields = self.FIELDS + list(extra)
        with path.open("w", encoding="utf-8-sig", newline="") as fh:
            writer = csv.DictWriter(fh, fieldnames=fields)
            writer.writeheader()
            for row in rows:
                writer.writerow({field: row.get(field, "") for field in fields})

    def song(self, song_id, title, status="THIẾU", duration=40):
        return {"zingId": song_id, "title": title, "artists": "Ca sĩ", "durationSeconds": duration, "status": status,
                "sourceUrl": f"https://zingmp3.vn/bai-hat/x/{song_id}.html"}

    def run_main(self, *extra):
        argv = ["--input", str(self.csv), "--out-dir", str(self.out), "--failed", str(self.failed), "--log", str(self.log),
                "--delay", "0", "--backoff", "0", *extra]
        return dm.main(argv)

    def fake_fetch(self, fail_ids=()):
        def fetch(ytdlp, target, base_name, out_dir, cookies=None, match_filter=None):
            if "zingmp3" in target:
                return "ERROR: [zingmp3] X: The song is only for VIP accounts."
            if any(fail in target for fail in fail_ids):
                return "ERROR: [youtube] abc: This video is not available"
            shutil.copyfile(self.sample, out_dir / f"{base_name}.mp3")
            return None
        return fetch

    def fake_search(self, title_for_song):
        def search(ytdlp, query, count):
            return [{"id": "vid1", "title": title_for_song, "duration": 40, "channel": "Kênh", "url": "https://www.youtube.com/watch?v=vid1"}], None
        return search

    def test_skips_valid_existing_and_downloads_missing_via_fallback(self):
        self.out.mkdir()
        existing = self.out / "AAA - Bài Một - Ca sĩ.mp3"
        shutil.copyfile(self.sample, existing)
        before = existing.read_bytes()
        self.write_csv(self.csv, [self.song("AAA", "Bài Một"), self.song("BBB", "Bài Hai"), self.song("CCC", "Bài Ba", status="CÓ FILE (khớp tên)")])
        with mock.patch.object(dm, "find_ytdlp", return_value=["yt-dlp"]), \
                mock.patch.object(dm, "fetch_audio", side_effect=self.fake_fetch()) as fetch, \
                mock.patch.object(dm, "search_youtube", side_effect=self.fake_search("Bài Hai - Ca sĩ (Official Audio)")):
            code = self.run_main()
        self.assertEqual(code, 0)
        self.assertEqual(existing.read_bytes(), before, "không được ghi đè file hợp lệ")
        self.assertTrue(any(p.name.startswith("BBB - ") and p.stat().st_size > 0 for p in self.out.glob("*.mp3")))
        self.assertFalse(any(p.name.startswith("CCC") for p in self.out.glob("*.mp3")))
        self.assertTrue(all("AAA" not in call.args[1] for call in fetch.call_args_list))
        with self.failed.open(encoding="utf-8-sig", newline="") as fh:
            self.assertEqual(list(csv.DictReader(fh)), [])

    def test_corrupt_existing_file_is_replaced(self):
        self.out.mkdir()
        bad = self.out / "AAA - Bài Một - Ca sĩ.mp3"
        bad.write_bytes(b"x" * 100)
        self.write_csv(self.csv, [self.song("AAA", "Bài Một")])
        with mock.patch.object(dm, "find_ytdlp", return_value=["yt-dlp"]), \
                mock.patch.object(dm, "fetch_audio", side_effect=self.fake_fetch()), \
                mock.patch.object(dm, "search_youtube", side_effect=self.fake_search("Bài Một - Ca sĩ")):
            self.assertEqual(self.run_main(), 0)
        self.assertIsNone(dm.mp3_problem(bad, 40))

    def test_next_candidate_is_used_after_unavailable_video_and_reason_is_reported(self):
        self.write_csv(self.csv, [self.song("AAA", "Bài Một"), self.song("BBB", "Bài Hai")])

        def search(ytdlp, query, count):
            if "Bài Một" in query:
                return [
                    {"id": "dead", "title": "Bài Một - Ca sĩ", "duration": 40, "channel": "K", "url": "https://www.youtube.com/watch?v=dead"},
                    {"id": "good", "title": "Bài Một - Ca sĩ lyrics", "duration": 41, "channel": "K", "url": "https://www.youtube.com/watch?v=good"},
                ], None
            return [{"id": "long", "title": "Bài Hai - Ca sĩ", "duration": 300, "channel": "K", "url": "https://www.youtube.com/watch?v=long"}], None

        with mock.patch.object(dm, "find_ytdlp", return_value=["yt-dlp"]), \
                mock.patch.object(dm, "fetch_audio", side_effect=self.fake_fetch(fail_ids=("dead",))), \
                mock.patch.object(dm, "search_youtube", side_effect=search):
            code = self.run_main()
        self.assertEqual(code, 1)
        self.assertTrue(any(p.name.startswith("AAA - ") for p in self.out.glob("*.mp3")))
        with self.failed.open(encoding="utf-8-sig", newline="") as fh:
            failed = list(csv.DictReader(fh))
        self.assertEqual([row["zingId"] for row in failed], ["BBB"])
        self.assertIn("lệch thời lượng", failed[0]["reason"])
        self.assertIn("300s", failed[0]["reason"])

    def test_retry_failed_only_reprocesses_failed_and_keeps_unprocessed_rows(self):
        self.write_csv(self.csv, [self.song("AAA", "Bài Một")])
        self.write_csv(self.failed, [self.song("AAA", "Bài Một"), self.song("BBB", "Bài Hai"), self.song("DDD", "Bài Bốn")],
                       extra=["reason"])
        with mock.patch.object(dm, "find_ytdlp", return_value=["yt-dlp"]), \
                mock.patch.object(dm, "fetch_audio", side_effect=self.fake_fetch()) as fetch, \
                mock.patch.object(dm, "search_youtube", side_effect=self.fake_search("Bài Một - Ca sĩ")):
            code = self.run_main("--retry-failed", "--limit", "1")
        self.assertEqual(code, 1)  # còn 2 bài chưa xử lý nên vẫn còn trong danh sách lỗi
        self.assertTrue(any(p.name.startswith("AAA - ") for p in self.out.glob("*.mp3")))
        with self.failed.open(encoding="utf-8-sig", newline="") as fh:
            remaining = [row["zingId"] for row in csv.DictReader(fh)]
        self.assertEqual(remaining, ["BBB", "DDD"])
        self.assertTrue(self.failed.with_name(self.failed.name + ".bak").exists())
        self.assertTrue(all("BBB" not in call.args[1] and "DDD" not in call.args[1] for call in fetch.call_args_list))

    def test_dry_run_downloads_nothing(self):
        self.write_csv(self.csv, [self.song("AAA", "Bài Một")])
        with mock.patch.object(dm, "find_ytdlp", return_value=["yt-dlp"]), \
                mock.patch.object(dm, "fetch_audio") as fetch:
            self.assertEqual(self.run_main("--dry-run"), 0)
        fetch.assert_not_called()
        self.assertEqual(list(self.out.glob("*.mp3")), [])


if __name__ == "__main__":
    unittest.main()
