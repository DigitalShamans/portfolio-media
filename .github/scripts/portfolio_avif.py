#!/usr/bin/env python3
"""Encode one approved portfolio SDR/HDR pair, measure, compensate and verify."""
import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import zlib
import zipfile

from portfolio_bt709 import write_base
from portfolio_delivery import storage_key
from portfolio_feedback import Feedback, distinct_shadow_error, distinct_neutral_error, measured, replay, require

HERE = Path(__file__).resolve().parent
loader = importlib.util.spec_from_file_location("renditions", HERE / "validate-portfolio-renditions.py")
gate = importlib.util.module_from_spec(loader)
loader.loader.exec_module(gate)


def hdr_samples_sha256(samples):
    """Fingerprint exact RGB16 samples and dimensions independently of PNG compression."""
    h, w, channels = samples.shape
    require(channels == 3, "Expected RGB16 HDR pixels")
    digest = hashlib.sha256(struct.pack(">II", w, h))
    for start in range(0, h, 128):
        digest.update(samples[start:start+128].astype(">u2", copy=False).tobytes())
    return digest.hexdigest()


def rgb16_png(samples, *, srgb):
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data))

    height, width, _ = samples.shape
    header = struct.pack(">IIBBBBB", width, height, 16, 2, 0, 0, 0)
    rows = samples.astype(">u2", copy=False)
    data = b"".join(b"\0" + row.tobytes() for row in rows)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + (chunk(b"sRGB", b"\0") if srgb else b"")
            + chunk(b"IDAT", zlib.compress(data, 1)) + chunk(b"IEND", b""))


def reference_png(srgb):
    """Freeze the same uncorrected working pixels as 16-bit RGB, tagged sRGB."""
    import numpy as np
    return rgb16_png(np.rint(srgb * 65535), srgb=True)


def derive_pq(pixels, policy):
    """Match Image Processor AvifHdrGrade.Derive at 16-bit precision in BT.709."""
    import numpy as np
    require(policy["fallback"] == "ds-derived-pq-v1" and policy["cicp"] == "1/16/1",
            "Unknown derived HDR method or primaries")
    peak, white = policy["highlightNits"], policy["referenceWhiteNits"]
    require(0 < white < peak <= 10000, "Invalid HDR luminance targets")
    codes = np.arange(65536, dtype=np.float64) / 65535
    linear = np.where(codes <= .04045, codes / 12.92, ((codes + .055) / 1.055) ** 2.4)
    m = (codes * peak / 10000) ** (2610 / 16384)
    pq = np.rint(65535 * ((3424/4096 + 2413/128*m) / (1 + 2392/128*m)) ** (2523/32)).astype(np.uint16)
    result = np.empty(pixels.shape, dtype=np.uint16)
    for start in range(0, len(pixels), 128):
        block = pixels[start:start+128].astype(np.float64, copy=False)
        require(np.isfinite(block).all() and block.min() >= 0 and block.max() <= 1, "Invalid sRGB reference")
        rgb = linear[np.rint(block * 65535).astype(np.uint16)]
        y = .2126*rgb[:,:,0] + .7152*rgb[:,:,1] + .0722*rgb[:,:,2]
        knee = np.clip((y - .65) / .35, 0, 1)
        scale = (white + (peak-white) * knee**2 * (3 - 2*knee)) / peak
        result[start:start+128] = pq[np.rint(rgb * scale[:,:,None] * 65535).astype(np.uint16)]
    return result


def endpoint(job, directory, scratch, pixels, policy, recipe):
    """Only absence of a master selects the default. Never mask a broken supplied master."""
    if "hdr" in job:
        master = (directory / job["hdr"]).resolve(strict=True)
        alternate = scratch / ("hdr" + master.suffix.lower())
        shutil.copyfile(master, alternate)
        recipe["hdrSource"] = policy["preferred"]
        return alternate, job.get("hdrCicp")
    require("hdrCicp" not in job, "Omit HDR tags when deriving the endpoint")
    alternate = scratch / "hdr.png"
    samples = derive_pq(pixels, policy)
    alternate.write_bytes(rgb16_png(samples, srgb=False))
    recipe["hdrSamplesSha256"] = hdr_samples_sha256(samples)
    recipe.update(hdrSource=policy["fallback"], derivedHdrHighlightNits=policy["highlightNits"],
                  referenceWhiteNits=policy["referenceWhiteNits"])
    return alternate, policy["cicp"]


