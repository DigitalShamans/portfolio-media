"""Record and validate independent revisions of EVE's authored content."""
import argparse
from datetime import date, datetime, timezone
import json
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[2]
REGISTRY = "_data/eve_knowledge_versions.json"
CHANGELOG = "EVE_CHANGELOG.md"
COMPONENTS = {
    "galleryCommentaryStudio": ("Studio Gallery Commentary", "_data/gallery_commentary_studio.json"),
    "galleryCommentaryPersonal": ("Personal Gallery Commentary", "_data/gallery_commentary_personal.json"),
    "pageCommentaryStudio": ("Studio Page Commentary", "_data/page_commentary_studio.json"),
    "pageCommentaryPersonal": ("Personal Page Commentary", "_data/page_commentary_personal.json"),
    "personality": ("Personality & Tooltips", "_data/eve_personality.json"),
}
ARCHIVED_GALLERY = "galleryCommentary"
GALLERY_COMMENTARY = {"galleryCommentaryStudio", "galleryCommentaryPersonal"}
PAGE_COMMENTARY = {"pageCommentaryStudio", "pageCommentaryPersonal"}


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def blob(root, path):
    return subprocess.check_output(
        ["git", "hash-object", "--path=" + path, path], cwd=root, text=True
    ).strip()


def version_at(number):
    return f"{number // 100}.{number % 100:02d}"


def validate_history(registry, *, allow_pre_split=False):
    if (not isinstance(registry, dict) or set(registry) != {"schemaVersion", "components"}
            or registry["schemaVersion"] != 1
            or not isinstance(registry["components"], dict)):
        raise ValueError("Invalid EVE knowledge registry.")
    keys = set(registry["components"])
    expected = {*COMPONENTS, ARCHIVED_GALLERY}
    if keys != expected and not (allow_pre_split and keys == expected - GALLERY_COMMENTARY):
        raise ValueError("Invalid EVE knowledge registry.")
    for key, entries in registry["components"].items():
        if not isinstance(entries, list) or not entries:
            raise ValueError(f"{key}: missing revision history.")
        previous = None
        for index, entry in enumerate(entries, 1):
            if (not isinstance(entry, dict) or set(entry) != {"version", "date", "blob", "summary"}
                    or not all(isinstance(value, str) for value in entry.values())):
                raise ValueError(f"{key}: invalid revision entry.")
            if entry["version"] != version_at(index):
                raise ValueError(f"{key}: expected version {version_at(index)}.")
            if date.fromisoformat(entry["date"]).isoformat() != entry["date"]:
                raise ValueError(f"{key}: expected an ISO calendar date.")
            if not re.fullmatch(r"[a-f0-9]{40}", entry["blob"]):
                raise ValueError(f"{key}: invalid content fingerprint.")
            if not entry["summary"].strip() or len(entry["summary"].splitlines()) != 1:
                raise ValueError(f"{key}: supply a single-line changelog summary.")
            if previous and (entry["blob"] == previous["blob"] or entry["date"] < previous["date"]):
                raise ValueError(f"{key}: unchanged content or out-of-order date.")
            previous = entry


def phrase(value):
    return isinstance(value, str) and bool(value.strip())


def validate_dialogue(turns, location, inherited=()):
    if not isinstance(turns, dict) or "start" not in turns:
        raise ValueError(f"{location}: dialogue needs a start turn.")
    for turn_id, turn in turns.items():
        turn_location = f"{location} / {turn_id}"
        if not phrase(turn_id) or not isinstance(turn, dict):
            raise ValueError(f"{turn_location}: expected a named dialogue turn.")
        if "reply" in turn and not phrase(turn["reply"]):
            raise ValueError(f"{turn_location}: the reply must be nonempty text.")
        choices = turn.get("choices", [])
        if not isinstance(choices, list):
            raise ValueError(f"{turn_location}: choices must be a list.")
        for choice in choices:
            if not isinstance(choice, dict) or not phrase(choice.get("label")):
                raise ValueError(f"{turn_location}: every choice needs a label.")
            target = choice.get("to")
            if not phrase(target) or (target not in turns and target not in inherited):
                raise ValueError(f"{turn_location}: choice {choice['label']!r} targets missing turn {target!r}.")


def validate_page_commentary(data, path):
    if not isinstance(data, dict):
        raise ValueError(f"{path}: expected page commentary keyed by page.")
    for page, context in data.items():
        location = f"{path} / {page}"
        if not isinstance(context, dict) or not all(phrase(context.get(field)) for field in ("label", "note")):
            raise ValueError(f"{location}: supply a page label and note.")
        if "opening" in context:
            opening = context["opening"]
            if (not isinstance(opening, dict) or not phrase(opening.get("prompt"))
                    or ("title" in opening and not phrase(opening["title"]))):
                raise ValueError(f"{location}: supply an opening prompt and nonempty text for any opening title.")
        validate_dialogue(context.get("dialogue"), location)


