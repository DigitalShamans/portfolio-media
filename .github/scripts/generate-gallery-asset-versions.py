"""Write asset versions and homepage gallery preloads for the published commit."""

import hashlib
import json
from pathlib import Path, PurePosixPath
import re
from shutil import copyfile
import subprocess
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent))
import portfolio_delivery
import shared_artworks
from urllib.parse import quote, unquote, urlsplit


IMAGE_SUFFIXES = {'.jpg', '.jpeg', '.png', '.webp', '.avif', '.gif'}
UUID_PATTERN = re.compile(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}')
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


def preview_path(folder, name):
    return PurePosixPath('galleries', folder, '1440p', PurePosixPath(name).with_suffix('.webp').name)


def preferred_image(images, rendition='preview'):
    return next((images[key] for key in (rendition, 'preview', 'avif', 'original', 'originalAvif')
                 if key in images), None)


def gallery_versions(tracked, webps, releases):
    avif_index = portfolio_delivery.records(ROOT)
    catalogue = ROOT / 'artworks.json'
    records = json.loads(catalogue.read_bytes())['artworks'] if catalogue.is_file() else {}
    originals = ROOT / '_data/public-gallery-originals.json'
    approved = json.loads(originals.read_bytes()).get('galleries', {}) if originals.is_file() else {}
    delivery = json.loads((ROOT / '_data/gallery_delivery.json').read_text(encoding='utf-8'))
    local_galleries = delivery.get('local_galleries', {})
    original_sources = {} if records else delivery.get('gallery_original_sources', {})
    shared = shared_artworks.sources(ROOT, delivery)
    site_previews = delivery.get('public_mode') == 'site-previews'
    site_original_galleries = set(delivery.get('site_original_galleries', []))
    public_originals_origin = delivery.get('public_originals_origin')
    public_originals_revision = delivery.get('public_originals_revision')
    if public_originals_origin:
        origin = urlsplit(public_originals_origin)
        if (origin.scheme != 'https' or not origin.hostname or origin.username is not None or
                origin.path not in ('', '/') or origin.query or origin.fragment or
                not re.fullmatch(r'[a-f0-9]{40}', public_originals_revision or '')):
            raise ValueError('Public JPG delivery needs an HTTPS origin and a private media revision.')
        public_originals_origin = origin.geturl().rstrip('/')
    original_origin = public_originals_origin or delivery.get('service_origin')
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
                    for field in ('file', 'hdrFile', 'fallbackFile'):
                        if field != 'file' and field not in embed:
                            continue
                        name = embed[field]
                        if not isinstance(name, str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+)*\.mp4', name):
                            raise ValueError(f'{embeds_path}: Expected a local MP4 basename.')
                        tagged = 'releaseTag' in embed
                        if not tagged:
                            files[name] = tracked[path.parent / name]
                        needs_profile = field == 'hdrFile' or 'fallbackFile' in embed
                        if tagged or needs_profile:
                            profile = portfolio_delivery.video_config(
                                ROOT / path.parent / name, field if needs_profile else None, embed.get('releaseTag'))
                        if needs_profile:
                            files.setdefault('videoProfiles', {})[name] = profile
        document = json.loads(payload.decode('utf-8-sig'))
        entries = manifest_items(document)
        if isinstance(document, dict):
            files['presentation'] = {'title': document['title'], 'description': document.get('description') or ''}
        folder = path.parent.name
        source_directory = local_galleries.get(folder)
        sources = original_sources.get(folder, {})
        local_assets = {}
        if source_directory:
            for asset, digest in tracked_versions(source_directory):
                if asset.suffix.lower() in IMAGE_SUFFIXES:
                    local_assets.setdefault(asset.name.lower(), []).append((asset, digest))
        for entry in entries:
            names = [entry['image']]
            if entry.get('compare'):
                names.append(entry['compare'])
            names.extend(entry.get('additionalImages') or [])
            artwork_ids = entry.get('artworkIds') or []
            for index, name in enumerate(names):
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
                owner = shared.get((folder, name), folder)
                preview = preview_path(owner, name)
                files_for_image = images[name] = {}
                if f'/{preview}' in webps:
                    files_for_image['preview'] = asset_url(preview, webps[f'/{preview}'])
                if folder in site_original_galleries:
                    original = path.parent / '4k' / name
                    if original in tracked:
                        files_for_image['original'] = asset_url(original, tracked[original])
                elif public_originals_origin or not site_previews:
                    original_folder = sources.get(name, owner)
                    replacements = releases.get(original_folder, {})
                    revision = (public_originals_revision if public_originals_origin else
                                delivery.get('gallery_revisions', {}).get(original_folder, delivery['revision']))
                    name_url = quote(name, safe="~!*'()")
                    if not delivery['revision'] and not public_originals_origin:
                        asset = path.parent / name
                        original = asset_url(asset, tracked[asset]) if asset in tracked else None
                    elif name in replacements:
                        original = f'{original_origin}/public-replacements/{original_folder}/{replacements[name]}/{name_url}'
                    else:
                        original = f'{original_origin}/public-media/{revision}/{original_folder}/{name_url}'
                    if original:
                        files_for_image['original'] = original
                artwork_id = artwork_ids[index] if index < len(artwork_ids) else None
                allows_full_size = folder in site_original_galleries or public_originals_origin or not site_previews
                if allows_full_size and UUID_PATTERN.fullmatch(artwork_id or ''):
                    full_avif = path.parent / '4k' / (artwork_id + '.avif')
                    if full_avif in tracked:
                        files_for_image['originalAvif'] = asset_url(full_avif, tracked[full_avif])
                avif = preview.with_suffix('.avif')
                if avif in tracked:
                    files_for_image['avif'] = asset_url(avif, tracked[avif])
                routes = avif_index.get(owner, {})
                for kind, key in [('avif', '1440p/' + avif.name),
                                  ('originalAvif', portfolio_delivery.delivery_key('4k', name, artwork_id))]:
                    if key not in routes or (kind == 'originalAvif' and not allows_full_size):
                        continue
                    record = routes[key]
                    if record['original'] != name or record['artworkId'] != artwork_id:
                        raise ValueError(f'AVIF mapping mismatch for {folder}/{name}')
                    files_for_image[kind] = portfolio_delivery.url(owner, key, record)
                shared_artworks.apply_links(records.get(artwork_id, {}), artwork_id, owner, name,
                                            files_for_image, routes, webps, delivery,
                                            approved.get(sources.get(name, owner), {}).get(name))
                if (folder, name) in shared:
                    shared_artworks.check_delivery(
                        shared.bindings[artwork_id], files_for_image,
                        releases.get(owner, {}).get(name), webps.get(f'/{preview}'),
                        f"1440p/{avif.name}" in routes or f"4k/{artwork_id}.avif" in routes)
        versions[folder] = files
    return versions


