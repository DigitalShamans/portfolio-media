"""Check metadata and search indexing for built public and password-protected galleries."""

from html.parser import HTMLParser
from pathlib import Path
import re
import sys
from urllib.parse import urlsplit
from xml.etree import ElementTree


ROOT = Path(__file__).resolve().parents[2]
GALLERY_LAYOUT = re.compile(r"""layout:\s+(?:"gallery"|'gallery'|gallery)\s*""")
PROTECTED_GALLERIES = ("galleries/hb-rzstart", "artur/galleries/hb-rzstart")
SITEMAP_NAMESPACE = {"sitemap": "http://www.sitemaps.org/schemas/sitemap/0.9"}


class GalleryPage(HTMLParser):
    def __init__(self, html):
        super().__init__()
        self.values = {"title": [], "h1": []}
        self.active = None
        self.gallery_labels = []
        self.noindex = set()
        self.canonical_urls = []
        self.has_password_gate = False
        self.feed(html)
        self.close()

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag in self.values:
            self.active = tag
            self.values[tag].append("")
        elif tag == "section" and "data-grouped-image-scroll" in attrs:
            self.gallery_labels.append(attrs.get("aria-label"))
        elif tag == "meta":
            name = (attrs.get("name") or "").lower()
            directives = re.split(r"[,\s]+", (attrs.get("content") or "").lower())
            if name in {"robots", "googlebot", "bingbot"} and {"noindex", "none"}.intersection(directives):
                self.noindex.add(name)
        elif tag == "link" and "canonical" in (attrs.get("rel") or "").lower().split():
            self.canonical_urls.append(attrs.get("href") or "")
        elif tag == "input" and attrs.get("id") == "gallery-password":
            self.has_password_gate = True

    def handle_endtag(self, tag):
        if tag == self.active:
            self.active = None

    def handle_data(self, data):
        if self.active:
            self.values[self.active][-1] += data


def main(site):
    sitemap = ElementTree.parse(site / "sitemap.xml")
    sitemap_urls = {
        element.text.strip() for element in sitemap.findall(".//sitemap:loc", SITEMAP_NAMESPACE) if element.text
    }
    sitemap_paths = {urlsplit(url).path for url in sitemap_urls}
    checked = failures = 0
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
                page = GalleryPage((site / path).read_text(encoding="utf-8"))
                titles = [value.strip() for value in page.values["title"]]
                headings = [value.strip() for value in page.values["h1"]]
                if len(titles) != 1 or not titles[0] or titles != headings:
                    raise ValueError(f"browser title {titles!r} must match visible heading {headings!r}")
                if page.gallery_labels != headings:
                    raise ValueError(f"gallery accessible name {page.gallery_labels!r} must match heading {headings!r}")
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
            except (OSError, ValueError) as error:
                print(f"{path}: {error}", file=sys.stderr)
                failures += 1

    for folder in PROTECTED_GALLERIES:
        try:
            page = GalleryPage((site / folder / "index.html").read_text(encoding="utf-8"))
            if "robots" not in page.noindex or f"/{folder}/" in sitemap_paths or not page.has_password_gate:
                raise ValueError("protected gallery must use a password gate and noindex and stay out of the sitemap")
        except (OSError, ValueError) as error:
            print(f"{folder}: {error}", file=sys.stderr)
            failures += 1

    if not checked:
        print("No regular gallery pages found to validate.", file=sys.stderr)
    if not checked or failures:
        return 1
    print(f"Validated titles, accessible names and indexing for {checked} public gallery pages across both portfolios.")
    print(f"Validated password gates and search exclusions for {len(PROTECTED_GALLERIES)} protected gallery pages.")
    return 0


if __name__ == "__main__":
    sys.exit(main(Path(sys.argv[1])))
