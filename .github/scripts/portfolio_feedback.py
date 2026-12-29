"""Shared automatic colour decisions for the private encoder and their public replay."""
import math
import re
from itertools import product


PREVIOUS_CONTROLLER = "measured-chroma-response-v1"
REGIONAL_CONTROLLER = "measured-chroma-response-v2"
CONTROLLER = "measured-chroma-response-v3"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def measured(proof, policy):
    """Validate measurements before using them to drive another encode."""
    def finite(x):
        return type(x) in (int, float) and math.isfinite(x)

    require(isinstance(proof, dict) and proof.get("method") == policy["method"],
            "Missing per-file hue compensation and browser verification")
    for key, pattern in (("outputSha256", r"[a-f0-9]{64}"), ("referenceSha256", r"[a-f0-9]{64}"),
                         ("sourceBlob", r"[a-f0-9]{40}"), ("browser", r"Chromium [0-9.]+")):
        require(isinstance(proof.get(key), str) and re.fullmatch(pattern, proof[key]), f"Invalid {key}")
    require(all(type(proof.get(k)) is int and proof[k] > 0 for k in ("width", "height")), "Invalid dimensions")
    total = proof["width"] * proof["height"]
    for name in ("appliedCbCr", "residualCbCr"):
        pair = proof.get(name)
        lengths = (2, 4) if name == "appliedCbCr" else (2,)
        require(isinstance(pair, list) and len(pair) in lengths and all(finite(x) for x in pair),
                f"Missing or invalid {name}")
    differences = []
    for name in ("reference", "decoded", "neutral", "shadow"):
        values = proof.get(name)
        require(isinstance(values, dict) and type(values.get("pixels")) is int
                and 0 <= values["pixels"] <= total and all(finite(values.get(c)) for c in ("a", "b")),
                f"Invalid {name} colour measurements")
        if name in ("reference", "decoded"):
            require(values["pixels"] == total, f"{name} must cover the entire image")
        elif values["pixels"] >= policy["minimumRegionPixels"]:
            pair = values.get("residualCbCr")
            require(isinstance(pair, list) and len(pair) == 2 and all(finite(x) for x in pair),
                    f"Missing or invalid {name} chroma error")
            differences.extend(values[c] for c in ("a", "b"))
    differences.extend(proof["decoded"][c] - proof["reference"][c] for c in ("a", "b"))
    return max(map(abs, differences)) <= policy["maxMeanAxisError"] + 1e-9


def opposed_after_uniform(first, second, limit):
    """A colour cast persists while the same adjustment takes another region past neutral."""
    for axis in (0, 1):
        readings = list(zip(first[axis::2], second[axis::2]))
        for sign in (-1, 1):
            persistent = any(sign * before > limit and sign * after > limit for before, after in readings)
            crossed = any(sign * before >= 0 > sign * after for before, after in readings)
            if persistent and crossed:
                return True
    return False


def distinct_neutral_error(proof, colour):
    """Find a neutral cast amplified beyond the frame while shadows still meet that axis limit."""
    if any(proof[region]["pixels"] < colour["minimumRegionPixels"] for region in ("neutral", "shadow")):
        return False
    limit = colour["maxMeanAxisError"]
    for axis in ("a", "b"):
        frame = proof["decoded"][axis] - proof["reference"][axis]
        neutral, shadow = proof["neutral"][axis], proof["shadow"][axis]
        if (abs(shadow) <= limit and abs(frame) > limit and neutral * frame > 0
                and abs(neutral) > abs(frame) + 2 * limit):
            return True
    return False


def distinct_shadow_error(proof, colour):
    """Distinguish a shadow cast from a similar frame and near-neutral cast."""
    if any(proof[k]["pixels"] < colour["minimumRegionPixels"] for k in ("neutral", "shadow")):
        return False
    limit = colour["maxMeanAxisError"]
    for axis in ("a", "b"):
        frame = proof["decoded"][axis] - proof["reference"][axis]
        neutral = proof["neutral"][axis]
        dark = proof["shadow"][axis]
        if abs(frame-neutral) < limit and abs(dark) > abs(frame) + limit and dark*frame > 0:
            return True
    return False


