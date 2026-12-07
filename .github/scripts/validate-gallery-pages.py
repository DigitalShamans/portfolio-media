"""Check metadata, tooltip-free homepage cards and indexing in the built portfolios."""

from html.parser import HTMLParser
import json
from pathlib import Path
import re
import sys
from urllib.parse import urlsplit
from xml.etree import ElementTree


ROOT = Path(__file__).resolve().parents[2]
GALLERY_LAYOUT = re.compile(r"""layout:\s+(?:"gallery"|'gallery'|gallery)\s*""")
PERSONAL_GALLERY = re.compile(r"""^gallery:[ \t]*["']?([a-z0-9-]+)["']?[ \t]*$""", re.MULTILINE)
OLD_DESCRIPTIONS = re.compile(r"""^["']?(?:gallery_intro|personal_gallery_description|seo_description)["']?[ \t]*:""", re.MULTILINE)
DESCRIPTION_META_TAGS = {"description", "og:description", "twitter:description"}
DESCRIPTION_WHITESPACE = re.compile(r"[ \t\r\n\f\v]+")
PROTECTED_GALLERIES = ("galleries/hb-rzstart", "artur/galleries/hb-rzstart")
SITEMAP_NAMESPACE = {"sitemap": "http://www.sitemaps.org/schemas/sitemap/0.9"}


class GalleryPage(HTMLParser):
    def __init__(self, html):
        super().__init__()
        self.values = {"title": [], "h1": [], "description": []}
        self.descriptions = {}
        self.homepage_cards = []
        self.brand_links = []
        self.home_links = []
        self.active = None
        self.active_tag = None
        self.gallery_labels = []
        self.gallery_manifests = []
        self.noindex = set()
        self.canonical_urls = []
        self.has_password_gate = False
        self.page_commentary = []
        self.gallery_commentary = []
        self.knowledge_versions = []
        self.feed(html)
        self.close()
        self.has_matching_home_link = (len(self.home_links) == 1 and bool(self.home_links[0])
                                       and self.home_links == self.brand_links)

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        classes = (attrs.get("class") or "").split()
        if tag == 'aside' and 'data-commentary-page' in attrs:
            self.page_commentary.append(attrs)
        elif tag == 'aside' and 'data-commentary' in attrs:
            self.gallery_commentary.append(attrs)
        if tag == 'script' and 'data-eve-knowledge' in attrs:
            self.knowledge_versions.append(json.loads(attrs['data-eve-knowledge']))
        if tag == "a" and "site-brand" in classes:
            self.brand_links.append(attrs.get("href"))
        if tag == "a" and "gallery-home" in classes:
            self.home_links.append(attrs.get("href"))
        if tag in {"title", "h1"} or tag == "p" and "description" in (attrs.get("class") or "").split():
            self.active = "description" if tag == "p" else tag
            self.active_tag = tag
            self.values[self.active].append("")
        elif tag == "br" and self.active == "description":
            self.values[self.active][-1] += "\n"
        elif tag == "a" and {"portfolio-card", "recent-gallery"}.intersection((attrs.get("class") or "").split()):
            self.homepage_cards.append((attrs.get("href") or "", classes, "title" in attrs))
        elif tag == "section" and "data-grouped-image-scroll" in attrs:
            self.gallery_labels.append(attrs.get("aria-label"))
            self.gallery_manifests.append((attrs.get('data-gallery-metadata-scope'),
                                           attrs.get('data-gallery-manifest', 'gallery.json')))
        elif tag == "meta":
            name = (attrs.get("name") or "").lower()
            directives = re.split(r"[,\s]+", (attrs.get("content") or "").lower())
            if name in {"robots", "googlebot", "bingbot"} and {"noindex", "none"}.intersection(directives):
                self.noindex.add(name)
            description_name = name or (attrs.get("property") or "").lower()
            if description_name in DESCRIPTION_META_TAGS:
                self.descriptions.setdefault(description_name, []).append(attrs.get("content") or "")
        elif tag == "link" and "canonical" in (attrs.get("rel") or "").lower().split():
            self.canonical_urls.append(attrs.get("href") or "")
        elif tag == "input" and attrs.get("id") == "gallery-password":
            self.has_password_gate = True

    def handle_endtag(self, tag):
        if tag == self.active_tag:
            self.active = None
            self.active_tag = None

    def handle_data(self, data):
        if self.active:
            self.values[self.active][-1] += data


