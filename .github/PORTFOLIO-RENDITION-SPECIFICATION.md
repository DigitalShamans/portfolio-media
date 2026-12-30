# Mandatory Digital Shamans portfolio rendition specification

## Mandatory artwork reuse across galleries

Every agent, editor, importer and publisher must reuse the registered artwork by its permanent portfolio UUID. Before creating or copying a file, check the catalogue, gallery manifests, private original index and existing receipts. Verify the exact original filename, UUID, source hash and revision. A matching filename or a matching hash alone cannot establish identity. Resolve conflicting bindings before writing.

Keep one canonical source set and one approved file per format and resolution for each artwork. A gallery owns its selection, order, comparisons and presentation. Reference the existing UUID and the owner's media from every additional gallery, including Studio, Personal, Complete and curated selections. Never copy a JPG, PNG, WebP or AVIF into another gallery to satisfy a folder lookup. Fix the resolver when it requires a copy. Reuse verified bytes and receipts when the source and recipe match. A new format, size or revised export keeps the same artwork UUID.

An existing reference grants no additional publication permission. Keep excluded works out of the public selection, preserve existing access restrictions and validate every consuming gallery and fallback. Before retiring a redundant path, compare its bytes and identity with the retained file, update all dependent references, and verify those references resolve to the single owner. Limit consolidation to the requested work.

This is the existing approved adaptive HDR AVIF delivery standard, consolidated into a single, versioned reference for the studio and personal portfolios. The machine-readable source is [portfolio-rendition-spec.json](portfolio-rendition-spec.json). Read both before preparing any gallery image, including a one-off agent script, Gallery Editor export, Image Processor workflow or private publisher change. Do not copy historic Sniper Elite 4 SDR example settings or treat a failed encoder as permission to substitute a recipe.

## Gallery hosting rule for every agent and tool

The public GitHub Pages checkout has a 1 GB budget. **WebP is the only gallery image format allowed there.** Store only the 2560 preview fallback at `galleries/<slug>/1440p/<stem>.webp`. This applies to Studio and Personal, all galleries, single-file edits, batches, exports and recovery. No AVIF at either size and no original JPG, PNG, alternate format or native 4K file may be checked in, copied into the site build or uploaded to Pages. Git ignores alone do not enforce this. The only current exception is the Branding gallery. Its 28 PNGs and one JPG are listed in the public build’s fixed Branding allowlist. This exception does not cover any AVIF or a new image.

Store AVIFs in the private `DigitalShamans/portfolio-media-private` repository at `galleries/AVIF/<slug>/1440p/<stem>.avif` and `galleries/AVIF/<slug>/4k/<stem>.avif`. Use the exact original filename stem and case at both sizes. Keep the artwork UUID in the catalogue and receipts. Both delivery indexes retain the permanent 4K key `4k/<artwork-uuid>.avif`. Gallery Media resolves that key to the approved Git blob independently of its storage filename. Retain approved original JPGs under `galleries/JPG/<slug>/` there and keep source PNGs under `galleries/PNG/<slug>/`. Keep RZ Start in `protected/` with its existing controls. Never recreate the former private folders `public`, `galleries_PNG` or `renditions`. Never add private masters or unpublished art to a delivery allowlist. Only approved renditions are accessible to visitors through Gallery Media. A private repository does not make those delivery URLs confidential.

Verify the exact source, UUID, revision, receipt, browser colour and fallback as specified. Bind each AVIF's blob, size, SHA-256, original filename and artwork UUID in private `public-renditions.json` and public `_data/avif-renditions.json`. Upload to private storage first. Verify each approved service URL, MIME type and exact bytes before switching the public mapping. Run the actual-file gate and check the published Studio and Personal routes. If private delivery fails, preserve working WebP and approved JPG fallbacks and repair the route. Never use public GitHub as temporary AVIF storage.

## Required output