def response_step(samples, bound):
    """Measure four chroma response directions and minimise the worst regional Lab bias."""
    origin, initial = samples[0]
    if len(samples) <= 4:
        # Probe both chroma channels independently at saturated and grey endpoints.
        index = len(samples) - 1
        axis = (index % 2) ^ 1
        region_start = 2 if index >= 2 and len(initial) >= 4 else 0
        sign = initial[region_start + axis] * (1 if axis == 1 else -1)
        target = origin.copy()
        delta = math.copysign(min(3, bound), sign)
        # A regional conflict may first appear after a nonzero uniform move.
        # Probe inward when the full outward probe would exceed the bound.
        if abs(target[index] + delta) > bound:
            delta = -delta
        target[index] += delta
        return target

    slopes = []
    for axis, (offset, errors) in enumerate(samples[1:5]):
        step = offset[axis] - origin[axis]
        slopes.append([(y - x) / step for x, y in zip(initial, errors)])

    centre, residual = origin, initial
    for target, observed in samples[5:]:
        # Incorporate the actual joint response, including clipping and quantisation.
        delta = [y - x for x, y in zip(centre, target)]
        norm = sum(d*d for d in delta)
        for i, error in enumerate(observed):
            prediction = residual[i] + sum(s[i]*d for s, d in zip(slopes, delta))
            for j in range(4):
                slopes[j][i] += (error - prediction) * delta[j] / norm
        centre, residual = target, observed

    def score(target):
        delta = [y - x for x, y in zip(centre, target)]
        estimate = [abs(error + sum(s[i]*d for s, d in zip(slopes, delta)))
                    for i, error in enumerate(residual)]
        return max(estimate) + .05 * sum(estimate) / len(estimate)

    best = centre.copy()
    directions = list(product((-1, 0, 1), repeat=4))
    for step in (2, 1, .5, .25, .125):
        while True:
            trial = min(([max(-bound, min(bound, x+step*d)) for x, d in zip(best, direction)]
                         for direction in directions), key=score)
            if score(trial) >= score(best) - 1e-10:
                break
            best = trial
    require(all(best != offset for offset, _ in samples), "No useful measured chroma correction")
    return best


def measured_blend(samples, limit, margin=.8):
    """Interpolate two actual same-quality responses when quantisation skips the target."""
    anchors = [(controls, errors) for controls, errors, blend in samples if blend is None]
    best = None
    for i, (first, left) in enumerate(anchors):
        for second, right in anchors[i + 1:]:
            # Keep the difference between neighbouring blocks small even if both endpoints are legal.
            span = max(abs(a - b) for a, b in zip(first, second))
            if not 0 < span <= 4:
                continue
            pair = [first, second]
            observed = {0: left, 64: right}
            for _, errors, blend in samples:
                if blend and blend["anchors"] == pair:
                    observed[blend["secondParts"]] = errors
            ordered = sorted(observed)
            for start, end in zip(ordered, ordered[1:]):
                for parts in range(start + 1, end):
                    fraction = (parts - start) / (end - start)
                    estimate = [abs(a + (b-a)*fraction) for a, b in zip(observed[start], observed[end])]
                    score = (max(estimate), sum(estimate), span)
                    if score[0] <= limit * margin and (best is None or score < best[0]):
                        best = (score, {"method": "ordered-chroma-blocks-v1", "anchors": pair, "secondParts": parts})
    return best[1] if best else None


