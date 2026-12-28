"""Resolve explicitly shared gallery placements by their permanent artwork UUID."""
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


def sources(root, delivery):
    """Only listed placements may reference the owner's approved delivery files."""
    owners = {}
    manifests = {}
    for artwork_id, binding in delivery.get("shared_artworks", {}).items():
        name = binding["original"]
        gallery = binding["deliveryGallery"]
        placements = binding["galleries"]
        if (not re.fullmatch(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}", artwork_id)
                or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]*\.jpe?g", name, re.I)
                or not isinstance(placements, list) or gallery not in placements):
            raise ValueError(f"Invalid shared artwork {artwork_id}")
        for folder in [binding["sourceGallery"], *placements]:
            if not re.fullmatch(r"[a-z0-9-]+", folder) or folder in ("hb-rzstart", "protected"):
                raise ValueError(f"Invalid gallery for shared artwork {artwork_id}")
        for folder in placements:
            if folder not in manifests:
                manifests[folder] = json.loads((root / "galleries" / folder / "gallery.json").read_bytes())
            if not _placement(manifests[folder], name, artwork_id) or (folder, name) in owners:
                raise ValueError(f"Shared artwork identity mismatch for {folder}/{name}")
            jpg_owner = delivery.get("gallery_original_sources", {}).get(folder, {}).get(name, folder)
            if jpg_owner != gallery:
                raise ValueError(f"Shared JPG owner mismatch for {folder}/{name}")
            if folder != gallery:
                copy = root / "galleries" / folder / "1440p" / PurePosixPath(name).with_suffix(".webp").name
                if copy.exists():
                    raise ValueError(f"Duplicate shared WebP for {folder}/{name}")
            owners[folder, name] = gallery
        preview = root / "galleries" / gallery / "1440p" / PurePosixPath(name).with_suffix(".webp").name
        if not preview.is_file():
            raise ValueError(f"Missing shared WebP for {gallery}/{name}")
    return owners


def audit_sources(galleries, owners):
    """Audit the stored files, including both tiers and fallback for every shared reference."""
    for (consumer, original), owner in owners.items():
        if consumer not in galleries or consumer == owner:
            continue
        stem = PurePosixPath(original).stem
        keys = {f"1440p/{stem}.webp", f"1440p/{stem}.avif", f"4k/{stem}.avif"}
        touched = galleries[consumer]
        if touched is not None:
            touched.difference_update(keys)
        owned = galleries.setdefault(owner, set())
        if owned is not None:
            owned.update(keys)
    return {folder: keys for folder, keys in galleries.items() if keys is None or keys}
