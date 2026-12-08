"""Check Recent Work links and Full Portfolio covers on the generated homepages."""

import argparse
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import subprocess
import sys
from urllib.parse import unquote, urljoin, urlsplit
from uuid import UUID


HOMEPAGES = (Path('index.html'), Path('artur/index.html'))
PERSONAL_RESUME = Path('artur/resume/index.html')
SITE_URL = 'https://digitalshamans.co.uk/'
SITE_HOSTS = {'digitalshamans.co.uk', 'www.digitalshamans.co.uk'}
GALLERY_ROUTE = re.compile(r'^/(artur/)?galleries/([a-z0-9][a-z0-9_-]*)(?:/index\.html|/)?$')


class HomepageGalleryLinks(HTMLParser):
    def __init__(self):
        super().__init__()
        self.banners = []
        self.tiles = []
        self.links = []
        self.base = None
        self.redirect = None
        self.active_card = None

    def handle_starttag(self, tag, attrs):
        if tag == 'a':
            anchor = dict(attrs)
            self.links.append(anchor.get('href'))
            classes = (anchor.get('class') or '').split()
            if 'recent-gallery' in classes:
                self.active_card = {'href': anchor.get('href')}
                self.banners.append(self.active_card)
            elif 'portfolio-card' in classes:
                self.active_card = {'tile_id': anchor.get('data-tile-id'), 'href': anchor.get('href')}
                self.tiles.append(self.active_card)
        elif tag == 'base':
            self.base = self.base or dict(attrs).get('href')
        elif tag == 'meta':
            attributes = dict(attrs)
            if (attributes.get('http-equiv') or '').lower() == 'refresh':
                redirect = re.fullmatch(r'\s*0\s*;\s*url\s*=\s*(.+?)\s*', attributes.get('content') or '', re.I)
                if redirect:
                    self.redirect = redirect[1].strip("'\"")
        elif tag == 'img' and self.active_card is not None:
            image = dict(attrs)
            self.active_card.update(artwork_id=image.get('data-artwork-id'), src=image.get('src'))

    def handle_endtag(self, tag):
        if tag == 'a':
            self.active_card = None


def gallery_route(page_url, href):
    if not href:
        return None
    target = urlsplit(urljoin(page_url, href))
    if target.scheme not in ('http', 'https') or target.hostname not in SITE_HOSTS:
        return None
    return GALLERY_ROUTE.fullmatch(unquote(target.path))


def published_gallery(site, page_url, href):
    for _ in range(4):
        route = gallery_route(page_url, href)
        if not route:
            return None
        personal, slug = route.groups()
        relative = f'{personal or ""}galleries/{slug}/'
        rendered = site / relative / 'index.html'
        if not rendered.is_file():
            return None
        if not personal and ((site / relative / 'gallery.json').is_file() or slug == 'hb-rzstart'):
            return slug
        parser = HomepageGalleryLinks()
        parser.feed(rendered.read_text(encoding='utf-8'))
        parser.close()
        page_url = urljoin(SITE_URL, relative)
        href = parser.redirect or parser.base
    return None


def collect_gallery_listings(site, homepages, resume):
    def galleries(page, links):
        result = {published_gallery(site, urljoin(SITE_URL, page.as_posix()), link) for link in links}
        return result - {None}

    studio, personal = (
        galleries(page, (card['href'] for card in homepages[page].banners + homepages[page].tiles))
        for page in HOMEPAGES
    )
    personal |= galleries(PERSONAL_RESUME, resume.links)
    return {'personal': sorted(personal), 'studio': sorted(studio)}


def collect_gallery_catalogue(site):
    """Include each rendered public gallery with a manifest, even when unlisted."""
    catalogue = []
    identities = set()
    for path in sorted((site / 'galleries').glob('*/gallery.json')):
        slug = path.parent.name
        if slug == 'hb-rzstart' or not (path.parent / 'index.html').is_file():
            continue
        if not GALLERY_ROUTE.fullmatch(f'/galleries/{slug}/'):
            raise ValueError(f'Invalid public gallery directory: {slug}')
        manifest = json.loads(path.read_text(encoding='utf-8-sig'))
        if isinstance(manifest, list):
            manifest = {}
        if not isinstance(manifest, dict) or manifest.get('slug', slug) != slug:
            raise ValueError(f'The public manifest does not match gallery {slug}.')

        title = manifest.get('title')
        row = {'slug': slug, 'title': title.strip() if isinstance(title, str) and title.strip()
               else slug.replace('-', ' ').replace('_', ' ').title()}
        if (identity := manifest.get('galleryId')) is not None:
            identity = UUID(identity)
            if identity.int == 0 or identity in identities:
                raise ValueError(f'Invalid or duplicate public gallery ID for {slug}: {identity}')
            identities.add(identity)
            row['galleryId'] = str(identity)
        catalogue.append(row)
    return catalogue