PORTFOLIO_FIELDS = frozenset({
    'title', 'description', 'tags', 'developer', 'client', 'productionPeriod',
    'responsibilities', 'services', 'contributors', 'themes', 'artStyle',
    'platforms', 'engine', 'genre', 'externalLinks',
})


def portfolio_gallery_document(document, voice):
    if not isinstance(document, dict):
        return document
    portfolios = document.get('portfolioOverrides', {})
    if not isinstance(portfolios, dict) or set(portfolios) - {'personal', 'studio'}:
        raise ValueError('Invalid portfolio gallery overrides.')
    fields = portfolios.get(voice, {})
    if not isinstance(fields, dict) or set(fields) - PORTFOLIO_FIELDS:
        raise ValueError(f'Invalid {voice} gallery metadata fields.')
    if 'title' in fields and (not isinstance(fields['title'], str) or not fields['title'].strip()):
        raise ValueError(f'The {voice} gallery title cannot be blank.')
    result = {key: value for key, value in document.items() if key != 'portfolioOverrides'}
    result.update(fields)
    if 'platforms' in fields:
        result.pop('workPlatforms', None)
        result.pop('platformEvidence', None)
    if 'engine' in fields:
        result.pop('software', None)
    return result


def generate_portfolio_manifests(galleries):
    for slug, versions in galleries.items():
        folder = ROOT / 'galleries' / slug
        document = json.loads((folder / 'gallery.json').read_text(encoding='utf-8-sig'))
        overrides = document.get('portfolioOverrides', {}) if isinstance(document, dict) else {}
        for voice in ('personal', 'studio'):
            variant = portfolio_gallery_document(document, voice)
            if voice == 'personal' and slug == 'vegetation':
                page = ROOT / 'artur/galleries/vegetation/index.html'
                excluded = set(json.loads(next(line.split(':', 1)[1] for line in
                                              page.read_text(encoding='utf-8').splitlines()
                                              if line.startswith('gallery_exclude:'))))
                filtered = [entry for entry in manifest_items(variant) if entry['image'] not in excluded]
                if not filtered:
                    raise ValueError('Personal Vegetation must retain at least one image.')
                variant = {**variant, 'items': filtered} if isinstance(variant, dict) else filtered
            elif not overrides.get(voice):
                continue

            name = f'gallery-{voice}.json'
            payload = (json.dumps(variant, indent=2) + '\n').encode()
            (folder / name).write_bytes(payload)
            versions[name] = hashlib.sha256(payload).hexdigest()
            if isinstance(variant, dict):
                versions.setdefault('portfolioPresentation', {})[voice] = {
                    'title': variant['title'], 'description': variant.get('description') or '',
                }


