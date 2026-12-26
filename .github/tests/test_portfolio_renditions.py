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
    def test_colour_proof_is_bound_to_source_output_and_tier(self):
        stats = {"pixels": 4096, "a": 0.0, "b": 0.0}
        proof = {"method": SPEC["colour"]["method"], "browser": "Chromium 144.0",
                 "referenceSha256": "a"*64, "outputSha256": "b"*64, "sourceBlob": "c"*40,
                 "width": 64, "height": 64, "reference": stats, "decoded": stats,
                 "neutral": stats, "shadow": stats, "appliedCbCr": [0, 0], "residualCbCr": [0, 0]}
        receipt = {"sourceBlob": "c"*40, "sha256": "b"*64, "width": 64, "height": 64}
        def verify(value):
            return gate.check_colour({**receipt, "colourCheck": value}, SPEC["colour"])
        self.assertEqual(verify(proof), stats)
        self.assertEqual(verify({**proof, "decoded": {**stats, "a": -0.2}}), stats)
        for key, value in [("outputSha256", "d"*64), ("sourceBlob", "e"*40), ("referenceSha256", ""),
                           ("width", 32), ("method", "tags-only"), ("appliedCbCr", []),
                           ("residualCbCr", [0, float("nan")]), ("neutral", {**stats, "a": -0.21}),
                           ("shadow", {**stats, "b": 0.3}), ("decoded", {**stats, "a": -0.45}),
                           ("reference", {**stats, "pixels": 1})]:
            with self.subTest(key=key), self.assertRaises(ValueError):
                verify({**proof, key: value})
        with self.assertRaises(ValueError):
            verify(None)

    def test_historical_audit_never_exempts_changed_spybase_bytes(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            folder = root / "galleries/hb-spybase"
            (folder / "1440p").mkdir(parents=True)
            (folder / "gallery.json").write_text(json.dumps([{"image": "a.jpg", "artworkIds": [UUID]}]))
            for ext in ("webp", "avif"):
                (folder / f"1440p/a.{ext}").write_bytes(b"fixture")
            receipt = root / gate.RECEIPTS / "hb-spybase.json"
            receipt.parent.mkdir(parents=True)
            receipt.write_text(json.dumps({"specification": SPEC["colour"]["legacyAudit"]["specification"],
                                           "files": {"1440p/a.avif": {"test": 1}}}))
            prior = {**SPEC["colour"]["legacyAudit"], "receiptSha256": hashlib.sha256(receipt.read_bytes()).hexdigest()}
            spec = {**SPEC, "colour": {**SPEC["colour"], "legacyAudit": prior}}
            errors = gate.validate_gallery(root, "hb-spybase", {"1440p/a.avif"}, spec, lambda _: (2560, 1440))
            self.assertTrue(any("obsolete specification" in error for error in errors))

    def test_each_preview_has_an_inclusive_limit(self):
        for ext in ('avif', 'webp'):
            label = 'example ' + ext
            self.assertEqual(gate.budget(label, {'a': 450000, 'b': 450000}, SPEC['preview']), [])
            self.assertEqual(gate.budget(label, {'a': 1, 'b': 1, 'c': 449999}, SPEC['preview']), [])
            failures = gate.budget(label, {'a': 1, 'b': 450001, 'c': 500001}, SPEC['preview'])
            self.assertEqual(len(failures), 2)
            self.assertIn('b: 450,001', failures[0])
            self.assertIn('c: 500,001', failures[1])

    def test_tuning_only_after_measured_oversize(self):
        for ext, key, initial, recipe, forbidden in [
                ('.avif', 'baseQuality', 89, {**SPEC['avif'], 'gainMapQuality': 60, 'resize': 'Lanczos'},
                 {'gainMapQuality': 59, 'speed': 1, 'baseChroma': '420', 'resize': 'Box'}),
                ('.webp', 'quality', 92, {'method': 6, 'resize': 'Lanczos', 'icc': 'sRGB'},
                 {'method': 5, 'icc': 'AdobeRGB', 'resize': 'Box'})]:
            receipt = {'recipe': {**recipe, key: 70}, 'bytes': 449000,
                       'tuning': {'attempts': {str(initial): 450001, '70': 449000}}}
            gate.checked_recipe(receipt, ext, '1440p', SPEC)
            for attempts in ({}, {str(initial): 450000, '70': 449000}, {str(initial): 450001, '70': 1}):
                with self.subTest(ext=ext, attempts=attempts), self.assertRaises(ValueError):
                    gate.checked_recipe({**receipt, 'tuning': {'attempts': attempts}}, ext, '1440p', SPEC)
            for field, value in [*forbidden.items(), (key, initial+1), (key, -1), (key, True)]:
                with self.subTest(ext=ext, field=field), self.assertRaises(ValueError):
                    gate.checked_recipe({**receipt, 'qualityApproval': 'no bypass',
                                         'recipe': {**receipt['recipe'], field: value}}, ext, '1440p', SPEC)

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
                       'sourceRevision': 'b' * 40, 'sourceBlob': 'a' * 40, 'sourceWidth': 3840, 'sourceHeight': 2160, 'width': 2560, 'height': 1440,
                       'recipe': {**SPEC['avif'], 'resize': 'Lanczos', 'baseQuality': 89, 'gainMapQuality': 60}}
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
        receipt = {'recipe': {**SPEC['avif'], 'resize': 'native', 'baseQuality': 92, 'gainMapQuality': 60}}
        with self.assertRaises(ValueError):
            gate.checked_recipe(receipt, '.avif', '4k', SPEC)
        gate.checked_recipe({**receipt, 'qualityApproval': 'owner review reference'}, '.avif', '4k', SPEC)

    def test_spybase_native_fixed_quality_without_preview_limit(self):
        recipe = {**SPEC['avif'], 'resize': 'native', 'baseQuality': 89, 'gainMapQuality': 60}
        receipt = {'recipe': recipe, 'bytes': 1500000}
        gate.checked_recipe(receipt, '.avif', '4k', SPEC, 'hb-spybase')
        for field in ('baseQuality', 'gainMapQuality'):
            with self.assertRaises(ValueError):
                gate.checked_recipe({'recipe': {**recipe, field: 50}, 'qualityApproval': 'no bypass'},
                                    '.avif', '4k', SPEC, 'hb-spybase')

    def test_unchanged_comparison_over_cap_blocks_changed_gallery(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            folder = root / 'galleries/example'
            (folder/'1440p').mkdir(parents=True)
            row = {'image': 'one.jpg', 'compare': 'other.jpg',
                   'artworkIds': [UUID, '11111111-2222-3333-4444-555555555555']}
            (folder/'gallery.json').write_text(json.dumps({'items': [row]}))
            for stem in ('one', 'other'):
                for ext in ('webp', 'avif'):
                    (folder/f'1440p/{stem}.{ext}').write_bytes(b'x')
            for ext in ('webp', 'avif'):
                path = folder/f'1440p/other.{ext}'
                path.write_bytes(b'x' * 450001)
                with patch.object(gate, 'webp_info', return_value=(2560, 1440)):
                    errors = gate.validate_gallery(root, 'example', {'1440p/one.avif'}, SPEC,
                                                   lambda _: (2560, 1440))
                self.assertTrue(any(f'other.{ext}: 450,001' in error for error in errors))
                path.write_bytes(b'x')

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
