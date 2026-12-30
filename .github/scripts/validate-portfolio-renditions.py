#!/usr/bin/env python3
"""Verify the approved public portfolio delivery policy, not just file extensions."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import time
from urllib.error import URLError
import hashlib
import json
import re
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path, PurePosixPath
from urllib.request import urlopen

from portfolio_feedback import measured, replay
import portfolio_delivery as delivery_host
import shared_artworks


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
    if not git(root, "ls-tree", base, "--", path):
        return default
    return json.loads(git(root, "show", f"{base}:{path}").decode("utf-8-sig"))


def affected(root, base):
    # Do not let a rename, new gallery member or a changed receipt bypass checks.
    changed = git(root, "diff", "--no-renames", "--name-only", "-z", "--diff-filter=AMD", base, "HEAD").decode("utf-8").split("\0")
    result = {}
    config = "_data/gallery_delivery.json"
    delivery = read_json(root / config, {})
    local = delivery.get("local_galleries", {})
    if config in changed:
        prior = at_revision(root, base, config, {})
        catalogue = read_json(root / "artworks.json", {}).get("artworks", {})
        def storage_records(doc):
            result = dict(doc.get("shared_artworks", {}))
            for uid, pin in doc.get("artwork_exceptions", {}).items():
                result[uid] = dict(pin)
            return result
        owners = shared_artworks.sources(root, delivery)
        previous = storage_records(prior)
        current = storage_records(delivery)
        for uid in previous.keys() | current.keys():
            old, new = previous.get(uid, {}), current.get(uid, {})
            if old == new:
                continue
            # Replacing a recorded owner with the same catalogue owner changes
            # no bytes. Preserve all exception proofs, even during migration.
            def evidence(row):
                return {k: v for k, v in row.items()
                        if k not in ("sourceGallery", "deliveryGallery", "original", "galleries")}
            if old.get("original") and not new.get("original") and evidence(old) == evidence(new):
                owner = shared_artworks.catalogue_owner(catalogue.get(uid, {}), old["original"])
                if owner and owner == old.get("sourceGallery") == old.get("deliveryGallery"):
                    continue
            for row in (old, new):
                binding = row if row.get("original") else owners.bindings.get(uid)
                if binding:
                    stem = PurePosixPath(binding["original"]).stem
                    result.setdefault(binding["deliveryGallery"], set()).update(
                        (f"1440p/{stem}.avif", f"1440p/{stem}.webp", f"4k/{stem}.avif"))
    if delivery_host.INDEX in changed:
        old_index = at_revision(root, base, delivery_host.INDEX, {}).get("galleries", {})
        delivery_host.routing_delta(root, base, old_index, delivery_host.records(root), result)
    for path in changed:
        match = ASSET.fullmatch(path)
        if match:
            gallery, tier, name = match.groups()
            if (delivery_host.INDEX in changed and name.endswith(".avif") and
                    f"{tier}/{name}" in delivery_host.records(root).get(gallery, {})):
                # The routing delta above verifies the former Git blob on the service.
                continue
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
            # Private AVIF bytes never appear in the Pages checkout. A deleted
            # receipt must still be inspected against its listed name and live key.
            removed = old.keys() - new.keys()
            if removed:
                folder = match[1]
                routes = delivery_host.records(root).get(folder, {})
                mapped = {delivery_host.storage_key(k.split("/")[0], v["original"]) for k, v in routes.items()}
                for key in removed:
                    if (re.fullmatch(r"(1440p|4k)/[^/]+\.(avif|webp)", key)
                            and (key in routes or key in mapped or (root / "galleries" / folder / key).is_file())):
                        result[folder].add(key)
    return {folder: paths for folder, paths in result.items() if paths}


def budget(label, sizes, policy):
    require(sizes, f"{label}: no included previews")
    total, count = sum(sizes.values()), len(sizes)
    cap = policy["maxBytesPerFile"]
    print(f"{label}: {count} files, {total:,} bytes, mean {total/count:,.2f}, max {max(sizes.values()):,}")
    return [f"{name}: {size:,} bytes exceeds {cap:,} bytes"
            for name, size in sizes.items() if size > cap]


def srgb_profile(profile):
    # ICC v2 desc and v4 mluc profiles store the description in ASCII or UTF-16BE.
    def word(offset):
        return int.from_bytes(profile[offset:offset+4], "big")
    if (len(profile) < 132 or word(0) != len(profile) or profile[36:40] != b"acsp"
            or profile[16:20] != b"RGB " or 132 + word(128) * 12 > len(profile)):
        return False
    for pos in range(132, 132 + word(128) * 12, 12):
        if profile[pos:pos+4] != b"desc":
            continue
        start, size = word(pos+4), word(pos+8)
        if start + size > len(profile):
            return False
        tag = profile[start:start+size]
        if tag[:4] == b"desc":
            return b"srgb" in tag[12:12+word(start+8)].lower()
        if tag[:4] == b"mluc":
            return "srgb".encode("utf-16-be") in tag[16:].lower()
    return False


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
            icc = srgb_profile(chunk)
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
    require(i == len(data) and width and height and still and icc, f"{path}: require still WebP with embedded sRGB ICC profile")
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


def checked_recipe(receipt, extension, tier, spec, gallery=None):
    recipe = receipt.get("recipe", {})
    preview = spec["preview"]
    if extension == ".avif":
        policy = spec["avif"]
        keys = ("encoderVersion", "speed", "baseDepth", "baseChroma", "baseRange", "baseCicp",
                "gainMapDepth", "gainMapChroma", "gainMapDownscaling")
        for key in keys:
            require(recipe.get(key) == policy[key], f"recipe {key} must be {policy[key]}")
        tier_policy = preview if tier == "1440p" else spec["full"]
        require(recipe.get("gainMapQuality") == tier_policy["gainMapQuality"], "AVIF gain map must remain Q60")
        if tier == "4k":
            require(recipe.get("resize") == "native", "4K must use native dimensions")
            actual = recipe.get("baseQuality")
            expected = tier_policy["baseQuality"]
            require(type(actual) is int and actual == expected, f"Native AVIF requires Q{expected}")
            return
        default = preview["baseQuality"]
    else:
        require(extension == ".webp" and tier == "1440p", "Unexpected WebP delivery tier")
        require(recipe.get("method") == preview["webpMethod"] and recipe.get("icc") == preview["webpIcc"],
                "WebP must use method 6 and sRGB ICC")
        default = preview["webpQuality"]

    require(recipe.get("resize") == preview["resize"], "Preview must use Lanczos")
    key = preview["reduceOnlyIfOverCap"][extension[1:]]
    actual = recipe.get(key)
    require(type(actual) is int and 0 <= actual <= default, f"{key} must be in 0..{default}")
    if actual < default:
        attempts = receipt.get("tuning", {}).get("attempts", {})
        initial = attempts.get(str(default))
        require(type(initial) is int and initial > preview["maxBytesPerFile"],
                f"Tuning requires an over-limit measurement at Q{default}")
        require(type(attempts.get(str(actual))) is int and attempts[str(actual)] == receipt.get("bytes"),
                f"Tuned Q{actual} measurement must match delivered bytes")


def verify_receipt(path, receipt, artwork_id, dimensions, tier, spec, gallery=None):
    require(receipt, f"{path}: missing rendition receipt")
    require(UUID.fullmatch(artwork_id or "") and receipt.get("artworkId") == artwork_id, f"{path}: artwork UUID mismatch")
    require(receipt.get("bytes") == path.stat().st_size and receipt.get("sha256") == hashlib.sha256(path.read_bytes()).hexdigest(),
            f"{path}: receipt does not identify exact file bytes")
    require(isinstance(receipt.get("sourceBlob"), str) and re.fullmatch(r"[a-f0-9]{40}", receipt["sourceBlob"]),
            f"{path}: missing immutable source Git blob")
    require(re.fullmatch(r"[a-f0-9]{40}", receipt.get("sourceRevision") or ""), f"{path}: missing source revision")
    require(dimensions == (receipt.get("width"), receipt.get("height")), f"{path}: receipt dimensions mismatch")
    sw, sh = receipt.get("sourceWidth"), receipt.get("sourceHeight")
    require(type(sw) is int and type(sh) is int and sw > 0 and sh > 0, f"{path}: missing source dimensions")
    target_w = min(sw, spec["preview"]["width"]) if tier == "1440p" else sw
    target_h = sh * target_w / sw
    require(dimensions[0] == target_w and abs(dimensions[1] - target_h) <= 0.5,
            f"{path}: wrong tier resize or aspect ratio")
    checked_recipe(receipt, path.suffix.lower(), tier, spec, gallery)


def check_endpoint(recipe, policy):
    require(re.fullmatch(r"[a-f0-9]{64}", recipe.get("hdrSha256") or ""), "Missing HDR endpoint hash")
    if recipe.get("hdrSource") == policy["preferred"]:
        require(recipe.get("hdrCicp") in ("embedded", "1/16/1", "9/16/9")
                and "derivedHdrHighlightNits" not in recipe, "Invalid HDR master metadata")
    else:
        require(recipe.get("hdrSource") == policy["fallback"] and recipe.get("hdrCicp") == policy["cicp"]
                and recipe.get("derivedHdrHighlightNits") == policy["highlightNits"]
                and recipe.get("referenceWhiteNits") == policy["referenceWhiteNits"],
                "Missing or inconsistent derived HDR endpoint")


def check_colour(receipt, policy):
    """Check measured bias on the exact output. The browser independently replays the global check."""
    proof = receipt.get("colourCheck")
    require(measured(proof, policy), "Excessive mean, neutral or shadow colour shift")
    require(proof["outputSha256"] == receipt["sha256"] and proof["sourceBlob"] == receipt["sourceBlob"]
            and proof["width"] == receipt["width"] and proof["height"] == receipt["height"],
            "Colour check belongs to another output, source or tier")
    return proof["reference"]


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



def unchanged_fallbacks(root, gallery, included, routes, shared):
    """Recognise only pre-rollout JPG/WebP pairs still awaiting a PNG source."""
    if not included or gallery not in ("props", "firearms"):
        return set()
    raw = (ROOT / ".github/legacy-jpg-webp.json").read_bytes().replace(b"\r\n", b"\n")
    require(hashlib.sha256(raw).hexdigest() == 'b27b10a040e0dbbcc95797766cd31e6689134e8e4a72af087a584b6b9146b5e9', "Legacy fallback snapshot changed")
    pins = json.loads(raw)[gallery]
    releases = read_json(root / "_data/public-webp-releases.json", {})["releases"][gallery]
    approved = read_json(root / "_data/public-gallery-originals.json", {})["galleries"][gallery]
    proofs = read_json(root / RECEIPTS / (gallery + ".json"), {}).get("files", {})
    result = set()
    for name in pins.keys() & included.keys():
        uid = included[name]
        stem = PurePosixPath(name).stem
        keys = {f"1440p/{stem}.avif", f"4k/{uid}.avif", f"4k/{stem}.avif", f"1440p/{stem}.webp"}
        if (gallery, name) in shared:
            continue
        web = f"1440p/{stem}.webp"
        if web in proofs and proofs[web].get("repairOf") and not (
                keys.intersection(routes) or (keys - {web}).intersection(proofs)):
            data = (root / "galleries" / gallery / web).read_bytes()
            proof = proofs[web]
            require(pins[name]["uuid"] == uid and pins[name]["jpg"] == approved.get(name)
                    and pins[name]["revision"] == releases.get(name)
                    and releases[name] == proof.get("jpgRevision") and proof.get("artworkId") == uid
                    and proof.get("sha256") == hashlib.sha256(data).hexdigest()
                    and proof.get("sourceGrade", proof.get("recipe", {}).get("sourceGrade")) == "Existing public JPG"
                    and len(data) <= read_json(root / SPEC_PATH)["preview"]["maxBytesPerFile"],
                    f"{gallery}/{name}: changed legacy original or invalid WebP size repair")
            # Leave this in the normal existing_pair_inventory path, which requires
            # the previous oversized blob, exact JPG revision and live source hash.
            continue
        if keys.intersection(routes) or keys.intersection(proofs):
            require({f"1440p/{stem}.avif", f"4k/{uid}.avif"}.issubset(routes)
                    and {f"1440p/{stem}.avif", f"4k/{stem}.avif", f"1440p/{stem}.webp"}.issubset(proofs),
                    f"{gallery}/{name}: incomplete conversion from legacy fallbacks")
            continue
        preview = root / "galleries" / gallery / "1440p" / (stem + ".webp")
        actual = dict(uuid=uid, webp=hashlib.sha256(preview.read_bytes()).hexdigest(),
                      jpg=approved.get(name), revision=releases.get(name))
        require(actual == pins[name],
                f"{gallery}/{name}: changed legacy fallback requires full conversion")
        result.add(name)
    return result


def existing_pair_inventory(root, base, slug, owners, spec):
    """What was actually delivered before this change, including unconverted galleries.

    A WebP-only pair can stay a pair only while its listed UUID, JPG source, release
    and delivery owner are identical. Never infer a pair from a missing file today.
    """
    if not base:
        return set()
    manifest = f"galleries/{slug}/gallery.json"
    previous = members(at_revision(root, base, manifest, []))
    if not previous:
        return set()
    current = members(read_json(root / manifest, []))
    def both(path):
        return at_revision(root, base, path, {}), read_json(root / path, {})
    delivery = both("_data/gallery_delivery.json")
    catalogues = both("artworks.json") if any(g == slug and o != g for (g, _), o in owners.items()) else None
    original = both("_data/public-gallery-originals.json")
    releases = both("_data/public-webp-releases.json")
    routes = both(delivery_host.INDEX)
    proofs = both(f"{RECEIPTS}/{slug}.json")
    old_tree = {}
    for line in git(root, "ls-tree", "-rlz", base, "--", f"galleries/{slug}/1440p").split(b"\0"):
        if line:
            meta, path = line.split(b"\t", 1)
            mode, kind, digest, size = meta.split()
            if mode.startswith(b"100") and kind == b"blob":
                old_tree[path.decode()] = (digest.decode(), int(size))
    pairs = set()
    repairs = []
    owner_pairs = {}
    for name, uid in current.items():
        if (previous.get(name) != uid or not UUID.fullmatch(uid or "") or
                PurePosixPath(name).suffix.lower() not in (".jpg", ".jpeg")):
            continue
        def pin(i):
            config = delivery[i]
            # Compare the UUID's actual old and new storage path. Read the
            # former table only when validating a pre-migration revision.
            group = None
            if catalogues:
                record = catalogues[i].get("artworks", {}).get(uid, {})
                group = shared_artworks.catalogue_owner(record, name)
            if not group:
                group = config.get("gallery_original_sources", {}).get(slug, {}).get(name, slug)
            return (group, original[i].get("galleries", {}).get(group, {}).get(name),
                    releases[i].get("releases", {}).get(group, {}).get(name),
                    config.get("public_originals_origin"), config.get("public_mode"))
        group, jpg, revision, _, _ = pin(0)
        if not jpg or pin(0) != pin(1) or not re.fullmatch("[a-f0-9]{40}", revision or ""):
            continue
        stem = PurePosixPath(name).stem
        keys = {f"1440p/{stem}.avif", f"4k/{stem}.avif", f"4k/{uid}.avif"}
        if any(keys.intersection(d.get("galleries", {}).get(slug, {})) for d in routes):
            continue
        if any(keys.intersection(d.get("files", {})) for d in proofs):
            continue
        key = f"1440p/{stem}.webp"
        path = f"galleries/{slug}/{key}"
        owner = owners.get((slug, name), slug)
        if owner != slug:
            # The consumer has no media of its own. Only follow a stable JPG
            # association to an independently verified, listed owner pair.
            require(re.fullmatch(r"[a-z0-9-]+", owner) and owners.get((owner, name), owner) == owner,
                    "Invalid shared pair owner")
            if group != owner or (root/path).exists():
                continue
            if owner not in owner_pairs:
                listed = members(read_json(root / "galleries" / owner / "gallery.json", []))
                owner_pairs[owner] = listed, existing_pair_inventory(root, base, owner, {}, spec)
            listed, approved = owner_pairs[owner]
            if name in approved and listed.get(name) == uid:
                pairs.add(name)
            continue
        if path not in old_tree or not (root/path).is_file():
            continue
        old_blob, size = old_tree[path]
        old, new = (d.get("files", {}).get(key) for d in proofs)
        data = (root/path).read_bytes()
        same = hashlib.sha1(f"blob {len(data)}\0".encode()+data).hexdigest() == old_blob
        if same and old == new:
            pairs.add(name)
            continue
        # The only standalone edit to a pair is a downsize of its oversized
        # fallback from the exact JPG already served to visitors.
        if (old or same or group != slug or size <= spec["preview"]["maxBytesPerFile"] or
                not new or new.get("repairOf") != old_blob or new.get("jpgRevision") != revision):
            continue
        require(new.get("artworkId") == uid and new.get("recipe", {}).get("sourceGrade") == "Existing public JPG",
                f"{path}: wrong artwork or JPG repair recipe")
        require(re.fullmatch(r"[a-z0-9-]+", slug) and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]*", name),
                "Unsafe gallery or original")
        if slug in ("props", "firearms"):
            pin = read_json(ROOT / ".github/legacy-jpg-webp.json")[slug].get(name)
            if pin:
                prior_data = git(root, "show", f"{base}:{path}")
                require(hashlib.sha256(prior_data).hexdigest() == pin["webp"],
                        f"{path}: repair baseline does not match the retained preview")
        repairs.append((name, revision, new.get("sourceBlob")))

    def verify_original(args):
        name, revision, blob = args
        url = f"{delivery_host.ORIGIN}/public-replacements/{slug}/{revision}/{name}"
        for attempt in range(3):
            try:
                with delivery_host.build_opener(delivery_host.NoRedirect).open(url, timeout=45) as response:
                    require(response.status == 200 and response.headers.get_content_type() == "image/jpeg",
                            f"{name}: expected the existing public JPG")
                    source = response.read(100_000_001)
                break
            except (TimeoutError, URLError):
                if attempt == 2:
                    raise
                time.sleep(2**attempt)
        require(len(source) <= 100_000_000 and
                hashlib.sha1(f"blob {len(source)}\0".encode()+source).hexdigest() == blob,
                f"{name}: preview repair is not from its live JPG")
        return name

    if repairs:
        with ThreadPoolExecutor(max_workers=4) as pool:
            pairs.update(pool.map(verify_original, repairs))
    return pairs


def preview_stems(touched):
    """Both formats of every changed preview, or the whole gallery for an explicit audit."""
    if touched is None:
        return None
    return {PurePosixPath(key).stem for key in touched if key.startswith("1440p/")}


def delivery_scope(entries, touched):
    """Never download another artwork's AVIF to approve this one."""
    if touched is None:
        return entries
    stems = preview_stems(touched)
    return {key: entry for key, entry in (entries or {}).items()
            if key in touched or (key.startswith("1440p/") and PurePosixPath(key).stem in stems)
            or (key.startswith("4k/") and delivery_host.storage_key("4k", entry["original"]) in touched)}


