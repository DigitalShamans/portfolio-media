# Portfolio metadata

`artworks.json` at the root of `DigitalShamans/portfolio-media` is the authoritative public artwork catalogue. The existing `galleries/<slug>/gallery.json` describes the gallery and determines which artworks it displays, in what order. Protected metadata continues to use the protected gallery's existing delivery and access controls.

## Gallery manifest version 1

The document is a JSON object with `schemaVersion` (integer `1`), `galleryId` (a permanent UUID), `slug` (the current route identifier), `title` (display name) and `items` (the existing ordered list of artwork rows). The rows keep their existing `image`, `compare`, `additionalImages`, `artworkIds` and extension properties. Comparison artwork IDs follow member order. Move or rename a gallery by updating its slug while retaining its `galleryId`. Readers also accept the previous top-level array during the transition.

The table follows the display order in **Gallery Metadata** in DS Gallery Editor. JSON object keys can appear in any order.

| Gallery Editor field | Manifest key | Use |
| --- | --- | --- |
| Title | `title` | Required display name. |
| Developer | `developer` | Studio that developed the project. |
| Client | `client` | Organisation that commissioned the work. |
| Description | `description` | Gallery introduction and text used in search and link previews. |
| Tags | `tags` | List of specific subjects, objects or visual details. |
| Themes | `themes` | List of broad subjects or settings. |
| Art Style | `artStyle` | List of visual styles, such as Realistic or Stylised. |
| Platforms | `platforms` | List of documented platforms associated with the work shown or the project's release. |
| Engine | `engine` | List of engine names. Include versions when verified. |
| Genre | `genre` | List of project genres. |
| Production Period | `productionPeriod` | A date or range for the work, expressed at the precision the evidence supports. A year is enough when finer detail is unknown. |
| Responsibilities | `responsibilities` | List of deliberately entered individual contributions. |
| Services | `services` | List of services the work demonstrates. |
| Contributors | `contributors` | List of verified credits with a `name` and optional `role`. |
| External Links | `externalLinks` | List of links with a `label` and an HTTP(S) `url`. |

In **Gallery Metadata**, choose **Shared**, **Personal (AP)** or **Studio (DS)**. Shared values live at the top level of `gallery.json`. A portfolio inherits each shared field unless that field is overridden under `portfolioOverrides.personal` or `portfolioOverrides.studio`. Choose **Use shared value** to remove an override. The site build generates `gallery-personal.json` and `gallery-studio.json` where needed, using each portfolio's effective metadata for its gallery pages and EVE search.

Gallery readers combine older `platforms` and `workPlatforms` values. Gallery Editor saves the combined list under `platforms`. Technical `platformEvidence` preserves documented release and work roles and their source records for specific Assistant queries. Older `software` values continue to provide tool information for search.

Cover selections and maps use their own settings. Gallery membership is resolved from the ordered rows, including additional artwork within comparison groups.

Videos and viewers are configured in `galleries/<slug>/gallery-embeds.json`. Use `afterArtworkId` or `beforeArtworkId` to place an embed relative to an artwork in the gallery. The renderer also accepts filename anchors in older manifests.

## Artwork catalogue version 1

The catalogue is `{ "schemaVersion": 1, "artworks": { "<uuid>": { ... } } }`. The UUID map key is the permanent identity. A gallery row may reference this identity from several galleries. A replacement image, alternate size or renamed file can keep the same UUID. File hashes identify concrete bytes for delivery and validation.

Artwork facts follow the UUID across galleries. Store facts about a specific image on its artwork record and facts about the collection on its gallery manifest. The table follows the display order in DS Artwork Manager. The artwork ID, filename, format, resolution, size and gallery membership appear above these fields.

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

Metadata Sources, Publication History and Online Change History follow the artwork fields. Local artwork details include Local Change History, Publication Permission, Notes, Spaces, Sets and Relationships. Files and URLs appear below them. The workstation catalogue also stores editable values for artwork indexed outside the portfolio repositories.

Image dimensions, aspect ratio, encoded bit depth, file type and color information are read-only file specifications. The website inspector measures them from the exact selected image bytes, independently of the artwork UUID and authored metadata. If the file cannot be inspected, the specification is unavailable. The legacy catalogue `width` and `height` are derived compatibility values refreshed from verified original JPGs during publication. They must never be manually authored or override measured image specifications. `media` holds `{ "role": "original" | "preview", "url": "…" }` references to approved public image versions. `platformEvidence` retains documented release and work roles for specific EVE queries. Readers also accept older artwork `workPlatforms`.

Archive paths and protected-only identities belong behind their existing access controls. Existing artwork-specific text for a particular portfolio voice can remain in its authored commentary. A gallery has separate metadata and context that can support a gallery search result.

## Portfolio tiles and gallery headers

Each tile in `_data/portfolio.json` or `_data/personal_portfolio.json` has its own permanent `tileId`. Its `coverArtworkId` references the UUID of its cover image in `artworks.json`. Use the same cover UUID wherever the same image is used. Each cover has a `preview` URL for the image in `projects/`.

