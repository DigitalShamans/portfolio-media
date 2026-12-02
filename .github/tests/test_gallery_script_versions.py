import hashlib
import importlib.util
import json
from pathlib import Path, PurePosixPath
import tempfile
import unittest
from unittest.mock import patch


SCRIPT = Path(__file__).resolve().parents[1] / 'scripts/generate-gallery-asset-versions.py'
spec = importlib.util.spec_from_file_location('gallery_versions', SCRIPT)
versions = importlib.util.module_from_spec(spec)
spec.loader.exec_module(versions)


class GalleryScriptVersionsTests(unittest.TestCase):
    def test_revision_tracks_only_viewer_bytes(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            viewer = root / 'galleries/gallery-viewer.js'
            viewer.parent.mkdir()
            viewer.write_bytes(b'first revision')
            with patch.object(versions, 'ROOT', root):
                expected = hashlib.sha256(b'first revision').hexdigest()
                self.assertEqual(versions.gallery_script_versions(), {'viewer': expected})
                (root / 'unrelated.txt').write_text('unrelated edit')
                self.assertEqual(versions.gallery_script_versions(), {'viewer': expected})
                viewer.write_bytes(b'second revision')
                self.assertEqual(versions.gallery_script_versions(), {
                    'viewer': hashlib.sha256(b'second revision').hexdigest()
                })

    def test_published_gallery_and_homepage_share_the_same_image_links(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            origin = 'https://media.example'
            manifest = PurePosixPath('galleries/example/gallery.json')
            (root / manifest.parent).mkdir(parents=True)
            (root / manifest).write_text('[{"image":"First.jpg","compare":"Compare.jpg"}]')
            (root / '_data').mkdir()
            (root / '_data/gallery_delivery.json').write_text(json.dumps({
                'revision': 'a' * 40, 'service_origin': origin, 'gallery_revisions': {'example': 'b' * 40},
            }))
            (root / '_data/portfolio.json').write_text('{"recent": []}')
            webps = {f'/galleries/example/1440p/{name}.webp': name for name in ('First', 'Compare')}
            with patch.object(versions, 'ROOT', root):
                delivery = versions.gallery_versions({manifest: 'manifest'}, webps, {'example': {'First.jpg': 'c' * 40}})
                images = delivery['example']['images']
                self.assertEqual(images['First.jpg'], {
                    'preview': '/galleries/example/1440p/First.webp?v=First',
                    'original': f'{origin}/public-replacements/example/{"c" * 40}/First.jpg',
                })
                self.assertEqual(images['Compare.jpg']['original'], f'{origin}/public-media/{"b" * 40}/example/Compare.jpg')
                self.assertEqual(versions.portfolio_gallery_preloads(delivery)['example'], [
                    {'name': 'First.jpg', **images['First.jpg']},
                ])

    def test_artwork_catalogue_and_gallery_revisions_change_independently_of_style_and_images(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for path, text in {
                '_data/gallery_commentary.json': '{}', '_data/page_commentary.json': '{}',
                '_data/portfolio.json': '{"recent": []}', 'assets/gallery-commentary-topics.liquid': 'topics',
                'artworks.json': '{"schemaVersion": 1, "artworks": {}}',
                'galleries/example/index.html': '---\nlayout: gallery\ngallery_scroll_ease: 1\n---\nFirst layout body',
            }.items():
                target = root / path
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text(text, encoding='utf-8')
            gallery = {'example': {'gallery.json': 'first', 'images': {}}}
            with patch.object(versions, 'ROOT', root):
                before = versions.portfolio_metadata_versions(gallery)
                (root / 'assets/site.css').write_text('css change', encoding='utf-8')
                (root / 'galleries/example/index.html').write_text(
                    '---\nlayout: gallery\ngallery_scroll_ease: 2\n---\nSecond layout body', encoding='utf-8')
                gallery['example']['images']['item.png'] = 'another preview'
                self.assertEqual(versions.portfolio_metadata_versions(gallery), before)
                gallery['example']['gallery.json'] = 'second'
                after_gallery_edit = versions.portfolio_metadata_versions(gallery)
                self.assertEqual(after_gallery_edit['artworks'], before['artworks'])
                self.assertNotEqual(after_gallery_edit['topics'], before['topics'])
                (root / 'artworks.json').write_text('{"schemaVersion": 1, "artworks": {"example": {}}}', encoding='utf-8')
                after_artwork_edit = versions.portfolio_metadata_versions(gallery)
                self.assertNotEqual(after_artwork_edit['artworks'], after_gallery_edit['artworks'])
                self.assertEqual(after_artwork_edit['topics'], after_gallery_edit['topics'])
