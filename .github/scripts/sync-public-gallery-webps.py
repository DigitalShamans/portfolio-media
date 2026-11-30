"""Generate approved public WebPs from released originals and persist them in Git."""

import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
from io import BytesIO
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
from urllib.error import HTTPError
from urllib.parse import quote, urlsplit
from urllib.request import Request, urlopen


ROOT = Path(__file__).resolve().parents[2]
STATE = 'gallery-webp-state.json'
RELEASES = '_data/public-webp-releases.json'
LIVE_STATE = f'https://digitalshamans.co.uk/{STATE}'
GALLERY = re.compile(r'[a-z0-9]+(?:-[a-z0-9]+)*')
JPG = re.compile(r'[A-Za-z0-9][A-Za-z0-9_.-]*\.jpg', re.IGNORECASE)
REVISION = re.compile(r'[a-f0-9]{40}')
MAX_INDEX_BYTES = 10_000_000
MAX_ORIGINAL_BYTES = 100_000_000


def read_json(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))


def download(url, limit):
    request = Request(url, headers={'User-Agent': 'DigitalShamans-Pages-WebP-Sync'})
    with urlopen(request, timeout=15) as response:
        content = response.read(limit + 1)
        if len(content) > limit:
            raise ValueError(f'Unexpected size for {url}')
        return content, response.headers


def approved_previews(root):
    approved = read_json(root / '_data/public-gallery-originals.json')['galleries']
    previews = {}
    for gallery, originals in approved.items():
        if not GALLERY.fullmatch(gallery) or gallery in ('hb-rzstart', 'protected'):
            raise ValueError(f'Invalid public gallery {gallery}')
        images = {}
        manifest = root / 'galleries' / gallery / 'gallery.json'
        selected = set()
        if manifest.is_file():
            for entry in read_json(manifest):
                selected.update(name for name in (entry['image'], entry.get('compare'),
                                *(entry.get('additionalImages') or [])) if name)
        for name in originals:
            if not JPG.fullmatch(name):
                raise ValueError(f'Invalid public gallery image {gallery}/{name}')
            preview = root / 'galleries' / gallery / '1440p' / Path(name).with_suffix('.webp').name
            # A retired or excluded original may still be in the approval inventory.
            if preview.is_file() or name in selected:
                images[name] = preview
        if images:
            previews[gallery] = images
    return previews


def latest_replacements(origin, gallery, previews):
    data, _ = download(f'{origin}/public-replacements/{gallery}.json', MAX_INDEX_BYTES)
    images = json.loads(data).get('images')
    if not isinstance(images, dict) or any(
        not JPG.fullmatch(name) or not isinstance(revision, str) or not REVISION.fullmatch(revision)
        for name, revision in images.items()
    ):
        raise ValueError(f'Invalid replacement index for {gallery}')
    return {name: revision for name, revision in images.items() if name in previews}


def git_digest(data):
    return hashlib.sha1(f'blob {len(data)}\0'.encode() + data).hexdigest()


def encode_jpeg(data):
    from PIL import Image, ImageOps

    with Image.open(BytesIO(data), formats=['JPEG']) as original:
        image = ImageOps.exif_transpose(original)
        image.thumbnail((2560, 1440), Image.Resampling.LANCZOS)
        output = BytesIO()
        image.save(output, 'WEBP', quality=92, method=6,
                   icc_profile=image.info.get('icc_profile'))
        return output.getvalue()


def fetch_webp(origin, gallery, name, revision, replacement=True):
    escaped = quote(name, safe='')
    if replacement:
        url = f'{origin}/public-replacements/{gallery}/{revision}/{escaped}'
    else:
        url = f'{origin}/public-media/{revision}/{gallery}/{escaped}'
    data, headers = download(url, MAX_ORIGINAL_BYTES)
    if headers.get_content_type() != 'image/jpeg' or not data.startswith(b'\xff\xd8'):
        raise ValueError(f'Invalid released JPEG for {gallery}/{name}')
    etag = headers.get('ETag', '').strip('"')
    if REVISION.fullmatch(etag) and git_digest(data) != etag:
        raise ValueError(f'Original digest mismatch for {gallery}/{name}')
    webp = encode_jpeg(data)
    if webp[:4] != b'RIFF' or webp[8:12] != b'WEBP':
        raise ValueError(f'Invalid generated WebP for {gallery}/{name}')
    return webp, git_digest(webp)


