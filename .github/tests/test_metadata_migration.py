import json
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch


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

    def test_site_previews_only_add_published_media(self):
        delivery_path = '_data/gallery_delivery.json'
        self.write_json(delivery_path, {**self.read_json(delivery_path), 'public_mode': 'site-previews'})
        result = self.run_migration('--write')
        self.assertEqual(result.returncode, 0, result.stderr)
        record = self.read_json('artworks.json')['artworks'][ARTWORK_ID]
        self.assertEqual(record['media'], [
            {'role': 'preview', 'url': '/galleries/one/1440p/art.webp'},
            {'role': 'preview', 'url': '/galleries/two/1440p/copy.webp'},
        ])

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
            'fieldOrigins': {
                'title': {'source': 'manual', 'modifiedAt': '2026-01-01T12:00:00Z'},
                'caption': {'source': 'manual', 'modifiedAt': '2026-01-01T12:00:00Z'},
            },
            'futureProperty': {'preserve': True},
        }}})
        reviewed = self.write_json('review.json', {
            'galleries': {'one': {
                'themes': {'value': ['Industrial'], 'source': 'visual'},
                'workPlatforms': {'value': ['Meta Quest 3'], 'source': 'record'},
            }},
            'artworks': {ARTWORK_ID: {
                'tags': {'value': ['Proposed label'], 'source': 'visual'},
                'title': {'value': 'Proposed title', 'source': 'record'},
                'caption': {'value': 'Public caption proposal', 'source': 'record'},
                'project': {'value': 'Verified project', 'source': 'record'},
                'engine': {'value': 'Unreal Engine 4', 'source': 'record'},
                'platforms': {'value': ['Oculus VR', 'Windows'], 'source': 'record'},
                'artStyle': {'value': 'Stylised', 'source': 'visual'},
            }},
        })
        args = ('--reviewed', str(reviewed), '--write')
        result = self.run_migration(*args)
        self.assertEqual(result.returncode, 0, result.stderr)
        first = self.read_json(first_path)
        self.assertEqual(first['items'], original_rows)
        self.assertEqual(first['title'], 'First')
        self.assertEqual(first['themes'], ['Industrial'])
        self.assertEqual(first['platforms'], ['Meta Quest 3'])
        self.assertNotIn('workPlatforms', first)
        self.assertEqual(first['platformEvidence']['roles'], {'Meta Quest 3': ['work']})
        self.assertNotEqual(first['galleryId'], self.read_json('galleries/two/gallery.json')['galleryId'])
        self.assertIsInstance(self.read_json('galleries/hidden/gallery.json'), list)
        catalogue = self.read_json('artworks.json')
        self.assertEqual(list(catalogue['artworks']), [ARTWORK_ID])
        record = catalogue['artworks'][ARTWORK_ID]
        self.assertEqual(record['tags'], ['Curated label'])
        self.assertNotIn('title', record)
        self.assertNotIn('caption', record)
        self.assertNotIn('notes', record)
        self.assertEqual(record['proposals']['caption']['value'], 'Public caption proposal')
        self.assertEqual(record['project'], 'Verified project')
        self.assertEqual(record['engine'], 'Unreal Engine 4')
        self.assertEqual(record['platforms'], ['Oculus VR', 'Windows'])
        self.assertNotIn('workPlatforms', record)
        self.assertEqual(record['artStyle'], 'Stylised')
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

        reviewed = self.write_json('review.json', {'artworks': {ARTWORK_ID: {
            'notes': {'value': 'Retired fixture note', 'source': 'record'},
        }}})
        result = self.run_migration('--write', '--reviewed', str(reviewed))
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('not eligible for public enrichment: notes', result.stderr)
        self.assertFalse((self.root / 'artworks.json').exists())

        self.write_json('_data/public-gallery-originals.json', {'galleries': {}})
        result = self.run_migration('--write')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('Unapproved public gallery image', result.stderr)
        self.assertFalse((self.root / 'artworks.json').exists())

    def test_refreshed_media_uses_current_paths_and_keeps_shared_immutable_urls(self):
        result = self.run_migration('--write')
        self.assertEqual(result.returncode, 0, result.stderr)
        catalogue = self.read_json('artworks.json')
        artwork = catalogue['artworks'][ARTWORK_ID]
        artwork['fieldOrigins']['media']['modifiedAt'] = '2026-01-01T12:00:00Z'
        artwork['fieldOrigins']['media']['futureProperty'] = 'preserve'
        shared_sources = [source for source in artwork['media'] if '/two/' in source['url']]
        shared_sources[1]['futureProperty'] = 'preserve'
        self.write_json('artworks.json', catalogue)

        gallery = self.read_json('galleries/one/gallery.json')
        gallery['items'][0]['image'] = 'renamed.jpg'
        self.write_json('galleries/one/gallery.json', gallery)
        self.write('galleries/one/1440p/renamed.webp', '')
        approvals = self.read_json('_data/public-gallery-originals.json')
        approvals['galleries']['one']['renamed.jpg'] = {}
        self.write_json('_data/public-gallery-originals.json', approvals)
        releases = {'releases': {'one': {'art.jpg': 'a' * 40, 'renamed.jpg': 'b' * 40}}}
        self.write_json('_data/public-webp-releases.json', releases)
        subprocess.run(['git', '-C', str(self.root), 'add', '.'], check=True, capture_output=True)

        result = self.run_migration()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('1 files proposed.', result.stdout)
        self.assertEqual(self.read_json('artworks.json'), catalogue)
        result = self.run_migration('--write')
        self.assertEqual(result.returncode, 0, result.stderr)
        data = self.read_json('artworks.json')['artworks']
        self.assertEqual(list(data), [ARTWORK_ID])
        self.assertEqual(data[ARTWORK_ID]['media'], [
            {'role': 'preview', 'url': '/galleries/one/1440p/renamed.webp'},
            {'role': 'original', 'url': f'https://media.example/public-replacements/one/{"b" * 40}/renamed.jpg'},
            *shared_sources,
        ])
        origin = data[ARTWORK_ID]['fieldOrigins']['media']
        self.assertEqual(origin['source'], 'derived')
        self.assertEqual(origin['futureProperty'], 'preserve')
        self.assertNotEqual(origin['modifiedAt'], '2026-01-01T12:00:00Z')
        self.assertEqual(self.read_json('_data/public-webp-releases.json'), releases)
        self.assertEqual(self.read_json('_data/public-gallery-originals.json'), approvals)
        result = self.run_migration('--write')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('0 files updated.', result.stdout)

    def test_media_refresh_respects_manual_values_and_unknown_ownership(self):
        result = self.run_migration('--write')
        self.assertEqual(result.returncode, 0, result.stderr)
        sources = [{'role': 'original', 'url': '/custom.jpg'}]
        for authored in [
            {'media': sources, 'fieldOrigins': {'media': {'source': 'manual'}}},
            {'fieldOrigins': {'media': {'source': 'manual'}}},
            {'media': sources, 'fieldOrigins': {'media': {'source': 'future-source'}}},
            {'media': sources, 'fieldOrigins': {'media': None}},
            {'media': sources},
        ]:
            with self.subTest(authored=authored):
                path = self.write_json('artworks.json', {'schemaVersion': 1, 'artworks': {ARTWORK_ID: authored}})
                before = path.read_bytes()
                result = self.run_migration('--write')
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertIn('0 files updated.', result.stdout)
                self.assertEqual(path.read_bytes(), before)

    def test_initial_catalogue_snapshot_guards_against_concurrent_edits(self):
        catalogue = {'schemaVersion': 1, 'artworks': {ARTWORK_ID: {'title': 'Initial title'}}}
        self.write_json('artworks.json', catalogue)
        original_gallery = self.read_json('galleries/one/gallery.json')
        with patch.object(sys, 'path', [str(SCRIPT.parent), *sys.path]):
            functions = runpy.run_path(str(SCRIPT))
        plan = functions['planned_changes']

        def edit_during_planning(*args):
            catalogue['artworks'][ARTWORK_ID]['title'] = 'Concurrent manual title'
            self.write_json('artworks.json', catalogue)
            functions['apply_review'](*args)

        with patch.dict(plan.__globals__, {'apply_review': edit_during_planning}):
            changes = plan(self.root, {}, '2026-01-02T00:00:00Z')
        with self.assertRaisesRegex(RuntimeError, 'File changed during planning: .*artworks.json'):
            functions['commit'](changes)
        self.assertEqual(self.read_json('artworks.json'), catalogue)
        self.assertEqual(self.read_json('galleries/one/gallery.json'), original_gallery)


if __name__ == '__main__':
    unittest.main()
