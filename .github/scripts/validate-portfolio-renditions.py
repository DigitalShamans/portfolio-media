#!/usr/bin/env python3
"""Verify the approved public portfolio delivery policy, not just file extensions."""
import argparse
import hashlib
import json
import re
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path, PurePosixPath
from urllib.request import urlopen


ROOT = Path(__file__).resolve().parents[2]
SPEC_PATH = ".github/portfolio-rendition-spec.json"
RECEIPTS = "_data/rendition-receipts"
ASSET = re.compile(r"galleries/([^/]+)/(1440p|4k)/([^/]+\.(?:avif|webp))$", re.I)
MANIFEST = re.compile(r"galleries/([^/]+)/gallery\.json$")
RECEIPT = re.compile(r"_data/rendition-receipts/([^/]+)\.json$")
UUID = re.compile(r"[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$", re.I)


def require(condition, message):
    if not condition:
        raise ValueError(message)


def read_json(path, default=None):
    return json.loads(path.read_text(encoding="utf-8-sig")) if path.is_file() else default


def members(document):
    rows = document.get("items", []) if isinstance(document, dict) else document
    result = {}
    for row in rows or []:
        names = [row.get("image")] + ([row["compare"]] if row.get("compare") else []) + (row.get("additionalImages") or [])
        ids = row.get("artworkIds") or []
        for i, name in enumerate(names):
            if not isinstance(name, str) or PurePosixPath(name).suffix.lower() not in (".jpg", ".jpeg", ".png"):
                continue
            require(PurePosixPath(name).name == name, f"Unexpected gallery filename: {name}")
            artwork_id = ids[i] if i < len(ids) else None
            if name in result:
                require(result[name] == artwork_id, f"Conflicting gallery artwork UUID for {name}")
            result[name] = artwork_id
    return result


def git(root, *args):
    return subprocess.check_output(["git", "-C", str(root), *args])


def at_revision(root, base, path, default):
    try:
        return json.loads(git(root, "show", f"{base}:{path}").decode("utf-8-sig"))
    except subprocess.CalledProcessError:
        return default


def affected(root, base):
    # Do not let a rename, new gallery member or a changed receipt bypass checks.
    changed = git(root, "diff", "--no-renames", "--name-only", "-z", "--diff-filter=AMD", base, "HEAD").decode("utf-8").split("\0")
    result = {}
    local = read_json(root / "_data/gallery_delivery.json", {}).get("local_galleries", {})
    for path in changed:
        match = ASSET.fullmatch(path)
        if match:
            gallery, tier, name = match.groups()
            listed = members(read_json(root / "galleries" / gallery / "gallery.json", []))
            still_listed = (PurePosixPath(name).stem in {PurePosixPath(n).stem for n in listed} if tier == "1440p"
                            else PurePosixPath(name).stem in set(listed.values()))
            if (root / path).is_file() or still_listed:
                result.setdefault(gallery, set()).add(f"{tier}/{name}")
        match = MANIFEST.fullmatch(path)
        if match and match[1] not in local:
            gallery = match[1]
            old = members(at_revision(root, base, path, []))
            new = members(read_json(root / path))
            for name in set(new) - set(old) | {name for name in set(new) & set(old) if new[name] != old[name]}:
                stem = PurePosixPath(name).stem
                result.setdefault(gallery, set()).update((f"1440p/{stem}.avif", f"1440p/{stem}.webp"))
        match = RECEIPT.fullmatch(path)
        if match:
            old = at_revision(root, base, path, {}).get("files", {})
            new = read_json(root / path, {}).get("files", {})
            result.setdefault(match[1], set()).update(k for k, v in new.items() if old.get(k) != v)
            result[match[1]].update(k for k in old.keys() - new.keys() if
                re.fullmatch(r"(1440p|4k)/[^/]+\.(avif|webp)", k) and (root / "galleries" / match[1] / k).is_file())
    return {folder: paths for folder, paths in result.items() if paths}


