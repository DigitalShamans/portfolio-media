"""Prune unused public gallery images from Jekyll output; source files stay intact."""
import argparse
from html import unescape
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import sys
from urllib.parse import unquote, urljoin, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parent))
import shared_artworks

IMAGE_SUFFIXES = {'.jpg', '.jpeg', '.png', '.webp', '.avif', '.gif'}
ORIGIN = 'https://digitalshamans.co.uk/'
ORIGINAL_ROUTE = re.compile(r'/public-(?:media|replacements)/')
ARTWORK_ID = re.compile(r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}')


def unapproved_original_url(markup, gateway):
    if gateway:
        # Match complete image URLs in markup and embedded delivery metadata.
        revision = r'[a-f0-9]{40}'
        gallery = r'(?!hb-rzstart/|protected/)[a-z0-9-]+'
        filename = r'[A-Za-z0-9][A-Za-z0-9_.-]*\.[jJ][pP][gG]'
        approved = (
            r'''(?<![^\s"'(>])''' + re.escape(gateway.rstrip('/')) +
            rf'/(?:public-media/{revision}/{gallery}|public-replacements/{gallery}/{revision})/{filename}' +
            r'''(?=$|[\s"'<>),])'''
        )
        markup = re.sub(approved, '', unescape(markup))
    return ORIGINAL_ROUTE.search(markup) is not None


def css_urls(css):
    pattern = r'''url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)'''
    for match in re.finditer(pattern, css, re.IGNORECASE):
        yield next(value for value in match.groups() if value is not None).strip()


