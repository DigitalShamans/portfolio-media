# EVE knowledge versioning

Studio and Personal page commentary have separate authoring files and versions.
Gallery commentary and personality remain shared between both portfolios. Versions are monotonically increasing
two-digit minor revisions (0.01, 0.02, …, 0.99, 1.00). They do not version
JavaScript behavior, flight paths, metadata, or the generated search index.

| Component | Source |
|---|---|
| galleryCommentary | `_data/gallery_commentary.json` |
| pageCommentaryStudio | `_data/page_commentary_studio.json` |
| pageCommentaryPersonal | `_data/page_commentary_personal.json` |
| personality | `_data/eve_personality.json` |

After changing content, run from the repository root:

```sh
python3 .github/scripts/eve-knowledge-versions.py record pageCommentaryStudio --summary "Describe the actual change"
python3 .github/scripts/eve-knowledge-versions.py
```

Record each changed component independently. The command increments only that
component, stores its Git content fingerprint and UTC date, and regenerates
`EVE_CHANGELOG.md`. Commit the content, registry, and changelog together.
A subsequent edit needs another record, not a rewrite of published history.
PR checks compare the registry with the base commit; shared publication checks
reject unrecorded edits and malformed histories. Normal artwork and gallery
metadata changes need no commentary bump. The existing cache hashes remain
separate. No scheduled job, auto-commit, or auto-rewriting of dialogue is added.

EVE Diagnostics > Knowledge Versions shows the versions embedded in that page's
build, with links to the source file histories and changelog. This is not a
claim that every asynchronously loaded search resource is current.
