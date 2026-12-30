"""Resolve explicitly shared gallery placements by their permanent artwork UUID."""
import hashlib
import json
import re
from pathlib import PurePosixPath


def _placement(document, name, artwork_id):
    rows = document.get("items", []) if isinstance(document, dict) else document
    found = False
    for row in rows:
        names = [row["image"]]
        if row.get("compare"):
            names.append(row["compare"])
        names.extend(row.get("additionalImages") or [])
        ids = row.get("artworkIds") or []
        for i, original in enumerate(names):
            uid = ids[i] if i < len(ids) else None
            if name == original or uid == artwork_id:
                if (name, artwork_id) != (original, uid):
                    return False
                found = True
    return found


def catalogue_owner(record, original):
    """Use a unique existing preview association, never a filename search on disk."""
    owners = set()
    for media in record.get("media", []):
        if media.get("role") != "preview":
            continue
        match = re.fullmatch(r"/galleries/([a-z0-9-]+)/1440p/([^/]+)\.webp",
                             media.get("url", "").split("?")[0])
        if match and match[2] == PurePosixPath(original).stem:
            owners.add(match[1])
    if len(owners) == 1:
        return next(iter(owners))


class Ownership(dict):
    """Map listed files to their storage owner, including owners with no page."""
    def __init__(self):
        super().__init__()
        self.stored = {}
        self.bindings = {}


def sources(root, delivery, source_root=None):
    """Only real gallery selections grant placement. Storage records cannot add one."""
    owners = Ownership()
    manifests = {}
    selected = {}
    source_root = source_root or root
    catalogue = source_root / "artworks.json"
    records = json.loads(catalogue.read_bytes()).get("artworks", {}) if catalogue.is_file() else {}
    # Legacy fixtures without a catalogue may carry a storage binding. A current
    # catalogue derives it from the preview registered against the UUID.
    bindings = dict(delivery.get("shared_artworks", {}))
    exceptions = delivery.get("artwork_exceptions", {})
    if exceptions and (bindings or delivery.get("gallery_original_sources")):
        raise ValueError("Duplicate artwork ownership configuration")
    if any(not isinstance(pin, dict) or set(pin) - {"initialFallback", "retainedPreviews"}
           for pin in exceptions.values()):
        raise ValueError("Only fallback and retained crop proofs may be stored here")
    for file in sorted((root / "galleries").glob("*/gallery.json")):
        folder = file.parent.name
        if folder in ("protected", "hb-rzstart", "branding"):
            continue
        doc = manifests[folder] = json.loads(file.read_bytes())
        for row in doc.get("items", []) if isinstance(doc, dict) else doc:
            names = [row["image"]]
            if row.get("compare"):
                names.append(row["compare"])
            names.extend(row.get("additionalImages") or [])
            for uid, name in zip(row.get("artworkIds") or [], names):
                if uid and name:
                    selected.setdefault(uid, set()).add((folder, name))

    approval = source_root / "_data/public-gallery-originals.json"
    approved = json.loads(approval.read_bytes())["galleries"] if approval.is_file() else {}
    for uid, uses in selected.items():
        if uid not in records:
            if catalogue.is_file() and uid:
                raise ValueError(f"Missing catalogue artwork {uid}")
            continue
        name = next(iter(uses))[1]
        owner = catalogue_owner(records[uid], name)
        if not owner:
            raise ValueError(f"Missing or ambiguous registered preview for {uid}")
        if uid in bindings:
            if any(bindings[uid].get(k) != owner for k in ("sourceGallery", "deliveryGallery")):
                raise ValueError(f"Storage conflicts with registered preview for {uid}")
            continue
        if uid in exceptions or any(g != owner for g, _ in uses):
            # Adding a new placement can reuse existing approved files. Looking
            # up a source can never grant publication rights to a new original.
            if name not in approved.get(owner, {}):
                raise ValueError(f"No approved original for {uid}")
            bindings[uid] = dict(sourceGallery=owner, deliveryGallery=owner, original=name, **exceptions.get(uid, {}))

    for artwork_id, binding in bindings.items():
        name = binding["original"]
        gallery = binding["deliveryGallery"]
        uses = selected.get(artwork_id, set())
        if not uses:
            if gallery in manifests and not _placement(manifests[gallery], name, artwork_id):
                doc = manifests[gallery]
                rows = doc.get("items", []) if isinstance(doc, dict) else doc
                if any(name in [r.get("image"), r.get("compare"), *(r.get("additionalImages") or [])] for r in rows):
                    raise ValueError(f"Different artwork at {gallery}/{name}")
            continue
        placements = {folder for folder, _ in uses}
        if (not re.fullmatch(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}", artwork_id)
                or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]*\.jpe?g", name, re.I)
                or any(n != name for _, n in uses)):
            raise ValueError(f"Invalid shared artwork {artwork_id}")
        if gallery in manifests and gallery not in placements:
            doc = manifests[gallery]
            rows = doc.get("items", []) if isinstance(doc, dict) else doc
            if any(name in [r.get("image"), r.get("compare"), *(r.get("additionalImages") or [])] for r in rows):
                raise ValueError(f"Conflicting storage path {gallery}/{name}")
        stored = owners.stored.setdefault(gallery, {})
        if name in stored and stored[name] != artwork_id:
            raise ValueError(f"Conflicting shared UUIDs for {gallery}/{name}")
        stored[name] = artwork_id
        owners.bindings[artwork_id] = binding
        for folder in [binding["sourceGallery"], gallery, *placements]:
            if not re.fullmatch(r"[a-z0-9-]+", folder) or folder in ("hb-rzstart", "protected", "branding"):
                raise ValueError(f"Invalid gallery for shared artwork {artwork_id}")
        retained = binding.get("retainedPreviews", {})
        if not isinstance(retained, dict) or gallery in retained:
            raise ValueError(f"Unknown retained preview for {name}")
        for folder in placements:
            if not _placement(manifests[folder], name, artwork_id) or (folder, name) in owners:
                raise ValueError(f"Shared artwork identity mismatch for {folder}/{name}")
            jpg_owner = delivery.get("gallery_original_sources", {}).get(folder, {}).get(name, gallery)
            if jpg_owner != gallery:
                raise ValueError(f"Shared JPG owner mismatch for {folder}/{name}")
            if folder != gallery:
                copy = root / "galleries" / folder / "1440p" / PurePosixPath(name).with_suffix(".webp").name
                if folder in retained:
                    # An earlier placement can be a different crop with its own
                    # catalogue identity. It must never supply the shared fallback.
                    pin = retained[folder]
                    prior = pin["artworkId"]
                    media = records.get(prior, {}).get("media", [])
                    url = "/" + copy.relative_to(root).as_posix()
                    canonical = root / "galleries" / gallery / "1440p" / copy.name
                    if (not re.fullmatch(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}", prior)
                            or prior == artwork_id or not copy.is_file() or not canonical.is_file()
                            or not any(m.get("role") == "preview" and m.get("url") == url for m in media)
                            or hashlib.sha256(copy.read_bytes()).hexdigest() != pin["sha256"]
                            or copy.read_bytes() == canonical.read_bytes()):
                        raise ValueError(f"Invalid retained catalogue preview for {folder}/{name}")
                elif copy.exists():
                    raise ValueError(f"Duplicate shared WebP for {folder}/{name}")
            owners[folder, name] = gallery
        preview = root / "galleries" / gallery / "1440p" / PurePosixPath(name).with_suffix(".webp").name
        if not preview.is_file():
            raise ValueError(f"Missing shared WebP for {gallery}/{name}")
    return owners