def portfolio_commentaries(kind):
    return {
        voice: json.loads((ROOT / '_data' / f'{kind}_commentary_{voice}.json').read_text(encoding='utf-8'))
        for voice in ('studio', 'personal')
    }


def validate_page_commentary(site, path, voice, key, pages, knowledge_versions):
    page = GalleryPage((site / path).read_text(encoding='utf-8'))
    if len(page.page_commentary) != 1:
        raise ValueError(f'{path}: expected one EVE page commentary widget')
    attrs = page.page_commentary[0]
    if attrs.get('data-voice') != voice or attrs.get('data-commentary-page') != key:
        raise ValueError(f'{path}: incorrect EVE page voice or key')
    if json.loads(attrs['data-commentary']) != {'context': pages[voice][key]}:
        raise ValueError(f'{path}: EVE page payload does not match the selected commentary')
    about = attrs.get('data-commentary-about')
    expected_about = pages['studio']['about'] if voice == 'studio' and key == 'home' else None
    if (json.loads(about) if about is not None else None) != expected_about:
        raise ValueError(f'{path}: incorrect EVE About Us dialogue')
    if page.knowledge_versions != [knowledge_versions]:
        raise ValueError(f'{path}: EVE Diagnostics must embed the latest revision of each component.')


def validate_gallery_commentary(page, voice, commentary):
    if not commentary and not page.gallery_commentary:
        return
    if len(page.gallery_commentary) != 1:
        raise ValueError(f'expected one {voice} EVE gallery commentary widget')
    attrs = page.gallery_commentary[0]
    if attrs.get('data-voice') != voice or json.loads(attrs['data-commentary']) != commentary:
        raise ValueError(f'EVE gallery payload does not match the selected {voice} commentary')


def validate_commentary_topics(site, sitemap_paths, gallery_descriptions, gallery_profiles, gallery_commentary):
    catalogue = json.loads((site / "assets/gallery-commentary-topics.json").read_text(encoding="utf-8"))
    if set(catalogue) != {"studio", "personal"}:
        raise ValueError("commentary search must have a catalogue for each portfolio")
    pages = portfolio_commentaries('page')
    registry = json.loads((ROOT / '_data' / 'eve_knowledge_versions.json').read_text(encoding='utf-8'))
    knowledge_versions = {'components': {key: entries[-1:] for key, entries in registry['components'].items()}}
    for voice, entries in catalogue.items():
        seen = set()
        for entry in entries:
            path = entry["url"]
            if path not in sitemap_paths or path in seen or path.startswith("/artur/") != (voice == "personal"):
                raise ValueError(f"invalid {voice} commentary search result: {path!r}")
            if not entry["title"] or not entry["context"].get("note"):
                raise ValueError(f"commentary search result is missing its title or note: {path!r}")
            if not entry.get('manifest'):
                authored = pages[voice].get(entry.get('key'))
                if authored is None or entry['context'] != authored or entry['title'] != authored['label']:
                    raise ValueError(f'{path}: search context differs from {voice} page commentary')
            else:
                slug, manifest = gallery_profiles[path]
                if entry['key'] != slug or urlsplit(entry['manifest']).path != manifest:
                    raise ValueError(f'{path}: search must use the effective {voice} gallery manifest')
                authored = gallery_commentary[voice].get(slug, {})
                context = authored.get('context', {'note': entry['description'] or entry['title']})
                artworks = [
                    {'reference': artwork.get('artworkId', artwork.get('image')), 'title': artwork['label'],
                     'context': artwork['context']}
                    for artwork in authored.get('artworks', [])
                ]
                if (entry['context'] != context or entry['authoredCommentary'] != bool(authored)
                        or entry['aliases'] != authored.get('aliases', []) or entry.get('artworks', []) != artworks):
                    raise ValueError(f'{path}: search context differs from {voice} gallery commentary')
            if path in gallery_descriptions:
                description = DESCRIPTION_WHITESPACE.sub(" ", entry["description"]).strip(" ")
                if description != gallery_descriptions[path]:
                    raise ValueError(f"commentary search description differs from the gallery at {path!r}")
            seen.add(path)
        home, resume = ("/artur/", "/artur/resume/") if voice == "personal" else ("/", "/resume/")
        if not {home, resume}.issubset(seen) or not seen.intersection(gallery_descriptions):
            raise ValueError(f"commentary search is missing public pages for the {voice} portfolio")
        expected = {home: 'home', resume: 'resume' if voice == 'personal' else 'about'}
        by_url = {entry['url']: entry for entry in entries}
        for path, key in expected.items():
            if by_url[path]['key'] != key:
                raise ValueError(f'{path}: incorrect EVE search page key')
            validate_page_commentary(site, path.lstrip('/') + 'index.html', voice, key, pages, knowledge_versions)