def validate_gallery(root, gallery, touched, spec, decode, colour_jobs=None, shared=None, legacy=(), pairs=(), stored=None):
    folder = root / "galleries" / gallery
    included = members(read_json(folder / "gallery.json", []))
    included.update(stored or {})
    require(included, f"{gallery}: no listed gallery artworks")
    expected = {}
    referenced = {}
    old_native_keys = {}
    for name, artwork_id in included.items():
        stem = PurePosixPath(name).stem
        if name in legacy:
            # Touched paths are still rejected by the normal required-key check.
            continue
        # A shared entry is certified with its owner's receipts. Still measure both
        # preview sizes in an explicit consumer audit or when its own preview changes.
        if name in (shared or {}):
            for ext in (("webp",) if name in pairs else ("avif", "webp")):
                key = f"1440p/{stem}.{ext}"
                referenced[key] = shared[name] / key
            continue
        expected[f"1440p/{stem}.webp"] = (name, artwork_id)
        if name in pairs:
            continue
        expected[f"1440p/{stem}.avif"] = (name, artwork_id)
        if artwork_id:
            storage = delivery_host.storage_key("4k", name)
            require(storage not in expected, f"Duplicate native filename: {storage}")
            expected[storage] = (name, artwork_id)
            old_native_keys[delivery_host.delivery_key("4k", name, artwork_id)] = storage
    receipt_path = root / RECEIPTS / f"{gallery}.json"
    receipt_doc = read_json(receipt_path, {})
    # Only an explicit audit of the accepted historical bytes can use old evidence.
    # No --base change, including a replacement in that same gallery, qualifies.
    prior = spec["colour"]["legacyAudit"]
    accepted = {}
    if touched is None and gallery == prior["gallery"]:
        previous = receipt_path.read_bytes().replace(b"\r\n", b"\n") if receipt_path.is_file() else b""
        if hashlib.sha256(previous).hexdigest() != prior["receiptSha256"]:
            try:
                previous = git(root, "show", f"{prior['commit']}:{RECEIPTS}/{gallery}.json")
            except subprocess.CalledProcessError:
                previous = b""
        if hashlib.sha256(previous).hexdigest() == prior["receiptSha256"]:
            accepted = json.loads(previous)["files"]
            print(f"{gallery}: unchanged historical entries retain prior acceptance only")
    # Historical receipts and deployed URLs used UUID keys. Verify their original
    # evidence against the same bytes under the current storage filename.
    def storage_keys(records):
        mapped = {old_native_keys.get(key, key): value for key, value in records.items()}
        require(len(mapped) == len(records), "Ambiguous native rendition receipt")
        return mapped
    receipts = storage_keys(receipt_doc.get("files", {}))
    accepted = storage_keys(accepted)
    stems = preview_stems(touched)
    if touched is not None:
        touched = {old_native_keys.get(key, key) for key in touched}
        # A change in placement requests all three files from the owner.
        # An unchanged JPG/WebP pair has no AVIFs to replay. Still measure
        # its WebP below, and replay any actual size-repair receipt.
        for name in pairs:
            stem = PurePosixPath(name).stem
            touched.difference_update((f"1440p/{stem}.avif", f"4k/{stem}.avif"))
            if f"1440p/{stem}.webp" not in receipts:
                touched.discard(f"1440p/{stem}.webp")
    issues = []
    if touched is None:
        # A complete audit includes all receipted files, even when a file disappeared.
        touched = set(receipts) | {key for key in expected if key.startswith("1440p/") or (folder / key).is_file()}
    if stems is None or stems:
        for extension in ("avif", "webp"):
            sizes = {}
            for key in expected.keys() | referenced.keys():
                if stems is not None and PurePosixPath(key).stem not in stems:
                    continue
                if key.startswith("1440p/") and key.endswith("." + extension):
                    file = referenced.get(key, folder / key)
                    if not file.is_file():
                        issues.append(f"{gallery}: missing included {key}")
                    else:
                        sizes[key] = file.stat().st_size
            if sizes:
                issues.extend(f"{gallery} {extension}: {failure}" for failure in budget(f"{gallery} {extension}", sizes, spec["preview"]))
    approvals = read_json(root / "_data/public-gallery-originals.json", {}).get("galleries", {})
    delivery = read_json(root / "_data/gallery_delivery.json", {})
    releases = read_json(root / "_data/public-webp-releases.json", {}).get("releases", {})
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
            historical = key in accepted and receipts.get(key) == accepted[key]
            require(receipt_doc.get("specification") == spec["id"] or
                    (historical and receipt_doc.get("specification") == prior["specification"]),
                    "missing or obsolete specification in receipt")
            verify_receipt(folder / key, receipts.get(key), artwork_id, dims, key.split("/")[0], spec, gallery)
            receipt = receipts[key]
            if key.endswith(".avif") and not historical:
                check_endpoint(receipt["recipe"], spec["hdr"])
                reference = check_colour(receipt, spec["colour"])
                replay(receipt, spec, key.split("/")[0])
                if colour_jobs is not None:
                    colour_jobs.append({"file": f"galleries/{gallery}/{key}",
                                        "deliveryKey": delivery_host.delivery_key(key.split("/")[0], name, artwork_id),
                                        "sha256": receipt["sha256"], "reference": reference})
            source_gallery = gallery  # Shared files are validated in their storage folder.
            replacement = releases.get(source_gallery, {}).get(name)
            if replacement and receipt["recipe"].get("sourceGrade") == "approved SDR JPG":
                require(receipt["sourceRevision"] == replacement, f"{key}: wrong approved replacement revision")
            if name in pairs:
                require(key.endswith(".webp") and receipt.get("repairOf"), "Incomplete conversion")
            elif key.startswith("1440p/"):
                peer = str(PurePosixPath(key).with_suffix(".webp" if key.endswith(".avif") else ".avif"))
                require(inspect(peer) == dims, f"{key}: fallback dimensions differ")
            else:
                site_original = gallery in delivery.get("site_original_galleries", [])
                gateway = delivery.get("public_originals_origin") or delivery.get("public_mode") != "site-previews"
                fallback = ((folder / "4k" / name).is_file() if site_original
                            else gateway and name in approvals.get(source_gallery, {}))
                require(PurePosixPath(name).suffix.lower() in (".jpg", ".jpeg") and fallback,
                        f"{key}: no approved original JPG fallback")
        except (ValueError, OSError, subprocess.SubprocessError) as error:
            issues.append(f"{gallery}/{key}: {error}")
    return issues


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=ROOT)
    parser.add_argument("--decoder", type=Path)
    parser.add_argument("--colour-plan", type=Path, help="Defer browser replay to the CI renderer step")
    scope = parser.add_mutually_exclusive_group(required=True)
    scope.add_argument("--base")
    scope.add_argument("--gallery", action="append")
    args = parser.parse_args(argv)
    root = args.root.resolve()
    delivery_host.webp_only(root)
    routing = delivery_host.records(root)
    owners = shared_artworks.sources(root, read_json(root / "_data/gallery_delivery.json", {}))
    for slug, entries in routing.items():
        require(re.fullmatch(r"[a-z0-9-]+", slug), "Invalid AVIF gallery slug")
        listed = members(read_json(root / "galleries" / slug / "gallery.json", []))
        listed.update(owners.stored.get(slug, {}))
        for key, entry in entries.items():
            delivery_host.url(slug, key, entry)
            require(listed.get(entry["original"]) == entry["artworkId"] and UUID.fullmatch(entry["artworkId"]),
                    f"AVIF mapping conflicts with gallery membership for {slug}/{key}")
    spec = read_json(root / SPEC_PATH)
    require(spec and spec["schemaVersion"] == 5, "Missing canonical portfolio rendition specification")
    galleries = affected(root, args.base) if args.base else {gallery: None for gallery in args.gallery}
    legacy = {slug: unchanged_fallbacks(
        root, slug, members(read_json(root / "galleries" / slug / "gallery.json", [])),
        routing.get(slug, {}), owners) for slug in ("props", "firearms")}
    galleries = shared_artworks.audit_sources(galleries, owners)
    if not galleries:
        if args.colour_plan:
            args.colour_plan.write_text("[]", encoding="utf-8")
        print("No new or changed public gallery renditions. Existing legacy files not recertified.")
        return 0
    failures = []
    colour_jobs = []
    with tempfile.TemporaryDirectory() as scratch:
        decoder = Decoder(args.decoder, spec["avif"], Path(scratch))
        prepared = {}
        for gallery in sorted(galleries):
            require(re.fullmatch(r"[a-z0-9-]+", gallery), f"Invalid gallery slug {gallery}")
            entries = delivery_scope(routing.get(gallery), galleries[gallery])
            prepared[gallery] = delivery_host.prepare(root, gallery, entries, Path(scratch)/"audit")
        for gallery, touched in sorted(galleries.items()):
            shared = {name: prepared[owner] / "galleries" / owner for (consumer, name), owner in owners.items()
                      if consumer == gallery and consumer != owner and owner in prepared}
            pairs = existing_pair_inventory(root, args.base, gallery, owners, spec)
            failures.extend(validate_gallery(prepared[gallery], gallery, touched, spec, decoder,
                                             colour_jobs, shared, legacy.get(gallery, ()), pairs, owners.stored.get(gallery)))
    for job in colour_jobs:
        _, gallery, tier, name = job["file"].split("/")
        key = job.pop("deliveryKey")
        job["url"] = delivery_host.url(gallery, key, routing[gallery][key])
    if failures:
        for failure in failures:
            print("REJECTED:", failure, file=sys.stderr)
        return 1
    if args.colour_plan:
        args.colour_plan.write_text(json.dumps(colour_jobs), encoding="utf-8")
        print(f"File and receipt checks passed. Browser checks pending for {len(colour_jobs)} AVIFs.")
        return 0
    if colour_jobs:
        with tempfile.TemporaryDirectory() as scratch:
            plan = Path(scratch) / "colour.json"
            plan.write_text(json.dumps(colour_jobs), encoding="utf-8")
            subprocess.run(["node", str(ROOT / ".github/scripts/portfolio-colour.cjs"), "--plan", str(plan), str(root)],
                           check=True)
    print("Approved portfolio rendition checks passed.")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ValueError, OSError, subprocess.SubprocessError) as error:
        print("Portfolio rendition validation blocked:", error, file=sys.stderr)
        sys.exit(1)