def apply_links(record, uid, owner, original, images, routes, webps, delivery, jpg=None):
    """Apply registered associations only inside the existing publication boundary.

    Storage paths never become URLs. Gallery membership, service permissions and
    the build's normal allowlists are still required for every published image.
    """
    links = record.get("renditions")
    if links is None:
        return
    if not isinstance(links, dict):
        raise ValueError(f"Invalid rendition links for {uid}")
    group = delivery.get("shared_artworks", {}).get(uid, {}).get("sourceGallery", owner)
    stem = PurePosixPath(original).stem
    expected = {
        "original": f"galleries/JPG/{group}/{original}",
        "preview": f"galleries/{group}/1440p/{stem}.webp",
        "originalAvif": f"galleries/AVIF/{group}/4k/{stem}.avif",
        "avif": f"galleries/AVIF/{group}/1440p/{stem}.avif",
    }
    for kind, link in links.items():
        if kind == "png":
            continue  # never a delivery asset
        if kind not in expected:
            raise ValueError(f"Unknown rendition slot for {uid}")
        if link is None:
            if kind in ("original", "preview"):
                raise ValueError(f"Missing required gallery fallback for {uid}")
            images.pop(kind, None)
            continue
        if not isinstance(link, dict) or link.get("path") != expected[kind]:
            raise ValueError(f"Artwork file is outside the registered storage group for {uid}")
        if kind == "preview" and webps.get("/" + expected[kind]) != link.get("blob"):
            raise ValueError(f"WebP revision mismatch for {uid}")
        if kind == "original" and jpg and jpg.get("blob") != link.get("blob"):
            raise ValueError(f"JPG revision mismatch for {uid}")
        if kind in ("avif", "originalAvif"):
            key = f"4k/{uid}.avif" if kind == "originalAvif" else f"1440p/{stem}.avif"
            route = routes.get(key)
            if route and (route.get("artworkId") != uid or route.get("original") != original or
                          route.get("sha256") != link.get("sha256") or route.get("blob") != link.get("blob")):
                raise ValueError(f"AVIF revision mismatch for {uid}")


def check_delivery(binding, images, jpg_revision, webp_blob, has_avif_route):
    """Only an unchanged, explicitly pinned pre-conversion pair may lack both AVIFs."""
    if images.get("preview") and images.get("original"):
        if images.get("avif") and images.get("originalAvif"):
            return
        if (not has_avif_route and not images.get("avif") and not images.get("originalAvif")
                and re.fullmatch(r"[a-f0-9]{40}", jpg_revision or "")
                and re.fullmatch(r"[a-f0-9]{40}", webp_blob or "")
                and binding.get("initialFallback") == {"jpgRevision": jpg_revision, "webpBlob": webp_blob}):
            return
    raise ValueError(f'Incomplete shared rendition set for {binding["deliveryGallery"]}/{binding["original"]}')


def audit_sources(galleries, owners):
    """Audit the stored files, including both tiers and fallback for every shared reference."""
    for (consumer, original), owner in owners.items():
        if consumer not in galleries or consumer == owner:
            continue
        stem = PurePosixPath(original).stem
        keys = {f"1440p/{stem}.webp", f"1440p/{stem}.avif", f"4k/{stem}.avif"}
        touched = galleries[consumer]
        if touched is not None:
            if touched.isdisjoint(keys):
                continue
            touched.difference_update(keys)
        owned = galleries.setdefault(owner, set())
        if owned is not None:
            owned.update(keys)
    return {folder: keys for folder, keys in galleries.items() if keys is None or keys}