class Feedback:
    """One instance per file. Never carry chroma compensation across qualities."""
    def __init__(self, spec, tier, quality, controller=None, *, probe_opposed=False, adaptive=False):
        self.policy = spec["colour"]
        self.limits = self.policy["feedback"]
        self.cap = spec["preview"]["maxBytesPerFile"] if tier == "1440p" else None
        self.quality = spec["preview"]["baseQuality"] if self.cap else quality
        self.offset = [0, 0]
        self.tried = []
        self.sizes = {}
        self.identity = None
        self.done = False
        require(controller in (None, PREVIOUS_CONTROLLER, REGIONAL_CONTROLLER) or controller == self.limits.get("controller") == CONTROLLER,
                "Unknown colour feedback controller")
        self.controller = controller
        self.response = []
        self.initial_region_errors = []
        self.samples = []
        self.blend = None
        self.probe_opposed = probe_opposed
        self.adaptive = adaptive
        self.used_adaptive = False
        self.used_opposed_probe = False

    def observe(self, proof, quality, size):
        require(not self.done, "Unexpected pass after colour convergence")
        require(type(quality) is int and 0 <= quality <= 100 and quality == self.quality,
                "Unexpected feedback quality")
        require(type(size) is int and size > 0, "Invalid feedback byte count")
        match = measured(proof, self.policy)
        identity = [proof[k] for k in ("sourceBlob", "referenceSha256", "reference", "width", "height", "browser")]
        identity.extend(proof[k]["pixels"] for k in ("neutral", "shadow"))
        if self.identity is None:
            self.identity = identity
        require(identity == self.identity, "Reference, source, tier or browser changed during feedback")
        require(proof["appliedCbCr"] == self.offset, "Applied offsets disagree with automatic feedback")
        require(proof.get("appliedChromaBlend") == self.blend, "Applied blend disagrees with automatic feedback")
        self.sizes[str(quality)] = size
        # A correction can itself put a previously compliant preview over the cap.
        if self.cap and size > self.cap:
            require(quality > 0, "Cannot meet the preview byte cap")
            self.quality -= 1
            self.offset = [0, 0]
            self.tried.clear()
            self.response.clear()
            self.initial_region_errors.clear()
            self.samples.clear()
            self.blend = None
            return
        if match:
            self.done = True
            return
        errors = [proof["decoded"][axis] - proof["reference"][axis] for axis in ("a", "b")]
        for region in ("neutral", "shadow"):
            if proof[region]["pixels"] >= self.policy["minimumRegionPixels"]:
                errors.extend(proof[region][axis] for axis in ("a", "b"))
        limit = self.policy["maxMeanAxisError"]
        if self.controller == CONTROLLER:
            controls = self.offset * 2 if len(self.offset) == 2 else self.offset
            self.samples.append((controls, errors, self.blend))
            require(len(self.samples) < self.limits["maxPassesPerQuality"], "Colour did not converge")
            if len(self.samples) >= 6:
                mix = measured_blend(self.samples, limit)
                # At native quality a full-code separation can survive in
                # small blocks. Keep that finer grid for a confident fit.
                fine = (mix and self.cap is None and
                        any(abs(a-b) >= 1 for a, b in zip(*mix["anchors"])))
                if (self.adaptive and not fine and self.response and self.blend is None and
                        len(self.samples) == self.limits["maxPassesPerQuality"] - 1):
                    mix = measured_blend(self.samples, limit, margin=.95)
                    if mix:
                        # Sub-code corrections on flat fills may disappear within a
                        # transform block. Preserve each anchor over a superblock.
                        self.used_adaptive = True
                        mix["method"] = "ordered-chroma-blocks-64"
                if mix:
                    left, right = mix["anchors"]
                    self.offset = [a + (b-a)*mix["secondParts"]/64 for a, b in zip(left, right)]
                    self.blend = mix
                    return
                require(self.blend is None, "No measured blend converged. Inspect regional colour and the source conversion")
        conflict = (max(map(abs, errors[:2])) > limit and any(abs(x) > limit for x in errors[2:])
                    and any(max(axis) - min(axis) > 2 * limit + 1e-9
                            for axis in (errors[::2], errors[1::2])))
        # The first uniform adjustment can move an initially compliant region
        # outside tolerance. Detect that on the actual decode while enough
        # passes remain for four response probes and a fitted correction.
        regional_errors = [max(abs(a), abs(b)) for a, b in zip(errors[2::2], errors[3::2])]
        if not self.tried and not self.response:
            self.initial_region_errors = regional_errors
        new_conflict = (self.controller in (REGIONAL_CONTROLLER, CONTROLLER) and len(self.tried) == 1
                        and any(before <= limit < after for before, after in
                                zip(self.initial_region_errors, regional_errors)))
        if (self.probe_opposed and self.controller == CONTROLLER and len(self.samples) == 3
                and len(self.tried) == 2 and not self.response
                and opposed_after_uniform(self.samples[0][1], errors, limit)):
            self.used_opposed_probe = True
            new_conflict = True
        if self.adaptive and len(self.samples) == 1 and distinct_shadow_error(proof, self.policy):
            self.used_adaptive = True
            conflict = True
        if self.controller and (self.response or (not self.tried and conflict) or new_conflict):
            self.response.append((self.offset * 2 if len(self.offset) == 2 else self.offset, errors))
            require(len(self.tried) + len(self.response) < self.limits["maxPassesPerQuality"],
                    "Colour did not converge")
            self.offset = response_step(self.response, self.limits["maxOffset10Bit"])
            return
        # A regional miss can survive even when the frame average looks fine.
        # Centre a single uniform adjustment between the most extreme residuals.
        # Do not mask, recolour or neutralise any area of the artwork.
        residuals = [proof["residualCbCr"]]
        for key in ("neutral", "shadow"):
            region = proof[key]
            if (region["pixels"] >= self.policy["minimumRegionPixels"] and
                    max(abs(region[k]) for k in ("a", "b")) > self.policy["maxMeanAxisError"]):
                residuals.append(region["residualCbCr"])
        step = [(min(axis) + max(axis)) / 2 for axis in zip(*residuals)]
        # Bracket a sign reversal on each axis. A flat patch can jump between
        # two quantised colours even when the offsets differ by a fraction.
        for i, error in enumerate(step):
            opposite = [old[i] for old, prior in self.tried
                        if prior[i]*error < 0 and (self.offset[i]-old[i])*error > 0]
            if opposite:
                nearest = min(opposite, key=lambda x: abs(x-self.offset[i]))
                if abs(error) >= abs(self.offset[i]-nearest):
                    step[i] = (self.offset[i]-nearest)/2
        self.tried.append((self.offset, step))
        require(len(self.tried) < self.limits["maxPassesPerQuality"], "Colour did not converge")
        # Invert the measured signed error. Bisect repeated steps rather than
        # oscillating between quantisation bins. Never adjust Y or the endpoint.
        for divisor in (1, 2, 4, 8, 16):
            target = [round(x - dx/divisor, 6) for x, dx in zip(self.offset, step)]
            require(max(map(abs, target)) <= self.limits["maxOffset10Bit"],
                    "Excessive chroma correction. Check the grade and colour conversion")
            if all(target != old for old, _ in self.tried):
                self.offset = target
                return
        raise ValueError("No useful uniform correction. Inspect regional colour and the source conversion")


