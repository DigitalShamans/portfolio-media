# Gallery instructions

## Mandatory artwork reuse across galleries

Every agent, editor, importer and publisher must reuse the registered artwork by its permanent portfolio UUID. Before creating or copying a file, check the catalogue, gallery manifests, private original index and existing receipts. Verify the exact original filename, UUID, source hash and revision. A matching filename or a matching hash alone cannot establish identity. Resolve conflicting bindings before writing.

Keep one canonical source set and one approved file per format and resolution for each artwork. A gallery owns its selection, order, comparisons and presentation. Reference the existing UUID and the owner's media from every additional gallery, including Studio, Personal, Complete and curated selections. Never copy a JPG, PNG, WebP or AVIF into another gallery to satisfy a folder lookup. Fix the resolver when it requires a copy. Reuse verified bytes and receipts when the source and recipe match. A new format, size or revised export keeps the same artwork UUID.

An existing reference grants no additional publication permission. Keep excluded works out of the public selection, preserve existing access restrictions and validate every consuming gallery and fallback. Before retiring a redundant path, compare its bytes and identity with the retained file, update all dependent references, and verify those references resolve to the single owner. Limit consolidation to the requested work.

Before any image encoding, replacement or publication, read and obey the mandatory [global portfolio rendition specification](../.github/PORTFOLIO-RENDITION-SPECIFICATION.md). Passing the actual-file release gate is required for every agent and every public gallery. Do not substitute legacy encoding settings or bypass a size, colour, gain-map, receipt or fallback failure.

Each 2560 AVIF and WebP preview must independently fit 450,000 actual bytes. Only when that file exceeds the cap, reduce its AVIF SDR base from Q89 or WebP quality from Q92 without further approval. Keep the gain map at Q60, AVIF speed 0 at both sizes, WebP method 6, embedded sRGB ICC and all other settings unchanged. There is no 4K byte limit. Both portfolios have standing approval for native Q89/Q60 and a 1,000-nit derived HDR grade with 203-nit reference white. Supply an approved HDR master when available. Otherwise omit `hdr` and `hdrCicp` so the automatic encoder derives it from the approved SDR reference. Never ask again for these settings per gallery, image, tier, batch or retry. Source permissions, colour checks, review and publication requirements still apply. Read the [machine-readable policy](../.github/portfolio-rendition-spec.json) as well.

For every new or re-encoded portfolio AVIF at both sizes, run the [automatic encoder](../.github/scripts/portfolio_avif.py) with the approved SDR reference and any available approved HDR master. It measures each browser decode, applies signed chroma corrections from the original pixels, rebuilds the gain map and retries until colour and size pass together. Use a fresh job per file and tier. Keep the generated `colourCheck` and `colourFeedback` evidence. A standalone check, manual offsets or a direct desktop export cannot replace this step. Stop on failure and require visual SDR/HDR review.

Use a plain ASCII hyphen with one space on each side between the game and gallery names in both the page title and main heading. Example: `Hard Bullet - Helipad`.

For ArtStation imports and gallery verification, use the in-app browser first.
Use `.github/scripts/gallery-browser-check.mjs` for bounded observation checks:
5 seconds per attempt, one fresh in-app tab retry, then automatic delivery-check
fallback with a 2-second deadline. Never report HTTP fallback as interactive success.
Use 5-second locator timeouts and a 15-second `cua_repl.js` call timeout. Do not
automatically launch or control native Chrome for routine gallery checks.
The JavaScript guard cannot cancel underlying UI input or an unresponsive tool
transport; never overlap another input after an unknown timed-out action. Reobserve
first. Dispatch independent HTTP checks immediately after Pages succeeds, before
optional browser work. Keep one gallery per release. Details: the import workflow.

Every gallery transfer must automatically release its screen-capture sessions
before the final response, including failed or interrupted transfers. Capture
owners must reset their native editor and browser automation sessions after the
last required screenshot. The release owner must then stop only the verified
Codex computer-use capture helper processes used for these checks, using current
process IDs, executable paths and parent identities. Never stop the main app,
unrelated recording/sharing apps or all Node/Chrome processes. Use the existing
authorized process-cleanup approach; do not ask the user again for routine cleanup.

Make this a finalization/finally step, and record the outcome in the gallery report.
One bounded retry is allowed for an automatically restarted helper; do not loop
until every idle helper disappears. Helper existence alone does not prove capture
is active. Do not take another desktop screenshot after cleanup, since that can
restart capture. If capture cannot be released, report the specific blocker and
do not claim the yellow frame is gone. See IMPORT-WORKFLOW.md for the procedure.

## Gallery hosting rule for every agent and tool

The public GitHub Pages checkout has a 1 GB budget. **WebP is the only gallery image format allowed there.** Store only the 2560 preview fallback at `galleries/<slug>/1440p/<stem>.webp`. This applies to Studio and Personal, all galleries, single-file edits, batches, exports and recovery. No AVIF at either size and no original JPG, PNG, alternate format or native 4K file may be checked in, copied into the site build or uploaded to Pages. Git ignores alone do not enforce this. The only current exception is the Branding gallery. Its 28 PNGs and one JPG are listed in the public build’s fixed Branding allowlist. This exception does not cover any AVIF or a new image.

Store AVIFs in the private `DigitalShamans/portfolio-media-private` repository at `galleries/AVIF/<slug>/1440p/<stem>.avif` and `galleries/AVIF/<slug>/4k/<stem>.avif`. Use the exact original filename stem and case at both sizes. Keep the artwork UUID in the catalogue and receipts. Both delivery indexes retain the permanent 4K key `4k/<artwork-uuid>.avif`. Gallery Media resolves that key to the approved Git blob independently of its storage filename. Retain approved original JPGs under `galleries/JPG/<slug>/` there and keep source PNGs under `galleries/PNG/<slug>/`. Keep RZ Start in `protected/` with its existing controls. Never recreate the former private folders `public`, `galleries_PNG` or `renditions`. Never add private masters or unpublished art to a delivery allowlist. Only approved renditions are accessible to visitors through Gallery Media. A private repository does not make those delivery URLs confidential.

Verify the exact source, UUID, revision, receipt, browser colour and fallback as specified. Bind each AVIF's blob, size, SHA-256, original filename and artwork UUID in private `public-renditions.json` and public `_data/avif-renditions.json`. Upload to private storage first. Verify each approved service URL, MIME type and exact bytes before switching the public mapping. Run the actual-file gate and check the published Studio and Personal routes. If private delivery fails, preserve working WebP and approved JPG fallbacks and repair the route. Never use public GitHub as temporary AVIF storage.
