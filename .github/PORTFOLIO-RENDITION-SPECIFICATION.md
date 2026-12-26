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

## Mandatory hue compensation for every AVIF

Apply this procedure to **every new or re-encoded preview and native AVIF** for both portfolios, including comparisons, batch jobs, one-off scripts and exports from desktop tools. Treat the approved artwork as the colour reference. Retain intentional colour casts. Never neutralise the scene or apply a blanket magenta adjustment.

### What the earlier colour tests established

In the December 2026 Sniper Elite 4 comparison, switching from the BT.601 path to a rounded BT.709 conversion reduced the green cast on artwork 017. The Chromium captures also showed residual green in the 10-bit BT.709 test. Higher quality, 4:4:4 and correct CICP labels alone do not prove a colour match. Check decoded pixels at the final quality. Keep 10-bit 4:4:4, full range and CICP 1/13/1.

### Prepare, measure, compensate and repeat

1. **Freeze the reference.** Verify the approved source blob and ICC interpretation. Convert once to sRGB at high precision, orient and resize as specified above. Preserve a private, lossless sRGB PNG at the exact output dimensions before any codec compensation. Use the approved rendering, including any authorised creative grade. Never use a WebP, prior AVIF, thumbnail or the compensated input as the reference.
2. **Convert the pixels.** Use round-to-nearest full-range BT.709 with 10-bit chroma centred at 512. The [reference implementation](scripts/portfolio_bt709.py) accepts H × W × 3 floating-point nonlinear sRGB in [0,1] and writes 10-bit 4:4:4 Y4M. Supply zero Cb/Cr offsets on the first pass. Do not truncate chroma or relabel BT.601 pixels. Keep the approved HDR endpoint aligned and derive the gain map from the actual pair on each pass.
3. **Measure the delivered result.** Run the [browser check](scripts/portfolio-colour.cjs) for each final AVIF. It decodes the base and reference on an sRGB Chromium canvas and measures signed CIELAB differences under D65. Negative Δa* is a shift toward green, positive toward magenta. Δb* tracks blue/yellow. Check the full image and the reference-defined near-neutral (C* below 5) and shadow (L* below 35) regions. The engineering guard rejects an absolute mean shift over 0.20 on either axis for the whole file or a region of at least 1,024 pixels. Inspect local colour, gradients, highlights and shadows visually too. A visible deviation blocks release even when averages pass.
4. **Compensate any drift.** First rule out wrong source, ICC, range, matrix, transfer, alignment and rounding. For a uniform residual only, subtract the measured chroma error from the previous Cb/Cr offsets. Apply the resulting cumulative offsets to a fresh copy of the original high-precision reference before rounding. The checker prints the suggested values on failure. Do not carry offsets between images, resolutions or qualities. For local or nonlinear deviations, correct the conversion or grade at its source. If already matched, record zero compensation. If the discrepancy remains unresolved, stop publication.
5. **Verify again.** Re-encode from the approved reference with the aligned HDR endpoint and recompute the map. Remeasure after every quality, size or colour adjustment. Recheck the byte cap, decode with the map ignored and verify the reconstructed HDR against its approved endpoint at simulated 400, 600, 1,000 and 1,400 nits with 203-nit reference white. Review the WebP/JPG fallbacks independently. Record physical display checks separately from simulations.

### Private production commands

Run from the public checkout with NumPy for preparation, Node and Playwright for measurement, and `CHROMIUM_PATH` pointing to the verification browser if required. Paths below refer to private scratch files. Save `reference.npy` and the lossless reference PNG from the same unaltered working pixels. The Y4M is the base input to the existing adaptive encode. Use fresh output names on each pass.

```text
python .github/scripts/portfolio_bt709.py reference.npy base.y4m 0 0
node .github/scripts/portfolio-colour.cjs reference.png candidate.avif SOURCE_GIT_BLOB 0 0
```

Pass the same applied Cb and Cr values to both commands. The measurement exits nonzero on failure. Only copy a successful JSON result into that file’s `colourCheck` receipt. Keep reference pictures, intermediates and raw paths private. The result binds the source, reference hash, output hash, dimensions, browser, applied offsets and measured errors. The release gate rejects missing or stale evidence. Pages independently decodes the exact changed AVIF in Chromium and checks its mean against the recorded reference before deployment.

The owner accepted the existing Spy Base bytes at [bf216f5](https://github.com/DigitalShamans/portfolio-media/commit/bf216f5ff8820947a6e489872a51f58ca84669b7). This acceptance is limited to the exact previously recorded files during a historical audit. Every replacement, including a future Spy Base encode, must pass the new gate.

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