| | 2560 preview | Native 4K tier |
|---|---|---|
| Output | `galleries/AVIF/<gallery>/1440p/<original-stem>.avif (private)` | `galleries/AVIF/<gallery>/4k/<original-stem>.avif (private)` |
| Source | Best approved original, not another compressed preview | Best approved native original, never an upscaled preview |
| Resize | Lanczos, width at most 2560, retain aspect and orientation | Original native dimensions, retain aspect and orientation |
| AVIF | Adaptive ISO 21496-1 HDR gain map | Same adaptive structure |
| Base | 10-bit YUV 4:4:4 full-range sRGB, CICP 1/13/1 | Same |
| Gain map | 10-bit 4:4:4, half width and half height rounded up (1280×720 for 2560×1440) | 1920×1080 for 3840×2160 |
| Encoder | libavif 1.4.2, speed 0 | libavif 1.4.2, speed 0 |
| Quality | Start at Q89 base and Q60 map | Q89 base and Q60 map for every gallery |
| Independent fallback | WebP Q92, method 6, sRGB ICC | Approved original JPG |

## Standing approval for both portfolios

These settings are approved for every Studio and Personal gallery, including future galleries, comparisons, replacements, batch conversions and retries. Apply them automatically. Do not request approval per gallery, image, tier or pass.

Use the approved HDR master when available. Otherwise the automatic encoder derives the HDR endpoint from the approved, uncorrected SDR reference for that tier. It uses the Image Processor highlight curve, 203-nit reference white and a 1,000-nit highlight target. It keeps shadows and midtones at the SDR reference scale and smoothly lifts highlights above 65% linear luminance. Every retry uses the same fixed endpoint. A specified master that is missing or invalid must be repaired. Never silently substitute a derived grade for it.

Preserve the accepted SDR look, source permissions, original files, exact filename stems, artwork UUIDs, order and independent fallbacks. Colour-manage the source and keep high-precision intermediates. The standing settings do not grant rights to publish private or protected originals. The approved delivery diagram selects native tier above 2560 CSS pixels and preview at or below 2560. Touch/mobile remains preview. Keep the existing renderer's fallback and cache safeguards. Verify the responsive boundary separately when changing renderer code.

## Mandatory hue compensation for every AVIF

Apply this procedure to **every new or re-encoded preview and native AVIF** for both portfolios, including comparisons, batch jobs, one-off scripts and exports from desktop tools. Treat the approved artwork as the colour reference. Retain intentional colour casts. Never neutralise the scene or apply a blanket magenta adjustment.

### What the earlier colour tests established

In the December 2026 Sniper Elite 4 comparison, switching from the BT.601 path to a rounded BT.709 conversion reduced the green cast on artwork 017. The Chromium captures also showed residual green in the 10-bit BT.709 test. Higher quality, 4:4:4 and correct CICP labels alone do not prove a colour match. Check decoded pixels at the final quality. Keep 10-bit 4:4:4, full range and CICP 1/13/1.

### Automatic conversion for every AVIF

Use the [automatic encoder](scripts/portfolio_avif.py) for each artwork and delivery tier. This is the production entry point for both portfolios, including batches, replacements, comparisons and work prepared in desktop tools. A raw export or a standalone checker run cannot provide the required feedback history. The automatic encoder runs privately, before staging any public files. Only WebP previews belong on Pages. Validate private-host delivery before updating the gallery routes.

1. Verify the approved original, its Git identity and ICC interpretation. Orient, colour-manage and resize the SDR rendering at high precision. Export the uncorrected working pixels as a NumPy H × W × 3 floating-point array in nonlinear sRGB, values in [0,1], at the exact output dimensions. Use at least float32. Never prepare it from a WebP, prior AVIF, thumbnail or previously compensated input.
2. If an approved HDR master is available, supply it at the same dimensions as a tagged still PQ AVIF or a high-precision PQ PNG or Y4M with its actual CICP. Otherwise omit both `hdr` and `hdrCicp` to derive a 16-bit BT.709 PQ endpoint automatically.
3. Run **one command** for that pair. The program writes the private 16-bit sRGB reference PNG directly from the working array, starts with zero correction and encodes the adaptive AVIF. It automatically decodes, measures, corrects and re-encodes each attempt. Do not enter offsets or copy adjustments from another image.
4. Only a passing conversion creates the new result directory. Review the decoded base, shadows, highlights, gradients and local colour. Decode with the map ignored and verify the reconstructed HDR against its approved endpoint at simulated 400, 600, 1,000 and 1,400 nits with 203-nit reference white. Record physical display checks separately. A visible deviation blocks release even when averages pass. Review WebP/JPG fallbacks independently.
5. After review, stage only the intended AVIF in private storage and merge the matching entry from `receipt.json` into the gallery receipt. Keep the specification ID current and preserve unrelated entries. Keep `reference.png`, jobs, arrays, source files, grades, paths and logs private. Run the actual-file gate below.

