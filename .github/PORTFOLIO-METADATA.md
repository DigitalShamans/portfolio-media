# Portfolio metadata

`artworks.json` at the root of `DigitalShamans/portfolio-media` is the authoritative public artwork catalogue. The existing `galleries/<slug>/gallery.json` describes the gallery and determines which artworks it displays, in what order. Protected metadata continues to use the protected gallery's existing delivery and access controls.

## Gallery manifest version 1

The document is a JSON object with `schemaVersion` (integer `1`), `galleryId` (a permanent UUID), `slug` (the current route identifier), `title` (display name) and `items` (the existing ordered list of artwork rows). The rows keep their existing `image`, `compare`, `additionalImages`, `artworkIds` and extension properties. Comparison artwork IDs follow member order. Move or rename a gallery by updating its slug while retaining its `galleryId`. Readers also accept the previous top-level array during the transition.

| Field | Type and meaning |
| --- | --- |
| `title` | Required display name. |
| `description` | Shared descriptive text used for gallery descriptions, introductions and search. Deliberate page-level overrides retain precedence in the places they control. |
| `tags` | Specific and relevant subjects, objects or visual details. |
| `developer`, `client` | Text. The studio that developed the project and the organisation that commissioned the work, respectively. |
| `productionPeriod` | A date or range of dates for the work, expressed at the precision the evidence supports. A year is enough when finer detail is unknown. |
| `responsibilities`, `services` | Human-readable term lists. Responsibilities hold deliberately entered individual contributions. Services describe the type of work shown when supported by records. |
| `contributors` | List of objects with `name` and an optional `role`. Use verified credits. |
| `themes` | Broad subject or setting terms. |
| `artStyle` | Human-readable style, such as realistic or stylised. |
| `platforms` | One list of documented platforms associated with the work shown or the project's release. |
| `engine` | Human-readable engine names. Include the version when verified. |
| `genre` | Human-readable project genre terms. |
| `externalLinks` | List of objects with a `label` and an HTTP(S) `url`. |

Gallery readers combine older `platforms` and `workPlatforms` values. Gallery Editor saves the combined list under `platforms`. Technical `platformEvidence` preserves documented release and work roles and their source records for specific Assistant queries. Older `software` values continue to provide tool information for search.

Cover selections, maps and personal presentation overrides use their existing settings. Gallery membership is resolved from the ordered rows, including additional artwork within comparison groups.

Videos and viewers are configured in `galleries/<slug>/gallery-embeds.json`. Use `afterArtworkId` or `beforeArtworkId` to place an embed relative to an artwork in the gallery. The renderer also accepts filename anchors in older manifests.

## Artwork catalogue version 1

The catalogue is `{ "schemaVersion": 1, "artworks": { "<uuid>": { ... } } }`. The UUID map key is the permanent identity. A gallery row may reference this identity from several galleries. A replacement image, alternate size or renamed file can keep the same UUID. File hashes identify concrete bytes for delivery and validation.

Artwork facts follow the UUID across galleries. Artwork Manager shows the artwork ID, filename, format, resolution, size and gallery membership above the artwork fields.

| Artwork Manager field | Catalogue key | Use |
| --- | --- | --- |
| Project | `project` | Name of the project the artwork was made for. |
| Title | `title` | Short name used in portfolio commentary and EVE results. |
| Captions | `caption` | Short text displayed beneath the visible artwork. An intentional blank overrides any older caption authored in the gallery. |
| Description | `description` | Context about what the artwork shows, how it was made or why it matters. |
| Tags | `tags` | Specific subjects or visual details, such as Snow or Conifer Trees. |
| Themes | `themes` | Broad settings, subjects or atmospheres. |
| Art Style | `artStyle` | Visual treatment, such as Realistic or Stylised. |
| Platforms | `platforms` | List of documented platforms associated with the work. |
| Engine | `engine` | Engine name and verified version. |
| Genre | `genre` | Optional list of documented genres for the artwork's project or experience. Enter one per line in Artwork Manager. |
| Responsibilities | `responsibilities` | Authored list of work carried out, such as Environment Art, Lighting or Set Dressing. |
| Contributions | `contributors` | People or studios credited, with optional roles. |
| External Links | `externalLinks` | Labelled project references with clickable HTTP(S) links in the artwork inspector and EVE. |

The full eye marks Title and Captions as website presentation fields. The half eye marks published metadata available in the artwork inspector with Ctrl+Shift and hover. EVE can use those fields to answer visitors' prompts. The crossed eye marks values kept in the Artwork Manager workspace. Hover over a field in Artwork Manager for its purpose and visibility.

