import hashlib
import copy
import importlib.util
import json
import sys
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HERE / 'scripts'))
from portfolio_feedback import replay
import portfolio_delivery as delivery
from portfolio_avif import run_loop, produce, compare, encode, derive_pq, endpoint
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


class FeedbackTests(unittest.TestCase):
    def test_hdr_fingerprint_is_independent_of_host_byte_order_and_sensitive_to_one_code_value(self):
        try:
            import numpy as np
        except ImportError:
            self.skipTest("NumPy required for private production")
        from portfolio_avif import hdr_samples_sha256
        frame = np.array([[[1, 257, 40000], [65535, 18, 19]]], dtype="<u2")
        before = hdr_samples_sha256(frame)
        self.assertEqual(before, hdr_samples_sha256(frame.astype(">u2")))
        self.assertNotEqual(before, hdr_samples_sha256(frame.reshape(2, 1, 3)))
        frame[0, 0, 0] += 1
        self.assertNotEqual(before, hdr_samples_sha256(frame))


    def test_interrupted_retry_reuses_only_verified_pass_bytes(self):
        from portfolio_avif import PassCheckpoints
        import zipfile
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            directory = root / "private-checkpoints"
            original = root / "first.avif"
            original.write_bytes(b"first measured candidate")
            proof = {"outputSha256": hashlib.sha256(original.read_bytes()).hexdigest()}
            first = PassCheckpoints(directory)
            inputs = ["source and tool identity", ["-q", "89"], [0, 0], "base digest"]
            entry = first.entry(inputs)
            first.save(entry, original, proof)
            # A new producer instance resumes after the previous instance has exited.
            retry = PassCheckpoints(directory)
            restored = root / "retry.avif"
            self.assertTrue(retry.restore(retry.entry(inputs), restored))
            self.assertEqual(restored.read_bytes(), original.read_bytes())
            for index, value in enumerate(["replacement source or tools", ["-q", "88"], [1, 0], "new digest"]):
                changed = inputs.copy()
                changed[index] = value
                self.assertFalse(retry.restore(retry.entry(changed), restored))
            # A well-formed archive with inconsistent bytes cannot supply a pass.
            with zipfile.ZipFile(entry, "w") as archive:
                archive.writestr("candidate.avif", b"changed")
                archive.writestr("measurement.json", json.dumps({"key": entry.stem, "bytes": 7, "colourCheck": proof}))
            self.assertFalse(retry.restore(entry, restored))
            entry.write_bytes(b"incomplete")
            self.assertFalse(retry.restore(entry, restored))
            other = directory / "other-job.avifpass"
            other.write_bytes(b"keep")
            retry.release()
            self.assertFalse(entry.exists())
            self.assertEqual(other.read_bytes(), b"keep")

    def test_encode_uses_the_same_approved_pair_and_pinned_settings_on_every_pass(self):
        recipe = {**SPEC["avif"], "gainMapQuality": 60}
        with patch("portfolio_avif.subprocess.run") as invoke:
            for q in (89, 89, 88):
                encode("avifgainmaputil", "hdr.y4m", "1/16/1", "base.y4m", "out.avif", {**recipe, "baseQuality": q})
        self.assertEqual(invoke.call_count, 3)
        for call, q in zip(invoke.call_args_list, ("89", "89", "88")):
            argv = call.args[0]
            self.assertTrue(call.kwargs["check"])
            self.assertEqual(argv[:5], ["avifgainmaputil", "combine", "base.y4m", "hdr.y4m", "out.avif"])
            for k, v in [("-q", q), ("-s", "0"), ("-d", "10"), ("-y", "444"),
                         ("--cicp-base", "1/13/1"), ("--cicp-alternate", "1/16/1"),
                         ("--qgain-map", "60"), ("--depth-gain-map", "10"),
                         ("--yuv-gain-map", "444"), ("--downscaling", "2")]:
                self.assertEqual(argv[argv.index(k)+1], v)

    def run_passes(self, steps, tier="1440p", quality=89):
        self.calls = []
        def encode(q, offsets):
            self.calls.append((q, offsets))
            delta, error, size, *region = steps[len(self.calls)-1]
            stats = {"pixels": 4096, "a": -7, "b": 4}
            local = {"pixels": 1024, "a": 0, "b": 0, "residualCbCr": [0, 0]}
            return {"method": SPEC["colour"]["method"], "browser": "Chromium 144.0",
                    "referenceSha256": "a"*64, "outputSha256": str(len(self.calls))*64,
                    "sourceBlob": "c"*40, "width": 64, "height": 64,
                    "reference": stats, "decoded": {**stats, "a": stats["a"]+delta},
                    "neutral": local, "shadow": region[0] if region else local,
                    "appliedCbCr": offsets, "residualCbCr": error}, size
        final, fields = run_loop(SPEC, tier, quality, encode)
        receipt = {**fields, "recipe": {"baseQuality": final}, "width": 64, "height": 64,
                   "sourceBlob": "c"*40}
        gate.check_colour(receipt, SPEC["colour"])
        replay(receipt, SPEC, tier)
        return receipt

    def test_correct_then_remeasure_using_cumulative_error(self):
        result = self.run_passes([(-.48, [-1, -2], 400000), (-.25, [-.1, -.2], 401000),
                                  (.01, [0, 0], 402000)])
        self.assertEqual(self.calls, [(89, [0, 0]), (89, [1, 2]), (89, [1.1, 2.2])])
        self.assertEqual(result["sha256"], "3"*64)
        self.assertEqual(result["bytes"], 402000)
        self.assertEqual(len(result["colourFeedback"]["previous"]), 2)

    def test_matching_cast_and_native_quality_unchanged(self):
        self.run_passes([(0, [0, 0], 1500000)], "4k", 94)
        self.assertEqual(self.calls, [(94, [0, 0])])
        self.run_passes([(-.4, [-1, -1], 510000), (.05, [0, 0], 520000)], "4k", 94)
        self.assertEqual(self.calls, [(94, [0, 0]), (94, [1, 1])])

    def test_recheck_cap_after_correction_and_restart_from_zero_on_retune(self):
        receipt = self.run_passes([(-.5, [-1, -1], 450000), (0, [0, 0], 450001),
                                   (-.5, [-2, -1], 449995), (0, [0, 0], 450000)])
        self.assertEqual(self.calls, [(89, [0, 0]), (89, [1, 1]), (88, [0, 0]), (88, [2, 1])])
        self.assertEqual(receipt["tuning"]["attempts"], {"89": 450001, "88": 450000})
        receipt["tuning"]["attempts"]["89"] += 1
        with self.assertRaises(ValueError):
            replay(receipt, SPEC, "1440p")

    def test_regional_miss_drives_correction_and_reversal_is_damped(self):
        shadow = {"pixels": 1024, "a": -.3, "b": 0, "residualCbCr": [-1, -2]}
        self.run_passes([(0, [0, 0], 1000, shadow), (.4, [1, 2], 1000), (0, [0, 0], 1000)])
        self.assertEqual(self.calls, [(89, [0, 0]), (89, [.5, 1]), (89, [.25, .5])])

    def test_legacy_replay_and_unknown_controller(self):
        # Existing gallery receipts predate the optional response controller.
        original = self.run_passes([(-.44, [-1, -1], 1000), (0, [0, 0], 1000)])
        original["colourFeedback"].pop("controller")
        replay(original, SPEC, "1440p")
        original["colourFeedback"]["controller"] = "unknown"
        with self.assertRaisesRegex(ValueError, "Unknown colour feedback"):
            replay(original, SPEC, "1440p")

    def test_tampered_measurements_rejected(self):
        result = self.run_passes([(-.44, [-1, -1], 1000), (0, [0, 0], 1000)])
        for field in ("referenceSha256", "sourceBlob", "outputSha256", "residualCbCr", "appliedCbCr"):
            altered = copy.deepcopy(result)
            changed = {"sourceBlob": "f"*40, "referenceSha256": "c"*64, "outputSha256": "bad"}
            altered["colourFeedback"]["previous"][0]["colourCheck"][field] = changed.get(field, [1, 1])
            with self.subTest(field=field), self.assertRaises(ValueError):
                replay(altered, SPEC, "1440p")
        for trace in (None, {}, {"producer": "portfolio_avif.py", "previous": []}):
            with self.assertRaises(ValueError):
                replay({**result, "colourFeedback": trace}, SPEC, "1440p")
        altered = copy.deepcopy(result)
        altered["colourFeedback"]["previous"][0]["colourCheck"]["shadow"]["pixels"] = 1023
        with self.assertRaisesRegex(ValueError, "Reference"):
            replay(altered, SPEC, "1440p")

    def test_uniform_correction_can_push_an_initially_matching_region_over_the_limit(self):
        steps = [(-.48, [-1, -2], 440000),
                 (-.23, [-.1, -.2], 441000, {"pixels": 1024, "a": 0, "b": -.25, "residualCbCr": [0, 0]}),
                 (0, [0, 0], 440000)]
        result = self.run_passes(steps)
        self.assertEqual(self.calls[:2], [(89, [0, 0]), (89, [1, 2])])
        quality, (cb, cr, grey_cb, grey_cr) = self.calls[2]
        self.assertEqual((quality, abs(cb - 1), cr, grey_cb, grey_cr), (89, 3, 2, 1, 2))
        # Older receipts keep their uniform decision on this same pair of measurements.
        legacy = copy.deepcopy(result)
        legacy["colourFeedback"]["controller"] = "measured-chroma-response-v1"
        with self.assertRaisesRegex(ValueError, "Applied offsets"):
            replay(legacy, SPEC, "1440p")
        legacy["colourCheck"]["appliedCbCr"] = [1.05, 2.1]
        replay(legacy, SPEC, "1440p")

    def test_uniform_step_past_neutral_while_another_region_keeps_its_cast(self):
        shadow = {"pixels": 1024, "a": -.08, "b": 0, "residualCbCr": [0, 0]}
        early = [(-.32, [-1, -1], 400000, shadow),
                 (-.25, [-.1, -.1], 400000, {**shadow, "a": .04})]
        converged = self.run_passes([*early, (0, [0, 0], 400000)])
        self.assertNotIn("opposedRegionProbe", converged["colourFeedback"])
        result = self.run_passes([*early, (-.23, [-.1, -.1], 400000, {**shadow, "a": .06}),
                                  (0, [0, 0], 400000)])
        self.assertTrue(result["colourFeedback"]["opposedRegionProbe"])
        self.assertEqual(self.calls[:3], [(89, [0, 0]), (89, [1, 1]), (89, [1.1, 1.1])])
        self.assertEqual(len(self.calls[3][1]), 4)
        # A receipt from the preceding encoder can record a further uniform
        # correction for exactly these measurements and must still replay.
        original = copy.deepcopy(result)
        del original["colourFeedback"]["opposedRegionProbe"]
        with self.assertRaisesRegex(ValueError, "Applied offsets"):
            replay(original, SPEC, "1440p")
        original["colourCheck"]["appliedCbCr"] = [1.2, 1.2]
        replay(original, SPEC, "1440p")
        result = self.run_passes([(-.32, [-1, -1], 400000), (0, [0, 0], 400000)])
        self.assertNotIn("opposedRegionProbe", result["colourFeedback"])
        result["colourFeedback"]["opposedRegionProbe"] = True
        with self.assertRaisesRegex(ValueError, "Unobserved"):
            replay(result, SPEC, "1440p")

    def test_nonzero_response_origin_obeys_the_bound_and_total_pass_budget(self):
        from portfolio_feedback import response_step
        self.assertEqual(response_step([([7, 0, 7, 0], [0, -.3, 0, -.5])], 8),
                         [4, 0, 7, 0])
        region = {"pixels": 1024, "a": 0, "b": -.25, "residualCbCr": [.1, .2]}
        def next_probe(samples, bound):
            return [0, 0, 0, len(samples)]

        with patch("portfolio_feedback.response_step", side_effect=next_probe), self.assertRaisesRegex(ValueError, "did not converge"):
            self.run_passes([(-.48, [-1, -2], 440000)] + [(-.23, [-.1, -.2], 440000, region)]*8)
        self.assertEqual(len(self.calls), 8)

    def test_nonconvergence_invalid_steps_and_browser_errors_fail_closed(self):
        passes = SPEC["colour"]["feedback"]["maxPassesPerQuality"]
        with self.assertRaisesRegex(ValueError, "did not converge"):
            self.run_passes([(-.4, [-.1, -.1], 1000)]*passes)
        self.assertEqual(len(self.calls), passes)
        for error in ([0, 0], [9, 0], [float("nan"), 1]):
            with self.assertRaises(ValueError):
                self.run_passes([(-.4, error, 1000)])
        with patch("portfolio_avif.subprocess.run", side_effect=OSError("no browser")), self.assertRaises(OSError):
            compare("ref", "file", "a"*40, [0, 0], SPEC["colour"])

    def test_conflicting_regional_means_use_bounded_replayable_chroma_response(self):
        from portfolio_feedback import CONTROLLER, Feedback
        state = Feedback(SPEC, "1440p", 89, CONTROLLER)
        history = []
        while not state.done:
            values = state.offset if len(state.offset) == 4 else state.offset * 2
            cb, cr, grey_cb, grey_cr = values
            global_a, global_b = -.5 + cr*.12, .1 - cb*.12
            neutral_a, neutral_b = .1 + grey_cr*.12, -.5 - grey_cb*.12
            group = {"pixels": 2048, "residualCbCr": [0, 0]}
            proof = {"method": SPEC["colour"]["method"], "browser": "Chromium 144",
                     "sourceBlob": "a"*40, "referenceSha256": "b"*64,
                     "outputSha256": str(len(history))*64, "width": 64, "height": 64,
                     "reference": {"a": 0, "b": 0, "pixels": 4096},
                     "decoded": {"a": global_a, "b": global_b, "pixels": 4096},
                     "neutral": {**group, "a": neutral_a, "b": neutral_b},
                     "shadow": {**group, "a": global_a, "b": global_b},
                     "residualCbCr": [0, 0], "appliedCbCr": state.offset}
            state.observe(proof, 89, 400000)
            if not state.done:
                history.append({"colourCheck": proof, "bytes": 400000, "baseQuality": 89})
        trace = {"controller": CONTROLLER, "producer": "portfolio_avif.py", "previous": history}
        receipt = {"colourFeedback": trace, "recipe": {"baseQuality": 89}, "bytes": 400000,
                   "colourCheck": proof}
        replay(receipt, SPEC, "1440p")
        self.assertLessEqual(len(history)+1, 8)
        self.assertEqual(len(proof["appliedCbCr"]), 4)
        with self.assertRaisesRegex(ValueError, "Unobserved perceptual"):
            replay({**receipt,"recipe":{"baseQuality":89,"regionalChromaWeight":"d65-10-20"}}, SPEC, "1440p")
        with self.assertRaisesRegex(ValueError, "Unknown regional"):
            replay({**receipt,"recipe":{"baseQuality":89,"regionalChromaWeight":"other"}}, SPEC, "1440p")
        proof["appliedCbCr"][2] += 1
        with self.assertRaisesRegex(ValueError, "Applied offsets"):
            replay(receipt, SPEC, "1440p")

    def test_chroma_response_changes_only_chroma_and_uses_source_colours(self):
        try:
            import numpy as np
        except ImportError:
            self.skipTest("NumPy required for private production")
        from portfolio_bt709 import write_base
        pixels = np.array([[[64,64,64], [64,80,64], [128,64,64]]], dtype=np.float64) / 255
        original = pixels.copy()
        with tempfile.TemporaryDirectory() as tmp:
            def planes(name, *offsets):
                path = Path(tmp)/name
                write_base(path, pixels, *offsets)
                return np.frombuffer(path.read_bytes().split(b'FRAME\n',1)[1], dtype='<u2').astype(int).reshape(3,3)
            delta = planes('corrected', 4, -4, -2, 2) - planes('original')
        np.testing.assert_array_equal(delta, [[0,0,0],[-2,1,4],[2,-1,-4]])
        np.testing.assert_array_equal(pixels, original)

    def test_chroma_response_respects_neutral_endpoints_and_component_headroom(self):
        try:
            import numpy as np
        except ImportError:
            self.skipTest("NumPy required for private production")
        from portfolio_bt709 import write_base
        grey = np.array([0, .001, .5, .999, 1], dtype=np.float64)
        pixels = np.repeat(grey[None,:,None], 3, axis=2)
        with tempfile.TemporaryDirectory() as tmp:
            def planes(name, *controls, blend=None):
                path = Path(tmp)/name
                write_base(path, pixels, *controls, blend=blend)
                return np.frombuffer(path.read_bytes().split(b'FRAME\n',1)[1], dtype='<u2').astype(int).reshape(3,5)
            baseline = planes("raw")
            delta = planes("limited", 8, -8) - baseline
            np.testing.assert_array_equal(delta[0], np.zeros(5))
            np.testing.assert_array_equal(delta[1], [0,1,8,1,0])
            np.testing.assert_array_equal(delta[2], [0,-1,-8,-1,0])
            mixture = {"method":"ordered-chroma-blocks-v1", "anchors":[[4,-4,4,-4],[8,-8,8,-8]], "secondParts":32}
            averaged = planes("mixture", 6,-6,6,-6, blend=mixture)
            np.testing.assert_array_equal(averaged[:,[0,-1]], baseline[:,[0,-1]])

    def test_perceptual_interpolation_requires_a_distinct_neutral_measurement(self):
        from portfolio_feedback import distinct_neutral_error
        proof = {"reference":{"a":0,"b":0}, "decoded":{"a":-.56,"b":.31},
                 "neutral":{"a":.08,"b":1.10,"pixels":1024}, "shadow":{"a":-.72,"b":.13,"pixels":1024}}
        self.assertTrue(distinct_neutral_error(proof, SPEC["colour"]))
        for region, axis, value in (("shadow","pixels",1023), ("neutral","b",.1),
                                    ("shadow","b",1.3), ("decoded","b",.9)):
            changed = copy.deepcopy(proof)
            changed[region][axis] = value
            self.assertFalse(distinct_neutral_error(changed, SPEC["colour"]))
        receipt = self.run_passes([(0,[0,0],1000)])
        receipt["recipe"]["regionalChromaWeight"] = "d65-10-20"
        with self.assertRaisesRegex(ValueError, "Unobserved perceptual"):
            replay(receipt, SPEC, "1440p")

    def test_perceptual_reference_and_four_probes_replay_without_changing_earlier_receipts(self):
        readings = [(-.56,.31,.08,1.10,-.72,.13), (-.40,-.18,.15,1.04,-.58,-.38),
                    (-.13,.35,.14,1.10,-.25,.19), (-.45,.01,.24,.77,-.63,-.14),
                    (-.80,.29,-.18,1.07,-.96,.11), (.09,-.04,-.18,.19,.02,-.12)]
        count=0
        def encode(quality,offsets,blend=None):
            nonlocal count
            fa,fb,na,nb,sa,sb=readings[count]
            count+=1
            def region(a,b):
                return {"pixels":2048,"a":a,"b":b,"residualCbCr":[0,0]}
            proof={"method":SPEC["colour"]["method"],"browser":"Chromium 144","width":64,"height":64,
                   "sourceBlob":"c"*40,"referenceSha256":"a"*64,"outputSha256":str(count)*64,
                   "reference":{"pixels":4096,"a":0,"b":0},"decoded":{"pixels":4096,"a":fa,"b":fb},
                   "neutral":region(na,nb),"shadow":region(sa,sb),"residualCbCr":[0,0],"appliedCbCr":offsets}
            return proof,420000
        q,fields=run_loop(SPEC,"1440p",89,encode)
        receipt={**fields,"recipe":{"baseQuality":q,"regionalChromaWeight":"d65-10-20"}}
        replay(receipt,SPEC,"1440p")
        self.assertEqual(count,6)
        del receipt["recipe"]["regionalChromaWeight"]
        replay(receipt,SPEC,"1440p")

    def test_perceptual_chroma_endpoints_preserve_luma_gamut_and_source(self):
        try:
            import numpy as np
        except ImportError:
            self.skipTest("NumPy required for private production")
        from portfolio_bt709 import perceptual_weight, write_base
        rgb = np.array([[[0,0,0],[128,128,128],[154,140,118],[140,75,60],[255,255,255]]], dtype=float)/255
        source = rgb.copy()
        weight = perceptual_weight(*rgb.transpose(2,0,1))[0]
        self.assertEqual(weight[1],0)
        self.assertTrue(0 < weight[2] < 1)
        self.assertEqual(weight[3],1)
        with tempfile.TemporaryDirectory() as tmp:
            def planes(name,*offsets):
                path=Path(tmp)/name
                write_base(path,rgb,*offsets,perceptual=True)
                return np.frombuffer(path.read_bytes().split(b'FRAME\n',1)[1],dtype='<u2').astype(int).reshape(3,5)
            baseline=planes("raw")
            delta=planes("two-ends",4,-4,-4,4)-baseline
            np.testing.assert_array_equal(delta[0],np.zeros(5))
            np.testing.assert_array_equal(delta[1:,[0,1,3,4]],[[0,-4,4,0],[0,4,-4,0]])
            np.testing.assert_array_equal(planes("uniform",3,-2),planes("equal",3,-2,3,-2))
        np.testing.assert_array_equal(rgb,source)

    def test_quantised_frame_and_shadow_responses_are_remeasured_and_replayed(self):
        steps = [
            (-.41,.51,-.10,-.04,-.55,.56), (.02,-.36,-.10,-.05,-.01,-.38),
            (-.08,.51,-.07,-.04,.02,.57), (-.44,.54,-.15,.05,-.55,.57),
            (-.40,.51,-.05,-.04,-.54,.56), (.01,.02,.44,.10,.11,-.30),
            (-.03,.06,-.09,-.05,.03,.04)]
        calls = []
        def encode(quality, controls, blend=None):
            i = len(calls)
            calls.append((quality, controls, blend))
            fa, fb, na, nb, sa, sb = steps[i]
            def region(a, b):
                return {"pixels": 2048, "a": a, "b": b, "residualCbCr": [1, -1]}
            proof = {"method": SPEC["colour"]["method"], "browser": "Chromium 144",
                     "sourceBlob": "a"*40, "referenceSha256": "b"*64, "outputSha256": str(i+1)*64,
                     "width": 64, "height": 64, "reference": {"pixels": 4096, "a": 0, "b": 0},
                     "decoded": {"pixels": 4096, "a": fa, "b": fb}, "neutral": region(na,nb),
                     "shadow": region(sa,sb), "appliedCbCr": controls, "residualCbCr": [1,-1]}
            if blend is not None:
                proof["appliedChromaBlend"] = copy.deepcopy(blend)
            return proof, 300000
        quality, receipt = run_loop(SPEC, "1440p", 89, encode)
        receipt["recipe"] = {"baseQuality": quality}
        self.assertEqual(len(calls), 7)
        blend = calls[-1][2]
        self.assertIsNotNone(blend)
        self.assertTrue(all(any(endpoint == c for _, c, _ in calls[:-1]) for endpoint in blend["anchors"]))
        replay(receipt, SPEC, "1440p")
        receipt["colourCheck"]["appliedChromaBlend"]["secondParts"] += 1
        with self.assertRaisesRegex(ValueError, "Applied blend"):
            replay(receipt, SPEC, "1440p")

    def test_ordered_correction_uses_the_two_measured_planes_and_keeps_luma(self):
        try:
            import numpy as np
        except ImportError:
            self.skipTest("NumPy required for private production")
        from portfolio_bt709 import write_base
        rgb = np.broadcast_to(np.array([.2,.3,.36]), (65,67,3)).copy()
        blend = {"method":"ordered-chroma-blocks-v1", "anchors":[[3,0,0,0],[0,3,0,0]], "secondParts":23}
        with tempfile.TemporaryDirectory() as tmp:
            def planes(name, controls, mixture=None):
                path = Path(tmp)/name
                write_base(path, rgb, *controls, blend=mixture)
                return np.frombuffer(path.read_bytes().split(b'FRAME\n',1)[1], dtype='<u2').reshape(3,65,67)
            left = planes("left",blend["anchors"][0])
            right = planes("right",blend["anchors"][1])
            mix = planes("mix",[1.5,1.5,0,0],blend)
            np.testing.assert_array_equal(left[0],mix[0])
            self.assertTrue((np.all(mix == left,axis=0) | np.all(mix == right,axis=0)).all())
            self.assertEqual(np.count_nonzero(mix[1,:64,:64] == right[1,:64,:64]), 23*8*8)

    def test_failure_leaves_existing_files_intact(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            job = root / "job.json"
            job.write_text("{}")
            output = root / "result"
            with patch("portfolio_avif.prepare", side_effect=ValueError("not converged")), self.assertRaises(ValueError):
                produce(job, root, output)
            self.assertEqual(list(root.iterdir()), [job])
            output.mkdir()
            keep = output / "old.avif"
            keep.write_bytes(b"keep")
            with self.assertRaisesRegex(ValueError, "fresh private"):
                produce(job, root, output)
            self.assertEqual(keep.read_bytes(), b"keep")


class RenditionTests(unittest.TestCase):
    def test_removed_receipts_for_private_files_are_still_checked(self):
        path = b'_data/rendition-receipts/example.json'
        old = {'files': {'4k/Scene.avif': {}, '1440p/Scene.avif': {}}}
        routes = {'example': {'4k/' + UUID + '.avif': {'original': 'Scene.jpg'},
                              '1440p/Scene.avif': {'original': 'Scene.jpg'}}}
        with tempfile.TemporaryDirectory() as temp, patch.object(gate, 'git', return_value=path), \
                patch.object(gate, 'at_revision', return_value=old), patch.object(delivery, 'records', return_value=routes):
            self.assertEqual(gate.affected(Path(temp), 'before'), {'example': set(old['files'])})

    def test_native_filename_and_immutable_delivery_key(self):
        original = 'Scene_04.WIP.jpg'
        record = dict(original=original, artworkId=UUID, blob='a'*40, size=1, sha256='0'*64)
        self.assertEqual(delivery.storage_key('4k', original), '4k/Scene_04.WIP.avif')
        route = delivery.delivery_key('4k', original, UUID)
        self.assertEqual(route, f'4k/{UUID}.avif')
        self.assertTrue(delivery.url('example', route, record).endswith('/' + UUID + '.avif'))
        self.assertEqual(delivery.delivery_key('1440p', original, UUID), '1440p/Scene_04.WIP.avif')
        for unsafe in ('../other.jpg', 'a\\b.jpg', 'D:other.jpg', '..'):
            with self.assertRaises(ValueError):
                delivery.storage_key('4k', unsafe)
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            with patch.object(delivery, 'download', return_value=b'permanent content') as download:
                work = delivery.prepare(root, 'example', {route: record}, root/'audit')
                download.assert_called_once_with('example', route, record)
            directory = work/'galleries/example/4k'
            self.assertEqual([p.name for p in directory.iterdir()], ['Scene_04.WIP.avif'])
            self.assertEqual((directory/'Scene_04.WIP.avif').read_bytes(), b'permanent content')

    def test_only_webp_gallery_images_and_exact_branding_exception_on_pages(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            brand = json.loads((HERE.parent/'_data/branding-image-exceptions.json').read_bytes())[0]
            for name in ('galleries/branding/' + brand, 'galleries/test/1440p/item.webp'):
                path = root/name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.touch()
            delivery.webp_only(root)
            for name in ('galleries/test/4k/id.avif', 'galleries/test/1440p/item.AVIF',
                         'artur/galleries/test/source.png', 'galleries/branding/new.png', 'galleries/test/' + brand,
                         'galleries/test/4k/full.webp', 'galleries/test/example.jpg'):
                path = root/name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.touch()
                with self.assertRaises(ValueError):
                    delivery.webp_only(root)
                path.unlink()

    def test_gallery_media_url_is_pinned_and_matches_the_version(self):
        entry = dict(original='a.jpg', artworkId=UUID, blob='a'*40, size=1, sha256='0'*64)
        self.assertEqual(delivery.url('example', '1440p/a.avif', entry),
                         delivery.ORIGIN + '/public-renditions/example/1440p/' + 'a'*40 + '/a.avif')
        for key in ('4k/other.avif', '1440p/../a.avif', '4k/a.jpg'):
            with self.assertRaises(ValueError):
                delivery.url('example', key, entry)

    def test_colour_proof_is_bound_to_source_output_and_tier(self):
        stats = {"pixels": 4096, "a": 0.0, "b": 0.0, "residualCbCr": [0, 0]}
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

    def test_standing_native_quality_for_new_galleries(self):
        recipe = {**SPEC['avif'], 'resize': 'native', 'baseQuality': 89, 'gainMapQuality': 60}
        for gallery in ('nfs-unbound', 'new-studio', 'new-personal'):
            gate.checked_recipe({'recipe': recipe}, '.avif', '4k', SPEC, gallery)
            for value in (88, 92, True, 89.0):
                with self.assertRaises(ValueError):
                    gate.checked_recipe({'recipe': {**recipe, 'baseQuality': value},
                                         'qualityApproval': 'no bypass'}, '.avif', '4k', SPEC, gallery)

    def test_supplied_hdr_is_required_when_named(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            with self.assertRaises(FileNotFoundError):
                endpoint({'hdr': 'missing.avif'}, root, root, None, SPEC['hdr'], {})
            with self.assertRaises(ValueError):
                endpoint({'hdrCicp': '9/16/9'}, root, root, None, SPEC['hdr'], {})
            (root/'source.y4m').write_bytes(b'master')
            recipe = {}
            path, cicp = endpoint({'hdr': 'source.y4m', 'hdrCicp': '9/16/9'}, root, root,
                                  None, SPEC['hdr'], recipe)
            self.assertEqual((path.read_bytes(), cicp, recipe['hdrSource']), (b'master', '9/16/9', 'approved-master'))

    def test_standing_derived_grade_and_receipt(self):
        try:
            import numpy as np
        except ImportError:
            self.skipTest('NumPy required for private production')
        pixels = np.array([[[0,0,0],[.5,.5,.5],[1,1,1],[1,0,0]]], dtype=np.float32)
        original = pixels.copy()
        policy = SPEC['hdr']
        pq = derive_pq(pixels, policy)
        self.assertEqual(pq.dtype, np.uint16)
        self.assertEqual(pq[0,0].tolist(), [0,0,0])
        self.assertAlmostEqual(pq[0,2,0]/65535, .751827, places=4)
        self.assertAlmostEqual(pq[0,3,0]/65535, .580689, places=4)
        self.assertTrue(np.all(pq[0,3,1:] == 0))
        with tempfile.TemporaryDirectory() as tmp:
            recipe = {}
            path, cicp = endpoint({}, Path(tmp), Path(tmp), pixels, policy, recipe)
            data = path.read_bytes()
            self.assertEqual(data[24:26], bytes([16,2]))
            self.assertNotIn(b'sRGB', data)
            recipe.update(hdrCicp=cicp, hdrSha256=hashlib.sha256(data).hexdigest())
            gate.check_endpoint(recipe, policy)
            for key, wrong in [('derivedHdrHighlightNits', 600), ('referenceWhiteNits', 100),
                               ('hdrCicp', '9/16/9'), ('hdrSource', 'unknown'), ('hdrSha256', '')]:
                with self.assertRaises(ValueError):
                    gate.check_endpoint({**recipe, key: wrong}, policy)
        np.testing.assert_array_equal(pixels, original)

    def test_spybase_native_fixed_quality_without_preview_limit(self):
        recipe = {**SPEC['avif'], 'resize': 'native', 'baseQuality': 89, 'gainMapQuality': 60}
        receipt = {'recipe': recipe, 'bytes': 1500000}
        gate.checked_recipe(receipt, '.avif', '4k', SPEC, 'hb-spybase')
        for field in ('baseQuality', 'gainMapQuality'):
            with self.assertRaises(ValueError):
                gate.checked_recipe({'recipe': {**recipe, field: 50}, 'qualityApproval': 'no bypass'},
                                    '.avif', '4k', SPEC, 'hb-spybase')

    def test_unchanged_comparison_is_reported_only_when_audited_or_updated(self):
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
                self.assertFalse(any("other." in error for error in errors), errors)
                for scope in (None, {"1440p/other.webp"}, {"1440p/other.avif"}):
                    errors = gate.validate_gallery(root, "example", scope, SPEC, lambda _: (2560, 1440))
                    self.assertTrue(any(f"other.{ext}: 450,001" in error for error in errors), errors)
                path.write_bytes(b'x')

    def test_incremental_delivery_downloads_only_the_required_preview_pair_and_native(self):
        full = f"4k/{UUID}.avif"
        preview = "1440p/demo.v2.avif"
        entries = {full: {"original": "demo.v2.jpg"}, preview: {"original": "demo.v2.jpg"},
                   "4k/other.avif": {"original": "other.jpg"}, "1440p/other.avif": {"original": "other.jpg"}}
        self.assertEqual(set(gate.delivery_scope(entries, {"1440p/demo.v2.webp"})), {preview})
        self.assertEqual(set(gate.delivery_scope(entries, {full})), {full})
        self.assertEqual(set(gate.delivery_scope(entries, {"4k/demo.v2.avif", preview})), {full, preview})
        self.assertEqual(gate.delivery_scope(entries, None), entries)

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


class ExistingGalleryTests(unittest.TestCase):
    def setUp(self):
        import subprocess
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.name = "legacy.jpg"
        self.path = "galleries/gallery/1440p/legacy.webp"
        self.key = "1440p/legacy.webp"
        self.manifest = "galleries/gallery/gallery.json"
        self.receipt = "_data/rendition-receipts/gallery.json"
        self.source = "1" * 40
        self.release = "2" * 40
        self.git = lambda *args: subprocess.check_output(
            ["git", "-c", "user.email=tests@localhost", "-c", "user.name=Tests", *args], cwd=self.root)
        self.git("init", "-q")
        self.save(self.manifest, [{"image": self.name, "artworkIds": [UUID]}])
        self.save("_data/public-gallery-originals.json", {"galleries": {"gallery": {
            self.name: {"blob": self.source, "size": 1}}}})
        self.release_path = "_data/public-webp-releases.json"
        self.save(self.release_path, {"releases": {"gallery": {self.name: self.release}}})
        self.save(self.path, b"x"*450001)
        self.commit()

    def commit(self):
        self.git("add", ".")
        self.git("commit", "-qm", "test inputs")

    def save(self, path, value):
        f = self.root/path
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_bytes(value if isinstance(value, bytes) else json.dumps(value).encode())

    def pairs(self):
        return gate.existing_pair_inventory(self.root, "HEAD", "gallery", {}, SPEC)

    def test_shared_pair_measures_real_owner_and_cannot_mask_a_lost_avif(self):
        uid = UUID
        owners = {("curated", self.name): "gallery", ("gallery", self.name): "gallery"}
        self.save("_data/gallery_delivery.json", {"gallery_original_sources": {"curated": {self.name: "gallery"}}})
        self.save("galleries/curated/gallery.json", [{"image": self.name, "artworkIds": [uid]}])
        self.commit()
        touched = {"1440p/legacy.webp", "1440p/legacy.avif", "4k/legacy.avif"}
        for slug in ("gallery", "curated"):
            pairs = gate.existing_pair_inventory(self.root, "HEAD", slug, owners, SPEC)
            self.assertEqual(pairs, {self.name})
            shared = {self.name: self.root/"galleries/gallery"} if slug == "curated" else {}
            issues = gate.validate_gallery(self.root, slug, touched, SPEC, None, shared=shared, pairs=pairs)
            self.assertEqual(len(issues), 1, issues)
            self.assertIn("450,001", issues[0])
        self.save(delivery.INDEX, {"galleries": {"gallery": {"1440p/legacy.avif": {"artworkId": uid}}}})
        self.commit()
        self.save(delivery.INDEX, {})
        for slug in ("gallery", "curated"):
            self.assertFalse(gate.existing_pair_inventory(self.root, "HEAD", slug, owners, SPEC))

    def test_existing_pair_over_limit_does_not_block_another_uuid(self):
        self.assertEqual(self.pairs(), {self.name})
        errors = gate.validate_gallery(self.root, "gallery", {"1440p/new.webp"}, SPEC, None, pairs=self.pairs())
        self.assertFalse(any("legacy." in s for s in errors))
        self.assertTrue(any("new.webp" in s for s in errors))
        errors = gate.validate_gallery(self.root, "gallery", {"1440p/legacy.webp"}, SPEC, None, pairs=self.pairs())
        self.assertTrue(any("450,001" in s for s in errors))
        self.assertFalse(any("missing included 1440p/legacy.avif" in s for s in errors))
        self.save(self.path, b"smaller")
        self.assertFalse(self.pairs())

    def test_new_identity_or_jpg_never_inherits_pair(self):
        self.save(self.manifest, [{"image":self.name, "artworkIds":["8"+UUID[1:]]}])
        self.assertFalse(self.pairs())
        self.save(self.manifest, [{"image":self.name, "artworkIds":[UUID]}])
        self.save(self.release_path, {"releases": {"gallery": {self.name: "7"*40}}})
        self.assertFalse(self.pairs())

    def test_lost_avif_is_never_an_existing_pair(self):
        route = {"galleries": {"gallery": {"1440p/legacy.avif": {"artworkId":UUID}}}}
        self.save(delivery.INDEX, route)
        self.assertFalse(self.pairs())
        self.commit()
        self.save(delivery.INDEX, {})
        self.assertFalse(self.pairs())

    def test_only_oversized_fallback_from_the_exact_live_jpg_can_be_repaired(self):
        from unittest.mock import MagicMock
        content = b"original"
        source = hashlib.sha1(b"blob 8\0original").hexdigest()
        proof = dict(artworkId=UUID, sourceBlob=source, recipe=dict(sourceGrade="Existing public JPG"),
                     repairOf=self.git("rev-parse","HEAD:"+self.path).decode().strip(),jpgRevision=self.release)
        self.save(self.receipt, {"files": {self.key: proof}})
        self.save(self.path, b"x")
        response = MagicMock(status=200)
        response.headers.get_content_type.return_value = "image/jpeg"
        response.read.return_value = content
        with patch.object(delivery,"build_opener") as opener:
            opener.return_value.open.return_value.__enter__.return_value = response
            self.assertEqual(self.pairs(), {self.name})
            response.read.return_value = b"wrong JPG"
            with self.assertRaisesRegex(ValueError, "live JPG"):
                self.pairs()
            proof["repairOf"] = "9"*40
            self.save(self.receipt, {"files":{self.key:proof}})
            self.assertFalse(self.pairs())
        self.save(self.path, b"x"*450000)
        (self.root/self.receipt).unlink()
        self.commit()
        proof["repairOf"] = self.git("rev-parse", "HEAD:"+self.path).decode().strip()
        self.save(self.receipt, {"files":{self.key:proof}})
        self.save(self.path, b"new")
        self.assertFalse(self.pairs())


class AdaptiveRegionTests(unittest.TestCase):
    def exercise(self, errors, weight=None, tier="1440p"):
        def step(q, offsets, blend=None):
            index = len(calls)
            calls.append(offsets)
            a, b, na, nb, sa, sb = errors[index]
            def sample(x, y):
                return {"a": x, "b": y, "pixels": 4096, "residualCbCr": [0, 0]}
            proof = dict(method=SPEC["colour"]["method"], browser="Chromium 144.0",
                         sourceBlob="c"*40, outputSha256=str(index)*64, referenceSha256="a"*64,
                         width=64, height=64, reference=sample(0, 0), decoded=sample(a, b),
                         neutral=sample(na, nb), shadow=sample(sa, sb), residualCbCr=[0, 0],
                         appliedCbCr=offsets)
            if blend:
                proof["appliedChromaBlend"] = blend
            return proof, 425000
        calls = []
        q, fields = run_loop(SPEC, tier, 89, step)
        recipe = {"baseQuality": q}
        if weight:
            recipe["regionalChromaWeight"] = weight
        result = dict(fields, recipe=recipe)
        replay(result, SPEC, tier)
        return result

    def test_stronger_shadow_bias_requires_recorded_weight(self):
        result = self.exercise([(-.5, .38, -.52, .38, -.40, .65), (0,)*6], "shadow-l35-55")
        self.assertTrue(result["colourFeedback"]["adaptiveRegions"])
        del result["recipe"]["regionalChromaWeight"]
        with self.assertRaisesRegex(ValueError, "Shadow weighting"):
            replay(result, SPEC, "1440p")

    def test_final_regional_blend_replays_without_relaxing_the_limit(self):
        samples = [(-1, 1, -.45, .55, -.56, .76), (-.32, -.18, -.36, .36, -.22, .07),
                   (.07, .93, -.27, .54, -.06, .74), (-.38, 0, -.21, -.01, -.45, .53),
                   (-.99, 1, -.03, .56, -.37, .75), (.26, .06, -.08, .22, 0, .21),
                   (-.30, -.13, .15, .09, -.03, .16)]
        result = self.exercise([*samples, (0,)*6])
        blend = result["colourCheck"]["appliedChromaBlend"]
        self.assertEqual(blend["method"], "ordered-chroma-blocks-64")
        with self.assertRaisesRegex(ValueError, "Colour did not converge"):
            self.exercise([*samples, (0, 0, 0, 0, 0, .201)])
        blend["secondParts"] += 1
        with self.assertRaisesRegex(ValueError, "Applied blend"):
            replay(result, SPEC, "1440p")


    def test_native_full_code_blend_keeps_fine_pattern(self):
        samples = [(-.497, .387, -.519, .379, -.407, .659), (-.185, -.508, -.184, -.576, -.394, .630),
                   (-.082, .486, -.152, .493, -.370, .672), (-.487, .357, -.516, .371, -.056, -.186),
                   (-.473, .388, -.513, .379, .263, .689), (-.054, .363, -.140, .457, -.025, 0),
                   (.2014, -.426, .179, -.467, -.006, .029), (0,)*6]
        for tier, method in [("4k", "ordered-chroma-blocks-v1"), ("1440p", "ordered-chroma-blocks-64")]:
            result = self.exercise(samples, "shadow-l35-55", tier)
            self.assertEqual(result["colourCheck"]["appliedChromaBlend"]["method"], method)


class LegacyPairTests(unittest.TestCase):
    def test_only_exact_original_pairs_remain_eligible(self):
        root = HERE.parent
        pins = gate.read_json(HERE / 'legacy-jpg-webp.json')
        self.assertEqual({key: len(rows) for key, rows in pins.items()}, {'props': 22, 'firearms': 12})
        for gallery in pins:
            records = gate.members(gate.read_json(root / 'galleries' / gallery / 'gallery.json'))
            routes = delivery.records(root).get(gallery, {})
            old = gate.unchanged_fallbacks(root, gallery, records, routes, {})
            if not old:
                continue
            name = sorted(old)[0]
            self.assertEqual(records[name], pins[gallery][name]['uuid'])
            with self.assertRaisesRegex(ValueError, 'changed legacy'):
                gate.unchanged_fallbacks(root, gallery, {name: UUID}, {}, {})
            with self.assertRaisesRegex(ValueError, 'incomplete conversion'):
                gate.unchanged_fallbacks(root, gallery, records, {'4k/' + records[name] + '.avif': {}}, {})
            read_bytes = Path.read_bytes
            with patch.object(Path, 'read_bytes', autospec=True, side_effect=lambda path:
                              b'changed' if path.suffix == '.webp' else read_bytes(path)):
                with self.assertRaisesRegex(ValueError, 'changed legacy'):
                    gate.unchanged_fallbacks(root, gallery, records, {}, {})

if __name__ == '__main__':
    unittest.main()
