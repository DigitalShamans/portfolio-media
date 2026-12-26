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
| Quality | Q89 base, Q60 map; tune outliers only with recorded approval | Use existing owner-approved native-tier recipe; no numerical native-tier quality limit is established in the verified sources |
| Independent fallback | WebP Q92, method 6, sRGB ICC | Approved original JPG |

Preserve the accepted SDR look and use a real or explicitly reviewed derived HDR grade, not a fabricated gain map or an 8-bit SDR file renamed as adaptive AVIF. Colour-manage the source and keep high-precision intermediates. Use one SDR endpoint and one authored HDR endpoint. Preserve originals, exact filename stems, canonical artwork UUIDs, comparison order and source approval. No private/protected originals may enter the public gallery. Keep fallback files independent. The approved delivery diagram selects native tier above 2560 CSS pixels and preview at or below 2560; touch/mobile remains preview. Keep the existing renderer's fallback and cache safeguards; verify the responsive boundary separately when changing renderer code.

## Preview byte budgets (both formats independently)

- Arithmetic mean must be strictly below 450,000 actual file bytes.
- Every image must be at or below twice its own format's **final** mean, calculated over the complete included gallery, including comparisons. Recalculate after each tuning pass.
- 500,000 bytes per file is an additional reported target, not a universal hard cap. No 4K byte limit is inferred from this preview rule.
- Never lower quality, change speed, chroma, depth, switch format or alter publication permission silently to meet a budget. A different quality value must include a specific review/approval reference; speed 0 and the required adaptive structure are mandatory.

## Release gate

Use the existing public repository validator and run `python .github/scripts/validate-portfolio-renditions.py --base <last-published-commit>` before a new gallery rendition commit. On a private test tree, `--gallery <slug>` audits a complete gallery. Use `--decoder <path-to-avifdec-1.4.2>` when available locally.

Every new or changed rendition must carry a hash-bound receipt in `_data/rendition-receipts/<gallery>.json`. Key `files` by gallery-relative path, e.g. `1440p/example.avif`. Each entry records `artworkId`, `sha256`, `bytes`, `sourceBlob` (approved source Git blob), `sourceWidth`, `sourceHeight`, `width`, `height`, `recipe` (settings used by the actual encoder) and optional `qualityApproval` (specific owner review reference for non-default quality or the native-tier quality recipe). Native-tier receipts require that reference until the exact native quality is separately recorded in the approved standard. For AVIF, recipe uses `encoderVersion`, `speed`, `baseQuality`, `gainMapQuality`, `baseDepth`, `baseChroma`, `baseRange`, `baseCicp`, `gainMapDepth`, `gainMapChroma`, `gainMapDownscaling`. For WebP, recipe uses `quality`, `method`, `resize`. Receipt bytes and source identity must match. Do not manufacture a receipt for a legacy file or misrepresent the command used. Speed and quality are encoder settings, not reliably recoverable from the output container; the receipt records provenance, while the decoder independently checks actual technical properties.

The public Pages validation must fail on nonconforming changed files, missing receipts, wrong UUIDs, missing independent fallbacks or full-gallery size failures. An unchanged legacy rendition is not certified by this gate; metadata-only releases remain possible. When a preview gallery is touched, count the whole included gallery, not just newly produced files. Legacy failures need repair, not a new exception. The private legacy publisher must stop before producing incompatible new public previews until it has a compliant adaptive producer; metadata-only byte-for-byte reuse and protected media are not converted by this rule.

Record source revision and hashes, the effective command/recipe, all per-file sizes, means, max and outliers, native and gain-map dimensions, SDR/HDR/colour verification and fallback results. No publication or deployment claim until all gates pass. Do not change the standard to make a failing release pass; request explicit owner approval for a real specification change.
