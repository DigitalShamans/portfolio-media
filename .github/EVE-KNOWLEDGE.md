# EVE knowledge versioning

Studio and Personal each have their own page and gallery commentary files and versions.
Both portfolios use the shared personality and tooltip file. Versions are monotonically increasing
two-digit minor revisions (0.01, 0.02, …, 0.99, 1.00). They do not version
JavaScript behavior, flight paths, metadata, or the generated search index.

| Component | Source |
|---|---|
| galleryCommentaryStudio | `_data/gallery_commentary_studio.json` |
| galleryCommentaryPersonal | `_data/gallery_commentary_personal.json` |
| pageCommentaryStudio | `_data/page_commentary_studio.json` |
| pageCommentaryPersonal | `_data/page_commentary_personal.json` |
| personality | `_data/eve_personality.json` |

After changing content, run from the repository root:

```sh
python3 .github/scripts/eve-knowledge-versions.py record pageCommentaryStudio --summary "Describe the actual change"
python3 .github/scripts/eve-knowledge-versions.py
```

Record each changed component independently. The command stores its Git content
fingerprint and UTC date and regenerates `EVE_CHANGELOG.md`. Commit the content,
registry, and changelog together. When you edit a pending revision again,
running the same command updates that revision in place. Reverting the source
to its baseline drops the pending entry. The command uses the local
`origin/main` reference as its baseline, or `HEAD` in a checkout without it.
Fetch `origin` before editing to pick up revisions from other contributors.
Use `--base <commit>` before `record` to select an explicit baseline.

PR checks protect the base branch history. Publication protects the last live
revision on push and dispatch, using the source commit reported by the site.
Each published history entry must have a recoverable source snapshot. Content
checks reject broken dialogue choice destinations. Artwork choices can refer to
their parent gallery's turns. Normal artwork and gallery metadata changes need
no commentary bump. Search cache hashes remain separate.

Studio and Personal Gallery Commentary each began at v0.01. The old shared
`galleryCommentary` revisions remain in the changelog and registry as archived
history. Its final source snapshot is available in Git.

EVE Diagnostics > Knowledge Versions shows the latest revision of each component
in the page build. Its links open the full source histories and changelog.
