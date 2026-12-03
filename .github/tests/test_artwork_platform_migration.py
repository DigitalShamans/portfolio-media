import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / 'scripts' / 'metadata' / 'migrate_artwork_platforms.py'


class ArtworkPlatformMigrationTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.catalogue = Path(directory.name) / 'artworks.json'

    def write(self, records):
        self.catalogue.write_text(json.dumps({'schemaVersion': 1, 'artworks': records}), encoding='utf-8')

    def execute(self, *args):
        return subprocess.run([sys.executable, str(SCRIPT), str(self.catalogue), *args],
                              text=True, capture_output=True)

    def read(self):
        return json.loads(self.catalogue.read_bytes())['artworks']

    def test_merge_preserves_spelling_order_roles_origins_and_proposals(self):
        release_origin = {'source': 'record', 'reference': 'https://example.com/release'}
        work_origin = {'source': 'manual', 'modifiedAt': '2026-01-02T03:04:05Z', 'extra': 'preserve'}
        releases = ['PC VR', 'Oculus VR']
        work = ['oculus vr', 'Meta Quest 3', 'PC VR']
        proposals = {
            'platforms': {'value': ['Updated release'], 'source': 'record'},
            'workPlatforms': {'value': [], 'source': 'derived'},
            'title': {'value': 'Proposed title', 'source': 'record'},
        }
        self.write({'mixed': {
            'platforms': releases,
            'workPlatforms': work,
            'title': 'Existing title',
            'unknown': {'keep': True},
            'fieldOrigins': {'platforms': release_origin, 'workPlatforms': work_origin, 'title': work_origin},
            'proposals': proposals,
        }})
        before = self.catalogue.read_bytes()
        dry_run = self.execute()
        self.assertEqual(dry_run.returncode, 0, dry_run.stderr)
        self.assertIn('1 artwork records proposed.', dry_run.stdout)
        self.assertEqual(self.catalogue.read_bytes(), before)
        applied = self.execute('--write')
        self.assertEqual(applied.returncode, 0, applied.stderr)
        expected = {
            'platforms': ['PC VR', 'Oculus VR', 'Meta Quest 3'],
            'title': 'Existing title',
            'unknown': {'keep': True},
            'fieldOrigins': {'platforms': work_origin, 'title': work_origin},
            'proposals': {'title': proposals['title']},
            'platformEvidence': {
                'roles': {'PC VR': ['release', 'work'], 'Oculus VR': ['release', 'work'], 'Meta Quest 3': ['work']},
                'releaseOrigin': release_origin,
                'workOrigin': work_origin,
                'workValues': work,
                'proposals': {field: proposals[field] for field in ('platforms', 'workPlatforms')},
            },
        }
        self.assertEqual(self.read()['mixed'], expected)
        before = self.catalogue.read_bytes()
        rerun = self.execute('--write')
        self.assertEqual(rerun.returncode, 0, rerun.stderr)
        self.assertIn('0 artwork records updated.', rerun.stdout)
        self.assertEqual(self.catalogue.read_bytes(), before)

    def test_empty_and_release_only_records_keep_prior_meaning(self):
        manual = {'source': 'manual'}
        self.write({
            'absentWork': {'fieldOrigins': {'workPlatforms': manual}},
            'emptyRelease': {'platforms': [], 'fieldOrigins': {'platforms': manual}},
            'nullRelease': {'platforms': None, 'fieldOrigins': {'platforms': manual}},
            'releaseOnly': {'platforms': ['PC VR'], 'fieldOrigins': {'platforms': manual}},
            'workOnly': {'workPlatforms': ['Meta Quest 3']},
            'unknownWork': {'platforms': ['Oculus VR'], 'workPlatforms': ['Meta Quest 3'],
                            'fieldOrigins': {'platforms': {'source': 'record'}}},
            'untouched': {'tags': ['Conifer Trees']},
        })
        result = self.execute('--write')
        self.assertEqual(result.returncode, 0, result.stderr)
        records = self.read()
        self.assertEqual(records['absentWork'], {'fieldOrigins': {'platforms': manual},
                                                'platformEvidence': {'roles': {}, 'workOrigin': manual}})
        self.assertEqual(records['emptyRelease']['platforms'], [])
        self.assertEqual(records['emptyRelease']['platformEvidence']['releaseValues'], [])
        self.assertNotIn('platforms', records['nullRelease'])
        self.assertIsNone(records['nullRelease']['platformEvidence']['releaseValues'])
        self.assertEqual(records['releaseOnly']['platformEvidence']['roles'], {'PC VR': ['release']})
        self.assertEqual(records['workOnly']['platformEvidence']['roles'], {'Meta Quest 3': ['work']})
        self.assertNotIn('platforms', records['unknownWork']['fieldOrigins'])
        self.assertEqual(records['untouched'], {'tags': ['Conifer Trees']})
        records['newManual'] = {'platforms': ['New Headset'], 'fieldOrigins': {'platforms': manual}}
        self.write(records)
        before = self.catalogue.read_bytes()
        rerun = self.execute('--write')
        self.assertEqual(rerun.returncode, 0, rerun.stderr)
        self.assertEqual(self.catalogue.read_bytes(), before)

    def test_malformed_legacy_value_blocks_writes(self):
        self.write({'invalid': {'workPlatforms': 'Meta Quest 3'}})
        before = self.catalogue.read_bytes()
        result = self.execute('--write')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('workPlatforms must be a list', result.stderr)
        self.assertEqual(self.catalogue.read_bytes(), before)


if __name__ == '__main__':
    unittest.main()