def validate_gallery_context(context, location, inherited=()):
    if not isinstance(context, dict) or not phrase(context.get("note")):
        raise ValueError(f"{location}: supply a commentary note.")
    questions = context.get("questions", [])
    if not isinstance(questions, list) or not all(isinstance(item, dict) and phrase(item.get("question"))
                                                  and phrase(item.get("answer")) for item in questions):
        raise ValueError(f"{location}: every question needs text and an answer.")
    if "dialogue" in context:
        validate_dialogue(context["dialogue"], location, inherited)


def validate_gallery_commentary(data, path):
    if not isinstance(data, dict):
        raise ValueError(f"{path}: expected gallery commentary keyed by gallery slug.")
    for slug, gallery in data.items():
        location = f"{path} / {slug}"
        if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", slug) or not isinstance(gallery, dict):
            raise ValueError(f"{location}: expected gallery commentary keyed by gallery slug.")
        context = gallery.get("context")
        validate_gallery_context(context, location)
        aliases = gallery.get("aliases", [])
        if not isinstance(aliases, list) or not all(phrase(alias) for alias in aliases):
            raise ValueError(f"{location}: aliases must be a list of nonempty text values.")
        artworks = gallery.get("artworks", [])
        if not isinstance(artworks, list):
            raise ValueError(f"{location}: artworks must be a list.")
        references = set()
        for artwork in artworks:
            if not isinstance(artwork, dict) or not phrase(artwork.get("label")):
                raise ValueError(f"{location}: each artwork needs a label.")
            reference = artwork.get("artworkId", artwork.get("image"))
            if not phrase(reference) or reference in references:
                raise ValueError(f"{location}: each artwork needs a unique UUID or filename reference.")
            references.add(reference)
            validate_gallery_context(artwork.get("context"), f"{location} / {reference}", context.get("dialogue", ()))


def validate_personality(data):
    def phrases(value, minimum):
        return (isinstance(value, list) and len(value) >= minimum
                and all(phrase(item) for item in value) and len(set(value)) == len(value))

    if not isinstance(data, dict) or set(data) != {
        "openingPrefix", "collapsedText", "openingLines", "repeatSets", "followUps"
    }:
        raise ValueError("Invalid EVE personality fields.")
    if not phrase(data["openingPrefix"]) or not phrase(data["collapsedText"]):
        raise ValueError("Personality must supply its opening prefix and collapsed invitation.")
    if not phrases(data["openingLines"], 2):
        raise ValueError("Personality needs at least two distinct opening lines.")
    sets, replies = data["repeatSets"], data["followUps"]
    if not isinstance(sets, list) or not sets or not all(phrases(pool, 2) for pool in sets):
        raise ValueError("Personality needs nonempty rotation sets with distinct lines.")
    if not isinstance(replies, dict) or not all(
        phrase(key) and phrase(value) for key, value in replies.items()
    ):
        raise ValueError("Invalid personality follow-ups.")
    rotation_lines = {line for pool in sets for line in pool}
    if not replies.keys() <= rotation_lines:
        raise ValueError("Every follow-up must have a trigger in a rotation set.")
    if replies.keys() & set(data["openingLines"]):
        raise ValueError("Follow-ups must start in the rotation sets.")
    if set(replies.values()) & (rotation_lines | set(data["openingLines"])):
        raise ValueError("Follow-up replies must be reserved for their triggers.")
    if any(len([line for line in pool if line not in replies]) < 2 for pool in sets):
        raise ValueError("Each rotation set needs at least two ordinary lines for safe transitions.")


def validate_content(root, key, path):
    if key in PAGE_COMMENTARY:
        validate_page_commentary(read_json(root / path), path)
    elif key in GALLERY_COMMENTARY:
        validate_gallery_commentary(read_json(root / path), path)
    elif key == "personality":
        validate_personality(read_json(root / path))


def committed_components(root, ref):
    data = subprocess.run(["git", "show", f"{ref}^{{commit}}:{REGISTRY}"], cwd=root, text=True, encoding="utf-8",
                          capture_output=True)
    if data.returncode:
        raise ValueError(f"Cannot read the EVE knowledge registry at {ref}: {data.stderr.strip()}")
    registry = json.loads(data.stdout)
    validate_history(registry, allow_pre_split=True)
    return registry["components"]