### Private production command

Use Python with NumPy and Pillow, Node with Playwright, and the pinned libavif 1.4.2 directory containing `avifgainmaputil` and `avifdec`. Set `CHROMIUM_PATH` when needed. Run from a checkout of this repository. Provide a new output directory under an existing private scratch folder.

```text
python .github/scripts/portfolio_avif.py private/job.json --tools path/to/libavif-1.4.2 --output private/result
```

The example shows the job format. Replace placeholders with real approved values. Input paths resolve relative to the job file. The source filename supplies the preview stem. Use the actual source Git blob and revision, each 40 hexadecimal digits.

```json
{
  "gallery": "gallery-slug",
  "tier": "1440p",
  "artworkId": "<approved artwork UUID>",
  "source": "original-name.jpg",
  "sourceBlob": "<approved Git blob>",
  "sourceRevision": "<approved Git revision>",
  "sourceGrade": "approved SDR JPG",
  "reference": "preview-srgb.npy"
}
```

For a supplied master add `hdr` with its filename. Set `hdrCicp` to `1/16/1` for BT.709 PQ or `9/16/9` for BT.2020 PQ on PNG or Y4M. Omit `hdrCicp` for tagged PQ AVIF masters. For `4k`, supply native working pixels and the matching native master if available. The output and encoder receipt use the original stem. When publishing, keep the 4K delivery entry keyed by artwork UUID in both delivery indexes. Preserve byte-identical historical receipts and existing links. Q89/Q60 applies automatically. No `qualityApproval` field is needed. Run separate jobs for each size and every batch member.

### How automatic correction works

- The [base converter](scripts/portfolio_bt709.py) rounds full-range 10-bit BT.709 samples with chroma centred at 512. Each attempt starts from the same unaltered working pixels. It applies the current Cb/Cr offsets before rounding, leaves luma unchanged and rebuilds the gain map from that base and the fixed HDR endpoint.
- The [browser measurement](scripts/portfolio-colour.cjs) compares the actual AVIF and the fixed reference on an sRGB Chromium canvas using D65 CIELAB. The log reports mean decoded minus reference values in Lab units. Negative Δa\* indicates extra green and positive Δa\* indicates extra magenta. Negative Δb\* indicates extra blue and positive Δb\* indicates extra yellow. Each absolute mean shift must be at most 0.20 per axis for the whole image and each qualifying region. Near-neutrals (reference C\* below 5) and shadows (L\* below 35) qualify separately at 1,024 pixels.
- The [feedback loop](scripts/portfolio_feedback.py) subtracts the signed Cb/Cr error from the previous offsets. If a region fails, it centres a uniform correction between the extreme measured residuals of the frame and failing regions. It dampens overshoot and repeats from the original pair. A match on the first attempt retains zero offsets. A preview over the cap restarts at the next lower base quality with zero offsets. A correction that increases file size must also fit the cap.
- When both the frame and a qualifying region fail on the first size-compliant pass and their measured shifts span more than twice the per-axis tolerance, the shared encoder measures the response of four controls. These are Cb and Cr offsets at grey and at a source RGB channel spread of 32/255 or more. The converter interpolates continuously between the two pairs using the original pixel colour, with the same mapping at every image location. Four bounded probe encodes measure the effect on frame, neutral and shadow Lab errors. The controller fits the next correction to those measured responses. An estimate can only suggest the next attempt. The actual encoded file must pass every browser colour and byte check. The receipt records the controller and the applied offsets in Cb, Cr, grey Cb, grey Cr order. Earlier receipts replay with their original uniform controller.
- The loop stops without delivering a candidate on a tool failure, an invalid measurement, a stalled correction, an offset beyond ±8 ten-bit codes or eight unsuccessful attempts at a given quality, including the response probes. These safety bounds prevent runaway corrections. Inspect the source, ICC, range, matrix, transfer, alignment and grade before retrying. Do not relax the colour threshold, change a compliant quality, invent a local grade or publish a rejected pass.
- After two uniform corrections, one measured region may have moved past its reference on an axis while another still exceeds tolerance in its original direction on the same axis. The encoder can then use its four regional response probes within the existing eight attempts. A receipt records `opposedRegionProbe` when this occurs. Earlier receipts retain their original feedback decisions.
- The producer records the final `colourCheck` and every preceding measurement, quality and byte count in `colourFeedback`. The gate replays the decisions including zero starts, cumulative offsets and quality changes. It binds the result to the source, reference, dimensions and final bytes. Pages independently decodes the changed AVIF and checks its mean against the recorded reference. Private reference pixels and regional measurements are compared locally.

