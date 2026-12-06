"""Record and validate independent revisions of EVE's authored content."""
import argparse
from datetime import date, datetime, timezone
import json
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]
REGISTRY = "_data/eve_knowledge_versions.json"
CHANGELOG = "EVE_CHANGELOG.md"
COMPONENTS = {
    "galleryCommentary": ("Gallery Commentary", "_data/gallery_commentary.json"),
    "pageCommentaryStudio": ("Studio Page Commentary", "_data/page_commentary_studio.json"),
    "pageCommentaryPersonal": ("Personal Page Commentary", "_data/page_commentary_personal.json"),
    "personality": ("Personality & Tooltips", "_data/eve_personality.json"),
}


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def blob(root, path):
    return subprocess.check_output(
        ["git", "hash-object", "--path=" + path, path], cwd=root, text=True
    ).strip()


def version_at(number):
    return f"{number // 100}.{number % 100:02d}"


def validate_history(registry):
    if (not isinstance(registry, dict) or set(registry) != {"schemaVersion", "components"}
            or registry["schemaVersion"] != 1
            or not isinstance(registry["components"], dict)
            or set(registry["components"]) != set(COMPONENTS)):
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


def validate_personality(data):
    def phrase(value):
        return isinstance(value, str) and bool(value.strip())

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
    if not set(replies).issubset({line for pool in sets for line in pool}):
        raise ValueError("Every follow-up must have a trigger in a rotation set.")
    if set(replies).intersection(replies.values()) or set(replies).intersection(data["openingLines"]):
        raise ValueError("Follow-ups must not form chains or start during the introduction.")
    if any(len([line for line in pool if line not in replies]) < 2 for pool in sets):
        raise ValueError("Each rotation set needs at least two ordinary lines for safe transitions.")


def render_changelog(registry):
    lines = ["# EVE knowledge changelog", "",
             "Generated from \x60_data/eve_knowledge_versions.json\x60. Do not edit directly.", ""]
    for key, (label, _) in COMPONENTS.items():
        lines.extend([f"## {label}", ""])
        for entry in reversed(registry["components"][key]):
            lines.append(f"- **v{entry['version']} — {entry['date']}:** {entry['summary']}")
        lines.append("")
    return "\n".join(lines).rstrip() + "\n"


def validate(root, base=None):
    registry = read_json(root / REGISTRY)
    validate_history(registry)
    validate_personality(read_json(root / COMPONENTS["personality"][1]))
    for key, (_, path) in COMPONENTS.items():
        if registry["components"][key][-1]["blob"] != blob(root, path):
            raise ValueError(f"{key}: content changed; run eve-knowledge-versions.py record {key} --summary 'Describe the change'.")
    if (root / CHANGELOG).read_text(encoding="utf-8") != render_changelog(registry):
        raise ValueError("EVE_CHANGELOG.md is not synchronized with the registry.")
    if base:
        subprocess.run(["git", "rev-parse", "--verify", base + "^{commit}"],
                       cwd=root, check=True, stdout=subprocess.DEVNULL)
        previous = subprocess.run(["git", "show", f"{base}:{REGISTRY}"],
                                  cwd=root, text=True, capture_output=True)
        if previous.returncode == 0:
            old = json.loads(previous.stdout)
            validate_history(old)
            for key, entries in old["components"].items():
                if registry["components"][key][:len(entries)] != entries:
                    raise ValueError(f"{key}: published history is append-only.")
        elif any(len(entries) != 1 for entries in registry["components"].values()):
            raise ValueError("The initial registry must begin at version 0.01 for each component.")
    return registry


def record(root, key, summary):
    registry = read_json(root / REGISTRY)
    validate_history(registry)
    validate_personality(read_json(root / COMPONENTS["personality"][1]))
    entries = registry["components"][key]
    fingerprint = blob(root, COMPONENTS[key][1])
    if fingerprint == entries[-1]["blob"]:
        raise ValueError(f"{key}: content has not changed; no revision needed.")
    entries.append({"version": version_at(len(entries) + 1),
                    "date": datetime.now(timezone.utc).date().isoformat(),
                    "blob": fingerprint, "summary": summary.strip()})
    validate_history(registry)
    (root / REGISTRY).write_text(json.dumps(registry, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    (root / CHANGELOG).write_text(render_changelog(registry), encoding="utf-8")
    return entries[-1]["version"]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", help="Compare history with a base Git commit.")
    commands = parser.add_subparsers(dest="command")
    bump = commands.add_parser("record")
    bump.add_argument("component", choices=COMPONENTS)
    bump.add_argument("--summary", required=True)
    args = parser.parse_args()
    try:
        if args.command == "record":
            print(f"{args.component}: recorded v{record(ROOT, args.component, args.summary)}")
        else:
            validate(ROOT, args.base)
            print("EVE knowledge versions: valid.")
    except (ValueError, OSError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"EVE knowledge versions: {error}\n")


if __name__ == "__main__":
    main()