def budget(label, sizes, policy):
    require(sizes, f"{label}: no included previews")
    total, count = sum(sizes.values()), len(sizes)
    mean = total / count
    outliers = [name for name, size in sizes.items() if size * count > policy["maxMeanMultiplier"] * total]
    largest = max(sizes.values())
    print(f"{label}: {count} files, {total:,} bytes, mean {mean:,.1f}, max {largest:,}, "
          f"{sum(size > 500000 for size in sizes.values())} over 500,000 bytes")
    failures = []
    if total >= policy["meanBytesExclusive"] * count:
        failures.append(f"mean {mean:,.1f} must be below {policy['meanBytesExclusive']:,} bytes")
    if outliers:
        failures.append(f"{len(outliers)} file(s) exceed {policy['maxMeanMultiplier']}× final mean: {', '.join(outliers)}")
    return failures


def webp_info(path):
    data = path.read_bytes()
    require(len(data) >= 20 and data[:4] == b"RIFF" and data[8:12] == b"WEBP"
            and int.from_bytes(data[4:8], "little") + 8 == len(data), f"{path}: invalid WebP container")
    width = height = 0
    icc = still = False
    i = 12
    while i + 8 <= len(data):
        kind, size = data[i:i+4], int.from_bytes(data[i+4:i+8], "little")
        end = i + 8 + size
        require(end <= len(data), f"{path}: truncated WebP chunk")
        chunk = data[i+8:end]
        if kind == b"VP8X":
            require(len(chunk) == 10 and not chunk[0] & 2, f"{path}: invalid or animated WebP")
            width, height = (1 + int.from_bytes(chunk[4:7], "little"), 1 + int.from_bytes(chunk[7:10], "little"))
        elif kind == b"ICCP":
            icc = len(chunk) >= 128 and chunk[36:40] == b"acsp" and chunk[16:20] == b"RGB "
        elif kind == b"VP8 ":
            require(len(chunk) >= 10 and chunk[3:6] == b"\x9d\x01\x2a", f"{path}: invalid VP8 key frame")
            w, h = int.from_bytes(chunk[6:8], "little") & 0x3fff, int.from_bytes(chunk[8:10], "little") & 0x3fff
            require(not width or (width, height) == (w, h), f"{path}: inconsistent WebP dimensions")
            width, height, still = w, h, True
        elif kind == b"VP8L":
            require(len(chunk) >= 5 and chunk[0] == 0x2f, f"{path}: invalid VP8L")
            bits = int.from_bytes(chunk[1:5], "little")
            w, h = (bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1
            require(not width or (width, height) == (w, h), f"{path}: inconsistent WebP dimensions")
            width, height, still = w, h, True
        i = end + (size & 1)
    require(i == len(data) and width and height and still and icc, f"{path}: require still WebP with embedded RGB ICC profile")
    return width, height


def avif_info(text, policy):
    base = text.split(" * Alternate image:")[0]
    def field(name):
        match = re.search(r"^\s*\*\s*" + re.escape(name) + r"\s*:\s*(.*?)\s*$", base, re.M)
        require(match, f"decoder missing {name}")
        return match[1]
    width, height = map(int, field("Resolution").split("x"))
    require(field("Bit Depth") == str(policy["baseDepth"]), "AVIF base is not 10-bit")
    require(field("Format") == "YUV" + policy["baseChroma"], "AVIF base chroma is not 4:4:4")
    require(field("Range") == policy["baseRange"], "AVIF base is not full range")
    require([int(field(k)) for k in ("Color Primaries", "Transfer Char.", "Matrix Coeffs.")] == policy["baseCicp"],
            "AVIF base CICP is not 1/13/1")
    map_text = field("Gain map")
    factor = policy["gainMapDownscaling"]
    expected = f"{(width+factor-1)//factor}x{(height+factor-1)//factor} pixels, {policy['gainMapDepth']} bit, YUV{policy['gainMapChroma']}, Full Range,"
    require(map_text.startswith(expected) and "Base Headroom 0.00 (SDR)" in map_text and "(HDR)" in map_text,
            f"Missing or nonconforming adaptive gain map; expected {expected}")
    require(re.search(r", 1 frame\s*$", text, re.M), "AVIF must be a single still frame")
    return width, height


def checked_recipe(receipt, extension, tier, spec):
    recipe = receipt.get("recipe", {})
    approved = receipt.get("qualityApproval")
    has_approval = isinstance(approved, str) and bool(approved.strip())
    if extension == ".avif":
        policy = spec["avif"]
        keys = ("encoderVersion", "speed", "baseDepth", "baseChroma", "baseRange", "baseCicp",
                "gainMapDepth", "gainMapChroma", "gainMapDownscaling")
        for key in keys:
            require(recipe.get(key) == policy[key], f"recipe {key} must be {policy[key]}")
        tier_policy = spec["preview"] if tier == "1440p" else spec["full"]
        for q in ("baseQuality", "gainMapQuality"):
            actual = recipe.get(q)
            require(type(actual) is int and 0 <= actual <= 100, f"recipe missing valid {q}")
            require(actual == tier_policy[q] or has_approval, f"recipe {q} differs from approved tier or lacks owner quality approval")
    else:
        policy = spec["preview"]
        require(recipe.get("method") == policy["webpMethod"] and recipe.get("resize") == policy["resize"],
                "WebP must use method 6 and Lanczos")
        actual = recipe.get("quality")
        require(type(actual) is int and 0 <= actual <= 100 and (actual == policy["webpQuality"] or has_approval),
                "WebP must use Q92 or a recorded owner quality approval")


def verify_receipt(path, receipt, artwork_id, dimensions, tier, spec):
    require(receipt, f"{path}: missing rendition receipt")
    require(UUID.fullmatch(artwork_id or "") and receipt.get("artworkId") == artwork_id, f"{path}: artwork UUID mismatch")
    require(receipt.get("bytes") == path.stat().st_size and receipt.get("sha256") == hashlib.sha256(path.read_bytes()).hexdigest(),
            f"{path}: receipt does not identify exact file bytes")
    require(isinstance(receipt.get("sourceBlob"), str) and re.fullmatch(r"[a-f0-9]{40}", receipt["sourceBlob"]),
            f"{path}: missing immutable source Git blob")
    require(dimensions == (receipt.get("width"), receipt.get("height")), f"{path}: receipt dimensions mismatch")
    sw, sh = receipt.get("sourceWidth"), receipt.get("sourceHeight")
    require(type(sw) is int and type(sh) is int and sw > 0 and sh > 0, f"{path}: missing source dimensions")
    target_w = min(sw, spec["preview"]["width"]) if tier == "1440p" else sw
    target_h = sh * target_w / sw
    require(dimensions[0] == target_w and abs(dimensions[1] - target_h) <= 0.5,
            f"{path}: wrong tier resize or aspect ratio")
    checked_recipe(receipt, path.suffix.lower(), tier, spec)


class Decoder:
    def __init__(self, path, policy, scratch):
        self.path, self.policy, self.scratch, self.ready = path, policy, scratch, False

    def __call__(self, path):
        if not self.ready:
            if not self.path:
                require(sys.platform.startswith("linux"), "Supply --decoder path to pinned avifdec on this platform")
                archive = self.policy["linuxArchive"]
                import io
                with urlopen(archive["url"], timeout=30) as response:
                    content = response.read(25_000_000)
                require(hashlib.sha256(content).hexdigest() == archive["sha256"], "Pinned libavif archive checksum mismatch")
                self.path = self.scratch / archive["decoder"]
                with zipfile.ZipFile(io.BytesIO(content)) as bundle:
                    self.path.write_bytes(bundle.read(archive["decoder"]))
                self.path.chmod(0o755)
            version = subprocess.run([str(self.path), "--version"], check=True, capture_output=True, text=True, timeout=15)
            require(re.search(r"Version:\s*" + re.escape(self.policy["encoderVersion"]) + r"\b", version.stdout + version.stderr),
                    "Wrong avifdec version")
            self.ready = True
        result = subprocess.run([str(self.path), "-j", "2", "--info", str(path)], check=True,
                                capture_output=True, text=True, timeout=60)
        return avif_info(result.stdout + result.stderr, self.policy)


def validate_gallery(root, gallery, touched, spec, decode):
    folder = root / "galleries" / gallery
    included = members(read_json(folder / "gallery.json", []))
    require(included, f"{gallery}: no listed gallery artworks")
    expected = {}
    for name, artwork_id in included.items():
        stem = PurePosixPath(name).stem
        for ext in ("avif", "webp"):
            expected[f"1440p/{stem}.{ext}"] = (name, artwork_id)
        if artwork_id:
            expected[f"4k/{artwork_id}.avif"] = (name, artwork_id)
    receipt_doc = read_json(root / RECEIPTS / f"{gallery}.json", {})
    receipts = receipt_doc.get("files", {})
    issues = []
    if touched is None:  # explicit complete audit, not a grandfathered success
        touched = {key for key in expected if key.startswith("1440p/") or (folder / key).is_file()}
    preview_touched = any(p.startswith("1440p/") for p in touched)
    if preview_touched:
        for extension in ("avif", "webp"):
            sizes = {}
            for key in expected:
                if key.startswith("1440p/") and key.endswith("." + extension):
                    if not (folder / key).is_file():
                        issues.append(f"{gallery}: missing included {key}")
                    else:
                        sizes[key] = (folder / key).stat().st_size
            if sizes:
                issues.extend(f"{gallery} {extension}: {failure}" for failure in budget(f"{gallery} {extension}", sizes, spec["preview"]))
    approvals = read_json(root / "_data/public-gallery-originals.json", {}).get("galleries", {})
    delivery = read_json(root / "_data/gallery_delivery.json", {})
    sources = delivery.get("gallery_original_sources", {}).get(gallery, {})
    verified = {}
    def inspect(key):
        if key not in verified:
            path = folder / key
            require(path.is_file(), f"missing {key}")
            verified[key] = decode(path) if path.suffix.lower() == ".avif" else webp_info(path)
        return verified[key]
    for key in sorted(touched):
        try:
            require(key in expected, f"{key}: not an included artwork rendition or UUID")
            name, artwork_id = expected[key]
            dims = inspect(key)
            require(receipt_doc.get("specification") == spec["id"], "missing or obsolete specification in receipt")
            verify_receipt(folder / key, receipts.get(key), artwork_id, dims, key.split("/")[0], spec)
            if key.startswith("1440p/"):
                peer = str(PurePosixPath(key).with_suffix(".webp" if key.endswith(".avif") else ".avif"))
                require(inspect(peer) == dims, f"{key}: fallback dimensions differ")
            else:
                source_gallery = sources.get(name, gallery)
                require(name in approvals.get(source_gallery, {}) or (folder / "4k" / name).is_file(),
                        f"{key}: no approved original JPG fallback")
        except (ValueError, OSError, subprocess.SubprocessError) as error:
            issues.append(f"{gallery}/{key}: {error}")
    return issues


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=ROOT)
    parser.add_argument("--decoder", type=Path)
    scope = parser.add_mutually_exclusive_group(required=True)
    scope.add_argument("--base")
    scope.add_argument("--gallery", action="append")
    args = parser.parse_args(argv)
    root = args.root.resolve()
    spec = read_json(root / SPEC_PATH)
    require(spec and spec["schemaVersion"] == 1, "Missing canonical portfolio rendition specification")
    galleries = affected(root, args.base) if args.base else {gallery: None for gallery in args.gallery}
    if not galleries:
        print("No new or changed public gallery renditions. Existing legacy files not recertified.")
        return 0
    failures = []
    with tempfile.TemporaryDirectory() as scratch:
        decoder = Decoder(args.decoder, spec["avif"], Path(scratch))
        for gallery, touched in sorted(galleries.items()):
            require(re.fullmatch(r"[a-z0-9-]+", gallery), f"Invalid gallery slug {gallery}")
            failures.extend(validate_gallery(root, gallery, touched, spec, decoder))
    if failures:
        for failure in failures:
            print("REJECTED:", failure, file=sys.stderr)
        return 1
    print("Approved portfolio rendition checks passed.")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ValueError, OSError, subprocess.SubprocessError) as error:
        print("Portfolio rendition validation blocked:", error, file=sys.stderr)
        sys.exit(1)