def has_gallery_page(site, homepage, href):
    if not href:
        return False
    try:
        link = urlsplit(urljoin('/' + homepage.as_posix(), href))
        if link.scheme or link.netloc:
            return False
        route = unquote(link.path)
        output = site / route.lstrip('/')
        if not route.endswith('.html'):
            output /= 'index.html'
        page = output.resolve()
        gallery_root = site / homepage.parent / 'galleries'
        return page.is_relative_to(gallery_root) and page.is_file()
    except (OSError, ValueError):
        return False


def has_registered_image(site, card, catalogue):
    src = card.get('src')
    artwork = catalogue.get(card.get('artwork_id'))
    if not src or not artwork:
        return False
    try:
        url = urlsplit(src)
        directories = ('projects', 'galleries') if 'tile_id' in card else ('projects',)
        if url.scheme or url.netloc or not url.path.startswith(tuple(f'/{directory}/' for directory in directories)):
            return False
        preview = next((media for media in artwork.get('media', []) if media.get('role') == 'preview'), None)
        path = unquote(url.path)
        if not preview or path != unquote(urlsplit(preview['url']).path):
            return False
        file = (site / path.lstrip('/')).resolve()
        return any(file.is_relative_to(site / directory) for directory in directories) and file.is_file()
    except (OSError, ValueError):
        return False


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('site', type=Path, help='Jekyll output directory')
    parser.add_argument('--write-listings', action='store_true', help='Publish verified gallery memberships')
    args = parser.parse_args()
    site = args.site.resolve()
    catalogue = json.loads((site / 'artworks.json').read_text(encoding='utf-8'))['artworks']
    banners = failures = 0
    tile_ids = set()
    homepages = {}
    for homepage in HOMEPAGES:
        links = HomepageGalleryLinks()
        try:
            links.feed((site / homepage).read_text(encoding='utf-8'))
            links.close()
            homepages[homepage] = links
        except (OSError, UnicodeError) as error:
            print(f'Could not read generated homepage {homepage} ({error}).', file=sys.stderr)
            failures += 1
            continue

        if not links.banners or not links.tiles:
            print(f'Missing Recent Work banners or Full Portfolio tiles in {homepage}.', file=sys.stderr)
            failures += 1

        for banner in links.banners:
            banners += 1
            href = banner['href']
            if not has_gallery_page(site, homepage, href):
                print(
                    f'Gallery link {href!r} on {homepage} has no matching gallery page in the build.',
                    file=sys.stderr,
                )
                failures += 1

        for tile in links.tiles:
            if not tile['tile_id'] or tile['tile_id'] in tile_ids:
                print(f'Tile {tile["href"]!r} in {homepage} needs a unique tile ID.', file=sys.stderr)
                failures += 1
            tile_ids.add(tile['tile_id'])
        for card in links.banners + links.tiles:
            if not has_registered_image(site, card, catalogue):
                print(f'Card {card["href"]!r} in {homepage} has no registered image in the build.', file=sys.stderr)
                failures += 1

    if failures:
        return 1
    print(f'Validated {banners} Recent Work banners and {len(tile_ids)} Full Portfolio tiles across both homepages.')
    if args.write_listings:
        resume = HomepageGalleryLinks()
        resume.feed((site / PERSONAL_RESUME).read_text(encoding='utf-8'))
        resume.close()
        revision = subprocess.check_output(['git', 'rev-parse', 'HEAD'], text=True).strip()
        listings = {'schemaVersion': 1, 'source': revision, **collect_gallery_listings(site, homepages, resume)}
        listings['catalogue'] = collect_gallery_catalogue(site)
        (site / 'gallery-listings.json').write_text(json.dumps(listings, indent=2) + '\n', encoding='utf-8')
        print(f'Published {len(listings["catalogue"])} public gallery catalogue entries.')
        print(f'Published {len(listings["personal"])} Personal and {len(listings["studio"])} Studio gallery listings.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