class References(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.base = ''
        self.urls = []
        self.in_style = False
        self.styles = []

    def handle_starttag(self, tag, attributes):
        attributes = dict(attributes)
        if tag == 'base':
            self.base = attributes.get('href') or ''
        if tag == 'style':
            self.in_style = True
        if attributes.get('style'):
            self.styles.append(attributes['style'])
        for key in ('src', 'href', 'poster'):
            if attributes.get(key):
                self.urls.append(attributes[key])
        if tag == 'meta' and attributes.get('content'):
            # Descriptions, titles and other prose are not filesystem paths.
            key = (attributes.get('property') or attributes.get('name') or
                   attributes.get('itemprop') or '').lower()
            if key in {'og:image', 'og:image:url', 'og:image:secure_url',
                       'twitter:image', 'twitter:image:src', 'image', 'thumbnailurl'}:
                self.urls.append(attributes['content'])
        if attributes.get('srcset'):
            self.urls.extend(part.strip().split()[0]
                             for part in attributes['srcset'].split(',') if part.strip())

    def handle_data(self, data):
        if self.in_style:
            self.styles.append(data)

    def handle_endtag(self, tag):
        if tag == 'style':
            self.in_style = False


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('site', type=Path)
    parser.add_argument('--apply', action='store_true')
    source = Path(__file__).resolve().parents[2]
    parser.add_argument('--media-config', type=Path, default=source / '_data/gallery_delivery.json')
    options = parser.parse_args()
    site = options.site.resolve(strict=True)
    if site == source or (site / '_config.yml').exists() or (site / '.git').exists():
        raise ValueError('Expected Jekyll build output, not a source checkout; refusing to prune.')
    if not (site / 'index.html').is_file():
        raise ValueError('No built homepage found; refusing to prune.')
    delivery = json.loads(options.media_config.read_text(encoding='utf-8'))
    shared = shared_artworks.sources(site, delivery, options.media_config.resolve().parents[1])
    remote_originals = delivery['revision'] is not None
    site_previews = delivery.get('public_mode') == 'site-previews'
    local_galleries = delivery.get('local_galleries', {})
    gateway = delivery.get('public_originals_origin')
    if delivery.get('site_original_galleries'):
        raise ValueError('Store 4K gallery JPGs in the private media repository.')
    required = set()
    migrated = set()
    optional_renditions = set()
    manifests = sorted((site / 'galleries').glob('*/gallery.json'))
    if not manifests:
        raise ValueError('No public gallery manifests found; refusing to prune.')
    for folder in ('galleries/hb-rzstart', 'artur/galleries/hb-rzstart'):
        for path in (site / folder).rglob('*'):
            if path.is_file() and (path.name == 'gallery.json' or
                                   path.suffix.lower() in IMAGE_SUFFIXES):
                raise ValueError(f'Protected media found in public output: {path}')
    for manifest in manifests:
        local_images = manifest.parent.name in local_galleries
        if site_previews:
            migrated.update(path.resolve() for path in (manifest.parent / '4k').rglob('*')
                            if path.is_file() and path.suffix.lower() in ('.jpg', '.jpeg'))
        entries = json.loads(manifest.read_text(encoding='utf-8-sig'))
        if isinstance(entries, dict):
            entries = entries.get('items')
        if not isinstance(entries, list) or not entries:
            raise ValueError(f'Invalid gallery manifest: {manifest}')
        for entry in entries:
            names = [entry['image']]
            if entry.get('compare'):
                names.append(entry['compare'])
            names.extend(entry.get('additionalImages') or [])
            artwork_ids = entry.get('artworkIds') or []
            for index, name in enumerate(names):
                if name is None:
                    continue
                if not isinstance(name, str) or Path(name).name != name or \
                        any(ord(c) < 32 for c in name) or chr(92) in name:
                    raise ValueError(f'Invalid image filename: {name!r}')
                if Path(name).suffix.lower() not in IMAGE_SUFFIXES:
                    raise ValueError(f'Unsupported image filename: {name!r}')
                original = manifest.parent / name
                owner = shared.get((manifest.parent.name, name), manifest.parent.name)
                preview = site / 'galleries' / owner / '1440p' / Path(name).with_suffix('.webp')
                if local_images:
                    paths = (original,)
                elif remote_originals or site_previews:
                    migrated.add(original.resolve())
                    paths = (preview,)
                else:
                    paths = (original, preview)
                if not local_images:
                    avif = preview.with_suffix('.avif')
                    paths += (avif,)
                    artwork_id = artwork_ids[index] if index < len(artwork_ids) else None
                    if (gateway or not site_previews) and ARTWORK_ID.fullmatch(artwork_id or ''):
                        full_avif = manifest.parent / '4k' / (artwork_id + '.avif')
                        paths += (full_avif,)
                    optional_renditions.update(path.resolve() for path in paths)
                    paths = tuple(path for path in paths if path.is_file())
                    if not paths and not (gateway or (remote_originals and not site_previews)):
                        raise ValueError(f'No public rendition available for {manifest.parent.name}/{name}.')
                for path in paths:
                    path = path.resolve(strict=True)
                    if not path.is_relative_to(site) or not path.is_file():
                        raise ValueError(f'Invalid public image: {path}')
                    required.add(path)

    unavailable = set()

    def retain_url(value, base):
        url = urlsplit(urljoin(base, value))
        if url.hostname not in ('digitalshamans.co.uk', 'www.digitalshamans.co.uk'):
            return
        path = (site / unquote(url.path).lstrip('/')).resolve()
        if path in migrated:
            raise ValueError(f'Public markup still points to migrated original: {url.path}')
        if path.suffix.lower() in IMAGE_SUFFIXES and not path.is_file():
            if path in optional_renditions:
                unavailable.add(url.path)
                return
            raise ValueError(f'Public markup points to an image missing from the build: {url.path}')
        if path.is_relative_to(site) and path.is_file():
            required.add(path)

    catalogue_changed = False
    if site_previews:
        catalogue_path = site / 'artworks.json'
        catalogue = json.loads(catalogue_path.read_text(encoding='utf-8'))
        alternates_path = options.media_config.with_name('gallery_preview_alternates.json')
        alternates = json.loads(alternates_path.read_text(encoding='utf-8')) if alternates_path.is_file() else {}
        for artwork in catalogue['artworks'].values():
            media = []
            for rendition in artwork.get('media', []):
                url = rendition['url']
                if not url.startswith(('/galleries/', '/projects/')):
                    raise ValueError(f'Public artwork catalogue points outside the published artwork: {url}')
                path = unquote(urlsplit(url).path)
                file = site / path.lstrip('/')
                if rendition.get('role') == 'preview' and not file.is_file() and (
                    re.fullmatch(r'/galleries/[a-z0-9-]+/1440p/[^/\\]+\.webp', path)
                ):
                    alternate = alternates.get(path)
                    if alternate and not alternate.startswith('/galleries/'):
                        raise ValueError(f'Invalid public preview substitute: {alternate}')
                    if alternate and not (site / unquote(urlsplit(alternate).path).lstrip('/')).is_file():
                        alternate = None
                    if not alternate and file.with_suffix('.avif').is_file():
                        alternate = urlsplit(url).path.rsplit('.', 1)[0] + '.avif'
                    catalogue_changed = True
                    if not alternate:
                        unavailable.add(path)
                        continue
                    rendition = {**rendition, 'url': alternate}
                    url = alternate
                retain_url(url, ORIGIN)
                media.append(rendition)
            if 'media' in artwork:
                artwork['media'] = media

    # Preserve SEO images, fallback pictures, and any explicit page/CSS image links.
    # Asset-version data attributes are metadata, not image references.
    for page in site.rglob('*.html'):
        document = References()
        markup = page.read_text(encoding='utf-8')
        if (site_previews and (gateway or 'data-gallery-site-previews="true"' in markup)
                and unapproved_original_url(markup, gateway)):
            raise ValueError(f'Public gallery page exposes an original media URL: {page.relative_to(site)}')
        document.feed(markup)
        base = urljoin(ORIGIN, page.relative_to(site).as_posix())
        base = urljoin(base, document.base)
        for value in document.urls:
            retain_url(value, base)
        for css in document.styles:
            for value in css_urls(css):
                retain_url(value, base)
    for stylesheet in site.rglob('*.css'):
        base = urljoin(ORIGIN, stylesheet.relative_to(site).as_posix())
        for value in css_urls(stylesheet.read_text(encoding='utf-8')):
            retain_url(value, base)

    candidates = {path.resolve() for manifest in manifests
                  for path in manifest.parent.rglob('*')
                  if path.is_file() and path.suffix.lower() in IMAGE_SUFFIXES}
    plan = sorted(candidates - required)
    if any(not path.is_relative_to(site / 'galleries') for path in plan):
        raise ValueError('Removal outside public galleries; refusing to prune.')
    if unavailable:
        print(f'{len(unavailable)} optional gallery media references are unavailable.', file=sys.stderr)
    removed_bytes = sum(path.stat().st_size for path in plan)
    print(json.dumps({'apply': options.apply, 'remove_count': len(plan),
                      'remove_bytes': removed_bytes,
                      'paths': [path.relative_to(site).as_posix() for path in plan]}, indent=2))
    if options.apply:
        if catalogue_changed:
            catalogue_path.write_text(json.dumps(catalogue, ensure_ascii=False) + '\n', encoding='utf-8')
        for path in plan:
            path.unlink()
        if any(path.exists() for path in migrated):
            raise ValueError('A migrated original remains in the Pages payload.')
    files = [path for path in site.rglob('*') if path.is_file()]
    print(json.dumps({'published_files': len(files),
                      'published_payload_bytes': sum(path.stat().st_size for path in files)}))

if __name__ == '__main__':
    main()
