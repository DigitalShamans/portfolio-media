# portfolio-media

All public gallery image production and publication must follow the [approved portfolio rendition specification](.github/PORTFOLIO-RENDITION-SPECIFICATION.md). Its validation gate checks changed image bytes before publication.

For every new or re-encoded portfolio AVIF at both sizes, run the [automatic encoder](.github/scripts/portfolio_avif.py) with the approved SDR reference and aligned HDR endpoint. It measures each browser decode, applies signed chroma corrections from the original pixels, rebuilds the gain map and retries until colour and size pass together. Use a fresh job per file and tier. Keep the generated `colourCheck` and `colourFeedback` evidence. A standalone check, manual offsets or a direct desktop export cannot replace this step. Stop on failure and require visual SDR/HDR review.

Website media and shared Digital Shamans branding and marketing assets. This repository is public, including files stored in Git LFS. Use it for material approved for public sharing.

| Folder | Contents |
| --- | --- |
| `galleries/` | Published gallery pages, `gallery.json` manifests, and web image exports |
| `projects/` | Published project media |
| [`galleries/PNG/` (private)](https://github.com/DigitalShamans/portfolio-media-private/tree/main/galleries/PNG) | Original PNG archive, organised by gallery folder and matching base filename |
| `branding/` | Logos, color palettes, and ArtStation thumbnails |
| [`branding/` (private)](https://github.com/DigitalShamans/portfolio-media-private/tree/main/branding) | Internal branding source files |
| `marketing/` | Approved press, campaign, and promotional materials |

Original PNG sources are maintained in the private media repository. GitHub Pages excludes branding and marketing folders and Photoshop masters from the site. Put public gallery WebPs in `galleries/<gallery>/1440p/` and public cards and banners in `projects/` as regular Git files.

## Edit existing galleries in DS Gallery Editor

Pull both local checkouts in Fork, then open `portfolio-media/galleries/<gallery>/` in DS Gallery Editor v1.07.7 or later. The editor resolves originals in a sibling `portfolio-media-private/galleries/JPG/<gallery>/`; **Image folder…** remembers another location for that gallery. Save, then commit and push the website's changed `gallery.json` in Fork.

Comparison groups support up to ten images. Reordering, comparison groups, and excluding or restoring already-approved images only change `gallery.json`. A gallery may use any selection of its approved originals. The approval inventory and original files stay intact when an image is excluded. Exclusion controls gallery visibility and does not revoke public approval. Every included artwork needs at least one approved, available file version.

Adding new originals or replacing image bytes uses the media publication workflow below. The desktop editor does not generate WebPs or publish the image service.

The public asset manifest records each available preview AVIF, preview WebP, 4K AVIF and approved original separately. The viewer tries the supported formats at the requested size before using another size of the same artwork. Each gallery entry needs at least one approved, available rendition for publication.

`gallery.json` can carry `artworkIds` in the same order as the primary, comparison and additional images. Each ID is a unique, nonzero lowercase UUID within the gallery. Use `null` for an image without an ID. In `gallery-embeds.json`, `beforeArtworkId` and `afterArtworkId` follow those artwork IDs through renames and comparison edits. Filename anchors still work for existing galleries. If an ID is present for one side, that side uses the ID. An excluded artwork can still be referenced as an anchor.

## Edit Behind the Work

Edit [`gallery_commentary_studio.json`](_data/gallery_commentary_studio.json) for Digital Shamans or [`gallery_commentary_personal.json`](_data/gallery_commentary_personal.json) for Artur's portfolio. Find the entry by gallery folder. Its `context` contains the gallery note and questions or dialogue. An `artworks` entry has its own `label` and `context`. Optional `aliases` help EVE find the gallery in **Show me**.

EVE uses the active portfolio's commentary and effective gallery metadata. Personal uses the AP overrides and Studio uses the DS overrides, with shared gallery values wherever a field has no override. Both use the published artwork catalogue for artwork facts linked by UUID.

For a branching studio conversation, add a `dialogue` object with a `start` turn and named reply turns. Each turn can have a `reply` and a list of `choices` with a `label` and `to` turn name. The opening uses the note text by default. Artwork conversations can reuse gallery turns and supply their own `start`. A choice can lead back to any existing turn.

Use the artwork’s `artworkId` from `gallery.json` when available. Use `image` with the original filename for artwork awaiting an ID. Replace the filename anchor with the assigned ID so the note follows the artwork through later renames and reordering.

Edit `_data/page_commentary_studio.json` for Studio Home, About Us and the future Jobs page, or `_data/page_commentary_personal.json` for Personal Home and Resume. Both use the same dialogue schema and renderer. Record revisions for each changed page or gallery commentary file independently. [EVE knowledge versioning](.github/EVE-KNOWLEDGE.md)

For a new on-site Jobs listing, set `commentary: jobs` in its front matter. Include `page-commentary.html` with `part='head'` in the head and include it again before the closing body tag. The shared copyright footer includes the restore button.

## Publish gallery image updates

Push a replacement JPG to the same approved path in the private media repository. The [private publishing workflow](https://github.com/DigitalShamans/portfolio-media-private#replace-an-existing-public-gallery-image) commits its matching 1440p WebP and the original revision here, then dispatches the Pages workflow. Pages validates and publishes that commit. The private workflow checks the deployed revision before recording success.

On touch devices, the gallery and fullscreen use the WebP. Spreading two fingers to zoom in fullscreen loads the original of the current image. On wide desktops the gallery can use the original from the start.

For a new image, approve the exact original through the private media workflow. Add it to the public gallery manifest when ready to display it. The existing [single-gallery import workflow](.github/gallery-imports/IMPORT-WORKFLOW.md) still covers complete new gallery imports.

Sniper Elite 4 uses one gallery row and one artwork UUID per image. With `comparePreviewFormats` enabled, the existing comparison controls switch between equally sized AVIF and WebP previews of that artwork. The gallery prefers AVIF on any browser that can decode it, including Safari, with WebP as the fallback. See the [private media README](https://github.com/DigitalShamans/portfolio-media-private#generate-sniper-elite-4-previews) for how the publisher selects a PNG master or falls back to the approved JPG.

If the delivery revision is unset, 4K continues to come from the Pages checkout. When a verified immutable revision is configured, the delivery service supplies 4K and the Pages artifact excludes those originals. The RZ Start card remains a public banner. The gallery itself uses the existing password session.

## Interactive gallery maps

The user-accepted interactive map [working baseline](INTERACTIVE_MAP_BASELINE.md) records the verified commit, behaviour and regression checks.

Open `https://digitalshamans.co.uk/_tools/gallery-editor.html` in desktop Chrome or Edge, or open `_tools/gallery-editor.html` from your checkout. Choose `galleries/<gallery>` with **Open gallery folder**, then select **Interactive map**. The editor supports both original images and the repository's `1440p` WebP subfolder. Files stay on your computer.

1. Choose the overview image and give it a description.
2. Choose screenshots, click **Add screenshot**, and drag them onto the overview. Arrow keys move a selected screenshot by 1%; Shift moves it by 5%. Edit its label or remove it in the sidebar.
3. Click **Preview map** to try the same hover/tap interaction used by the published map. Return to editing to adjust positions.
4. Click **Save gallery-map.json**. In download-only mode, download that file and place it beside `gallery.json`. Image ordering and comparisons remain in their original manifest.
5. Commit and push in Fork. The build validates filenames, positions, descriptions and matching WebPs. Open `/experiments/gallery-map/?gallery=hb-atrium`, substituting your gallery folder. The personal version uses `/artur/experiments/gallery-map/?gallery=hb-atrium`.

Maps use images already included in the public gallery manifest, including its comparisons. Add any new overview image through the normal approved-image workflow first. Map configuration is public; RZ Start remains protected and is not supported by these public map pages. Maps are unlisted and excluded from the sitemap; the homepages and ordinary galleries are unchanged. The existing `/experiments/atrium-overview/` test now reads the same saved Atrium map.

The editor checks for external file changes before saving and prompts before discarding unsaved order or map edits. It reports invalid map files without replacing them; **Start a new map** only writes a replacement when you save.

## Git LFS

PSD and PSB files use Git LFS throughout the repository. In each local clone, run `git lfs install --local` before staging or pulling LFS assets. Use `git lfs ls-files` to check which files are stored in LFS. PNGs use regular Git. Add a specific LFS rule when another source format needs it.

