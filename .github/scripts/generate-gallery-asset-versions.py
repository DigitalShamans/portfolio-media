"""Write asset versions and homepage gallery preloads for the published commit."""

import hashlib
import json
from pathlib import Path, PurePosixPath
import re
from shutil import copyfile
import subprocess
from urllib.parse import quote


IMAGE_SUFFIXES = {'.jpg', '.jpeg', '.png', '.webp', '.avif', '.gif'}
ROOT = Path(__file__).resolve().parents[2]


def tracked_versions(directory):
    tree = subprocess.check_output(
        ['git', 'ls-tree', '-r', '-z', 'HEAD', '--', directory], cwd=ROOT,
    )
    for entry in tree.split(b'\0'):
        if not entry:
            continue
        metadata, _, path = entry.partition(b'\t')
        mode, kind, digest = metadata.split()
        if kind == b'blob' and mode in (b'100644', b'100755'):
            yield PurePosixPath(path.decode('utf-8')), digest.decode('ascii')


def gallery_webp_versions(tracked, release):
    versions = {f'/{path}': digest for path, digest in tracked.items()
                if len(path.parts) == 4 and path.parts[2] == '1440p' and path.suffix == '.webp'}
    versions.update(release.get('assets', {}))
    return versions


def asset_url(path, digest):
    encoded = quote(path.as_posix(), safe="/~!*'()")
    return f'/{encoded}?v={digest}'


def manifest_items(document):
    return document['items'] if isinstance(document, dict) else document


def gallery_versions(tracked, webps, releases):
    delivery = json.loads((ROOT / '_data/gallery_delivery.json').read_text(encoding='utf-8'))
    local_galleries = delivery.get('local_galleries', {})
    versions = {}
    for path in tracked:
        if len(path.parts) != 3 or path.name != 'gallery.json':
            continue
        payload = (ROOT / path).read_bytes()
        images = {}
        files = {'gallery.json': hashlib.sha1(f'blob {len(payload)}\0'.encode() + payload).hexdigest(),
                 'images': images}
        map_path = path.parent / 'gallery-map.json'
        if map_path in tracked:
            files['gallery-map.json'] = tracked[map_path]
        embeds_path = path.parent / 'gallery-embeds.json'
        if embeds_path in tracked:
            files['gallery-embeds.json'] = tracked[embeds_path]
            embeds = json.loads((ROOT / embeds_path).read_text(encoding='utf-8'))
            for embed in embeds:
                if embed['type'] == 'video':
                    files[embed['file']] = tracked[path.parent / embed['file']]
        document = json.loads(payload.decode('utf-8-sig'))
        entries = manifest_items(document)
        compare_formats = isinstance(document, dict) and document.get('comparePreviewFormats') is True
        if compare_formats:
            files['comparePreviewFormats'] = True
        if isinstance(document, dict):
            files['presentation'] = {'title': document['title'], 'description': document.get('description') or ''}
        folder = path.parent.name
        source_directory = local_galleries.get(folder)
        replacements = releases.get(folder, {})
        revision = delivery.get('gallery_revisions', {}).get(folder, delivery['revision'])
        local_assets = {}
        if source_directory:
            for asset, digest in tracked_versions(source_directory):
                if asset.suffix.lower() in IMAGE_SUFFIXES:
                    local_assets.setdefault(asset.name.lower(), []).append((asset, digest))
        for entry in entries:
            for name in (entry['image'], entry.get('compare'), *(entry.get('additionalImages') or [])):
                if name is None:
                    continue
                if source_directory:
                    matches = local_assets.get(name.lower(), [])
                    if len(matches) != 1 or matches[0][0].name != name:
                        raise ValueError(f'{path}: Expected one exact source for {name} in {source_directory}.')
                    source, digest = matches[0]
                    destination = ROOT / path.parent / name
                    copyfile(ROOT / source, destination)
                    images[name] = {'preview': asset_url(path.parent / name, digest)}
                    continue
                preview = path.parent / '1440p' / PurePosixPath(name).with_suffix('.webp').name
                name_url = quote(name, safe="~!*'()")
                if not delivery['revision']:
                    original = asset_url(path.parent / name, tracked[path.parent / name])
                elif name in replacements:
                    original = f"{delivery['service_origin']}/public-replacements/{folder}/{replacements[name]}/{name_url}"
                else:
                    original = f"{delivery['service_origin']}/public-media/{revision}/{folder}/{name_url}"
                images[name] = {'preview': asset_url(preview, webps[f'/{preview}']), 'original': original}
                if compare_formats:
                    avif = preview.with_suffix('.avif')
                    images[name]['avif'] = asset_url(avif, tracked[avif])
        versions[folder] = files
    return versions


