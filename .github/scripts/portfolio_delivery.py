"""The public gallery stores WebP. The approved AVIF bytes live on Gallery Media."""
import hashlib
import json
import math
import mmap
from pathlib import Path, PurePosixPath
import re
import shutil
import struct
import subprocess
import time
from urllib.request import build_opener, HTTPRedirectHandler, Request
from urllib.error import URLError

ORIGIN = "https://digital-shamans-gallery-media.bonnydolphin3.chatgpt.site"
INDEX = "_data/avif-renditions.json"
RASTER = {".avif", ".jpg", ".jpeg", ".png", ".gif", ".tif", ".tiff", ".jxl", ".heic", ".heif", ".bmp", ".exr", ".psd", ".psb", ".hdr", ".apng"}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def mp4_boxes(data, start=0, end=None):
    """Iterate bounded ISO BMFF boxes without reading the media payload."""
    end = len(data) if end is None else end
    while start < end:
        require(end - start >= 8, "Truncated MP4 box.")
        size, kind = struct.unpack_from(">I4s", data, start)
        header = 8
        if size == 1:
            require(end - start >= 16, "Truncated extended MP4 box.")
            size, header = struct.unpack_from(">Q", data, start + 8)[0], 16
        if size == 0:
            size = end - start
        require(size >= header and start + size <= end, "Invalid MP4 box extent.")
        yield kind, start + header, start + size
        start += size


def _hevc_codec(tag, config):
    # ISO/IEC 14496-15 codec string. Compatibility flags use reverse bit order.
    require(len(config) >= 23 and config[0] == 1, "Missing HEVC decoder configuration.")
    profile = config[1]
    space = ("", "A", "B", "C")[profile >> 6]
    compatibility = int(f"{int.from_bytes(config[2:6], 'big'):032b}"[::-1], 2)
    tier = "H" if profile & 32 else "L"
    constraints = "".join(f".{byte:02X}" for byte in config[6:12].rstrip(b"\0"))
    return f"{tag.decode()}.{space}{profile & 31}.{compatibility:X}.{tier}{config[12]}{constraints}"


def _video_rates(header, timing, sizes):
    # Use the fastest sample cadence and a peak one-second window, including
    # variable-size frames. The MP4 btrt box often contains only the average.
    require(header[0] in (0, 1), "Unsupported MP4 media header.")
    scale, = struct.unpack_from(">I", header, 20 if header[0] else 12)
    entries, = struct.unpack_from(">I", timing, 4)
    require(entries and len(timing) == 8 + entries * 8, "Invalid MP4 timing table.")
    runs = list(struct.iter_unpack(">II", timing[8:]))
    size, count = struct.unpack_from(">II", sizes, 4)
    require(scale and count and sum(n for n, _ in runs) == count and all(n and d for n, d in runs),
            "Invalid MP4 frame count or duration.")
    framerate = scale / min(delta for _, delta in runs)
    window = math.ceil(framerate)
    if size:
        return framerate, size * window * 8
    require(len(sizes) == 12 + count * 4, "Invalid MP4 sample sizes.")
    total = peak = 0
    for index, (size,) in enumerate(struct.iter_unpack(">I", sizes[12:])):
        total += size
        if index >= window:
            total -= struct.unpack_from(">I", sizes, 12 + (index - window) * 4)[0]
        peak = max(peak, total)
    require(peak, "Empty video samples.")
    return framerate, peak * 8


def release_video_url(tag, name):
    require(isinstance(tag, str) and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+)*", tag),
            "Expected a single GitHub release tag.")
    require(isinstance(name, str) and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+)*\.mp4", name),
            "Expected a release MP4 basename.")
    return f"https://github.com/DigitalShamans/portfolio-media/releases/download/{tag}/{name}"


class ReleaseRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        require(newurl.startswith("https://release-assets.githubusercontent.com/"),
                "Unexpected GitHub release redirect.")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def release_movie(tag, name):
    """Fetch only box headers and moov, skipping mdat even for a non-fast-start file."""
    url = release_video_url(tag, name)
    opener = build_opener(ReleaseRedirect)
    total = None

    def read(offset, length):
        nonlocal total
        end = offset + length - 1
        request = Request(url, headers={"Range": f"bytes={offset}-{end}", "Accept-Encoding": "identity"})
        with opener.open(request, timeout=30) as response:
            extent = re.fullmatch(rf"bytes {offset}-{end}/(\d+)", response.headers.get("Content-Range", ""))
            require(response.status == 206 and extent, f"{name}: Expected a partial GitHub response.")
            size = int(extent[1])
            require(end < size < 2**31 and total in (None, size), f"{name}: Invalid release asset size.")
            total = size
            data = response.read(length + 1)
            require(len(data) == length, f"{name}: Incomplete release range.")
            return data

    offset = 0
    for _ in range(32):
        header = read(offset, 16)
        size, kind = struct.unpack_from(">I4s", header)
        start = 8
        if size == 1:
            size, start = struct.unpack_from(">Q", header, 8)[0], 16
        elif size == 0:
            size = total - offset
        require(offset or kind == b"ftyp", f"{name}: Expected an MP4 file.")
        require(start <= size <= total - offset, f"{name}: Invalid release MP4 box.")
        if kind == b"moov":
            require(start < size <= 16 * 1024 * 1024, f"{name}: Invalid movie header size.")
            return read(offset + start, size - start)
        offset += size
        if offset + 16 > total:
            break
    raise ValueError(f"{name}: Missing MP4 movie header.")


def video_config(path, field, release_tag=None):
    """Read the actual progressive MP4's video track once during the Pages build."""
    def children(data, kind, start=0):
        return (data[i:j] for name, i, j in mp4_boxes(data, start) if name == kind)

    def one(data, kind, start=0):
        result, = children(data, kind, start)
        return result

    try:
        if release_tag is not None:
            movie = release_movie(release_tag, path.name)
        else:
            with path.open("rb") as stream, mmap.mmap(stream.fileno(), 0, access=mmap.ACCESS_READ) as data:
                movie = one(data, b"moov")
        tracks = (one(track, b"mdia") for track in children(movie, b"trak"))
        video, = (track for track in tracks if one(track, b"hdlr")[8:12] == b"vide")
        if field is None:
            return None
        table = one(one(video, b"minf"), b"stbl")
        descriptions = one(table, b"stsd")
        tag = descriptions[12:16]
        require(descriptions[4:8] == b"\0\0\0\1", "Expected a single video sample description.")
        entry = one(descriptions, tag, 8)
        width, height = struct.unpack_from(">HH", entry, 24)
        require(width and height, "Missing video dimensions.")
        fps, bitrate = _video_rates(one(video, b"mdhd"), one(table, b"stts"), one(table, b"stsz"))
        result = dict(width=width, height=height, framerate=fps, bitrate=bitrate)
        if field == "fallbackFile":
            require(tag in (b"avc1", b"avc3"), "Version 03 must be an H.264 MP4.")
            avc = one(entry, b"avcC", 78)
            require(len(avc) >= 7 and avc[0] == 1 and avc[1] in (66, 77, 88, 100),
                    "Expected an 8-bit H.264 compatibility profile.")
            result.update(codec=f"{tag.decode()}.{avc[1:4].hex().upper()}", bitDepth=8)
            return result
        require(tag in (b"hvc1", b"hev1"), "Version 04 must be an HEVC MP4.")
        config = one(entry, b"hvcC", 78)
        codec = _hevc_codec(tag, config)
        chroma = {1: "4:2:0", 3: "4:4:4"}.get(config[16] & 3)
        depth = 8 + (config[17] & 7)
        require(chroma and depth == 10 and (config[18] & 7) == 2,
                "Expected 10-bit HEVC 4:2:0 or 4:4:4.")
        result.update(codec=codec, bitDepth=depth, chroma=chroma)
        colour = next(children(entry, b"colr", 78), b"")
        if colour[:4] in (b"nclx", b"nclc") and colour[4:8] == struct.pack(">HH", 9, 16):
            require(field == "hdrFile", "The primary delivery must be SDR.")
            result.update(colorGamut="rec2020", transferFunction="pq")
        return result
    except (ValueError, IndexError, struct.error) as error:
        raise ValueError(f"{path.name}: Cannot read {field} delivery metadata ({error}).") from error


def webp_only(root):
    exceptions = Path(__file__).resolve().parents[2] / "_data/branding-image-exceptions.json"
    branding = set(json.loads(exceptions.read_bytes()))
    require(len(branding) == 29 and sum(name.lower().endswith(".png") for name in branding) == 28 and
            sum(name.lower().endswith(".jpg") for name in branding) == 1, "Invalid Branding exception list")
    for directory in ("galleries", "artur/galleries"):
        for path in (root / directory).rglob("*"):
            if not path.is_file():
                continue
            suffix = path.suffix.casefold()
            if path.parent == root/"galleries/branding" and path.name in branding:
                continue
            require(suffix not in RASTER and not (suffix == ".webp" and path.parent.name.lower() == "4k"),
                    f"Public gallery storage is WebP preview only. Move {path.relative_to(root)} to private storage.")


