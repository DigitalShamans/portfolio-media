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
