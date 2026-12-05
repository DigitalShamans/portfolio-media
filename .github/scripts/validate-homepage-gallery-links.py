"""Check Recent Work links and Full Portfolio covers on the generated homepages."""

import argparse
from html.parser import HTMLParser
import json
from pathlib import Path
import sys
from urllib.parse import unquote, urljoin, urlsplit


HOMEPAGES = (Path('index.html'), Path('artur/index.html'))


class HomepageGalleryLinks(HTMLParser):
    def __init__(self):
        super().__init__()
        self.banners = []
        self.tiles = []
        self.active_card = None

    def handle_starttag(self, tag, attrs):
        if tag == 'a':
            anchor = dict(attrs)
            classes = (anchor.get('class') or '').split()
            if 'recent-gallery' in classes:
                self.active_card = {'href': anchor.get('href')}
                self.banners.append(self.active_card)
            elif 'portfolio-card' in classes:
                self.active_card = {'tile_id': anchor.get('data-tile-id'), 'href': anchor.get('href')}
                self.tiles.append(self.active_card)
        elif tag == 'img' and self.active_card is not None:
            image = dict(attrs)
            self.active_card.update(artwork_id=image.get('data-artwork-id'), src=image.get('src'))

    def handle_endtag(self, tag):
        if tag == 'a':
            self.active_card = None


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
    site = parser.parse_args().site.resolve()
    catalogue = json.loads((site / 'artworks.json').read_text(encoding='utf-8'))['artworks']
    banners = failures = 0
    tile_ids = set()
    for homepage in HOMEPAGES:
        links = HomepageGalleryLinks()
        try:
            links.feed((site / homepage).read_text(encoding='utf-8'))
            links.close()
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
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
