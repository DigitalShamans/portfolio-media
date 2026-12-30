'use strict';

const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { appendFileSync, existsSync, readFileSync, writeFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { runInNewContext } = require('node:vm');

const root = resolve(__dirname, '../..');
const delivery = JSON.parse(readFileSync(resolve(root, '_data/gallery_delivery.json'), 'utf8'));
const sitePreviews = delivery.public_mode === 'site-previews';
const serviceOrigin = sitePreviews ? null : new URL(delivery.service_origin);
if ((serviceOrigin && (serviceOrigin.protocol !== 'https:' || serviceOrigin.origin !== delivery.service_origin)) ||
    (delivery.revision !== null && !/^[a-f0-9]{40}$/.test(delivery.revision || ''))) {
  throw new Error('Gallery delivery requires an HTTPS service origin and an immutable revision or null.');
}
const remoteOriginals = delivery.revision !== null;
const approved = remoteOriginals
  ? JSON.parse(readFileSync(resolve(root, '_data/public-gallery-originals.json'), 'utf8')).galleries
  : null;
const parserPath = resolve(root, 'galleries/gallery-data.js');
const parserSource = readFileSync(parserPath, 'utf8');
const GalleryData = runInNewContext(parserSource + '\nGalleryData', {}, { filename: parserPath });
// Use Git's paths so a case-insensitive checkout cannot hide a spelling mismatch.
const trackedPaths = execFileSync('git', ['ls-tree', '-r', '-z', '--name-only', 'HEAD'], {
  cwd: root,
  encoding: 'utf8',
}).split('\0');
if (trackedPaths.some(path => /^(?:artur\/)?galleries\/hb-rzstart\/(?:.*\/)?(?:gallery\.json|.*\.(?:jpe?g|png|webp|avif|gif))$/i.test(path))) {
  throw new Error('Remove protected RZ Start gallery files from the public source.');
}
const pagePaths = trackedPaths.filter(path => /\.(?:html?|md|markdown|mkdown|mdown|mkdn|mkd)$/i.test(path));
const publicFolders = JSON.parse(execFileSync('ruby', [resolve(__dirname, 'public-gallery-folders.rb')], {
  cwd: root,
  input: pagePaths.join('\0'),
  encoding: 'utf8',
}));
const cataloguePath = resolve(root, 'artworks.json');

function readArtworkCatalogue() {
  const document = JSON.parse(readFileSync(cataloguePath, 'utf8'));
  if (document?.schemaVersion !== 1 || !document.artworks || Array.isArray(document.artworks) ||
      typeof document.artworks !== 'object') throw new Error('Invalid public artwork catalogue.');
  for (const [id, record] of Object.entries(document.artworks)) {
    if (!GalleryData.isArtworkId(id) || !record || typeof record !== 'object' || Array.isArray(record)) {
      throw new Error(`Invalid public artwork record: ${id}.`);
    }
    if ([record, record.fieldOrigins ?? {}, record.proposals ?? {}].some(fields =>
      ['notes', 'publicNotes', 'privateNotes'].some(field => Object.hasOwn(fields, field)))) {
      throw new Error(`Artwork ${id} has a retired notes field in the public catalogue.`);
    }
    for (const field of ['title', 'description']) {
      if (record[field] != null && typeof record[field] !== 'string') {
        throw new Error(`Artwork ${id} has a non-text ${field}.`);
      }
    }
    if (record.genre != null && (!Array.isArray(record.genre) || record.genre.some(value => typeof value !== 'string'))) {
      throw new Error(`Artwork ${id} genre must be a list of text values.`);
    }
    if (record.media !== undefined && !Array.isArray(record.media)) {
      throw new Error(`Artwork ${id} media must be an array.`);
    }
    for (const source of record.media ?? []) {
      const url = source?.url;
      if (typeof url !== 'string' || /[\x00-\x1f\\]/.test(url)) {
        throw new Error(`Artwork ${id} needs a published media URL.`);
      }
      const target = new URL(url, 'https://digitalshamans.co.uk');
      const parts = target.pathname.split('/');
      const filename = decodeURIComponent(parts.at(-1));
      const local = parts.length === 4 && localImages.get(parts[2])?.names.has(decodeURIComponent(parts[3]));
      const publicPreview = url.startsWith('/galleries/') && target.origin === 'https://digitalshamans.co.uk' &&
        publicFolders.includes(parts[2]) && (local || (
          (!sitePreviews || (source.role === 'preview' && parts.length === 5 && parts[3] === '1440p')) &&
          (trackedPaths.includes(decodeURIComponent(target.pathname.slice(1))) ||
           (source.role === 'preview' && parts.length === 5 && parts[3] === '1440p' &&
            GalleryData.isImageName(filename) && filename.endsWith('.webp')))));
      const publicProjectPreview = source.role === 'preview' && url.startsWith('/projects/') &&
        target.origin === 'https://digitalshamans.co.uk' && target.pathname.startsWith('/projects/') &&
        GalleryData.isImageName(decodeURIComponent(parts.at(-1))) &&
        trackedPaths.includes(decodeURIComponent(target.pathname.slice(1)));
      const publicOriginal = !sitePreviews && target.origin === serviceOrigin.origin &&
        ['public-media', 'public-replacements'].includes(parts[1]) &&
        !parts.some(part => ['hb-rzstart', 'protected'].includes(part.toLowerCase()));
      if (!publicPreview && !publicProjectPreview && !publicOriginal) throw new Error(`Artwork ${id} has a non-public media URL.`);
    }
  }
  return document.artworks;
}

const galleryIdentities = new Set();
const localGalleries = delivery.local_galleries ?? {};
if (typeof localGalleries !== 'object' || Array.isArray(localGalleries) ||
    Object.entries(localGalleries).some(([folder, directory]) =>
      !publicFolders.includes(folder) || typeof directory !== 'string' ||
      !/^[a-z0-9_-]+(?:\/[a-z0-9_-]+)*$/i.test(directory))) {
  throw new Error('Local gallery sources must name a public gallery and a repository directory.');
}
const localImages = new Map();
for (const [folder, directory] of Object.entries(localGalleries)) {
  const names = new Set();
  const normalized = new Set();
  const ambiguous = new Set();
  for (const file of trackedPaths) {
    if (!file.startsWith(directory + '/')) continue;
    const name = file.split('/').pop();
    if (!GalleryData.isImageName(name)) continue;
    const key = name.toLowerCase();
    if (normalized.has(key)) ambiguous.add(key);
    normalized.add(key);
    names.add(name);
  }
  localImages.set(folder, { names, ambiguous });
}
const artworkRecords = existsSync(cataloguePath) ? readArtworkCatalogue() : null;

// Use the same UUID-bound preview as shared_artworks.catalogue_owner. Folder
// membership alone can never authorize a different gallery's original.
function registeredOwner(folder, name, uid) {
  if (!artworkRecords || !uid) return folder;
  const stem = name.replace(/\.[^.]+$/, '');
  const owners = new Set();
  for (const media of artworkRecords[uid]?.media ?? []) {
    if (media.role !== 'preview') continue;
    const match = /^\/galleries\/([a-z0-9-]+)\/1440p\/([^/]+)\.webp$/.exec(media.url.split('?')[0]);
    if (match && match[2] === stem) owners.add(match[1]);
  }
  if (owners.size !== 1) throw new Error('Missing or ambiguous registered preview for ' + uid);
  const [owner] = owners;
  if (['hb-rzstart', 'protected', 'branding'].includes(owner)) throw new Error('Restricted original owner.');
  return owner;
}
if (delivery.gallery_revisions !== undefined) {
  const revisions = delivery.gallery_revisions;
  if (!revisions || typeof revisions !== 'object' || Array.isArray(revisions) ||
      Object.entries(revisions).some(([folder, revision]) =>
        !publicFolders.includes(folder) || !/^[a-f0-9]{40}$/.test(revision || ''))) {
    throw new Error('Gallery revision overrides must name a public gallery and an immutable 40-character revision.');
  }
}
const filesByFolder = new Map(publicFolders.map(folder => [folder, new Set()]));
const previewsByFolder = new Map(publicFolders.map(folder => [folder, new Set()]));
const fullAvifsByFolder = new Map(publicFolders.map(folder => [folder, new Set()]));
const siteOriginalGalleries = delivery.site_original_galleries ?? [];
if (!Array.isArray(siteOriginalGalleries) || siteOriginalGalleries.some(folder =>
    !publicFolders.includes(folder) || localImages.has(folder))) {
  throw new Error('On-site 4K originals must belong to a public gallery with generated previews.');
}
const siteOriginalsByFolder = new Map(siteOriginalGalleries.map(folder => [folder, new Set()]));
for (const path of trackedPaths) {
  const parts = path.split('/');
  if (parts[0] !== 'galleries' || !existsSync(resolve(root, path))) continue;
  if (parts.length === 3) filesByFolder.get(parts[1])?.add(parts[2]);
  if (parts.length === 4 && parts[2] === '1440p') {
    previewsByFolder.get(parts[1])?.add(parts[3]);
  }
  if (parts.length === 4 && parts[2] === '4k') {
    if (!parts[3].endsWith('.avif')) siteOriginalsByFolder.get(parts[1])?.add(parts[3]);
    else {
      const artworkId = parts[3].slice(0, -5);
      if (!GalleryData.isArtworkId(artworkId)) throw new Error(`Name the 4K AVIF after its gallery artwork ID: ${path}`);
      fullAvifsByFolder.get(parts[1])?.add(artworkId);
    }
  }
}

function describeFailure(text, files, message) {
  const missing = 'Missing gallery image: ';
  if (message.startsWith(missing)) {
    const name = message.slice(missing.length);
    const caseMatch = [...files].find(file => file.toLowerCase() === name.toLowerCase());
    return caseMatch
      ? `${message}. Use the exact tracked filename "${caseMatch}" (case matters).`
      : `${message}. Correct the filename or add the image to Git in this gallery folder.`;
  }
  if (message.startsWith('Image appears more than once: ')) {
    return `${message}. Keep only one reference across primary images and variants.`;
  }

  // The shared parser reports the rule that failed. Locate an invalid entry for the build log.
  let entries;
  try {
    const document = JSON.parse(text);
    entries = Array.isArray(document) ? document : document?.items;
  } catch (error) {
    return `${message} Fix the JSON syntax: ${error.message}`;
  }
  const index = Array.isArray(entries) ? entries.findIndex(entry => {
    try {
      GalleryData.parse(JSON.stringify([entry]), files);
      return false;
    } catch (error) {
      return error.message === message;
    }
  }) : -1;
  return index < 0 ? message : `Entry ${index + 1}: ${message}`;
}

function validateManifest(folder, files, text) {
  const parsed = GalleryData.parseDocument(text);
  const metadata = parsed.metadata;
  if (metadata.schemaVersion && metadata.slug !== folder) throw new Error('The gallery slug must match its public folder.');
  if (artworkRecords) {
    const missing = parsed.entries.flatMap(row => row.artworkIds ?? []).filter(id => id && !Object.hasOwn(artworkRecords, id));
    if (missing.length) {
      console.warn(`Artwork descriptions are pending in ${folder} for ${missing.length} UUID(s).`);
    }
  }
  const local = localImages.get(folder);
  if (local) {
    const entries = GalleryData.parse(text, local.names);
    const conflict = entries.flatMap(GalleryData.images).find(name => local.ambiguous.has(name.toLowerCase()));
    if (conflict) throw new Error(`Ambiguous image filename in ${localGalleries[folder]}: ${conflict}.`);
    return entries;
  }
  const entries = parsed.entries;
  const filenames = entries.flatMap(GalleryData.images);
  // Approval describes the available inventory while the manifest selects what to show.
  if (remoteOriginals) {
    const siteOriginals = siteOriginalsByFolder.get(folder) ?? [];
    const unavailable = [];
    for (const entry of entries) {
      for (const [index, name] of GalleryData.images(entry).entries()) {
        const owner = registeredOwner(folder, name, entry.artworkIds?.[index]);
        if (!Object.hasOwn(approved[owner] ?? {}, name)) unavailable.push(name);
      }
    }
    for (const name of siteOriginals) {
      if (!Object.hasOwn(approved[folder] ?? {}, name)) unavailable.push(name);
    }
    if (unavailable.length) {
      throw new Error(`The gallery references an image outside the approved originals for this media revision: ${unavailable.join(', ')}.`);
    }
  }
  const previewNames = new Set();
  const previews = previewsByFolder.get(folder);
  const siteOriginals = siteOriginalsByFolder.get(folder);
  const gatewayOriginals = !siteOriginals && (delivery.public_originals_origin || (remoteOriginals && !sitePreviews));
  const allowsFullSize = siteOriginals || delivery.public_originals_origin || !sitePreviews;
  for (const entry of entries) {
    for (const [index, filename] of GalleryData.images(entry).entries()) {
      if (remoteOriginals && (!/^[a-z0-9-]+$/.test(folder) || !/^[A-Za-z0-9_.-]+\.jpe?g$/i.test(filename))) {
        throw new Error(`Use a delivery-compatible gallery and JPG filename: ${folder}/${filename}`);
      }
      const stem = filename.replace(/\.[^.]+$/, '');
      if (previewNames.has(stem)) throw new Error(`More than one original maps to ${stem}.webp.`);
      previewNames.add(stem);
      const original = gatewayOriginals || (siteOriginals ? siteOriginals.has(filename) : !sitePreviews && files.has(filename));
      const fullAvif = allowsFullSize && fullAvifsByFolder.get(folder).has(entry.artworkIds?.[index]);
      if (!original && !fullAvif && !previews.has(stem + '.webp') && !previews.has(stem + '.avif')) {
        throw new Error(`Add an available rendition for ${folder}/${filename}.`);
      }
    }
  }
  return entries;
}

function validateGalleryIdentity(text) {
  const { metadata } = GalleryData.parseDocument(text);
  if (!metadata.galleryId) return;
  if (galleryIdentities.has(metadata.galleryId)) throw new Error(`Duplicate gallery ID: ${metadata.galleryId}.`);
  galleryIdentities.add(metadata.galleryId);
}

async function readPublished(path) {
  const response = await fetch('https://digitalshamans.co.uk/' + path, {
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${path}.`);
  return Buffer.from(await response.arrayBuffer());
}

async function publishedManifest(folder) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(folder)) throw new Error('Invalid gallery path.');
  const page = await readPublished(`galleries/${folder}/?published-manifest=${Date.now()}`);
  const encoded = page.toString('utf8').match(/data-gallery-asset-versions="([^"]+)"/)?.[1] || '{}';
  const version = JSON.parse(encoded.replaceAll('&quot;', '"').replaceAll('&amp;', '&'))['gallery.json'];
  if (!/^[a-f0-9]{40}$/.test(version || '')) throw new Error('The live gallery does not identify a manifest.');
  const payload = await readPublished(`galleries/${folder}/gallery.json?v=${version}`);
  const blob = createHash('sha1').update(`blob ${payload.length}\0`).update(payload).digest('hex');
  if (blob !== version) throw new Error('The live manifest does not match the version advertised by the gallery.');
  return { payload, version };
}

async function main() {
  const keepPublished = process.argv.includes('--keep-published-galleries');
  const heldGalleries = {};
  let failures = 0;
  if (approved && Object.keys(approved).some(folder => !filesByFolder.has(folder))) {
    throw new Error('The approved originals include a folder without a public gallery page.');
  }
  for (const [folder, files] of filesByFolder) {
    const manifest = `galleries/${folder}/gallery.json`;
    const path = resolve(root, manifest);
    if (!files.has('gallery.json')) {
      console.error(`${manifest}: Add and commit the missing gallery.json manifest.`);
      failures++;
      continue;
    }

    let text;
    try {
      text = readFileSync(path, 'utf8').replace(/^\uFEFF/, '');
    } catch (error) {
      console.error(`${manifest}: Cannot read the tracked manifest (${error.code}). Restore it in the checkout.`);
      failures++;
      continue;
    }

    try {
      const entries = validateManifest(folder, files, text);
      validateGalleryIdentity(text);
      console.log(`Validated ${manifest} (${entries.length} entries).`);
    } catch (error) {
      const reason = describeFailure(text, localImages.get(folder)?.names || files, error.message);
      if (keepPublished) {
        try {
          const { payload, version } = await publishedManifest(folder);
          validateManifest(folder, files, payload.toString('utf8').replace(/^\uFEFF/, ''));
          validateGalleryIdentity(payload.toString('utf8'));
          writeFileSync(path, payload);
          heldGalleries[folder] = version;
          const message = `Kept the published gallery. The draft needs attention. ${reason}`;
          const annotation = message.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
          console.warn(`::warning file=${manifest}::${annotation}`);
          if (process.env.GITHUB_STEP_SUMMARY) {
            appendFileSync(process.env.GITHUB_STEP_SUMMARY, `- **${folder}** kept its published manifest. ${reason}\n`);
          }
          continue;
        } catch (fallbackError) {
          console.error(`${manifest}: Cannot reuse the published manifest. ${fallbackError.message}`);
        }
      }
      console.error(`${manifest}: ${reason}`);
      failures++;
    }
  }

  if (failures) {
    console.error(`Gallery validation failed for ${failures} manifest(s). Correct the errors before publishing.`);
    process.exitCode = 1;
    return;
  }
  const statePath = resolve(root, 'gallery-webp-state.json');
  if (keepPublished && existsSync(statePath)) {
    const state = JSON.parse(readFileSync(statePath, 'utf8'));
    state.held_gallery_manifests = heldGalleries;
    writeFileSync(statePath, JSON.stringify(state) + '\n');
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

