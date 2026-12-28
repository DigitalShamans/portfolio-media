"""Resolve explicitly shared gallery placements by their permanent artwork UUID."""
import json
import re
from pathlib import PurePosixPath


def _placement(document, name, artwork_id):
    rows = document.get("items", []) if isinstance(document, dict) else document
    for row in rows:
        names = [row["image"]]
        if row.get("compare"):
            names.append(row["compare"])
        names.extend(row.get("additionalImages") or [])
        if (name, artwork_id) in zip(names, row.get("artworkIds") or []):
            return True
    return False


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
            owners[folder, name] = gallery
        preview = root / "galleries" / gallery / "1440p" / PurePosixPath(name).with_suffix(".webp").name
        if not preview.is_file():
            raise ValueError(f"Missing shared WebP for {gallery}/{name}")
    return owners