Metadata Sources, Publication History and Online Change History follow the artwork fields. Local Change History, Publication Permission, Notes, Spaces, Sets and Relationships, and Files and URLs are workspace details. The workstation catalogue also stores editable values for artwork indexed outside the portfolio repositories. Genre is editable on a linked public artwork and follows that artwork across galleries.

`width` and `height` hold image dimensions. `media` holds `{ "role": "original" | "preview", "url": "…" }` references to approved public image versions. Technical `platformEvidence` retains documented release and work roles for specific EVE queries. Readers also accept older artwork `workPlatforms`.

Archive paths and protected-only identities belong behind their existing access controls. Existing artwork-specific text for a particular portfolio voice can remain in its authored commentary. A gallery has separate metadata and context that can support a gallery search result.

## Portfolio tiles and gallery headers

Each tile in `_data/portfolio.json` or `_data/personal_portfolio.json` has its own permanent `tileId`. Its `coverArtworkId` references the UUID of its cover image in `artworks.json`. Use the same cover UUID wherever the same image is used. Each cover has a `preview` URL for the image in `projects/`.

Recent Work banners use `bannerArtworkId` to reference the shared header artwork. The 400px header and any larger crops of the same design share a record, with the displayed preview listed first in `media`. Keep different header designs as distinct artworks.

Portfolio tiles and Recent Work banners resolve their published image URLs through the artwork UUID. When a file moves, update its `media` URL and keep its UUID. The tile's `cover` path and the banner's `folder` and `banner` fields provide image paths for local builds without generated asset data.

## Ownership and editing

Optional `fieldOrigins` maps field names to an object with `source` (`manual`, `record`, `visual` or `derived`), `modifiedAt` (UTC timestamp) and optional `reference` (source URL or public path). An existing value of uncertain origin is protected. A cleared field with manual ownership is an intentional blank. `proposals` may hold a replacement `value` and its `source` and optional `reference` without changing the saved value. Reset to automatic applies an available proposal or returns the field to automatic ownership.

The desktop editors merge unrelated field changes and report competing edits to the same field for review. GitHub commits use the maintainer's existing Git sign-in. Git history records the values from accepted commits.

In **Artwork Manager v0.26 and later**, **Commit portfolio metadata to GitHub automatically** is on by default in **Settings**. A confirmed commit appears in Fork's History after Fetch. If the GitHub save fails, Save can write to the matching repository checkout. Turn the checkbox off to save portfolio edits directly to the checkout. Those edits appear under Changes in Fork until you commit them. The save status reports its destination. Set the checkout paths in Settings if the app cannot detect them.

Portfolio fields for private originals without a public record use `portfolio-media-private/unpublished/artworks.json`. The RZ Start gallery uses its separate `portfolio-media-private/protected/artworks.json` catalogue. The AppData `catalogue.json` keeps the workstation's file index, Notes and other workspace records.

The websites serve the authoritative artwork JSON from their ordinary static deployment. The Assistant loads it in the background, shares pending requests and caches the result for the current page. Browser caches use the metadata revision on subsequent visits. Gallery image selection, navigation and fullscreen viewing use the filenames in `gallery.json`. The artwork IDs in those rows connect the displayed images to their public catalogue metadata.

RZ Start uses the same artwork schema in `protected/artworks.json` in the private media repository. Its private `protected/gallery.json` determines membership and order. The desktop editors use the maintainer's Git sign-in for protected metadata reads and writes. The website requests the catalogue through its authenticated gallery gateway after unlock. The inspector and EVE use the active comparison's artwork UUID. Private records stay in the current unlocked session and are excluded from the public catalogue, site build and public Assistant search.

Assistant search requires the meaningful conditions to be supported by the same artwork or gallery result. Familiar request wording is ignored. If the first search finds no match, the Assistant can retry with limited spelling corrections. The corrected search still has to satisfy the same conditions. A named exclusion such as an engine or theme needs a documented value in the field where that condition is recorded. Queries with ambiguous exclusions stay on the current page and ask for clearer wording.

## Browser preview

On a public gallery, hold **Ctrl + Shift** and hover over an image to preview its public catalogue record. Empty artwork fields show **Not set**. Expand **Image Versions** for artwork URLs and **Technical metadata** for sources and proposed changes. The inspector follows the visible comparison image and works in fullscreen. Choose **Keep open** before releasing the keys to select or copy text. **Close** dismisses the card.

The [public metadata migration command](scripts/metadata/README.md) previews additions and reviewed enrichment before applying them to a checkout.