def encoder_options(recipe, cicp):
    tags = "/".join(map(str, recipe["baseCicp"]))
    args = ["--cicp-base", tags, "--ignore-profile", "-d", recipe["baseDepth"], "-y", recipe["baseChroma"],
            "-q", recipe["baseQuality"], "--qalpha", 100, "-s", recipe["speed"], "-j", 2,
            "--downscaling", recipe["gainMapDownscaling"], "--depth-gain-map", recipe["gainMapDepth"],
            "--yuv-gain-map", recipe["gainMapChroma"], "--qgain-map", recipe["gainMapQuality"],
            "--max-headroom", 0]
    if cicp:
        args.extend(["--cicp-alternate", cicp])
    return list(map(str, args))


def encode(encoder, alternate, cicp, base, candidate, recipe):
    subprocess.run([str(encoder), "combine", str(base), str(alternate), str(candidate), *encoder_options(recipe, cicp)],
                   check=True, stdout=sys.stderr)


def compare(reference, candidate, source, offset, policy):
    result = subprocess.run(["node", str(HERE / "portfolio-colour.cjs"), "--feedback",
                             str(reference), str(candidate), source, *map(str, offset)],
                            stdout=subprocess.PIPE, text=True, timeout=300)
    # A browser crash or malformed response must never trigger a correction.
    if result.returncode not in (0, 2):
        result.check_returncode()
    proof = json.loads(result.stdout)
    require(measured(proof, policy) == (result.returncode == 0), "Browser and producer disagree")
    return proof


