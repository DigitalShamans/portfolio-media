"""Gallery memberships follow the rendered site and resolve Personal aliases."""

import importlib.util
import json
from pathlib import Path
import tempfile
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / 'scripts/validate-homepage-gallery-links.py'
SPEC = importlib.util.spec_from_file_location('gallery_listings', SCRIPT)
LISTINGS = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(LISTINGS)


class PublishedGalleryLists(unittest.TestCase):
    def test_catalogue_includes_unlisted_public_galleries_and_excludes_private_or_unrendered_paths(self):
        with tempfile.TemporaryDirectory() as folder:
            site = Path(folder)
            identity = '2d6c13cd-ea03-4ca7-9c2c-e95cbe931064'
            for slug, manifest, rendered in (
                ('branding', {'slug': 'branding', 'title': 'Branding', 'galleryId': identity}, True),
                ('slag', {'slug': 'slag', 'title': 'Slag'}, True),
                ('legacy-gallery', [], True),
                ('hb-rzstart', {'title': 'Protected gallery'}, True),
                ('unrendered', {'title': 'Unrendered gallery'}, False),
            ):
                gallery = site / 'galleries' / slug
                gallery.mkdir(parents=True)
                (gallery / 'gallery.json').write_text(json.dumps(manifest), encoding='utf-8')
                if rendered:
                    (gallery / 'index.html').write_text('<h1>Gallery</h1>', encoding='utf-8')
            self.assertEqual(LISTINGS.collect_gallery_catalogue(site), [
                {'slug': 'branding', 'title': 'Branding', 'galleryId': identity},
                {'slug': 'legacy-gallery', 'title': 'Legacy Gallery'},
                {'slug': 'slag', 'title': 'Slag'},
            ])

    def test_portfolio_and_resume_memberships(self):
        def parse(markup):
            parser = LISTINGS.HomepageGalleryLinks()
            parser.feed(markup)
            parser.close()
            return parser

        with tempfile.TemporaryDirectory() as folder:
            site = Path(folder)
            for slug in ('couch-heroes', 'stylised-studio', 'survisland', 'survisland-personal', 'shared'):
                gallery = site / 'galleries' / slug
                gallery.mkdir(parents=True)
                (gallery / 'gallery.json').write_text('{}', encoding='utf-8')
                (gallery / 'index.html').write_text('<h1>Gallery</h1>', encoding='utf-8')
            for path, target in [('shared', 'shared'), ('survisland', 'survisland-personal')]:
                gallery = site / 'artur/galleries' / path
                gallery.mkdir(parents=True)
                (gallery / 'index.html').write_text(f'<base href="/galleries/{target}/">', encoding='utf-8')
            homepage, personal = LISTINGS.HOMEPAGES
            homepages = {
                homepage: parse(
                    '<a class="recent-gallery" href="/galleries/shared/">Shared</a>'
                    '<a class="portfolio-card" href="/galleries/stylised-studio/">Stylised</a>'
                ),
                personal: parse(
                    '<a class="recent-gallery" href="/artur/galleries/shared/">Shared</a>'
                    '<a class="portfolio-card" href="/artur/galleries/missing/">Missing</a>'
                ),
            }
            resume = parse(
                '<a href="https://digitalshamans.co.uk/galleries/couch-heroes/">Couch Heroes</a>'
                '<a href="../galleries/survisland/?from=resume">Survisland</a>'
                '<a href="https://elsewhere.test/galleries/stylised-studio/">External</a>'
                '<a href="/galleries/shared/1440p/image.webp">Image</a>'
            )
            self.assertEqual(LISTINGS.collect_gallery_listings(site, homepages, resume), {
                'personal': ['couch-heroes', 'shared', 'survisland-personal'],
                'studio': ['shared', 'stylised-studio'],
            })
