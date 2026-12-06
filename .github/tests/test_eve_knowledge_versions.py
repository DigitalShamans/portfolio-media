import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("eve_versions", ROOT / ".github/scripts/eve-knowledge-versions.py")
versions = importlib.util.module_from_spec(spec)
spec.loader.exec_module(versions)


class KnowledgeVersionsTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        (self.root / "_data").mkdir()
        subprocess.run(["git", "init", "-q", str(self.root)], check=True)
        for key, (_, path) in versions.COMPONENTS.items():
            (self.root / path).write_bytes((ROOT / path).read_bytes())
        registry = {"schemaVersion": 1, "components": {
            key: [{"version": "0.01", "date": "2026-01-01",
                   "blob": versions.blob(self.root, path), "summary": "Baseline"}]
            for key, (_, path) in versions.COMPONENTS.items()}}
        (self.root / versions.REGISTRY).write_text(json.dumps(registry), encoding="utf-8")
        (self.root / versions.CHANGELOG).write_text(versions.render_changelog(registry), encoding="utf-8")

    def change(self, key):
        path = self.root / versions.COMPONENTS[key][1]
        path.write_text(path.read_text(encoding="utf-8") + "\n", encoding="utf-8")

    def test_baseline_and_independent_version_increment(self):
        versions.validate(self.root)
        for changed in ("pageCommentaryStudio", "pageCommentaryPersonal"):
            before = versions.validate(self.root)
            self.change(changed)
            with self.assertRaisesRegex(ValueError, changed + ": content changed"):
                versions.validate(self.root)
            self.assertEqual(versions.record(self.root, changed, "Improve dialogue"), "0.02")
            after = versions.validate(self.root)
            for key, entries in before["components"].items():
                if key != changed:
                    self.assertEqual(after["components"][key], entries)
            with self.assertRaisesRegex(ValueError, "has not changed"):
                versions.record(self.root, changed, "No change")

    def test_changelog_and_personality_are_validated(self):
        (self.root / versions.CHANGELOG).write_text("wrong", encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "not synchronized"):
            versions.validate(self.root)
        path = self.root / versions.COMPONENTS["personality"][1]
        data = json.loads(path.read_text(encoding="utf-8"))
        data["repeatSets"] = [[]]
        path.write_text(json.dumps(data), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "rotation sets"):
            versions.record(self.root, "personality", "Invalid rotation")

    def test_base_history_cannot_be_rewritten(self):
        subprocess.run(["git", "add", "."], cwd=self.root, check=True)
        subprocess.run(["git", "-c", "user.name=Test", "-c", "user.email=test@example.test",
                        "commit", "-qm", "baseline"], cwd=self.root, check=True)
        self.change("galleryCommentary")
        versions.record(self.root, "galleryCommentary", "Add explanation")
        versions.validate(self.root, "HEAD")
        path = self.root / versions.REGISTRY
        registry = json.loads(path.read_text(encoding="utf-8"))
        registry["components"]["galleryCommentary"][0]["summary"] = "Rewritten"
        path.write_text(json.dumps(registry), encoding="utf-8")
        (self.root / versions.CHANGELOG).write_text(versions.render_changelog(registry), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "append-only"):
            versions.validate(self.root, "HEAD")

    def test_real_repository_baseline(self):
        versions.validate(ROOT)

    def test_version_carry(self):
        self.assertEqual(versions.version_at(99), "0.99")
        self.assertEqual(versions.version_at(100), "1.00")
