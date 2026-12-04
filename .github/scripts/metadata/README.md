# Public metadata migration

Run from the public portfolio checkout with Git and Python 3.10 or later.

```sh
python .github/scripts/metadata/migrate.py
python .github/scripts/metadata/migrate.py --write
python .github/tests/test_metadata_migration.py
```

The default run lists the proposed file changes. Use `--write` after review. Stage new gallery documents and approved previews in Git before migration so the command can verify their paths, including in sparse checkouts. Gallery images must already have permanent artwork IDs. The command keeps each gallery's item order and reuses a single artwork record across its gallery memberships. It uses the repository's media delivery and approval data. It requires no network requests or image processing.

The command refreshes current media URLs for records with derived media provenance. It preserves manual media values and clears, as well as media of unknown origin. An unchanged rendition retains its exact URL and additional metadata. Galleries in `site-previews` mode derive public WebP links from the tracked gallery preview files.

Use `--reviewed path/to/proposals.json` to apply optional, publicly shareable enrichment. The input is transient. The values and their provenance are saved in the gallery documents and `artworks.json`.

```json
{
  "galleries": {
    "example-gallery": {
      "themes": { "value": ["Industrial"], "source": "visual" },
      "developer": {
        "value": "Example Studio",
        "source": "record",
        "reference": "https://example.org/project"
      }
    }
  },
  "artworks": {}
}
```

Review sources are `record`, `visual` and `derived`. Existing values and manual clears take precedence. A differing candidate for a manual value is available under `proposals`. Add responsibilities in the editor when confirmed. A repeat with identical input leaves the files byte-identical.

Use the gallery's `platforms` for documented platforms associated with the project's release or with the work shown. The migration combines legacy lists and records their known roles and sources in `platformEvidence`. The Hard Bullet PC VR and standalone releases are documented on [Steam](https://store.steampowered.com/app/1294760/Hard_Bullet/) and the [Meta Store](https://www.meta.com/experiences/hard-bullet/8116626111777808/).

For artwork enrichment, use the permanent artwork UUID and a source that identifies that artwork. `project`, `engine`, `artStyle`, `description` and `caption` are text. `platforms` is a single term list. The artwork owner can enter contributions in the editors' **Responsibilities** field. The artwork **Notes** field belongs to the local Artwork Manager catalogue.

Run `python .github/scripts/metadata/migrate_artwork_platforms.py artworks.json` to preview consolidation of legacy artwork platform lists. Add `--write` to apply the checked changes. The command keeps platform evidence with the same artwork UUID and leaves gallery files alone.

Review the resulting Git diff and use the repository's portfolio validation and publishing workflow.
