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
        registry["components"][versions.ARCHIVED_GALLERY] = [{
            "version": "0.01", "date": "2026-01-01", "blob": "a" * 40, "summary": "Historical baseline",
        }]
        (self.root / versions.REGISTRY).write_text(json.dumps(registry), encoding="utf-8")
        (self.root / versions.CHANGELOG).write_text(versions.render_changelog(registry), encoding="utf-8")
        self.commit("baseline")

    def commit(self, message):
        subprocess.run(["git", "add", "."], cwd=self.root, check=True)
        subprocess.run(["git", "-c", "user.name=Test", "-c", "user.email=test@example.test",
                        "commit", "-qm", message], cwd=self.root, check=True)
        return subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=self.root, text=True).strip()

    def change(self, key):
        path = self.root / versions.COMPONENTS[key][1]
        path.write_text(path.read_text(encoding="utf-8") + "\n", encoding="utf-8")

    def test_baseline_and_independent_version_increment(self):
        versions.validate(self.root)
        for changed in ("pageCommentaryStudio", "pageCommentaryPersonal", "galleryCommentaryStudio", "galleryCommentaryPersonal"):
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
        baseline = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=self.root, text=True).strip()
        self.change("galleryCommentaryStudio")
        versions.record(self.root, "galleryCommentaryStudio", "Add explanation")
        versions.validate(self.root, "HEAD")
        path = self.root / versions.REGISTRY
        registry = json.loads(path.read_text(encoding="utf-8"))
        registry["components"]["galleryCommentaryStudio"][0]["summary"] = "Rewritten"
        path.write_text(json.dumps(registry), encoding="utf-8")
        (self.root / versions.CHANGELOG).write_text(versions.render_changelog(registry), encoding="utf-8")
        versions.validate(self.root)
        with self.assertRaisesRegex(ValueError, "append-only"):
            versions.validate(self.root, "HEAD")
        self.commit("Unpublished history rewrite")
        self.change("pageCommentaryPersonal")
        versions.record(self.root, "pageCommentaryPersonal", "Subsequent change")
        versions.validate(self.root, "HEAD")
        with self.assertRaisesRegex(ValueError, "append-only"):
            versions.validate(self.root, baseline)

    def test_split_validates_against_a_pre_split_publication_and_keeps_shared_history(self):
        path = self.root / versions.REGISTRY
        split = versions.read_json(path)
        legacy = versions.read_json(path)
        for key in versions.GALLERY_COMMENTARY:
            del legacy["components"][key]
        path.write_text(json.dumps(legacy), encoding="utf-8")
        base = self.commit("Pre-split registry")
        path.write_text(json.dumps(split), encoding="utf-8")
        versions.validate(self.root, base)

        self.change("galleryCommentaryPersonal")
        self.assertEqual(versions.record(self.root, "galleryCommentaryPersonal", "Revise the pending baseline", base), "0.01")
        updated = versions.validate(self.root, base)
        self.assertEqual(updated["components"]["galleryCommentaryStudio"], split["components"]["galleryCommentaryStudio"])

        updated["components"][versions.ARCHIVED_GALLERY][0]["summary"] = "Rewritten"
        path.write_text(json.dumps(updated), encoding="utf-8")
        (self.root / versions.CHANGELOG).write_text(versions.render_changelog(updated), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "archived and cannot be changed"):
            versions.validate(self.root, base)

    def test_artwork_dialogue_can_reuse_gallery_turns_in_the_same_portfolio(self):
        key = "galleryCommentaryStudio"
        path = self.root / versions.COMPONENTS[key][1]
        gallery = versions.read_json(path)["hb-egypt"]
        versions.validate_gallery_commentary({"hb-egypt": gallery}, path)
        gallery["artworks"][0]["context"]["dialogue"]["start"]["choices"][0]["to"] = "other-portfolio-turn"
        with self.assertRaisesRegex(ValueError, "missing turn 'other-portfolio-turn'"):
            versions.validate_gallery_commentary({"hb-egypt": gallery}, path)

    def test_dialogue_choices_resolve_even_on_pages_outside_the_site(self):
        key = "pageCommentaryStudio"
        path = self.root / versions.COMPONENTS[key][1]
        dialogue = {
            "start": {"choices": [{"label": "What roles are available?", "to": "roles"}]},
            "roles": {"reply": "See our job listings.", "choices": [{"label": "Go back", "to": "start"}]},
        }
        source = {"jobs": {"label": "Jobs", "note": "Ask about open roles.", "dialogue": dialogue}}
        path.write_text(json.dumps(source), encoding="utf-8")
        self.assertEqual(versions.record(self.root, key, "Edit Jobs dialogue"), "0.02")
        versions.validate(self.root, "HEAD")
        dialogue["start"]["choices"][0]["to"] = "roels"
        path.write_text(json.dumps(source), encoding="utf-8")
        for check in (lambda: versions.record(self.root, key, "Edit Jobs dialogue"),
                      lambda: versions.validate(self.root, "HEAD")):
            with self.assertRaisesRegex(ValueError, "jobs / start: .*missing turn 'roels'"):
                check()
        del dialogue["start"]
        path.write_text(json.dumps(source), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "jobs: dialogue needs a start turn"):
            versions.validate(self.root, "HEAD")

    def test_authored_follow_up_reply_does_not_enter_the_random_pool(self):
        personality = {
            "openingPrefix": "Hi! ", "collapsedText": "Ask me.",
            "openingLines": ["First greeting", "Second greeting"],
            "repeatSets": [["Question", "Another greeting", "Evening greeting"]],
            "followUps": {"Question": "Reply"},
        }
        versions.validate_personality(personality)
        personality["repeatSets"][0].append("Reply")
        with self.assertRaisesRegex(ValueError, "replies must be reserved"):
            versions.validate_personality(personality)

    def test_pending_revision_is_replaced_and_can_be_reverted(self):
        key = "pageCommentaryStudio"
        path = self.root / versions.COMPONENTS[key][1]
        original = path.read_bytes()
        subprocess.run(["git", "update-ref", "refs/remotes/origin/main", "HEAD"], cwd=self.root, check=True)
        self.change(key)
        self.assertEqual(versions.record(self.root, key, "Initial draft"), "0.02")
        self.change(key)
        self.assertEqual(versions.record(self.root, key, "Second draft"), "0.02")
        self.commit("Save draft")
        self.change(key)
        self.assertEqual(versions.record(self.root, key, "Final draft"), "0.02")
        registry = versions.validate(self.root, "origin/main")
        self.assertEqual([entry["summary"] for entry in registry["components"][key]], ["Baseline", "Final draft"])
        path.write_bytes(original)
        self.assertEqual(versions.record(self.root, key, "Revert draft"), "0.01")
        self.assertEqual(len(versions.validate(self.root, "origin/main")["components"][key]), 1)

    def test_multiple_revisions_require_snapshots_retained_by_publication(self):
        key = "pageCommentaryPersonal"
        base = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=self.root, text=True).strip()
        self.change(key)
        self.assertEqual(versions.record(self.root, key, "First change"), "0.02")
        self.commit("v0.02 snapshot")
        self.change(key)
        self.assertEqual(versions.record(self.root, key, "Second change"), "0.03")
        self.commit("v0.03 snapshot")
        versions.validate(self.root, base)
        subprocess.run(["git", "reset", "--soft", base], cwd=self.root, check=True)
        self.commit("Squashed changes")
        with self.assertRaisesRegex(ValueError, r"v0\.02 has no committed source snapshot"):
            versions.validate(self.root, base)

    def test_real_repository_baseline(self):
        versions.validate(ROOT)

    def test_version_carry(self):
        self.assertEqual(versions.version_at(99), "0.99")
        self.assertEqual(versions.version_at(100), "1.00")