def gallery_script_versions():
    return {'viewer': hashlib.sha256((ROOT / 'galleries/gallery-viewer.js').read_bytes()).hexdigest()}


def banner_versions():
    return {
        f'/{path}': digest
        for path, digest in tracked_versions('projects')
        if path.suffix.lower() in IMAGE_SUFFIXES
    }


def gallery_preview_alternates(galleries, webps):
    """Provide on-site substitutes for missing catalogue WebPs without changing artwork IDs."""
    alternates = {}
    for folder, versions in galleries.items():
        for name, files in versions['images'].items():
            path = f'/{preview_path(folder, name)}'
            if path not in webps:
                alternates[path] = next((files[key] for key in ('avif', 'original', 'originalAvif')
                                         if files.get(key, '').startswith('/galleries/')), None)
    return alternates


def portfolio_card_image_urls(project_versions, gallery_preview_versions=None, gallery_alternates=None):
    catalogue = json.loads((ROOT / 'artworks.json').read_text(encoding='utf-8'))['artworks']
    seen_tiles = set()
    image_urls = {}
    artwork_by_path = {}
    tile_versions = project_versions | (gallery_preview_versions or {})
    def resolve_preview(artwork_id, label, versions, source, alternates=None):
        if not isinstance(artwork_id, str) or artwork_id not in catalogue:
            raise ValueError(f'{label} needs a registered artwork UUID.')
        preview = next((media for media in catalogue[artwork_id].get('media', [])
                        if media.get('role') == 'preview'), None)
        path = unquote(preview['url']) if preview else ''
        url = asset_url(PurePosixPath(path.lstrip('/')), versions[path]) if path in versions else (alternates or {}).get(path)
        if not url:
            raise ValueError(f'{label} needs a {source} for artwork {artwork_id}.')
        if artwork_by_path.setdefault(path, artwork_id) != artwork_id:
            raise ValueError(f'{label} must reuse artwork UUID {artwork_by_path[path]} for {path}.')
        image_urls[artwork_id] = url

    for name in ('portfolio.json', 'personal_portfolio.json'):
        portfolio = json.loads((ROOT / '_data' / name).read_text(encoding='utf-8'))
        for banner in portfolio.get('recent', []):
            resolve_preview(banner.get('bannerArtworkId'), f"{name}: {banner['title']} banner",
                            project_versions, 'tracked project image')
        for tile in portfolio['full']:
            label = f"{name}: {tile['title']}"
            tile_id = tile.get('tileId')
            if (not isinstance(tile_id, str) or not UUID_PATTERN.fullmatch(tile_id) or
                    tile_id == '00000000-0000-0000-0000-000000000000'):
                raise ValueError(f'{label} needs a nonzero lowercase tile UUID.')
            if tile_id in seen_tiles or tile_id in catalogue:
                raise ValueError(f'{label} repeats UUID {tile_id}.')
            seen_tiles.add(tile_id)
            resolve_preview(tile.get('coverArtworkId'), label, tile_versions,
                            'tracked project image or published gallery preview', gallery_alternates)
    return image_urls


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
            if isinstance(image, str) and images.get(image):
                previews.append({'name': image, **images[image]})
        preloads[folder] = previews
    return preloads


def public_gallery_page(folder, voice):
    prefix = 'artur/' if voice == 'personal' else ''
    path = ROOT / f'{prefix}galleries/{folder}/index.html'
    if not path.is_file():
        return None
    opening, _, rest = path.read_text(encoding='utf-8-sig').partition('\n')
    front, closing, _ = rest.partition('\n---')
    if (opening != '---' or not closing or
            not re.search(r'''^layout:\s+["']?gallery["']?\s*$''', front, re.MULTILINE) or
            re.search(r'^\s*(seo_noindex:\s*true|sitemap:\s*false|redirect_to:|redirect:)', front, re.MULTILINE)):
        return None
    exclusions = re.search(r'^gallery_exclude:[ \t]*(\[[^\n]*\])', front, re.MULTILINE)
    return f'/{prefix}galleries/{folder}/', set(json.loads(exclusions[1])) if exclusions else set()