def pending_revisions(key, entries, published):
    if entries[:len(published)] != published:
        raise ValueError(f"{key}: published history is append-only.")
    return entries[len(published):]


def validate_intermediate_revisions(root, base, key, path, pending):
    # The final entry is checked against the candidate source. Earlier entries
    # must survive a squash merge, so check the first-parent branch history.
    if len(pending) < 2:
        return
    commits = subprocess.check_output(
        ["git", "rev-list", "--first-parent", "--reverse", f"{base}..HEAD", "--", path], cwd=root, text=True
    )
    snapshots = (
        subprocess.check_output(["git", "rev-parse", f"{commit}:{path}"], cwd=root, text=True).strip()
        for commit in commits.splitlines()
    )
    for revision in pending[:-1]:
        if revision["blob"] not in snapshots:
            raise ValueError(f"{key}: v{revision['version']} has no committed source snapshot on this branch. "
                             "Record the final edit against the published base.")


def render_changelog(registry):
    lines = ["# EVE knowledge changelog", "",
             "Generated from \x60_data/eve_knowledge_versions.json\x60. Do not edit directly.", ""]
    labels = {key: label for key, (label, _) in COMPONENTS.items()}
    labels[ARCHIVED_GALLERY] = "Shared Gallery Commentary (historical)"
    for key, label in labels.items():
        lines.extend([f"## {label}", ""])
        for entry in reversed(registry["components"][key]):
            lines.append(f"- **v{entry['version']} — {entry['date']}:** {entry['summary']}")
        lines.append("")
    return "\n".join(lines).rstrip() + "\n"


def validate(root, base=None):
    registry = read_json(root / REGISTRY)
    validate_history(registry)
    for key, (_, path) in COMPONENTS.items():
        validate_content(root, key, path)
        if registry["components"][key][-1]["blob"] != blob(root, path):
            raise ValueError(f"{key}: content changed; run eve-knowledge-versions.py record {key} --summary 'Describe the change'.")
    if (root / CHANGELOG).read_text(encoding="utf-8") != render_changelog(registry):
        raise ValueError("EVE_CHANGELOG.md is not synchronized with the registry.")
    if base is not None:
        published = committed_components(root, base)
        if registry["components"][ARCHIVED_GALLERY] != published[ARCHIVED_GALLERY]:
            raise ValueError(f"{ARCHIVED_GALLERY}: published history is archived and cannot be changed.")
        for key, (_, path) in COMPONENTS.items():
            pending = pending_revisions(key, registry["components"][key], published.get(key, []))
            validate_intermediate_revisions(root, base, key, path, pending)
    return registry


def record(root, key, summary, base=None):
    registry = read_json(root / REGISTRY)
    validate_history(registry)
    _, path = COMPONENTS[key]
    validate_content(root, key, path)
    if base is None:
        remote = subprocess.run(["git", "rev-parse", "--verify", "-q", "refs/remotes/origin/main"],
                                cwd=root, text=True, capture_output=True)
        base = remote.stdout.strip() or "HEAD"
    published = committed_components(root, base).get(key, [])
    entries = registry["components"][key]
    pending = pending_revisions(key, entries, published)
    changelog_path = root / CHANGELOG
    fingerprint = blob(root, path)
    if fingerprint == entries[-1]["blob"]:
        changelog = render_changelog(registry)
        if pending and (not changelog_path.is_file() or changelog_path.read_text(encoding="utf-8") != changelog):
            changelog_path.write_text(changelog, encoding="utf-8")
            return entries[-1]["version"]
        raise ValueError(f"{key}: content has not changed; no revision needed.")
    entries = published.copy()
    if not published or fingerprint != published[-1]["blob"]:
        entries.append({"version": version_at(len(entries) + 1),
                        "date": datetime.now(timezone.utc).date().isoformat(),
                        "blob": fingerprint, "summary": summary.strip()})
    registry["components"][key] = entries
    validate_history(registry)
    (root / REGISTRY).write_text(json.dumps(registry, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    changelog_path.write_text(render_changelog(registry), encoding="utf-8")
    return entries[-1]["version"]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", help="Published Git revision to compare against.")
    commands = parser.add_subparsers(dest="command")
    bump = commands.add_parser("record")
    bump.add_argument("component", choices=COMPONENTS)
    bump.add_argument("--summary", required=True)
    args = parser.parse_args()
    try:
        if args.command == "record":
            print(f"{args.component}: v{record(ROOT, args.component, args.summary, args.base)}")
        else:
            validate(ROOT, args.base)
            print("EVE knowledge versions: valid.")
    except (ValueError, OSError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"EVE knowledge versions: {error}\n")


if __name__ == "__main__":
    main()
