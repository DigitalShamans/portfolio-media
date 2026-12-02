import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


ARTWORK_ID = 'e49e1825-7068-8099-b79b-6bfee297dee5'
SCRIPT = Path(__file__).resolve().parents[1] / 'scripts' / 'metadata' / 'migrate.py'


class PublicMetadataMigrationTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        subprocess.run(['git', 'init', '-q', str(self.root)], check=True)
        self.gallery('one', 'First', 'art.jpg')
        self.gallery('two', 'Second', 'copy.jpg')
        self.gallery('hidden', 'Private', 'private.jpg', layout='locked-gallery')
        self.write_json('_data/gallery_delivery.json', {
            'service_origin': 'https://media.example',
            'revision': 'a' * 40,
        })
        self.write_json('_data/public-webp-releases.json', {'releases': {}})
        self.write_json('_data/public-gallery-originals.json', {
            'galleries': {'one': {'art.jpg': {}}, 'two': {'copy.jpg': {}}},
        })
        subprocess.run(['git', '-C', str(self.root), 'add', '.'], check=True, capture_output=True)

    def gallery(self, slug, title, filename, layout='gallery'):
        self.write(f'galleries/{slug}/index.html', f'---\nlayout: {layout}\ngallery_title: "{title}"\n---\n')
        self.write_json(f'galleries/{slug}/gallery.json', [
            {'image': filename, 'artworkIds': [ARTWORK_ID], 'futureProperty': 'preserve'},
        ])
        self.write(f'galleries/{slug}/1440p/{Path(filename).stem}.webp', '')

    def write(self, name, content):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding='utf-8')
        return path

    def write_json(self, name, data):
        return self.write(name, json.dumps(data))

    def read_json(self, name):
        return json.loads((self.root / name).read_text(encoding='utf-8'))

    def run_migration(self, *args):
        return subprocess.run(
            [sys.executable, str(SCRIPT), '--repo', str(self.root), *args],
            capture_output=True, text=True,
        )

    def test_dry_run_apply_and_rerun_preserve_values(self):
        first_path = 'galleries/one/gallery.json'
        original_rows = self.read_json(first_path)
        result = self.run_migration()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('3 files proposed.', result.stdout)
        self.assertEqual(original_rows, self.read_json(first_path))
        self.assertFalse((self.root / 'artworks.json').exists())

        self.write_json('artworks.json', {'schemaVersion': 1, 'artworks': {ARTWORK_ID: {
            'tags': ['Curated label'],
            'fieldOrigins': {'title': {'source': 'manual', 'modifiedAt': '2026-01-01T12:00:00Z'}},
            'futureProperty': {'preserve': True},
        }}})
        reviewed = self.write_json('review.json', {
            'galleries': {'one': {'themes': {'value': ['Industrial'], 'source': 'visual'}}},
            'artworks': {ARTWORK_ID: {
                'tags': {'value': ['Proposed label'], 'source': 'visual'},
                'title': {'value': 'Proposed title', 'source': 'record'},
            }},
        })
        args = ('--reviewed', str(reviewed), '--write')
        result = self.run_migration(*args)
        self.assertEqual(result.returncode, 0, result.stderr)
        first = self.read_json(first_path)
        self.assertEqual(first['items'], original_rows)
        self.assertEqual(first['title'], 'First')
        self.assertEqual(first['themes'], ['Industrial'])
        self.assertNotEqual(first['galleryId'], self.read_json('galleries/two/gallery.json')['galleryId'])
        self.assertIsInstance(self.read_json('galleries/hidden/gallery.json'), list)
        catalogue = self.read_json('artworks.json')
        self.assertEqual(list(catalogue['artworks']), [ARTWORK_ID])
        record = catalogue['artworks'][ARTWORK_ID]
        self.assertEqual(record['tags'], ['Curated label'])
        self.assertNotIn('title', record)
        self.assertEqual(record['proposals']['title']['value'], 'Proposed title')
        self.assertEqual(record['proposals']['tags']['value'], ['Proposed label'])
        self.assertEqual(record['futureProperty'], {'preserve': True})
        self.assertEqual(len(record['media']), 4)

        files = [self.root / first_path, self.root / 'galleries/two/gallery.json', self.root / 'artworks.json']
        before = [path.read_bytes() for path in files]
        result = self.run_migration(*args)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('0 files updated.', result.stdout)
        self.assertEqual(before, [path.read_bytes() for path in files])

    def test_unapproved_values_stop_before_writing(self):
        reviewed = self.write_json('review.json', {'galleries': {'one': {
            'responsibilities': {'value': ['Inferred responsibility'], 'source': 'visual'},
        }}})
        result = self.run_migration('--write', '--reviewed', str(reviewed))
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('not eligible for public enrichment: responsibilities', result.stderr)
        self.assertFalse((self.root / 'artworks.json').exists())
        self.assertIsInstance(self.read_json('galleries/one/gallery.json'), list)
        self.write_json('_data/public-gallery-originals.json', {'galleries': {}})
        result = self.run_migration('--write')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('Unapproved public gallery image', result.stderr)
        self.assertFalse((self.root / 'artworks.json').exists())


if __name__ == '__main__':
    unittest.main()