def portfolio_tile_artworks(galleries):
    """Use one gallery artwork for both the hover image and the tile's destination."""
    overrides = json.loads((ROOT / '_data/portfolio_tile_previews.json').read_text(encoding='utf-8'))
    result = {}
    for voice, data_file in [('studio', 'portfolio.json'), ('personal', 'personal_portfolio.json')]:
        portfolio = json.loads((ROOT / '_data' / data_file).read_text(encoding='utf-8'))
        for tile in portfolio['full']:
            route = tile.get('url', '')
            folder = route.rstrip('/').rsplit('/', 1)[-1]
            versions = galleries.get(folder)
            page = public_gallery_page(folder, voice) if versions else None
            if not page or page[0] != route:
                continue
            manifest = f'gallery-{voice}.json'
            if manifest not in versions:
                manifest = 'gallery.json'
            file = ROOT / 'galleries' / folder / manifest
            document = json.loads(file.read_text(encoding='utf-8-sig'))
            entries = [item for item in manifest_items(document) if item['image'] not in page[1]]
            if not entries:
                continue

            first = entries[0]
            filename = first['image']
            reference = (first.get('artworkIds') or [None])[0] or filename
            rendition = 'preview'
            override = overrides.get(folder, {})
            if preferred := override.get('artworkId'):
                for entry in entries:
                    identities = entry.get('artworkIds') or []
                    if preferred not in identities:
                        continue
                    names = [entry['image'], entry.get('compare'), *(entry.get('additionalImages') or [])]
                    filename = names[identities.index(preferred)]
                    reference = preferred
                    rendition = override.get('rendition', rendition)
                    break
            url = preferred_image(versions['images'].get(filename, {}), rendition)
            if url:
                result[tile['tileId']] = {'reference': reference, 'preview': url}
    return result


