# Mandatory Digital Shamans portfolio rendition specification

This is the existing approved adaptive HDR AVIF delivery standard, consolidated into a single, versioned reference for the studio and personal portfolios. The machine-readable source is [portfolio-rendition-spec.json](portfolio-rendition-spec.json). Read both before preparing any gallery image, including a one-off agent script, Gallery Editor export, Image Processor workflow or private publisher change. Do not copy historic Sniper Elite 4 SDR example settings or treat a failed encoder as permission to substitute a recipe.

## Required output

| | 2560 preview | Native 4K tier |
|---|---|---|
| Output | `galleries/<gallery>/1440p/<original-stem>.avif` | `galleries/<gallery>/4k/<artwork-uuid>.avif` |
| Source | Best approved original, not another compressed preview | Best approved native original, never an upscaled preview |
| Resize | Lanczos, width at most 2560, retain aspect and orientation | Original native dimensions, retain aspect and orientation |
| AVIF | Adaptive ISO 21496-1 HDR gain map | Same adaptive structure |
| Base | 10-bit YUV 4:4:4 full-range sRGB, CICP 1/13/1 | Same |
| Gain map | 10-bit 4:4:4, half width and half height rounded up (1280×720 for 2560×1440) | 1920×1080 for 3840×2160 |
| Encoder | libavif 1.4.2, speed 0 | libavif 1.4.2, speed 0 |
| Quality | Start at Q89 base and Q60 map | Spy Base Q89/Q60. Elsewhere use the owner-approved native base quality with Q60 map |
| Independent fallback | WebP Q92, method 6, sRGB ICC | Approved original JPG |

Preserve the accepted SDR look and use a real or explicitly reviewed derived HDR grade, not a fabricated gain map or an 8-bit SDR file renamed as adaptive AVIF. Colour-manage the source and keep high-precision intermediates. Use one SDR endpoint and one authored HDR endpoint. Preserve originals, exact filename stems, canonical artwork UUIDs, comparison order and source approval. No private/protected originals may enter the public gallery. Keep fallback files independent. The approved delivery diagram selects native tier above 2560 CSS pixels and preview at or below 2560. Touch/mobile remains preview. Keep the existing renderer's fallback and cache safeguards. Verify the responsive boundary separately when changing renderer code.

## Preview file limit

Each included 2560 preview must be **at most 450,000 actual file bytes** including metadata. Measure AVIF and WebP independently for each artwork, including comparisons and additional images. A file of 450,000 bytes passes. A file of 450,001 bytes fails regardless of other sizes. Averages are informational. There are no outlier exceptions. Native 4K files have no byte limit.

Start AVIF at Q89 SDR base and WebP at Q92. If a preview exceeds the cap, lower only that file’s AVIF SDR base quality or WebP quality until it fits. This routine adjustment requires no further owner approval. Leave every other setting unchanged, including Q60 gain maps, AVIF speed 0 at both sizes, WebP method 6, the embedded sRGB ICC profile and Lanczos resizing. Do not tune a compliant counterpart or apply preview reductions to 4K.

The owner approved deriving Spy Base’s adaptive HDR grade from the approved SDR originals, with a 1000-nit highlight target. Preserve the SDR base. This approval only covers Spy Base.

## Release gate

Run the following checks on the actual files with libavif 1.4.2. Supply `--decoder <path-to-avifdec>` locally or use the pinned Linux download in CI.

1. For a complete gallery audit before committing, run `python .github/scripts/validate-portfolio-renditions.py --gallery <slug>`.
2. On the publication commit, run `python .github/scripts/validate-portfolio-renditions.py --base <last-published-commit>`. The Pages action also compares the release to the live deployment. A changed preview triggers a size check of all included previews of both formats. Metadata-only changes do not recertify unchanged galleries.
3. Check source identities against approved originals and the active replacement revision. Verify both portfolio routes and byte delivery after deployment.

## Encoding evidence

Store receipts in `_data/rendition-receipts/<gallery>.json` with the policy ID in `specification`. Key `files` by gallery-relative path, for example `1440p/example.avif`. Every changed rendition needs its artwork UUID, SHA-256, actual byte count, source Git blob and revision, source and output dimensions, and actual encoder recipe. Output bytes cannot reliably identify encoder quality or speed. Retain the encoding record. For byte-identical reuse, carry forward only verified publisher records identifying the exact source, output and recipe. Never invent settings for legacy files.

- Record AVIF encoder version, speed, base and map qualities, depth, chroma, base range and CICP, map downscaling, and resize mode. Record the approved native quality reference when a gallery has no native base quality in the policy.
- Record WebP quality, method, resize and ICC. For either tuned format, include measured byte counts keyed by quality under `tuning.attempts`. Show that the initial quality exceeded the limit and that the final measurement matches the delivered file.
- Verify SDR and HDR properties, colour, map dimensions, UUIDs, order, independent WebP and approved JPG fallbacks, and exact file hashes. Report the maximum and mean per preview format. Block publication on any failure.
- The private legacy publisher may reuse unchanged bytes. It must stop before producing or uploading new public previews until it supports this specification. Preserve protected media and unpublished originals.
