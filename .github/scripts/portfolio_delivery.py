"""The public gallery stores WebP. The approved AVIF bytes live on Gallery Media."""
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess
import time
from urllib.request import build_opener, HTTPRedirectHandler
from urllib.error import URLError

ORIGIN = "https://digital-shamans-gallery-media.bonnydolphin3.chatgpt.site"
INDEX = "_data/avif-renditions.json"
RASTER = {".avif", ".jpg", ".jpeg", ".png", ".gif", ".tif", ".tiff", ".jxl", ".heic", ".heif", ".bmp", ".exr", ".psd", ".psb", ".hdr", ".apng"}


def require(ok, message):
    if not ok:
        raise ValueError(message)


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