class PassCheckpoints:
    """Keep privately measured attempts across failed jobs. Publish completed entries atomically."""
    def __init__(self, directory):
        self.directory = directory
        self.used = set()

    def entry(self, inputs):
        key = hashlib.sha256(json.dumps(inputs, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
        entry = self.directory / (key + ".avifpass")
        self.used.add(entry)
        return entry

    def restore(self, entry, output):
        try:
            with zipfile.ZipFile(entry) as archive:
                record = json.loads(archive.read("measurement.json"))
                candidate = archive.read("candidate.avif")
            if (record["key"] != entry.stem or record["bytes"] != len(candidate) or
                    record["colourCheck"]["outputSha256"] != hashlib.sha256(candidate).hexdigest()):
                return False
        except (FileNotFoundError, zipfile.BadZipFile, KeyError, ValueError, TypeError):
            return False
        output.write_bytes(candidate)
        return True

    def save(self, entry, output, proof):
        self.directory.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=self.directory, delete=False) as handle:
            pending = Path(handle.name)
        try:
            record = {"key": entry.stem, "bytes": output.stat().st_size, "colourCheck": proof}
            with zipfile.ZipFile(pending, "w") as archive:
                archive.write(output, "candidate.avif")
                archive.writestr("measurement.json", json.dumps(record))
            pending.replace(entry)
        finally:
            pending.unlink(missing_ok=True)

    def release(self):
        # A concurrent retry or another source can own other entries in this directory.
        for entry in self.used:
            entry.unlink(missing_ok=True)


def run_loop(spec, tier, quality, make_pass):
    """Follow every decision in order, freshly measuring new or verified checkpoint bytes."""
    controller = spec["colour"]["feedback"].get("controller")
    state = Feedback(spec, tier, quality, controller, probe_opposed=True, adaptive=True)
    previous = []
    while not state.done:
        quality, offset = state.quality, state.offset.copy()
        proof, size = make_pass(quality, offset, state.blend) if state.blend else make_pass(quality, offset)
        a, b = [proof["decoded"][k] - proof["reference"][k] for k in ("a", "b")]
        regions = [f"{k} {proof[k]['a']:+.4f}/{proof[k]['b']:+.4f}" for k in ("neutral", "shadow")
                   if proof[k]["pixels"] >= spec["colour"]["minimumRegionPixels"]]
        print(f"Pass {len(previous)+1} Q{quality} {size} bytes Cb/Cr {offset} "
              f"mean CIELAB change (decoded minus reference) a* {a:+.6f} b* {b:+.6f}",
              *regions, file=sys.stderr, flush=True)
        state.observe(proof, quality, size)
        if not state.done:
            previous.append({"colourCheck": proof, "baseQuality": quality, "bytes": size})
    fields = {"colourCheck": proof, "bytes": size, "sha256": proof["outputSha256"],
              "colourFeedback": {"producer": spec["colour"]["feedback"]["producer"],
                                 "controller": controller, "previous": previous}}
    if state.used_adaptive:
        fields["colourFeedback"]["adaptiveRegions"] = True
    if state.used_opposed_probe:
        fields["colourFeedback"]["opposedRegionProbe"] = True
    if len(state.sizes) > 1:
        fields["tuning"] = {"attempts": state.sizes}
    return quality, fields


def prepare(job, directory, tools, scratch, spec, checkpoints):
    import numpy as np
    from PIL import Image, ImageOps

    gallery, tier = job["gallery"], job["tier"]
    require(re.fullmatch(r"[a-z0-9-]+", gallery) and tier in spec["colour"]["requiredFor"], "Invalid gallery or tier")
    preview = tier == "1440p"
    target = spec["preview" if preview else "full"]
    quality = target["baseQuality"]
    require(type(job.get("baseQuality", quality)) is int and job.get("baseQuality", quality) == quality,
            "Conflicting base quality for this tier")
    receipt = {key: job[key] for key in ("sourceBlob", "sourceRevision", "artworkId")}
    require(gate.UUID.fullmatch(receipt["artworkId"]) and re.fullmatch("[a-f0-9]{40}", receipt["sourceRevision"]),
            "Invalid artwork UUID or source revision")
    source = (directory / job["source"]).resolve(strict=True)
    raw = source.read_bytes()
    blob = hashlib.sha1(f"blob {len(raw)}\0".encode() + raw).hexdigest()
    require(blob == receipt["sourceBlob"], "Source bytes differ from the approved Git blob")
    with Image.open(source) as image:
        sw, sh = ImageOps.exif_transpose(image).size
    receipt.update(sourceWidth=sw, sourceHeight=sh)
    width = min(target["width"], sw) if preview else sw
    pixels = np.load(directory / job["reference"], allow_pickle=False)
    require(isinstance(pixels, np.ndarray) and pixels.ndim == 3 and pixels.shape[1:] == (width, 3)
            and abs(pixels.shape[0] - sh * width / sw) <= 0.5, "Reference has wrong tier dimensions")
    pixels.flags.writeable = False
    dims = (width, pixels.shape[0])
    receipt.update(width=width, height=dims[1])
    recipe = {k: v for k, v in spec["avif"].items() if k != "linuxArchive"}
    recipe.update(baseQuality=quality, gainMapQuality=target["gainMapQuality"],
                  resize=target["resize"] if preview else "native", sourceGrade=job["sourceGrade"])
    require(isinstance(recipe["sourceGrade"], str) and recipe["sourceGrade"].strip(), "Missing approved grade")
    receipt["recipe"] = recipe
    gate.checked_recipe(receipt, ".avif", tier, spec, gallery)

    suffix = ".exe" if sys.platform == "win32" else ""
    encoder, decoder = [tools / (tool + suffix) for tool in ("avifgainmaputil", "avifdec")]
    info = subprocess.run([str(encoder), "help"], capture_output=True, text=True, check=True, timeout=15)
    require(re.search(r"Version:\s*" + re.escape(recipe["encoderVersion"]) + r"\b", info.stdout + info.stderr),
            "Wrong avifgainmaputil version")
    decode = gate.Decoder(decoder, spec["avif"], scratch)
    alternate, cicp = endpoint(job, directory, scratch, pixels, spec["hdr"], recipe)
    if alternate.suffix == ".avif":
        require(not cicp, "Use the authored AVIF master tags")
        meta = subprocess.run([str(decoder), "--info", str(alternate)], check=True, capture_output=True, text=True)
        text = (meta.stdout + meta.stderr).split(" * Alternate image:")[0]
        require(re.search(r"Transfer Char\.\s*:\s*16\b", text) and re.search(r"Bit Depth\s*:\s*(10|12)\b", text)
                and re.search(r", 1 frame\s*$", meta.stdout + meta.stderr, re.M), "Expected a still PQ master")
    else:
        require(alternate.suffix in (".png", ".y4m") and cicp in ("1/16/1", "9/16/9"),
                "Provide the approved PQ endpoint and its actual CICP")
    recipe["hdrSha256"] = hashlib.sha256(alternate.read_bytes()).hexdigest()
    recipe["hdrCicp"] = cicp or "embedded"
    gate.check_endpoint(recipe, spec["hdr"])
    reference = scratch / "reference.png"
    reference.write_bytes(reference_png(pixels))
    reference_hash = hashlib.sha256(reference.read_bytes()).hexdigest()
    binaries = [encoder, decoder] + sorted(p for p in tools.iterdir() if p.is_file() and
                                           (p.suffix.lower() in (".dll", ".dylib") or ".so" in p.suffixes))
    tool_hashes = {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in binaries}
    fixed_inputs = {"gallery": gallery, "tier": tier, "source": dict(receipt, recipe=dict(recipe)),
                    "reference": reference_hash, "tools": tool_hashes, "command": "combine",
                    "alternateFormat": alternate.suffix, "versionInfo": info.stdout + info.stderr}
    candidate = scratch / "candidate.avif"
    perceptual = used_perceptual = False

    def make_pass(q, offsets, blend=None):
        nonlocal perceptual, used_perceptual
        if offsets == [0, 0]:
            perceptual = used_perceptual = False
        recipe["baseQuality"] = q
        with tempfile.TemporaryDirectory(dir=scratch) as work:
            base = Path(work) / "base.y4m"
            write_base(base, pixels, *offsets, blend=blend, perceptual=perceptual)
            if perceptual and len(offsets) == 4:
                used_perceptual = True
            output = Path(work) / "encoded.avif"
            inputs = [fixed_inputs, encoder_options(recipe, cicp), offsets, hashlib.sha256(base.read_bytes()).hexdigest()]
            if blend:
                inputs.append(blend)
            entry = checkpoints.entry(inputs)
            reused = checkpoints.restore(entry, output)
            if reused:
                print(f"Rechecking saved Q{q} pass at Cb/Cr {offsets}", file=sys.stderr, flush=True)
            else:
                encode(encoder, alternate, cicp, base, output, recipe)
            require(decode(output) == dims, "Incorrect dimensions after encoding")
            proof = compare(reference, output, blob, offsets, spec["colour"])
            if offsets == [0, 0]:
                perceptual = ("shadow" if distinct_shadow_error(proof, spec["colour"])
                              else distinct_neutral_error(proof, spec["colour"]))
            if blend:
                proof["appliedChromaBlend"] = blend
            require(proof["referenceSha256"] == reference_hash
                    and proof["outputSha256"] == hashlib.sha256(output.read_bytes()).hexdigest()
                    and proof["sourceBlob"] == blob and (proof["width"], proof["height"]) == dims,
                    "Browser measured different bytes")
            if not reused:
                checkpoints.save(entry, output, proof)
            output.replace(candidate)
            return proof, candidate.stat().st_size

    _, fields = run_loop(spec, tier, quality, make_pass)
    recipe["chromaGamut"] = "source-srgb"
    if used_perceptual:
        recipe["regionalChromaWeight"] = "shadow-l35-55" if perceptual == "shadow" else "d65-10-20"
    receipt.update(fields)
    gate.verify_receipt(candidate, receipt, job["artworkId"], dims, tier, spec, gallery)
    gate.check_colour(receipt, spec["colour"])
    replay(receipt, spec, tier)
    key = storage_key(tier, source.name)
    return candidate, key, {"specification": spec["id"], "files": {key: receipt}}


def produce(job_path, tools, output):
    spec = gate.read_json(HERE.parent / "portfolio-rendition-spec.json")
    job = gate.read_json(job_path)
    require(isinstance(job, dict), "Missing conversion job")
    require(not output.exists(), "Use a fresh private output directory")
    checkpoints = PassCheckpoints(output.parent / ".portfolio-avif-checkpoints" / output.name)
    with tempfile.TemporaryDirectory(dir=output.parent) as tmp:
        scratch = Path(tmp)
        candidate, key, document = prepare(job, job_path.parent, tools, scratch, spec, checkpoints)
        result = scratch / "result"
        (result / job["tier"]).mkdir(parents=True)
        candidate.rename(result / key)
        (result / "receipt.json").write_text(json.dumps(document, indent=2) + "\n", encoding="utf-8")
        (scratch / "reference.png").rename(result / "reference.png")
        result.rename(output)
    try:
        checkpoints.release()
    except OSError:
        print("Verified output is ready. Some private retry checkpoints remain.", file=sys.stderr)
    print(f"Verified {key}. Keep reference.png private and complete visual review before publication.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("job", type=Path)
    parser.add_argument("--tools", type=Path, required=True, help="Pinned libavif directory")
    parser.add_argument("--output", type=Path, required=True, help="New private result directory")
    args = parser.parse_args()
    try:
        produce(args.job.resolve(), args.tools.resolve(), args.output.absolute())
    except (ValueError, KeyError, TypeError, OSError, subprocess.SubprocessError) as error:
        sys.exit(f"AVIF conversion stopped: {error}")