Recent Work banners use `bannerArtworkId` to reference the shared header artwork. The 400px header and any larger crops of the same design share a record, with the displayed preview listed first in `media`. Keep different header designs as distinct artworks.

Portfolio tiles and Recent Work banners resolve their published image URLs through the artwork UUID. When a file moves, update its `media` URL and keep its UUID. The tile's `cover` path and the banner's `folder` and `banner` fields provide image paths for local builds without generated asset data.

## Ownership and editing

Optional `fieldOrigins` maps field names to an object with `source` (`manual`, `record`, `visual` or `derived`), `modifiedAt` (UTC timestamp) and optional `reference` (source URL or public path). An existing value of uncertain origin is protected. A cleared field with manual ownership is an intentional blank. `proposals` may hold a replacement `value` and its `source` and optional `reference` without changing the saved value. Reset to automatic applies an available proposal or returns the field to automatic ownership.

The desktop editors merge unrelated field changes and report competing edits to the same field for review. GitHub commits use the maintainer's existing Git sign-in. Git history records the values from accepted commits.

Gallery Editor stages gallery metadata locally before committing. Artwork Manager does the same for artwork metadata.

- In **Gallery Editor**, **Save metadata** stores drafts in AppData, including edits to Shared, Personal and Studio fields. **Save All** saves the checked categories. **Commit** sends the checked categories, so keep **Gallery Metadata** selected to send metadata edits.
- In **Artwork Manager**, **Save artwork**, **Save changes** and **Save All** store portfolio edits on this PC across sessions. **Commit** sends the saved changes, with one commit per catalogue updated. Workspace fields such as Notes use the local profile and its autosave setting.

With **Use GitHub for Commit** enabled, a confirmed commit appears in Fork's History after Fetch. Turn it off to use **Write to checkout**, then commit and push the changes in Fork. Check the reported destination if the app uses the checkout when GitHub is unavailable. Set the checkout paths in Settings if the app cannot detect them.

Portfolio fields for private originals without a public record use `portfolio-media-private/unpublished/artworks.json`. The RZ Start gallery uses its separate `portfolio-media-private/protected/artworks.json` catalogue. The AppData `catalogue.json` keeps the workstation's file index, Notes and other workspace records.

Gallery image selection, navigation and fullscreen viewing use the filenames in the gallery manifest. The artwork IDs in those rows connect the displayed images to their catalogue records.

RZ Start uses the same artwork schema in `protected/artworks.json` in the private media repository. Its private `protected/gallery.json` determines membership and order. The desktop editors use the maintainer's Git sign-in for protected metadata reads and writes. The website requests the catalogue through its authenticated gallery gateway after unlock. The inspector and EVE use the active comparison's artwork UUID. Private records stay in the current unlocked session and are excluded from the public catalogue, site build and public Assistant search.

## EVE search

**Show me** builds a local search index from the published `artworks.json`, the effective gallery manifests and `/assets/gallery-commentary-topics.json`. EVE loads these from the portfolio site, shares pending requests and reuses the completed index in memory on the current page. Public metadata URLs carry content revisions for browser caching.

The topic file combines gallery presentation data with each portfolio's authored commentary. Search uses the active portfolio's commentary and effective gallery manifest. [Studio Page Commentary](../_data/page_commentary_studio.json) · [Personal Page Commentary](../_data/page_commentary_personal.json) · [Studio Gallery Commentary](../_data/gallery_commentary_studio.json) · [Personal Gallery Commentary](../_data/gallery_commentary_personal.json)

Search requires the meaningful conditions to be supported by the same artwork or gallery result. Familiar request wording is ignored. EVE can recognise supported phrases and retry with limited spelling corrections. A corrected search still has to satisfy the same conditions. A named exclusion such as an engine or theme needs a documented value in the field where that condition is recorded. Queries with ambiguous exclusions stay on the current page and ask for clearer wording. If no result qualifies, EVE can open an eligible fallback gallery.

## Browser preview

Hold **Ctrl + Shift** and hover over an artwork to open its catalogue record. While holding the keys, left-click the artwork or choose **Keep open** to pin the card. The inspector follows the visible comparison image and works in fullscreen. **Close** dismisses the card.

The inspector displays **Image specifications** for the currently displayed file and, when available, the original file. Each shows its actual file type, stored pixel resolution, aspect ratio, bit depth, color space and ICC profile. The artwork fields below include Title, Project, Engine, Genre, Platforms, Art style, Description, Caption, Themes, Tags, Responsibilities, Contributors and Project links. Image file and Artwork ID appear separately. Empty authored fields show **Not set**. Expand **Image Versions** for artwork URLs and **Catalogue provenance** for sources, proposed changes and available platform evidence.

The [public metadata migration command](scripts/metadata/README.md) previews additions and reviewed enrichment before applying them to a checkout.
