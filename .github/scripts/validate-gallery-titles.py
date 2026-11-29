"""Check browser title and visible heading agreement in built gallery pages."""

from html.parser import HTMLParser
from pathlib import Path
import re
import sys


ROOT = Path(__file__).resolve().parents[2]
GALLERY_LAYOUT = re.compile(r"""layout:\s+(?:"gallery"|'gallery'|gallery)\s*""")


class GalleryTitle(HTMLParser):
    def __init__(self, html):
        super().__init__()
        self.values = {"title": [], "h1": []}
        self.active = None
        self.feed(html)
        self.close()

    def handle_starttag(self, tag, attrs):
        if tag in self.values:
            self.active = tag
            self.values[tag].append("")

    def handle_endtag(self, tag):
        if tag == self.active:
            self.active = None

    def handle_data(self, data):
        if self.active:
            self.values[self.active][-1] += data


def main(site):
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
                values = GalleryTitle((site / path).read_text(encoding="utf-8")).values
                titles = [value.strip() for value in values["title"]]
                headings = [value.strip() for value in values["h1"]]
                if len(titles) != 1 or not titles[0] or titles != headings:
                    raise ValueError(f"browser title {titles!r} must match visible heading {headings!r}")
            except (OSError, ValueError) as error:
                print(f"{path}: {error}", file=sys.stderr)
                failures += 1

    if not checked:
        print("No regular gallery pages found to validate.", file=sys.stderr)
    if not checked or failures:
        return 1
    print(f"Validated browser titles for {checked} gallery pages across both portfolios.")
    return 0


if __name__ == "__main__":
    sys.exit(main(Path(sys.argv[1])))
