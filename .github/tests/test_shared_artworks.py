import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import shared_artworks


class SharedArtworkTests(unittest.TestCase):
    def setUp(self):
        private = tempfile.TemporaryDirectory()
        self.addCleanup(private.cleanup)
        self.root = Path(private.name)
        self.uid = "abcd1234-3333-4444-5555-123456789abc"
        self.binding = dict(sourceGallery="archive", deliveryGallery="owner", original="same.jpg",
                            galleries=["owner", "curated"])
        self.delivery = dict(shared_artworks={self.uid: self.binding},
                             gallery_original_sources={"curated": {"same.jpg": "owner"}})
        for slug in self.binding["galleries"]:
            gallery = self.root / "galleries" / slug
            (gallery / "1440p").mkdir(parents=True)
            entry = {"image": "first.jpg", "compare": "same.jpg", "artworkIds": [None, self.uid]}
            (gallery / "gallery.json").write_text(json.dumps({"items": [entry]}))
        self.fallback = self.root / "galleries/owner/1440p/same.webp"
        self.fallback.write_bytes(b"fixture")

    def test_initial_fallback_is_exact_and_requires_both_avifs_on_conversion(self):
        jpg, webp = "a"*40, "b"*40
        pair = {"original": "original.jpg", "preview": "preview.webp"}
        check = shared_artworks.check_delivery
        with self.assertRaises(ValueError):
            check(self.binding, pair, jpg, webp, False)
        self.binding["initialFallback"] = {"jpgRevision": jpg, "webpBlob": webp}
        check(self.binding, pair, jpg, webp, False)
        for args in ((pair, webp, webp, False), (pair, jpg, jpg, False), (pair, jpg, webp, True),
                     (dict(pair, avif="preview.avif"), jpg, webp, False), ({"original": "a"}, jpg, webp, False)):
            with self.assertRaises(ValueError):
                check(self.binding, *args)
        check(self.binding, dict(pair, avif="preview.avif", originalAvif="full.avif"), webp, jpg, True)

    def test_approved_links_filter_only_registered_routes(self):
        routes = {"4k/" + self.uid + ".avif": dict(artworkId=self.uid, original="same.jpg", sha256="hash", blob="blob")}
        links = {"originalAvif": dict(path="galleries/AVIF/archive/4k/same.avif", sha256="hash", blob="blob"),
                 "avif": None, "png": dict(path="galleries/PNG/archive/same.png")}
        images = {"preview": "existing", "originalAvif": "allowed", "avif": "old"}
        def apply():
            shared_artworks.apply_links({"renditions": links}, self.uid, "owner", "same.jpg",
                                        images, routes, {}, self.delivery)
        apply()
        self.assertEqual(images, {"preview": "existing", "originalAvif": "allowed"})
        links["originalAvif"]["blob"] = "stale"
        with self.assertRaises(ValueError):
            apply()
        links["originalAvif"]["path"] = "protected/private.avif"
        with self.assertRaises(ValueError):
            apply()
        links.clear()
        links["original"] = None
        with self.assertRaises(ValueError):
            apply()

    def test_membership_is_derived_even_if_owner_no_longer_displays_the_art(self):
        (self.root / "galleries/owner/gallery.json").write_text("[]")
        new = self.root / "galleries/third/gallery.json"
        new.parent.mkdir()
        new.write_text(json.dumps([{"image": "same.jpg", "artworkIds": [self.uid]}]))
        self.binding["galleries"] = ["retired"]
        result = shared_artworks.sources(self.root, self.delivery)
        self.assertEqual(result, {("curated", "same.jpg"): "owner", ("third", "same.jpg"): "owner"})
        self.assertEqual(result.stored["owner"]["same.jpg"], self.uid)
        new.write_text("[]")
        (self.root / "galleries/curated/gallery.json").write_text("[]")
        self.assertFalse(shared_artworks.sources(self.root, self.delivery))

    def test_new_shared_selection_uses_catalogue_file_and_requires_public_approval(self):
        self.delivery = {}
        media = [{"role": "preview", "url": "/galleries/owner/1440p/same.webp"}]
        (self.root / "artworks.json").write_text(json.dumps({"artworks": {self.uid: {"media": media}}}))
        with self.assertRaisesRegex(ValueError, "No approved original"):
            shared_artworks.sources(self.root, self.delivery)
        approval = self.root / "_data/public-gallery-originals.json"
        approval.parent.mkdir()
        approval.write_text(json.dumps({"galleries": {"owner": {"same.jpg": {"blob": "a"*40}}}}))
        result = shared_artworks.sources(self.root, self.delivery)
        self.assertEqual(result["curated", "same.jpg"], "owner")

    def test_owner_from_uuid_even_when_only_the_curated_gallery_lists_it(self):
        (self.root / "galleries/owner/gallery.json").write_text("[]")
        media = [{"role": "preview", "url": "/galleries/owner/1440p/same.webp?rev=a"}]
        catalogue = self.root / "artworks.json"
        catalogue.write_text(json.dumps({"artworks": {self.uid: {"media": media}}}))
        approval = self.root / "_data/public-gallery-originals.json"
        approval.parent.mkdir()
        approval.write_text(json.dumps({"galleries": {"owner": {"same.jpg": {"blob": "a"*40}}}}))
        pin = {"initialFallback": {"jpgRevision": "a"*40, "webpBlob": "b"*40}}
        delivery = {"artwork_exceptions": {self.uid: pin}}
        owners = shared_artworks.sources(self.root, delivery)
        self.assertEqual(owners["curated", "same.jpg"], "owner")
        self.assertEqual(owners.bindings[self.uid]["initialFallback"], pin["initialFallback"])
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            shared_artworks.sources(self.root, dict(delivery, **self.delivery))
        media.append({"role": "preview", "url": "/galleries/curated/1440p/same.webp"})
        catalogue.write_text(json.dumps({"artworks": {self.uid: {"media": media}}}))
        with self.assertRaisesRegex(ValueError, "ambiguous"):
            shared_artworks.sources(self.root, delivery)

    def test_explicit_placement_only(self):
        result = shared_artworks.sources(self.root, self.delivery)
        self.assertEqual(result, {("owner", "same.jpg"): "owner", ("curated", "same.jpg"): "owner"})

    def test_reject_same_filename_different_uuid(self):
        self.delivery["shared_artworks"] = {"b" + self.uid[1:]: self.binding}
        with self.assertRaises(ValueError):
            shared_artworks.sources(self.root, self.delivery)

    def test_missing_independent_preview(self):
        self.fallback.unlink()
        with self.assertRaises(ValueError):
            shared_artworks.sources(self.root, self.delivery)

    def test_protected_source(self):
        self.binding["sourceGallery"] = "hb-rzstart"
        with self.assertRaises(ValueError):
            shared_artworks.sources(self.root, self.delivery)

    def test_conflicting_second_placement(self):
        manifest = self.root / "galleries/curated/gallery.json"
        doc = json.loads(manifest.read_text())
        doc["items"].append({"image": "same.jpg", "artworkIds": [None]})
        manifest.write_text(json.dumps(doc))
        with self.assertRaises(ValueError):
            shared_artworks.sources(self.root, self.delivery)

    def test_reject_duplicate_in_consumer(self):
        (self.root / "galleries/curated/1440p/same.webp").write_bytes(b"fixture")
        with self.assertRaises(ValueError):
            shared_artworks.sources(self.root, self.delivery)

    def test_retained_preview_is_distinct_pinned_and_never_used_for_delivery(self):
        old = "c" + self.uid[1:]
        path = self.root / "galleries/curated/1440p/same.webp"
        path.write_bytes(b"old framing")
        pin = {"artworkId": old, "sha256": hashlib.sha256(path.read_bytes()).hexdigest()}
        self.delivery = {"artwork_exceptions": {self.uid: {"retainedPreviews": {"curated": pin}}}}
        approval = self.root / "_data/public-gallery-originals.json"
        approval.parent.mkdir()
        approval.write_text(json.dumps({"galleries": {"owner": {"same.jpg": {"blob": "a"*40}}}}))
        media = [{"role": "preview", "url": "/galleries/curated/1440p/same.webp"}]
        catalogue = self.root / "artworks.json"
        current = [{"role": "preview", "url": "/galleries/owner/1440p/same.webp"}]
        catalogue.write_text(json.dumps({"artworks": {old: {"media": media}, self.uid: {"media": current}}}))
        result = shared_artworks.sources(self.root, self.delivery)
        self.assertEqual(result["curated", "same.jpg"], "owner")
        path.write_bytes(b"substitution")
        with self.assertRaises(ValueError):
            shared_artworks.sources(self.root, self.delivery)
        path.write_bytes(b"old framing")
        pin["artworkId"] = self.uid
        with self.assertRaises(ValueError):
            shared_artworks.sources(self.root, self.delivery)
        pin["artworkId"] = old
        self.fallback.write_bytes(path.read_bytes())
        with self.assertRaises(ValueError):
            shared_artworks.sources(self.root, self.delivery)
        self.fallback.write_bytes(b"fixture")
        catalogue.write_text(json.dumps({"artworks": {}}))
        with self.assertRaises(ValueError):
            shared_artworks.sources(self.root, self.delivery)

    def test_retired_alias_requires_complete_owner_checks(self):
        owners = shared_artworks.sources(self.root, self.delivery)
        required = {"1440p/same.webp", "1440p/same.avif", "4k/same.avif"}
        self.assertEqual(shared_artworks.audit_sources({"curated": {"1440p/same.webp"}}, owners),
                         {"owner": required})
        self.assertEqual(shared_artworks.audit_sources({"curated": {"1440p/other.webp"}}, owners),
                         {"curated": {"1440p/other.webp"}})
        self.assertEqual(shared_artworks.audit_sources({"curated": None}, owners),
                         {"curated": None, "owner": required})