def portfolio_metadata_versions(galleries, preview_alternates=None):
    """Version each public payload from the content that determines it."""
    topics = hashlib.sha256()
    sources = (
        ROOT / '_data' / 'gallery_commentary_studio.json',
        ROOT / '_data' / 'gallery_commentary_personal.json',
        ROOT / '_data' / 'page_commentary_studio.json',
        ROOT / '_data' / 'page_commentary_personal.json',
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
    hash_inputs = {slug: {name: files[name] for name in ('gallery.json', 'gallery-personal.json', 'gallery-studio.json')
                          if name in files}
                   for slug, files in galleries.items()}
    topics.update(json.dumps(hash_inputs, sort_keys=True).encode('utf-8'))
    result = {'topics': topics.hexdigest()}
    catalogue = ROOT / 'artworks.json'
    if catalogue.is_file():
        catalogue_hash = hashlib.sha256(catalogue.read_bytes())
        if preview_alternates:
            catalogue_hash.update(json.dumps(preview_alternates, sort_keys=True).encode('utf-8'))
        result['artworks'] = catalogue_hash.hexdigest()
    return result


def portfolio_filter_data(galleries):
    catalogue = json.loads((ROOT / 'artworks.json').read_text(encoding='utf-8'))['artworks']
    portfolio = json.loads((ROOT / '_data/portfolio.json').read_text(encoding='utf-8'))
    locked = {item['folder'] for item in portfolio['recent'] if item.get('locked')}
    routes, artworks = {}, {}

    def as_list(value):
        return value.split(',') if isinstance(value, str) else value if isinstance(value, list) else []

    def platform_labels(record):
        return [label.strip().lower() for field in ('platforms', 'workPlatforms')
                for label in as_list(record.get(field)) if isinstance(label, str) and label.strip()]

    def labels(record, gallery):
        styles = {value.strip().lower() for value in as_list(record.get('artStyle') or gallery.get('artStyle'))
                  if isinstance(value, str)}
        result = []
        if styles.intersection(('stylised', 'stylized')):
            result.append('stylised')
        if styles.intersection(('realistic', 'photorealistic', 'photorealism')):
            result.append('realistic')
        platforms = platform_labels(record) or platform_labels(gallery)
        if any(re.search(r'\b(?:vr|virtual reality|oculus|meta quest|psvr)\b', label) for label in platforms):
            result.append('vr')
        if any(label in ('pc', 'windows', 'microsoft windows', 'linux', 'macos', 'mac os') for label in platforms):
            result.append('pc')
        engines = [name.strip().lower() for name in as_list(record.get('engine') or gallery.get('engine'))
                   if isinstance(name, str)]
        if any(re.match(r'^(?:unreal|ue\s*\d+)\b', name) for name in engines):
            result.append('unreal')
        if any(re.match(r'^unity(?:3d)?\b', name) for name in engines):
            result.append('unity')
        return result

    for folder in galleries:
        if folder in locked:
            continue
        pages = [(voice, page) for voice in ('studio', 'personal') if (page := public_gallery_page(folder, voice))]
        if not pages:
            continue
        document = json.loads((ROOT / 'galleries' / folder / 'gallery.json').read_text(encoding='utf-8-sig'))
        overrides = document.get('portfolioOverrides', {}) if isinstance(document, dict) else {}
        for voice, (route, excluded) in pages:
            variant = portfolio_gallery_document(document, voice)
            gallery = variant if isinstance(variant, dict) else {}
            artwork_key = route if overrides.get(voice) else folder
            artwork_labels = artworks.setdefault(artwork_key, {})
            matches = set()
            for item in manifest_items(variant):
                names = [name for name in (item['image'], item.get('compare'), *(item.get('additionalImages') or [])) if name]
                ids = item.get('artworkIds') or [None] * len(names)
                for name, artwork_id in zip(names, ids):
                    flags = labels(catalogue.get(artwork_id, {}), gallery)
                    artwork_labels[name] = flags
                    if artwork_id:
                        artwork_labels[artwork_id] = flags
                    if flags and item['image'] not in excluded:
                        matches.add('+'.join(flags))
            routes[route] = {'folder': folder, 'matches': [value.split('+') for value in sorted(matches)],
                             'galleryLabels': labels({}, gallery)}
            if artwork_key != folder:
                routes[route]['artworkKey'] = artwork_key
    result = {'routes': routes, 'artworks': artworks}
    revision = hashlib.sha256(json.dumps(result, sort_keys=True).encode()).hexdigest()
    return {'revision': revision, **result}


def release_state(root):
    # PR builds do not write the deployment marker. Use the same committed
    # replacement revisions as the Pages build, including for shared pairs.
    manifest = root / '_data/public-webp-releases.json'
    state = root / 'gallery-webp-state.json'
    releases = json.loads(manifest.read_bytes())['releases'] if manifest.is_file() else {}
    if not state.is_file():
        return {'releases': releases}
    data = json.loads(state.read_bytes())
    if manifest.is_file() and data.get('releases') != releases:
        raise ValueError('Gallery publication marker disagrees with the committed JPG revisions')
    return data


if __name__ == '__main__':
    release = release_state(ROOT)
    tracked = {path: digest for path, digest in tracked_versions('galleries')
               if path.suffix.lower() not in IMAGE_SUFFIXES or (ROOT / path).is_file()}
    webps = gallery_webp_versions(tracked, release)
    webps = {url: digest for url, digest in webps.items() if (ROOT / url.lstrip('/')).is_file()}
    galleries = gallery_versions(tracked, webps, release.get('releases', {}))
    preview_alternates = gallery_preview_alternates(galleries, webps)
    banners = banner_versions()
    card_images = portfolio_card_image_urls(banners, webps, preview_alternates)
    generate_portfolio_manifests(galleries)
    for name, versions in (
        ('gallery_asset_versions', galleries),
        ('gallery_webp_asset_versions', webps),
        ('gallery_preview_alternates', preview_alternates),
        ('gallery_script_versions', gallery_script_versions()),
        ('portfolio_banner_versions', banners),
        ('portfolio_card_image_urls', card_images),
        ('portfolio_gallery_preloads', portfolio_gallery_preloads(galleries)),
        ('portfolio_tile_artworks', portfolio_tile_artworks(galleries)),
        ('portfolio_metadata_versions', portfolio_metadata_versions(galleries, preview_alternates)),
        ('portfolio_filters', portfolio_filter_data(galleries)),
    ):
        destination = ROOT / '_data' / f'{name}.json'
        destination.write_text(json.dumps(versions, sort_keys=True) + '\n', encoding='utf-8')