The owner accepted the existing Spy Base bytes at [bf216f5](https://github.com/DigitalShamans/portfolio-media/commit/bf216f5ff8820947a6e489872a51f58ca84669b7). This acceptance is limited to the exact previously recorded files during a historical audit. Every replacement, including a future Spy Base encode, must pass the new gate.

The current feedback controller also checks the first uniform correction for a newly failing region. If a previously compliant neutral or shadow region crosses the colour limit, the encoder measures the four chroma responses around that actual correction. All passes count toward the same eight-attempt limit. Each lower quality starts from zero again. The receipt identifies the controller version so earlier decisions can be replayed.

On flat colours, two nearby corrections can make the browser jump over the target RGB value. After six measured misses at a compliant size, controller v3 can interpolate corrections from two earlier encodes at that quality. Every corresponding offset must be within four 10-bit chroma codes of the other. The controller chooses a proportion only when the measured responses predict that the whole frame and every qualifying region will fit within 80% of the existing tolerance. An ordered grid distributes the two corrections over 8-pixel blocks before rounding the original chroma. Luma, the SDR reference and the HDR endpoint stay fixed. A subsequent estimate uses the actual measured result of the mixture. The ordinary browser check and eight-pass limit still govern delivery. The receipt records the two measured settings and their proportion for replay. Review smooth areas at native resolution for any visible pattern as part of the existing visual check.

The base converter limits each signed correction to the sRGB range of the original pixel. It calculates the RGB displacement at constant BT.709 luma and scales both chroma offsets by the largest fraction that keeps all three channels in range. This preserves exact black and white and the direction of the correction at the edge of the gamut. The receipt records `chromaGamut: "source-srgb"`. The browser still measures the actual lossy output.

Fine neutral detail can pick up colour from an adjacent surface during compression. On the first decode at each quality, the encoder checks whether the frame exceeds tolerance on an axis, the shadows pass on that axis, and the neutral cast has the same sign as the frame and exceeds its magnitude by more than twice the tolerance. If the four regional probes run for that image, they interpolate the correction pairs using the original pixel's D65 CIELAB chroma. The grey response extends through C* 10 so it also reaches low-chroma colours that bleed into fine detail. A smooth transition reaches the chromatic endpoint at C* 20. The same colour response applies throughout the image. The browser continues to measure the original C* below 5 population. The receipt records `regionalChromaWeight` as `d65-10-20` when these probes are used at the accepted quality. Replay verifies the initial measurement and the probes. The byte limit, colour tolerance, eight-pass limit and HDR endpoint still apply.

When both regions qualify, check the first size-compliant decode at each quality for a stronger shadow cast. On either axis the shadow shift must have the same sign as the frame and exceed its magnitude by more than 0.20 Lab units, with the neutral and frame shifts less than 0.20 apart. The four response probes then measure dark and light areas separately. Use the dark correction up to L* 35, interpolate smoothly in L* calculated from linear luminance, and reach the light correction at L* 55. Record `shadow-l35-55` in `regionalChromaWeight` when used at the accepted quality.

If seven attempts including the regional probes have failed and the last attempt was unblended, the final attempt can use two measured corrections predicted to stay within 95% of the limit in all regions. At native size, retain the finer 8-pixel pattern when the fit meets the 80% criterion and at least one pair of corresponding offsets differs by a full chroma code or more. Otherwise use `ordered-chroma-blocks-64` to preserve small corrections that compression would discard in an 8-pixel block. Inspect flat colours at full resolution for visible patterns. Record either adaptive decision with `colourFeedback.adaptiveRegions` for replay. Earlier receipts retain their original decisions. Every result still requires an actual browser decode within 0.20 Lab units on each axis for the frame and both qualifying regions, the same size check and a maximum of eight attempts at each quality.

## Recovering an interrupted or failed encode

Preserve the failed job and its private `.portfolio-avif-checkpoints` folder next to the requested output. Retry the same artwork and tier at the same output path. The encoder starts its decisions at Q89 and can reuse the exact bytes of completed passes when the source identity, target, reference, HDR endpoint, base samples, chroma offsets, encoder command and tool identities match. It verifies the saved candidate's hash and performs a fresh decode and browser measurement under the current controller before using that pass. A missing, incomplete, corrupt or incompatible checkpoint requires that pass to be encoded again. Keep the final byte, colour, visual and publication checks. Keep checkpoints off both delivery hosts. Record retry progress as attempts on one artwork, separately from the number of artworks complete.

## Preview file limit

Each included 2560 preview must be **at most 450,000 actual file bytes** including metadata. Measure AVIF and WebP independently for each artwork, including comparisons and additional images. A file of 450,000 bytes passes. A file of 450,001 bytes fails regardless of other sizes. Averages are informational. There are no outlier exceptions. Native 4K files have no byte limit.

Start AVIF at Q89 SDR base and WebP at Q92. If a preview exceeds the cap, lower only that file’s AVIF SDR base quality or WebP quality until it fits. This routine adjustment requires no further owner approval. Leave every other setting unchanged, including Q60 gain maps, AVIF speed 0 at both sizes, WebP method 6, the embedded sRGB ICC profile and Lanczos resizing. Do not tune a compliant counterpart or apply preview reductions to 4K.

## Release gate

Run the following checks on the actual files with libavif 1.4.2. Supply `--decoder <path-to-avifdec>` locally or use the pinned Linux download in CI.

1. For a complete gallery audit before committing, run `python .github/scripts/validate-portfolio-renditions.py --gallery <slug>`.
2. On the publication commit, run `python .github/scripts/validate-portfolio-renditions.py --base <last-published-commit>`. The Pages action also compares the release to the live deployment. For an incremental publication, measure both preview formats of the artwork being changed, including its comparison or additional image when that image itself changes. Resolve shared references to the owner. Never require an unrelated download or block one UUID on another UUID's unchanged preview. An explicit gallery audit still reports every violation. Metadata-only changes do not recertify unchanged galleries.
3. Check source identities against approved originals and the active replacement revision. Verify both portfolio routes and byte delivery after deployment.

## Encoding evidence

Store receipts in `_data/rendition-receipts/<gallery>.json` with the policy ID in `specification`. Key `files` by gallery-relative path, for example `1440p/example.avif`. Every changed rendition needs its artwork UUID, SHA-256, actual byte count, source Git blob and revision, source and output dimensions, and actual encoder recipe. Output bytes cannot reliably identify encoder quality or speed. Retain the encoding record. For byte-identical reuse, carry forward only verified publisher records identifying the exact source, output and recipe. Never invent settings for legacy files.

- Record AVIF encoder version, speed, base and map qualities, depth, chroma, base range and CICP, map downscaling, and resize mode. Record the HDR source, SHA-256, CICP and, for derived grades, the highlight target and reference white.
- Record WebP quality, method, resize and ICC. For either tuned format, include measured byte counts keyed by quality under `tuning.attempts`. Show that the initial quality exceeded the limit and that the final measurement matches the delivered file.
- Verify SDR and HDR properties, colour, map dimensions, UUIDs, order, independent WebP and approved JPG fallbacks, and exact file hashes. Report the maximum and mean per preview format. Block publication on any failure.
- The private legacy publisher may reuse unchanged bytes. It must stop before producing or uploading new public previews until it supports this specification. Preserve protected media and unpublished originals.

## Updating a gallery that still has JPG and WebP pairs

A gallery may contain both complete adaptive sets and older JPG and WebP pairs while PNG masters are being supplied. A push of a listed master requests automatic conversion and publication of that artwork. A successful comparison requires no separate approval file. Keep the existing listing and access restrictions.

For incremental publication the validator checks the previous published revision. An untouched JPG and WebP pair may remain in place only if its UUID, name, original, owner and delivery revision remain unchanged and neither revision contains an AVIF mapping or AVIF receipt for it. Never recreate an old pair by removing an AVIF. The validator measures WebP and AVIF separately for every affected artwork. Older untouched files retain their existing delivery without gaining new certification.

A size-only repair may replace an existing oversized WebP from the exact JPG already delivered, preserving that JPG and its revision. Record the prior WebP Git blob in repairOf and the original delivery revision in jpgRevision. Check the source against the live JPG and apply the normal WebP recipe, byte limit, image comparison and complete WebP receipt. This repair confers no AVIF certification. A new or replaced master requires a full set. A complete adaptive gallery audit still requires all adaptive files and receipts. The fixed Props and Firearms snapshot below is unchanged.

## Props and Firearms during PNG migration

The owner retained 22 Props and 12 Firearms placements that lack PNG sources at revision
`75b4445`. The snapshot in `legacy-jpg-webp.json` pins their existing UUIDs, names, WebP
SHA-256, JPG blobs, sizes and delivery revisions. These unchanged legacy pairs remain
available without AVIF certification. The eight oversized previews were repaired under
the size-only rule above, with the original JPG, revision and UUID pinned. A repair
must prove the previous WebP matches its pin and check the new preview normally.
Do not add entries or use this exception for edits. Any artwork replacement must supply the
full validated set. Shared placements, AVIF routes and receipts always use normal checks.

The former Props tower, pontoon jack and boat hoist previews belong to separate catalogue records with different framing. Preserve those existing public WebPs by their original UUID, path and SHA-256 in `retainedPreviews`. Only the Phantom artwork UUID and its approved files supply the listed placement. A duplicate of the shared preview, a changed file or an absent catalogue association fails validation.

### Shared artwork awaiting conversion

Use the single preview path registered against the UUID in artworks.json to find the storage gallery and original stem. The private sourcePng field registers a different PNG filename when needed. A previous conversion or a matching hash cannot choose the master. Each gallery manifest selects UUIDs and the portfolio applies its exclusions. Do not copy these associations into gallery_delivery.json. Its artwork_exceptions preserve only exact fallback and distinct crop proofs. Confirm the JPG delivery revision, source and previous preview bytes in every placement before removing a duplicate. A preview already repaired from that JPG can replace its identical earlier copy when the receipt identifies those exact previous bytes. Leave different crops, other catalogue records and protected art untouched. Reuse the owner's checked WebP until the first complete conversion. Publication checks must still reject a missing previously delivered AVIF, a changed source without its required renditions or an oversized owner preview.

## Artwork placement

Read each gallery's actual selections, including comparison images and additional
images, using the permanent catalogue UUID. Apply the route's Studio or Personal
selection and exclusions. Do not maintain a second gallery membership list.
A storage folder can supply an approved file even when its own page does not
display the artwork. A file with no public selection must never gain public access.
Validate the registered public original, UUID, exact filename, owner and all active
links. Never infer a new permission from a matching filename or copy a shared file.

Preserve the exact HDR file SHA-256. For new derived grades, record
`hdrSamplesSha256` over the width and height as big-endian unsigned 32-bit
integers followed by the row-major big-endian RGB16 samples. Compare this exact
digest on replay so different PNG compressors do not change the result.
Supplied HDR masters and historical jobs without this field require the original
file digest. Always compare decoded SDR and HDR images and both fallbacks.