def main(site):
    sitemap = ElementTree.parse(site / "sitemap.xml")
    sitemap_urls = {
        element.text.strip() for element in sitemap.findall(".//sitemap:loc", SITEMAP_NAMESPACE) if element.text
    }
    sitemap_paths = {urlsplit(url).path for url in sitemap_urls}
    checked = failures = 0
    gallery_descriptions = {}
    gallery_profiles = {}
    gallery_commentary = portfolio_commentaries('gallery')
    for folder in (ROOT / "galleries", ROOT / "artur" / "galleries"):
        for source in sorted(folder.glob("*/index.html")):
            path = source.relative_to(ROOT)
            opening, _, remainder = source.read_text(encoding="utf-8-sig").partition("\n")
            front_matter, closing, _ = remainder.partition("\n---")
            if opening != "---" or not closing or not any(
                GALLERY_LAYOUT.fullmatch(line) for line in front_matter.splitlines()
            ):
                continue

            checked += 1
            try:
                if OLD_DESCRIPTIONS.search(front_matter):
                    raise ValueError("use only gallery_description for gallery text")
                page = GalleryPage((site / path).read_text(encoding="utf-8"))
                titles = [value.strip() for value in page.values["title"]]
                headings = [value.strip() for value in page.values["h1"]]
                if len(titles) != 1 or not titles[0] or titles != headings:
                    raise ValueError(f"browser title {titles!r} must match visible heading {headings!r}")
                if page.gallery_labels != headings:
                    raise ValueError(f"gallery accessible name {page.gallery_labels!r} must match heading {headings!r}")
                if not page.has_matching_home_link:
                    raise ValueError("gallery home shortcut must link to the same homepage as the logo")
                if page.noindex:
                    raise ValueError(f"public gallery has a noindex directive for {', '.join(sorted(page.noindex))}")
                if page.has_password_gate:
                    raise ValueError("public gallery has a password gate")
                if len(page.canonical_urls) != 1:
                    raise ValueError("public gallery must have one canonical URL")
                canonical = page.canonical_urls[0]
                url = urlsplit(canonical)
                if (url.scheme != "https" or not url.netloc or url.path != f"/{path.parent.as_posix()}/"
                        or canonical not in sitemap_urls):
                    raise ValueError(f"canonical URL {canonical!r} must identify this gallery in the sitemap")
                intro = page.values["description"]
                if len(intro) != 1:
                    raise ValueError("expected one visible gallery description")
                description = DESCRIPTION_WHITESPACE.sub(" ", intro[0]).strip(" ")
                if page.descriptions != {name: [description] for name in DESCRIPTION_META_TAGS}:
                    raise ValueError("visible, SEO and link preview descriptions differ")
                voice = "personal" if folder.parent.name == "artur" else "studio"
                gallery_slug = path.parent.name
                if voice == "personal":
                    target = PERSONAL_GALLERY.search(front_matter)
                    if not target:
                        raise ValueError("personal gallery is missing its shared gallery reference")
                    gallery_slug = target[1]
                manifest = site / "galleries" / gallery_slug / "gallery.json"
                manifest_name = 'gallery.json'
                if manifest.is_file():
                    shared = json.loads(manifest.read_text(encoding="utf-8-sig"))
                    if isinstance(shared, dict):
                        overrides = shared.get("portfolioOverrides", {}).get(voice, {})
                        if overrides or (voice == 'personal' and gallery_slug == 'vegetation'):
                            manifest_name = f'gallery-{voice}.json'
                        expected_title = overrides.get("title", shared["title"])
                        expected_description = overrides.get("description", shared.get("description")) or ""
                        expected_description = DESCRIPTION_WHITESPACE.sub(" ", expected_description).strip(" ")
                        if titles != [expected_title.strip()] or description != expected_description:
                            raise ValueError(f"{voice} gallery metadata differs from its effective saved values")
                    elif voice == "personal" and gallery_descriptions.get(f"/galleries/{gallery_slug}/") != description:
                        raise ValueError("legacy personal gallery description differs from its company source")
                if page.gallery_manifests != [(voice, manifest_name)]:
                    raise ValueError(f'gallery viewer must use {manifest_name} for the {voice} profile')
                if not manifest.with_name(manifest_name).is_file():
                    raise ValueError(f'missing gallery manifest {manifest_name}')
                validate_gallery_commentary(page, voice, gallery_commentary[voice].get(gallery_slug))
                gallery_descriptions[url.path] = description
                gallery_profiles[url.path] = (gallery_slug, f'/galleries/{gallery_slug}/{manifest_name}')
            except (OSError, ValueError) as error:
                print(f"{path}: {error}", file=sys.stderr)
                failures += 1

    cards = 0
    for homepage in ("index.html", "artur/index.html"):
        try:
            page = GalleryPage((site / homepage).read_text(encoding="utf-8"))
            card_types = set()
            for href, classes, has_tooltip in page.homepage_cards:
                cards += 1
                card_types.update({"portfolio-card", "recent-gallery"}.intersection(classes))
                if has_tooltip:
                    raise ValueError(f"homepage gallery banner or tile must not have a tooltip at {href!r}")
            if card_types != {"portfolio-card", "recent-gallery"}:
                raise ValueError("expected both gallery banners and portfolio tiles")
        except (OSError, ValueError) as error:
            print(f"{homepage}: {error}", file=sys.stderr)
            failures += 1

    for folder in PROTECTED_GALLERIES:
        try:
            page = GalleryPage((site / folder / "index.html").read_text(encoding="utf-8"))
            if not page.has_matching_home_link:
                raise ValueError("gallery home shortcut must link to the same homepage as the logo")
            if "robots" not in page.noindex or f"/{folder}/" in sitemap_paths or not page.has_password_gate:
                raise ValueError("protected gallery must use a password gate and noindex and stay out of the sitemap")
            voice = 'personal' if folder.startswith('artur/') else 'studio'
            validate_gallery_commentary(page, voice, gallery_commentary[voice]['hb-rzstart'])
        except (OSError, ValueError) as error:
            print(f"{folder}: {error}", file=sys.stderr)
            failures += 1

    try:
        validate_commentary_topics(site, sitemap_paths, gallery_descriptions, gallery_profiles, gallery_commentary)
    except (OSError, KeyError, ValueError) as error:
        print(f"Commentary search catalogue: {error}", file=sys.stderr)
        failures += 1

    if not checked:
        print("No regular gallery pages found to validate.", file=sys.stderr)
    if not cards:
        print("No homepage gallery banners or tiles found to validate.", file=sys.stderr)
    if not checked or not cards or failures:
        return 1
    print(f"Validated gallery metadata for {checked} public pages and {cards} tooltip-free homepage banners and tiles across both portfolios.")
    print(f"Validated password gates and search exclusions for {len(PROTECTED_GALLERIES)} protected gallery pages.")
    return 0


if __name__ == "__main__":
    sys.exit(main(Path(sys.argv[1])))
