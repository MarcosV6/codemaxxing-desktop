import hashlib
import json
import shutil
import subprocess
import tempfile
import unittest
import wave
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

    def test_linked_generated_paths_and_exclusive_writes(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            outside = root / "precious.txt"
            outside.write_text("unchanged")
            project = root / "Project"
            project.mkdir()
            try:
                (project / "manifest.json.tmp").symlink_to(outside)
                (project / "linked.txt").symlink_to(outside)
            except OSError:
                self.skipTest("symlink unavailable")
            creator.save(project / "manifest.json", {"safe": True})
            self.assertEqual(outside.read_text(), "unchanged")
            with self.assertRaises(ValueError):
                creator.relative_file(project, "linked.txt")
            with self.assertRaises(ValueError):
                creator.save(project / "linked.txt", {"unsafe": True})
            with self.assertRaises(FileExistsError):
                creator.write_text_atomic(outside, "overwrite", replace=False)
            self.assertEqual(outside.read_text(), "unchanged")

    def test_cache_and_sampling(self):
        self.assertEqual(creator.evenly_spaced(list(range(12))), [0, 3, 6, 8, 11])
        with tempfile.TemporaryDirectory() as d:
            wav = Path(d) / "sample.wav"
            with wave.open(str(wav), "wb") as w:
                w.setnchannels(1); w.setsampwidth(2); w.setframerate(16000)
                w.writeframes(b"\x00\x00" * 16000)
            self.assertTrue(creator.valid_wav(wav))
            content = wav.read_bytes()
            wav.write_bytes(content[:-1000])
            self.assertFalse(creator.valid_wav(wav))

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
            frame = project / manifest["frames"][0]["file"]
            frame.write_bytes(b"")
            creator.main(["prepare", "--source", str(source), "--project", str(project), "--transcript-json", str(transcript)])
            manifest = creator.load(project / "manifest.json")
            self.assertTrue(creator.valid_frame(frame))
            self.assertEqual(manifest["frames"][0]["sha256"], creator.file_digest(frame))
            self.assertTrue(list(frame.parent.glob(frame.name + ".invalid-*")))
            original_manifest = creator.file_digest(project / "manifest.json")
            malformed = root / "malformed.json"
            creator.save(malformed, [{"start": "bad", "end": 3, "text": "bad"}])
            with self.assertRaises(ValueError):
                creator.main(["prepare", "--source", str(source), "--project", str(project), "--transcript-json", str(malformed)])
            self.assertEqual(creator.file_digest(project / "manifest.json"), original_manifest)
            creator.main(["prepare", "--source", str(source), "--project", str(project)])
            self.assertEqual(creator.load(project / "manifest.json")["transcript"], manifest["transcript"])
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
            saved_episode = creator.file_digest(review / "YouTube.mp4")
            draft = review / "Upload-draft.txt"
            draft.write_text("User edited draft", encoding="utf-8")
            (review / "Short-01.mp4").write_bytes(b"broken")
            creator.main(["render", "--project", str(project), "--resume"])
            self.assertAlmostEqual(creator.duration(creator.probe(review / "Short-01.mp4")), 2, delta=.3)
            self.assertEqual(creator.file_digest(review / "YouTube.mp4"), saved_episode)
            self.assertEqual(draft.read_text(encoding="utf-8"), "User edited draft")
            self.assertTrue(list(review.glob("Short-01.mp4.invalid-*")))
            with self.assertRaises(ValueError):
                creator.main(["render", "--project", str(project), "--resume", "--crop-shorts"])
            with self.assertRaises(ValueError):
                creator.main(["plan", "--project", str(project), "--endpoint",
                              "http://127.0.0.1:8080/v1", "--model", "mock-qwen4"])


    @unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "FFmpeg required")
    def test_brief_limits_and_late_frames(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d)
            source = p / "dummy.mp4"
            source.write_bytes(b"synthetic only")
            frame = p / "frame.jpg"
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "color=c=blue:s=160x90", "-frames:v", "1", str(frame)], check=True)
            stat = source.stat()
            creator.save(p / "manifest.json", {"version":creator.VERSION,"source":str(source),"fingerprint":[stat.st_size,stat.st_mtime_ns],"duration":120,"status":"prepared","transcript":[],"frames":[{"time": i*10+5,"file":frame.name,"sha256":creator.file_digest(frame)} for i in range(12)]})
            calls=[]
            def model(base,name,parts):
                calls.append(parts)
                if isinstance(parts,list):
                    self.assertTrue(any(part.get("text") == "Frame at 115s" for part in parts))
                    return {"clips":[{"start":5,"end":90,"title":"long"},{"start":95,"end":115,"title":"short"}]}
                self.assertIn("ONLY 30 second clip; no full episode",parts)
                self.assertIn("Requested format: shorts",parts)
                return {"episode":[0],"shorts":[0]}
            argv=["plan","--project",str(p),"--endpoint","http://127.0.0.1:8080/v1","--model","fixture","--vision","--window","120","--brief","ONLY 30 second clip; no full episode"]
            with patch.object(creator,"chat",side_effect=model), self.assertRaisesRegex(ValueError,"violates requested"):
                creator.main(argv)
            self.assertFalse((p / "edit-plan.json").exists())
            with patch.object(creator,"chat",return_value={"shorts":[1],"episode":[]}):
                creator.main(argv)
            result=creator.load(p / "edit-plan.json")
            self.assertEqual(result["constraints"]["max_short_seconds"],30)
            self.assertEqual(result["episode"],[])
            self.assertEqual(result["shorts"][0]["start"],95)


if __name__ == "__main__":
    unittest.main()