def records(root):
    path = root / INDEX
    if not path.is_file():
        return {}
    doc = json.loads(path.read_bytes())
    require(doc["schemaVersion"] == 1 and isinstance(doc["galleries"], dict), "Invalid AVIF delivery index")
    return doc["galleries"]


def storage_key(tier, original):
    source = PurePosixPath(original)
    require(tier in ("1440p", "4k") and source.name == original and source.suffix
            and not any(character in original for character in ('\\', ':')), "Invalid rendition storage path")
    return f"{tier}/{source.stem}.avif"


def delivery_key(tier, original, artwork_id):
    if tier == "4k":
        return f"4k/{artwork_id}.avif"
    return storage_key(tier, original)


def url(slug, key, entry):
    require(re.fullmatch(r"[a-z0-9-]+", slug) and slug not in ("protected", "hb-rzstart"), "Invalid public gallery")
    require(re.fullmatch(r"(1440p|4k)/[A-Za-z0-9][A-Za-z0-9_.-]*\.avif", key), "Invalid AVIF path")
    tier, name = key.split("/")
    require(re.fullmatch(r"[a-f0-9]{40}", entry["blob"]) and re.fullmatch(r"[a-f0-9]{64}", entry["sha256"])
            and type(entry["size"]) is int and 0 < entry["size"] <= 100_000_000, "Invalid rendition identity")
    require(key == delivery_key(tier, entry["original"], entry["artworkId"]), "AVIF delivery identity mismatch")
    return f"{ORIGIN}/public-renditions/{slug}/{tier}/{entry['blob']}/{name}"


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def download(slug, key, entry):
    service = url(slug, key, entry)
    for attempt in range(3):
        try:
            with build_opener(NoRedirect).open(service, timeout=30) as response:
                require(response.status == 200 and response.headers.get_content_type() == "image/avif",
                        f"Unexpected response for {slug}/{key}")
                data = response.read(entry["size"] + 1)
            break
        except (URLError, TimeoutError):
            if attempt == 2:
                raise
            time.sleep(2**attempt)
    require(len(data) == entry["size"] and hashlib.sha256(data).hexdigest() == entry["sha256"] and
            hashlib.sha1(f"blob {len(data)}\0".encode()+data).hexdigest() == entry["blob"],
            f"Service returned different AVIF bytes for {slug}/{key}")
    return data


def prepare(root, gallery, entries, destination):
    """Assemble a private validation tree. Never materialize an AVIF in a Pages directory."""
    if not entries:
        return root
    folder = Path("galleries") / gallery
    for p in (folder/"gallery.json", Path("_data/rendition-receipts")/(gallery+".json"),
              Path("_data/public-gallery-originals.json"), Path("_data/gallery_delivery.json"),
              Path("_data/public-webp-releases.json")):
        if (root/p).is_file():
            (destination/p).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(root/p, destination/p)
    for p in (root/folder/"1440p").glob("*.webp"):
        out = destination/folder/"1440p"/p.name
        out.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(p, out)
    for key, entry in entries.items():
        data = download(gallery, key, entry)
        out = destination/folder/storage_key(key.split("/")[0], entry["original"])
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_bytes(data)
    return destination


def routing_delta(root, base, old, current, touched):
    """Moving an existing blob keeps its prior approval only when the bytes match exactly."""
    tree = subprocess.check_output(["git","ls-tree","-r","-z",base,"--","galleries"],cwd=root)
    prior = {line.split(b"\t",1)[1].decode(): line.split()[2].decode() for line in tree.split(b"\0") if line}
    for slug in old.keys() | current.keys():
        before, after = old.get(slug, {}), current.get(slug, {})
        for key in before.keys() | after.keys():
            if before.get(key) == after.get(key):
                continue
            entry = after.get(key)
            if entry and not before.get(key) and prior.get(f"galleries/{slug}/{key}") == entry["blob"]:
                download(slug, key, entry)
                touched.get(slug, set()).discard(key)
            else:
                touched.setdefault(slug, set()).add(key)


if __name__ == "__main__":
    import sys
    webp_only(Path(sys.argv[1]).resolve())