def live_state():
    try:
        data, _ = download(LIVE_STATE, MAX_INDEX_BYTES)
        return json.loads(data)
    except HTTPError as error:
        if error.code != 404:
            raise
        return {}


def sync(root, check_live):
    delivery = read_json(root / '_data/gallery_delivery.json')
    origin = delivery['service_origin'].rstrip('/') if delivery['revision'] else ''
    if origin and (urlsplit(origin).scheme != 'https' or not urlsplit(origin).netloc):
        raise ValueError('The public gallery media service must use HTTPS.')
    source = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=root, text=True).strip()
    previews = approved_previews(root) if origin else {}
    inventory = root / RELEASES
    previous = read_json(inventory) if inventory.is_file() else {'releases': {}, 'assets': {}}

    with ThreadPoolExecutor(max_workers=6) as pool:
        releases = {
            gallery: pending.result()
            for gallery, pending in {
                gallery: pool.submit(latest_replacements, origin, gallery, images)
                for gallery, images in previews.items()
            }.items()
        }
        releases = {gallery: images for gallery, images in releases.items() if images}
        # Never silently fall back to an old original if a live release disappears.
        for gallery, images in previous['releases'].items():
            for name in images:
                if name in previews.get(gallery, {}) and name not in releases.get(gallery, {}):
                    raise ValueError(f'Released original disappeared: {gallery}/{name}')

        assets = {}
        tasks = []
        for gallery, images in previews.items():
            for name, preview in images.items():
                revision = releases.get(gallery, {}).get(name)
                path = f'/{preview.relative_to(root).as_posix()}'
                if revision is not None:
                    old = previous['releases'].get(gallery, {}).get(name)
                    digest = previous['assets'].get(path)
                    if old == revision and digest and preview.is_file() and git_digest(preview.read_bytes()) == digest:
                        assets[path] = digest
                    else:
                        tasks.append((gallery, name, revision, preview, True))
                elif not preview.is_file():
                    baseline = delivery.get('gallery_revisions', {}).get(gallery, delivery['revision'])
                    if not REVISION.fullmatch(baseline):
                        raise ValueError(f'No approved original revision for {gallery}/{name}')
                    tasks.append((gallery, name, baseline, preview, False))

        # Complete every conversion before touching the checkout.
        with tempfile.TemporaryDirectory(prefix='gallery-webps-') as staging:
            staging = Path(staging)

            def stage_webp(task):
                gallery, name, revision, preview, replacement = task
                data, digest = fetch_webp(origin, gallery, name, revision, replacement)
                staged = staging / gallery / preview.name
                staged.parent.mkdir(parents=True, exist_ok=True)
                staged.write_bytes(data)
                return preview, staged, digest, replacement

            updates = list(pool.map(stage_webp, tasks))
            for preview, staged, digest, replacement in updates:
                preview.parent.mkdir(parents=True, exist_ok=True)
                preview.write_bytes(staged.read_bytes())
                if replacement:
                    assets[f'/{preview.relative_to(root).as_posix()}'] = digest

    committed = {'releases': releases, 'assets': assets}
    inventory.write_text(json.dumps(committed, sort_keys=True, indent=2) + '\n', encoding='utf-8')
    snapshot = json.dumps(releases, sort_keys=True, separators=(',', ':')).encode()
    state = {'source': source, 'replacement_revision': hashlib.sha256(snapshot).hexdigest(), **committed}
    (root / STATE).write_text(json.dumps(state, sort_keys=True) + '\n', encoding='utf-8')
    print(f'Generated {len(updates)} public WebPs; {len(assets)} replacement WebPs tracked.')
    if check_live and not updates and committed == previous:
        published = live_state()
        if all(published.get(key) == state[key] for key in ('source', 'replacement_revision')):
            print('The site already has the current gallery WebPs.')
            return False
    return True


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check-live', action='store_true')
    changed = sync(ROOT, parser.parse_args().check_live)
    if os.environ.get('GITHUB_OUTPUT'):
        with open(os.environ['GITHUB_OUTPUT'], 'a', encoding='utf-8') as output:
            output.write(f'publish={str(changed).lower()}\n')
