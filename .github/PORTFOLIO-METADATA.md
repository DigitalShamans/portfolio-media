# Portfolio metadata

`artworks.json` at the root of `DigitalShamans/portfolio-media` is the authoritative public artwork catalogue. The existing `galleries/<slug>/gallery.json` describes the gallery and determines which artworks it displays, in what order. Protected metadata continues to use the protected gallery's existing delivery and access controls.

## Gallery manifest version 1

The document is a JSON object with `schemaVersion` (integer `1`), `galleryId` (a permanent UUID), `slug` (the current route identifier), `title` (display name) and `items` (the existing ordered list of artwork rows). The rows keep their existing `image`, `compare`, `additionalImages`, `artworkIds` and extension properties. Comparison artwork IDs follow member order. Move or rename a gallery by updating its slug while retaining its `galleryId`. Readers also accept the previous top-level array during the transition.

| Optional field | Type and meaning |
| --- | --- |
| `description` | Shared descriptive text used for gallery descriptions, introductions and search. Deliberate page-level overrides retain precedence in the places they control. |
| `developer`, `client` | Text. The studio that developed the project and the organisation that commissioned the work, respectively. |
| `productionPeriod` | A date or range of dates for the work, expressed at the precision the evidence supports. A year is enough when finer detail is unknown. |
| `responsibilities`, `services` | Human-readable term lists. Responsibilities hold deliberately entered individual contributions. Services describe the type of work shown when supported by records. |
| `engine`, `software`, `genre` | Human-readable terms or term lists. Engine and genre can describe the project. Software describes tools actually used for the work. |
| `platforms`, `workPlatforms` | Human-readable terms or term lists. `platforms` lists documented release platforms for the project. `workPlatforms` lists platforms the portfolio work specifically targeted. Record gallery-specific evidence for each work platform. |
| `artStyle` | Human-readable style, such as realistic or stylised. |
| `themes` | Broad subject or setting terms. |
| `tags` | Specific and relevant subjects, objects or visual details. |
| `contributors` | List of objects with `name` and an optional `role`. Use verified credits. |
| `externalLinks` | List of objects with a `label` and an HTTP(S) `url`. |

Cover selections, embeds, maps and personal presentation overrides remain controlled by their existing settings. Gallery membership is resolved from the ordered rows, including additional artwork within comparison groups.

## Artwork catalogue version 1

The catalogue is `{ "schemaVersion": 1, "artworks": { "<uuid>": { ... } } }`. The UUID map key is the permanent identity. A gallery row may reference this identity from several galleries. A replacement image, alternate size or renamed file can keep the same UUID. File hashes identify concrete bytes for delivery and validation.

Artwork records support `title`, `description`, `themes`, `tags`, `artStyle`, `contributors`, `externalLinks`, `width`, `height` and `media`. The latter is a list of `{ "role": "original" | "preview", "url": "…" }` references to already approved public assets. Private archive paths and protected-only identities belong behind their existing access controls. Gallery context is joined by artwork ID during retrieval.

## Portfolio tiles and gallery headers

Each tile in `_data/portfolio.json` or `_data/personal_portfolio.json` has its own permanent `tileId`. Its `coverArtworkId` references the UUID of its cover image in `artworks.json`. Use the same cover UUID wherever the same image is used. Each cover has a `preview` URL for the image in `projects/`.

Recent Work banners use `bannerArtworkId` to reference the shared header artwork. The 400px header and any larger crops of the same design share a record, with the displayed preview listed first in `media`. Keep different header designs as distinct artworks.

Published pages resolve images through the artwork UUID. When a file moves, update its `media` URL and keep its UUID. The tile's `cover` path and the banner's `folder` and `banner` fields provide image paths for local builds without generated asset data.

## Ownership and editing

Optional `fieldOrigins` maps field names to an object with `source` (`manual`, `record`, `visual` or `derived`), `modifiedAt` (UTC timestamp) and optional `reference` (source URL or public path). An existing value of uncertain origin is protected. A cleared field with manual ownership is an intentional blank. `proposals` may hold a replacement `value` and its `source` and optional `reference` without changing the saved value. Reset to automatic applies an available proposal or returns the field to automatic ownership.

The desktop editors operate on the online revision they read, merge unrelated newer field changes and report incompatible edits to the same field. Git commit history records previous values. The editing apps use the maintainer's existing Git sign-in for online saves. A save is confirmed when Git accepts the commit. Protected and unpublished metadata must stay outside the public catalogue.

The websites serve the authoritative artwork JSON from their ordinary static deployment. The Assistant loads it in the background, shares pending requests and caches the result for the current page. Browser caches use the metadata revision on subsequent visits. Image selection, navigation and fullscreen viewing use the gallery manifest and existing media references.

## Browser preview

On a public gallery, hold **Ctrl + Shift** and hover over an image to preview its public catalogue record. The card lists every artwork field, marking empty values **Not set**. The **Image files** row lists the preview and original assets for that artwork when available. **Metadata sources** lists the fields with a recorded source. Expand these entries in the card to read the details. The preview follows the displayed comparison image and also works in fullscreen. Release either key or move away from the image and card to close it.

The [public metadata migration command](scripts/metadata/README.md) previews additions and reviewed enrichment before applying them to a checkout.
