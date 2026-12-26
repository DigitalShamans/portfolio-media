import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parents[1]
loader = importlib.util.spec_from_file_location('renditions', HERE / 'scripts/validate-portfolio-renditions.py')
gate = importlib.util.module_from_spec(loader)
loader.loader.exec_module(gate)
SPEC = json.loads((HERE / 'portfolio-rendition-spec.json').read_text(encoding='utf-8'))
UUID = '7ee46b33-3821-8ac5-98c4-1a206cb92121'
GOOD_INFO = ''' * Resolution: 2560x1440
 * Bit Depth: 10
 * Format: YUV444
 * Range: Full
 * Color Primaries: 1
 * Transfer Char.: 13
 * Matrix Coeffs.: 1
 * Gain map: 1280x720 pixels, 10 bit, YUV444, Full Range, Matrix Coeffs. 2, Base Headroom 0.00 (SDR), Alternate Headroom 2.65 (HDR)
 * Alternate image:
 * 1 timescales per second, 1.00 seconds (1 timescales), 1 frame
'''


class RenditionTests(unittest.TestCase):
    def test_exact_budget(self):
        self.assertEqual(gate.budget('preview', {'a': 399999, 'b': 499999}, SPEC['preview']), [])
        self.assertTrue(gate.budget('preview', {'a': 450000, 'b': 450000}, SPEC['preview']))
        self.assertEqual(gate.budget('preview', {'a': 100, 'b': 100, 'c': 400}, SPEC['preview']), [])
        self.assertTrue(gate.budget('preview', {'a': 100, 'b': 100, 'c': 401}, SPEC['preview']))

    def test_decoder_properties(self):
        self.assertEqual(gate.avif_info(GOOD_INFO, SPEC['avif']), (2560, 1440))
        for old, new in [('Bit Depth: 10', 'Bit Depth: 8'), ('YUV444', 'YUV420'), ('1280x720', '640x360'), ('Full', 'Limited'), ('(HDR)', '(SDR)'), ('1 frame', '2 frames')]:
            with self.subTest(old=old), self.assertRaises(ValueError):
                gate.avif_info(GOOD_INFO.replace(old, new), SPEC['avif'])

    def test_hash_identity_and_recipe(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / 'test.avif'
            p.write_bytes(b'actual bytes')
            receipt = {'artworkId': UUID, 'bytes': p.stat().st_size, 'sha256': hashlib.sha256(p.read_bytes()).hexdigest(),
                       'sourceBlob': 'a' * 40, 'sourceWidth': 3840, 'sourceHeight': 2160, 'width': 2560, 'height': 1440,
                       'recipe': {**SPEC['avif'], 'baseQuality': 89, 'gainMapQuality': 60}}
            gate.verify_receipt(p, receipt, UUID, (2560, 1440), '1440p', SPEC)
            for key, value in [('speed', 6), ('baseQuality', 92), ('gainMapQuality', 89), ('baseDepth', 8)]:
                altered = {**receipt, 'recipe': {**receipt['recipe'], key: value}}
                with self.subTest(key=key), self.assertRaises(ValueError):
                    gate.verify_receipt(p, altered, UUID, (2560, 1440), '1440p', SPEC)
            with self.assertRaises(ValueError):
                gate.verify_receipt(p, receipt, 'another-id', (2560, 1440), '1440p', SPEC)
            p.write_bytes(b'new bytes')
            with self.assertRaises(ValueError):
                gate.verify_receipt(p, receipt, UUID, (2560, 1440), '1440p', SPEC)

    def test_native_quality_needs_approval(self):
        receipt = {'recipe': {**SPEC['avif'], 'baseQuality': 92, 'gainMapQuality': 60}}
        with self.assertRaises(ValueError):
            gate.checked_recipe(receipt, '.avif', '4k', SPEC)
        gate.checked_recipe({**receipt, 'qualityApproval': 'owner review reference'}, '.avif', '4k', SPEC)

    def test_metadata_only_vs_new_member_and_deleted_fallback(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            folder = root / 'galleries/example'
            folder.mkdir(parents=True)
            old = {'items': [{'image': 'one.jpg', 'artworkIds': [UUID]}]}
            manifest = folder / 'gallery.json'
            manifest.write_text(json.dumps({**old, 'title': 'Updated'}))
            with patch.object(gate, 'git', return_value=b'galleries/example/gallery.json\x00'), patch.object(gate, 'at_revision', return_value=old):
                self.assertEqual(gate.affected(root, 'base'), {})
                manifest.write_text(json.dumps({'items': old['items'] + [{'image': 'two.jpg', 'artworkIds': ['11111111-2222-3333-4444-555555555555']}]}))
                self.assertEqual(gate.affected(root, 'base'), {'example': {'1440p/two.avif', '1440p/two.webp'}})
            with patch.object(gate, 'git', return_value=b'galleries/example/1440p/one.webp\x00'):
                self.assertEqual(gate.affected(root, 'base'), {'example': {'1440p/one.webp'}})


if __name__ == '__main__':
    unittest.main()
