import hashlib
import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import creator


class CreatorTest(unittest.TestCase):
    def test_endpoint(self):
        self.assertEqual(creator.endpoint("http://127.0.0.1:8080/v1/"), "http://127.0.0.1:8080/v1")
        for url in ("https://api.example.com/v1", "http://localhost.example.com:8080/v1",
                    "http://127.0.0.1:8080/v1?token=x", "http://user@127.0.0.1:8080/v1",
                    "http://127.0.0.1:8080/elsewhere"):
            with self.assertRaises(ValueError):
                creator.endpoint(url)

    def test_validation(self):
        self.assertEqual(creator.parse_json('<think>Ignore</think>\n```json\n{"ok":true}\n```'), {"ok": True})
        for s, e in [(None, 2), (-1, 2), (2, 1), (0, 100), (float("nan"), 2), (2, 2.001)]:
            with self.assertRaises((ValueError, TypeError)):
                creator.candidate({"start": s, "end": e, "title": "test"}, 0, 5)
        with tempfile.TemporaryDirectory() as d:
            with self.assertRaises(ValueError):
                creator.relative_file(Path(d), "../escape")

    @unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "FFmpeg required")
    def test_workflow(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            source = root / "synthetic-input.mp4"
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i",
                            "color=c=blue:s=320x180:r=30:d=6", "-f", "lavfi", "-i",
                            "anullsrc=r=48000:cl=stereo", "-t", "6", "-c:v", "libx264",
                            "-c:a", "aac", "-threads", "2", str(source)], check=True)
            original_hash = hashlib.sha256(source.read_bytes()).hexdigest()
            transcript = root / "speech.json"
            creator.save(transcript, [{"start": 1, "end": 3, "text": "Synthetic test marker only"}])
            project = root / "Project with spaces"
            creator.main(["prepare", "--source", str(source), "--project", str(project),
                          "--transcript-json", str(transcript)])
            manifest = creator.load(project / "manifest.json")
            self.assertEqual(manifest["status"], "prepared")
            self.assertTrue(manifest["frames"])
            self.assertEqual(len(manifest["audio_tracks"]), 1)
            calls = []
            def model(base, name, parts):
                calls.append(parts)
                if isinstance(parts, list):
                    self.assertTrue(any(x["type"] == "image_url" for x in parts))
                    return {"clips":[{"start": 1, "end": 3, "title": "<Synthetic clip>",
                                      "reason":"marker"},
                                     {"start":-1,"end":3,"title":"invalid"}]}
                return {"shorts":[0, 0, 99], "episode":[0], "title":"Test & review", "description":"Fake model"}
            with patch.object(creator, "chat", side_effect=model):
                creator.main(["plan", "--project", str(project), "--endpoint",
                              "http://127.0.0.1:8080/v1", "--model", "mock-qwen4", "--vision"])
            self.assertEqual(len(calls), 2)
            plan = creator.load(project / "edit-plan.json")
            self.assertEqual(len(plan["shorts"]), 1)
            creator.main(["render", "--project", str(project)])
            review = project / "Review"
            for name, dims in [("Short-01.mp4", (1080,1920)), ("YouTube.mp4", (1920,1080))]:
                info = creator.probe(review / name)
                stream = next(s for s in info["streams"] if s["codec_type"] == "video")
                self.assertEqual((stream["width"],stream["height"]), dims)
                self.assertTrue(any(s["codec_type"]=="audio" for s in info["streams"]))
                self.assertAlmostEqual(creator.duration(info), 2, delta=.3)
            self.assertTrue((review / "Thumbnail-frame.jpg").is_file())
            self.assertIn("&lt;Synthetic clip&gt;", (review / "START-HERE.html").read_text())
            self.assertNotIn("<Synthetic clip>", (review / "START-HERE.html").read_text())
            self.assertIn("Save selected clips as JSON", (review / "START-HERE.html").read_text())
            self.assertIn("00:00", (review / "Upload-draft.txt").read_text())
            self.assertEqual(hashlib.sha256(source.read_bytes()).hexdigest(), original_hash)
            with self.assertRaises(FileExistsError):
                creator.main(["render", "--project", str(project)])
            with self.assertRaises(ValueError):
                creator.main(["plan", "--project", str(project), "--endpoint",
                              "http://127.0.0.1:8080/v1", "--model", "mock-qwen4"])


if __name__ == "__main__":
    unittest.main()