def replay(receipt, spec, tier):
    """Reject standalone readings, skipped passes, changed references or a stale final pass."""
    proof = receipt.get("colourCheck", {})
    trace = receipt.get("colourFeedback")
    require(isinstance(trace, dict) and trace.get("producer") == spec["colour"]["feedback"]["producer"]
            and isinstance(trace.get("previous"), list), "Missing automatic colour feedback history")
    quality = receipt["recipe"]["baseQuality"]
    opposed = trace.get("opposedRegionProbe", False)
    require(type(opposed) is bool, "Invalid opposed regional probe")
    adaptive = trace.get("adaptiveRegions", False)
    require(type(adaptive) is bool and (not adaptive or trace.get("controller") == CONTROLLER),
            "Unknown regional feedback mode")
    state = Feedback(spec, tier, quality, trace.get("controller"), probe_opposed=opposed, adaptive=adaptive)
    for attempt in trace["previous"]:
        require(isinstance(attempt, dict), "Invalid feedback record")
        state.observe(attempt.get("colourCheck"), attempt.get("baseQuality"), attempt.get("bytes"))
    state.observe(proof, quality, receipt.get("bytes"))
    require(state.done, "Colour feedback has not converged on a compliant file")
    require(state.used_opposed_probe == opposed, "Unobserved opposed regional probe")
    require(state.used_adaptive == adaptive, "Unobserved adaptive correction")
    if adaptive:
        first = next((p["colourCheck"] for p in trace["previous"] if p["baseQuality"] == quality), proof)
        expected = distinct_shadow_error(first, spec["colour"]) and len(proof["appliedCbCr"]) == 4
        require((receipt["recipe"].get("regionalChromaWeight") == "shadow-l35-55") == expected,
                "Shadow weighting disagrees with initial measurement")
    if receipt["recipe"].get("regionalChromaWeight") == "shadow-l35-55":
        require(adaptive, "Unobserved shadow weighting")
    elif "regionalChromaWeight" in receipt["recipe"]:
        require(receipt["recipe"]["regionalChromaWeight"] == "d65-10-20",
                "Unknown regional chroma interpolation")
        series = [step["colourCheck"] for step in trace["previous"] if step["baseQuality"] == quality] + [proof]
        require(series[0]["appliedCbCr"] == [0, 0] and distinct_neutral_error(series[0], spec["colour"])
                and any(len(p["appliedCbCr"]) == 4 for p in series),
                "Unobserved perceptual chroma interpolation")
    if len(state.sizes) > 1:
        require(receipt.get("tuning", {}).get("attempts") == state.sizes, "Feedback size history mismatch")