def generate_personal_vegetation_manifest(galleries):
    """Publish a filtered manifest derived from the shared order, not a second hand-edited list."""
    page = ROOT / 'artur/galleries/vegetation/index.html'
    excluded = set(json.loads(next(line.split(':', 1)[1] for line in
                                  page.read_text(encoding='utf-8').splitlines()
                                  if line.startswith('gallery_exclude:'))))
    folder = ROOT / 'galleries/vegetation'
    document = json.loads((folder / 'gallery.json').read_text(encoding='utf-8-sig'))
    entries = manifest_items(document)
    filtered = [entry for entry in entries if entry['image'] not in excluded]
    if not filtered:
        raise ValueError('Personal Vegetation must retain at least one image.')
    name = 'gallery-personal.json'
    output = {**document, 'items': filtered} if isinstance(document, dict) else filtered
    payload = (json.dumps(output, indent=2) + '\n').encode('utf-8')
    (folder / name).write_bytes(payload)
    galleries['vegetation'][name] = hashlib.sha256(payload).hexdigest()


def gallery_script_versions():
    return {'viewer': hashlib.sha256((ROOT / 'galleries/gallery-viewer.js').read_bytes()).hexdigest()}


def banner_versions():
    return {
        f'/{path}': digest
        for path, digest in tracked_versions('projects')
        if path.suffix.lower() in IMAGE_SUFFIXES
    }


def portfolio_gallery_preloads(galleries):
    portfolio = json.loads((ROOT / '_data/portfolio.json').read_text(encoding='utf-8'))
    locked_folders = {item['folder'] for item in portfolio['recent'] if item.get('locked')}
    preloads = {}
    # Gallery pages also use the first URL, including galleries no longer on the homepage.
    for folder in galleries:
        if folder in locked_folders:
            continue
        manifest = ROOT / 'galleries' / folder / 'gallery.json'
        try:
            entries = manifest_items(json.loads(manifest.read_text(encoding='utf-8-sig')))
        except json.JSONDecodeError:
            continue
        if not isinstance(entries, list):
            continue

        images = galleries[folder]['images']
        previews = []
        for entry in entries[:3]:
            image = entry.get('image') if isinstance(entry, dict) else None
            if isinstance(image, str) and image in images:
                previews.append({'name': image, **images[image]})
        preloads[folder] = previews
    return preloads


def portfolio_metadata_versions(galleries):
    """Version each public payload from the content that determines it."""
    topics = hashlib.sha256()
    sources = (
        ROOT / '_data' / 'gallery_commentary.json',
        ROOT / '_data' / 'page_commentary.json',
        ROOT / 'assets' / 'gallery-commentary-topics.liquid',
    )
    for path in sources:
        topics.update(path.read_bytes())
    topic_fields = {'commentary', 'layout', 'portfolio', 'gallery', 'gallery_title', 'gallery_description',
                    'gallery_exclude', 'seo_noindex', 'sitemap', 'redirect_to', 'redirect', 'permalink', 'published'}
    portfolio = json.loads((ROOT / '_data' / 'portfolio.json').read_text(encoding='utf-8'))
    topics.update(json.dumps(sorted(row['folder'] for row in portfolio['recent'] if row.get('locked'))).encode('utf-8'))
    for directory in (ROOT, ROOT / 'artur', ROOT / 'galleries', ROOT / 'artur' / 'galleries'):
        pages = directory.glob('*/index.html') if directory.name == 'galleries' else (
            directory / 'index.html', directory / 'resume' / 'index.html',
        )
        for path in sorted(pages):
            if path.is_file():
                _, _, tail = path.read_text(encoding='utf-8-sig').partition('---\n')
                front_matter, _, _ = tail.partition('\n---')
                fields = re.split(r'(?m)^([a-zA-Z_]+):', front_matter)
                metadata = {key: value for key, value in zip(fields[1::2], fields[2::2]) if key in topic_fields}
                topics.update(str(path.relative_to(ROOT).as_posix()).encode('utf-8'))
                topics.update(json.dumps(metadata, sort_keys=True).encode('utf-8'))
    hash_inputs = {slug: {name: files[name] for name in ('gallery.json', 'gallery-personal.json') if name in files}
                   for slug, files in galleries.items()}
    topics.update(json.dumps(hash_inputs, sort_keys=True).encode('utf-8'))
    result = {'topics': topics.hexdigest()}
    catalogue = ROOT / 'artworks.json'
    if catalogue.is_file():
        result['artworks'] = hashlib.sha256(catalogue.read_bytes()).hexdigest()
    return result


if __name__ == '__main__':
    state = ROOT / 'gallery-webp-state.json'
    release = json.loads(state.read_text(encoding='utf-8')) if state.is_file() else {}
    tracked = dict(tracked_versions('galleries'))
    webps = gallery_webp_versions(tracked, release)
    galleries = gallery_versions(tracked, webps, release.get('releases', {}))
    generate_personal_vegetation_manifest(galleries)
    for name, versions in (
        ('gallery_asset_versions', galleries),
        ('gallery_webp_asset_versions', webps),
        ('gallery_script_versions', gallery_script_versions()),
        ('portfolio_banner_versions', banner_versions()),
        ('portfolio_gallery_preloads', portfolio_gallery_preloads(galleries)),
        ('portfolio_metadata_versions', portfolio_metadata_versions(galleries)),
    ):
        destination = ROOT / '_data' / f'{name}.json'
        destination.write_text(json.dumps(versions, sort_keys=True) + '\n', encoding='utf-8')
