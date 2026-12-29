import hashlib
import importlib.util
import json
from pathlib import Path, PurePosixPath
import tempfile
import unittest
from unittest.mock import patch


SCRIPT = Path(__file__).resolve().parents[1] / 'scripts/generate-gallery-asset-versions.py'
spec = importlib.util.spec_from_file_location('gallery_versions', SCRIPT)
versions = importlib.util.module_from_spec(spec)
spec.loader.exec_module(versions)


class GalleryScriptVersionsTests(unittest.TestCase):
    def test_pull_request_and_pages_builds_use_the_same_committed_jpg_revisions(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "_data").mkdir()
            revisions = {"example": {"a.jpg": "1" * 40}}
            manifest = root / "_data/public-webp-releases.json"
            manifest.write_text(json.dumps({"releases": revisions}))
            self.assertEqual(versions.release_state(root)["releases"], revisions)
            marker = root / "gallery-webp-state.json"
            marker.write_text(json.dumps({"releases": revisions, "source": "2" * 40}))
            self.assertEqual(versions.release_state(root)["releases"], revisions)
            marker.write_text(json.dumps({"releases": {}}))
            with self.assertRaises(ValueError):
                versions.release_state(root)

    def test_tile_preview_and_destination_use_the_same_artwork_in_each_gallery(self):
        studio_url = '/galleries/example/'
        personal_url = '/artur/galleries/example/'
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for path, data in {
                '_data/portfolio.json': {'full': [{'tileId': 'studio', 'url': studio_url}]},
                '_data/personal_portfolio.json': {'full': [{'tileId': 'personal', 'url': personal_url}]},
                '_data/portfolio_tile_previews.json': {'example': {'artworkId': 'selected'}},
                'galleries/example/index.html': '---\nlayout: gallery\n---\n',
                'artur/galleries/example/index.html': '---\nlayout: gallery\ngallery_exclude: ["Primary.jpg"]\n---\n',
                'galleries/example/gallery.json': [
                    {'image': 'Primary.jpg', 'compare': 'Selected.jpg', 'artworkIds': ['primary', 'selected']},
                    {'image': 'Next.jpg', 'artworkIds': ['next']},
                ],
            }.items():
                file = root / path
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_text(data if isinstance(data, str) else json.dumps(data), encoding='utf-8')
            galleries = {'example': {'images': {
                'Primary.jpg': {'preview': '/primary.webp'},
                'Selected.jpg': {'preview': '/selected.webp', 'original': '/selected.jpg'},
                'Next.jpg': {'preview': '/next.webp'},
            }}}
            with patch.object(versions, 'ROOT', root):
                result = versions.portfolio_tile_artworks(galleries)
            self.assertEqual(result, {
                'studio': {'reference': 'selected', 'preview': '/selected.webp'},
                'personal': {'reference': 'next', 'preview': '/next.webp'},
            })

    def test_portfolio_filters_keep_artwork_overrides_combinations_and_personal_exclusions(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            document = {'artStyle': 'Stylised', 'platforms': ['PC VR'], 'engine': ['Unity 6.6'], 'items': [
                {'image': 'Base.jpg'},
                {'image': 'Alternate.jpg', 'artworkIds': ['alternate']},
                {'image': 'Other.jpg', 'artworkIds': ['other']},
            ]}
            for path, data in {
                '_data/portfolio.json': {'recent': [{'folder': 'locked', 'locked': True}]},
                'artworks.json': {'artworks': {
                    'alternate': {'artStyle': 'Realistic', 'platforms': ['PC', 'Xbox'], 'engine': 'Unreal Engine 5.4'},
                    'other': {'engine': 'Asura'},
                }},
                'galleries/example/index.html': '---\nlayout: gallery\n---\n',
                'artur/galleries/example/index.html': '---\nlayout: gallery\ngallery_exclude: ["Base.jpg"]\n---\n',
                'galleries/example/gallery.json': document,
                'galleries/locked/gallery.json': document,
            }.items():
                file = root / path
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_text(data if isinstance(data, str) else json.dumps(data), encoding='utf-8')
            with patch.object(versions, 'ROOT', root):
                index = versions.portfolio_filter_data(['example', 'locked'])
            self.assertEqual(list(index['artworks']), ['example'])
            self.assertEqual(index['artworks']['example']['Base.jpg'], ['stylised', 'vr', 'unity'])
            self.assertEqual(index['artworks']['example']['alternate'], ['realistic', 'pc', 'unreal'])
            self.assertEqual(index['artworks']['example']['other'], ['stylised', 'vr'])
            self.assertEqual(index['routes']['/galleries/example/']['matches'],
                             [['realistic', 'pc', 'unreal'], ['stylised', 'vr'], ['stylised', 'vr', 'unity']])
            self.assertEqual(index['routes']['/artur/galleries/example/']['matches'],
                             [['realistic', 'pc', 'unreal'], ['stylised', 'vr']])

    def test_portfolio_overrides_generate_independent_gallery_metadata_and_filters(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            document = {
                'title': 'Shared title', 'description': 'Shared description', 'platforms': ['PC VR'],
                'workPlatforms': ['PC VR'], 'software': ['Unity'], 'engine': 'Unity', 'artStyle': 'Stylised',
                'items': [{'image': 'Base.jpg'}, {'image': 'Artwork.jpg', 'artworkIds': ['artwork-id']}],
                'portfolioOverrides': {
                    'personal': {
                        'title': 'Personal title', 'description': None, 'platforms': ['PC'],
                        'artStyle': ['Stylized', 'Photorealistic'], 'engine': ['Unity', 'Unreal Engine 5'],
                        'genre': ['Adventure', 'Puzzle'],
                    },
                    'studio': {'title': 'Studio title'},
                },
            }
            items = {
                '_data/portfolio.json': {'recent': []},
                'artworks.json': {'artworks': {'artwork-id': {'artStyle': 'Realistic', 'engine': 'Asura'}}},
                'galleries/example/index.html': '---\nlayout: gallery\n---\n',
                'artur/galleries/example/index.html': '---\nlayout: gallery\n---\n',
                'galleries/example/gallery.json': document,
            }
            for path, data in items.items():
                target = root / path
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text(data if isinstance(data, str) else json.dumps(data), encoding='utf-8')
            gallery_assets = {'example': {}}
            with patch.object(versions, 'ROOT', root):
                versions.generate_portfolio_manifests(gallery_assets)
                filters = versions.portfolio_filter_data(gallery_assets)
            folder = root / 'galleries/example'
            personal = json.loads((folder / 'gallery-personal.json').read_text())
            studio = json.loads((folder / 'gallery-studio.json').read_text())
            self.assertEqual((personal['title'], personal['description']), ('Personal title', None))
            self.assertEqual((studio['title'], studio['description']), ('Studio title', 'Shared description'))
            self.assertEqual(personal['items'], studio['items'])
            self.assertEqual(personal['items'], document['items'])
            self.assertNotIn('portfolioOverrides', personal)
            self.assertNotIn('workPlatforms', personal)
            self.assertNotIn('software', personal)
            self.assertEqual(json.loads((folder / 'gallery.json').read_text()), document)
            self.assertEqual(gallery_assets['example']['portfolioPresentation']['personal'],
                             {'title': 'Personal title', 'description': ''})
            personal_route = filters['routes']['/artur/galleries/example/']
            studio_route = filters['routes']['/galleries/example/']
            self.assertEqual(personal['genre'], ['Adventure', 'Puzzle'])
            self.assertEqual(personal_route['galleryLabels'], ['stylised', 'realistic', 'pc', 'unreal', 'unity'])
            self.assertEqual(filters['artworks'][personal_route['artworkKey']]['Base.jpg'],
                             ['stylised', 'realistic', 'pc', 'unreal', 'unity'])
            self.assertEqual(filters['artworks'][studio_route['artworkKey']]['Base.jpg'], ['stylised', 'vr', 'unity'])
            self.assertEqual(filters['artworks'][personal_route['artworkKey']]['artwork-id'], ['realistic', 'pc'])
            self.assertEqual(filters['artworks'][studio_route['artworkKey']]['artwork-id'], ['realistic', 'vr'])
            with self.assertRaisesRegex(ValueError, 'Invalid personal'):
                versions.portfolio_gallery_document({'portfolioOverrides': {'personal': {'items': []}}}, 'personal')

    def test_tile_ids_keep_the_shared_cover_when_the_image_and_gallery_move(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            data = root / '_data'
            data.mkdir()
            studio_id = 'e067a1a1-38b1-443b-a23a-c9f951726134'
            personal_id = 'e9143df2-09f9-4afa-8312-5610a9e31d72'
            cover_id = '873329e9-81e9-41e3-93ca-3f2274c33388'
            old_path = '/projects/old/cover.webp'
            new_path = '/projects/new/Cover Art.webp'

            def write_tiles(studio_url, personal_tile_id=personal_id):
                for name, tile_id, url in (
                    ('portfolio.json', studio_id, studio_url),
                    ('personal_portfolio.json', personal_tile_id, '/artur/galleries/example/'),
                ):
                    tile = {'title': 'Example', 'tileId': tile_id, 'coverArtworkId': cover_id,
                            'cover': old_path, 'url': url}
                    (data / name).write_text(json.dumps({'full': [tile]}))

            def write_cover(url):
                artwork = {'media': [{'role': 'preview', 'url': url}]}
                (root / 'artworks.json').write_text(json.dumps({'artworks': {cover_id: artwork}}))

            with patch.object(versions, 'ROOT', root):
                write_tiles('/galleries/old/')
                write_cover(old_path)
                self.assertEqual(versions.portfolio_card_image_urls({old_path: 'first'}), {
                    cover_id: f'{old_path}?v=first',
                })

                write_tiles('/galleries/new/')
                write_cover('/projects/new/Cover%20Art.webp')
                self.assertEqual(versions.portfolio_card_image_urls({new_path: 'second'}), {
                    cover_id: '/projects/new/Cover%20Art.webp?v=second',
                })
                with self.assertRaisesRegex(ValueError, 'needs a tracked project image'):
                    versions.portfolio_card_image_urls({old_path: 'first'})

                gallery_preview = '/galleries/new/1440p/Cover.webp'
                write_cover(gallery_preview)
                self.assertEqual(versions.portfolio_card_image_urls({}, {gallery_preview: 'gallery'}), {
                    cover_id: f'{gallery_preview}?v=gallery',
                })

                write_tiles('/galleries/new/', personal_tile_id=studio_id)
                write_cover(new_path)
                with self.assertRaisesRegex(ValueError, 'repeats UUID'):
                    versions.portfolio_card_image_urls({new_path: 'second'})

    def test_header_renditions_share_an_artwork_id_and_the_first_preview_is_displayed(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            data = root / '_data'
            data.mkdir()
            header_id = 'e8114429-45f1-401a-bdf1-c7241aeec9d9'
            small = '/projects/example/header_400.jpg'
            large = '/projects/example/header_920.jpg'
            (data / 'portfolio.json').write_text(json.dumps({
                'full': [], 'recent': [{'title': 'Example', 'bannerArtworkId': header_id}],
            }))
            (data / 'personal_portfolio.json').write_text('{"full": []}')
            (root / 'artworks.json').write_text(json.dumps({'artworks': {header_id: {
                'media': [{'role': 'preview', 'url': url} for url in (small, large)],
            }}}))
            with patch.object(versions, 'ROOT', root):
                self.assertEqual(versions.portfolio_card_image_urls({small: 'small', large: 'large'}), {
                    header_id: f'{small}?v=small',
                })

    def test_revision_tracks_only_viewer_bytes(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            viewer = root / 'galleries/gallery-viewer.js'
            viewer.parent.mkdir()
            viewer.write_bytes(b'first revision')
            with patch.object(versions, 'ROOT', root):
                expected = hashlib.sha256(b'first revision').hexdigest()
                self.assertEqual(versions.gallery_script_versions(), {'viewer': expected})
                (root / 'unrelated.txt').write_text('unrelated edit')
                self.assertEqual(versions.gallery_script_versions(), {'viewer': expected})
                viewer.write_bytes(b'second revision')
                self.assertEqual(versions.gallery_script_versions(), {
                    'viewer': hashlib.sha256(b'second revision').hexdigest()
                })

    def test_published_gallery_and_homepage_share_the_same_image_links(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            origin = 'https://media.example'
            manifest = PurePosixPath('galleries/example/gallery.json')
            (root / manifest.parent).mkdir(parents=True)
            (root / manifest).write_text('[{"image":"First.jpg","compare":"Compare.jpg"}]')
            (root / '_data').mkdir()
            (root / '_data/gallery_delivery.json').write_text(json.dumps({
                'revision': 'a' * 40, 'service_origin': origin, 'gallery_revisions': {'example': 'b' * 40},
            }))
            (root / '_data/portfolio.json').write_text('{"recent": []}')
            webps = {f'/galleries/example/1440p/{name}.webp': name for name in ('First', 'Compare')}
            with patch.object(versions, 'ROOT', root):
                delivery = versions.gallery_versions({manifest: 'manifest'}, webps, {'example': {'First.jpg': 'c' * 40}})
                images = delivery['example']['images']
                self.assertEqual(images['First.jpg'], {
                    'preview': '/galleries/example/1440p/First.webp?v=First',
                    'original': f'{origin}/public-replacements/example/{"c" * 40}/First.jpg',
                })
                self.assertEqual(images['Compare.jpg']['original'], f'{origin}/public-media/{"b" * 40}/example/Compare.jpg')
                self.assertEqual(versions.portfolio_gallery_preloads(delivery)['example'], [
                    {'name': 'First.jpg', **images['First.jpg']},
                ])

    def test_site_previews_can_use_a_separate_gateway_for_approved_originals(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            manifest = PurePosixPath('galleries/example/gallery.json')
            (root / manifest.parent).mkdir(parents=True)
            first_id = '86121fab-6cbf-8aaf-949e-b70432e760ce'
            avif = manifest.parent / '4k' / (first_id + '.avif')
            (root / manifest).write_text(json.dumps([{
                'image': 'First.jpg', 'compare': 'Compare.jpg', 'artworkIds': [first_id, None],
            }]))
            tracked = {manifest: 'manifest', avif: '4k-bytes'}
            (root / '_data').mkdir()
            config = root / '_data/gallery_delivery.json'
            settings = {
                'public_mode': 'site-previews', 'revision': 'a' * 40,
                'service_origin': 'https://protected.example', 'gallery_revisions': {'example': 'b' * 40},
            }
            webps = {f'/galleries/example/1440p/{name}.webp': name for name in ('First', 'Compare')}
            with patch.object(versions, 'ROOT', root):
                config.write_text(json.dumps(settings))
                no_gateway = versions.gallery_versions(tracked, webps, {})
                self.assertEqual(no_gateway['example']['images']['First.jpg'], {
                    'preview': '/galleries/example/1440p/First.webp?v=First',
                })
                origin = 'https://artwork.example'
                config.write_text(json.dumps({
                    **settings, 'public_originals_origin': origin + '/', 'public_originals_revision': 'd' * 40,
                }))
                delivery = versions.gallery_versions(tracked, webps, {'example': {'First.jpg': 'c' * 40}})
                images = delivery['example']['images']
                self.assertEqual(images['First.jpg'], {
                    'preview': '/galleries/example/1440p/First.webp?v=First',
                    'original': f'{origin}/public-replacements/example/{"c" * 40}/First.jpg',
                    'originalAvif': f'/{avif}?v=4k-bytes',
                })
                self.assertEqual(images['Compare.jpg']['original'], f'{origin}/public-media/{"d" * 40}/example/Compare.jpg')
                config.write_text(json.dumps({
                    **settings, 'public_originals_origin': origin, 'public_originals_revision': 'd' * 40,
                    'gallery_original_sources': {'example': {'First.jpg': 'source', 'Compare.jpg': 'source'}},
                }))
                shared = versions.gallery_versions({manifest: 'manifest'}, webps, {'source': {'First.jpg': 'c' * 40}})
                images = shared['example']['images']
                self.assertEqual(images['First.jpg'], {
                    'preview': '/galleries/example/1440p/First.webp?v=First',
                    'original': f'{origin}/public-replacements/source/{"c" * 40}/First.jpg',
                })
                self.assertEqual(images['Compare.jpg']['original'], f'{origin}/public-media/{"d" * 40}/source/Compare.jpg')

    def test_any_available_rendition_can_produce_a_gallery_manifest(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            manifest = PurePosixPath('galleries/example/gallery.json')
            (root / manifest.parent).mkdir(parents=True)
            artwork_id = '86121fab-6cbf-8aaf-949e-b70432e760ce'
            (root / manifest).write_text(json.dumps([{'image': 'First.jpg', 'artworkIds': [artwork_id]}]))
            data = root / '_data'
            data.mkdir()
            configuration = data / 'gallery_delivery.json'
            configuration.write_text(json.dumps({'revision': None}))
            paths = {
                'original': manifest.parent / 'First.jpg',
                'originalAvif': manifest.parent / '4k' / (artwork_id + '.avif'),
                'avif': manifest.parent / '1440p/First.avif',
                'preview': manifest.parent / '1440p/First.webp',
            }
            with patch.object(versions, 'ROOT', root):
                for kind, asset in paths.items():
                    with self.subTest(kind=kind):
                        tracked = {manifest: 'manifest', asset: 'image'}
                        webps = versions.gallery_webp_versions(tracked, {})
                        result = versions.gallery_versions(tracked, webps, {})
                        self.assertEqual(result['example']['images']['First.jpg'], {
                            kind: f'/{asset}?v=image',
                        })
                        alternate = versions.gallery_preview_alternates(result, webps)
                        self.assertEqual(alternate, {} if kind == 'preview' else {
                            f'/{paths["preview"]}': f'/{asset}?v=image',
                        })
                configuration.write_text(json.dumps({'revision': None, 'public_mode': 'site-previews'}))
                result = versions.gallery_versions({manifest: 'manifest', paths['avif']: 'preview'}, {}, {})
                self.assertEqual(result['example']['images']['First.jpg'], {
                    'avif': f'/{paths["avif"]}?v=preview',
                })

    def test_artwork_catalogue_and_gallery_revisions_change_independently_of_style_and_images(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for path, text in {
                '_data/gallery_commentary_studio.json': '{}', '_data/gallery_commentary_personal.json': '{}',
                '_data/page_commentary_studio.json': '{}',
                '_data/page_commentary_personal.json': '{}',
                '_data/portfolio.json': '{"recent": []}', 'assets/gallery-commentary-topics.liquid': 'topics',
                'artworks.json': '{"schemaVersion": 1, "artworks": {}}',
                'galleries/example/index.html': '---\nlayout: gallery\ngallery_scroll_ease: 1\n---\nFirst layout body',
            }.items():
                target = root / path
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text(text, encoding='utf-8')
            gallery = {'example': {'gallery.json': 'first', 'images': {}}}
            with patch.object(versions, 'ROOT', root):
                before = versions.portfolio_metadata_versions(gallery)
                (root / 'assets/site.css').write_text('css change', encoding='utf-8')
                (root / 'galleries/example/index.html').write_text(
                    '---\nlayout: gallery\ngallery_scroll_ease: 2\n---\nSecond layout body', encoding='utf-8')
                gallery['example']['images']['item.png'] = 'another preview'
                self.assertEqual(versions.portfolio_metadata_versions(gallery), before)
                gallery['example']['gallery.json'] = 'second'
                after_gallery_edit = versions.portfolio_metadata_versions(gallery)
                self.assertEqual(after_gallery_edit['artworks'], before['artworks'])
                self.assertNotEqual(after_gallery_edit['topics'], before['topics'])
                (root / 'artworks.json').write_text('{"schemaVersion": 1, "artworks": {"example": {}}}', encoding='utf-8')
                after_artwork_edit = versions.portfolio_metadata_versions(gallery)
                self.assertNotEqual(after_artwork_edit['artworks'], after_gallery_edit['artworks'])
                self.assertEqual(after_artwork_edit['topics'], after_gallery_edit['topics'])
                previous = after_artwork_edit
                for kind in ('page', 'gallery'):
                    for voice in ('studio', 'personal'):
                        (root / f'_data/{kind}_commentary_{voice}.json').write_text('{"changed": {}}', encoding='utf-8')
                        current = versions.portfolio_metadata_versions(gallery)
                        self.assertNotEqual(current['topics'], previous['topics'])
                        self.assertEqual(current['artworks'], previous['artworks'])
                        previous = current
