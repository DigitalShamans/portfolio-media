'use strict';

const GalleryData = (() => {
  const maximumComparisonImages = 10;

  function isArtworkId(value) {
    return typeof value === 'string' && value.length === 36 &&
      /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value) &&
      value !== '00000000-0000-0000-0000-000000000000';
  }

  function isImageName(name) {
    return typeof name === 'string' &&
      !/[\\/\x00-\x1f]/.test(name) &&
      /\.(jpe?g|png|webp|avif|gif)$/i.test(name);
  }

  function images(entry) {
    const names = [entry.image];
    if (entry.compare != null) names.push(entry.compare);
    return names.concat(entry.additionalImages ?? []);
  }

  function parseDocument(text, availableFiles) {
    let document;
    try {
      document = JSON.parse(text.replace(/^\uFEFF/, ''));
    } catch {
      throw new Error('gallery.json is not valid JSON.');
    }
    const legacy = Array.isArray(document);
    const { items: entries, ...metadata } = legacy ? { items: document } : document ?? {};
    if (!legacy && (metadata.schemaVersion !== 1 || !isArtworkId(metadata.galleryId) ||
        typeof metadata.title !== 'string' || !metadata.title.trim() ||
        typeof metadata.slug !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(metadata.slug) ||
        (metadata.description != null && typeof metadata.description !== 'string'))) {
      throw new Error('gallery.json requires a supported schema version, gallery ID, title and slug.');
    }
    if (!Array.isArray(entries) || entries.length === 0) {
      throw new Error('gallery.json must contain at least one image.');
    }

    const used = new Set();
    const usedArtworkIds = new Set();
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        throw new Error('Each gallery entry must contain an image filename.');
      }
      const additional = entry.additionalImages ?? [];
      if (!Array.isArray(additional) || (additional.length > 0 && entry.compare == null)) {
        throw new Error('List additional images in order after the primary and comparison images.');
      }
      const names = images(entry);
      if (names.length > maximumComparisonImages) {
        throw new Error('A gallery comparison supports up to ' + maximumComparisonImages + ' images.');
      }
      for (const name of names) {
        if (!isImageName(name)) throw new Error('Use image filenames from this gallery folder.');
        if (used.has(name)) throw new Error('Image appears more than once: ' + name);
        if (availableFiles && !availableFiles.has(name)) throw new Error('Missing gallery image: ' + name);
        used.add(name);
      }
      if (entry.artworkIds !== undefined) {
        if (!Array.isArray(entry.artworkIds) || entry.artworkIds.length !== names.length) {
          throw new Error('List one artwork ID or null for each gallery image in order.');
        }
        for (const id of entry.artworkIds) {
          if (id === null) continue;
          if (!isArtworkId(id)) throw new Error('Artwork IDs must be nonzero lowercase UUIDs.');
          if (usedArtworkIds.has(id)) throw new Error('Artwork ID appears more than once: ' + id);
          usedArtworkIds.add(id);
        }
      }
    }
    return { entries, metadata };
  }

  function parse(text, availableFiles) {
    return parseDocument(text, availableFiles).entries;
  }

  function serialize(entries, source) {
    const original = source && JSON.parse(source.replace(/^\uFEFF/, ''));
    const value = original && !Array.isArray(original) ? { ...original, items: entries } : entries;
    return JSON.stringify(value, null, 2) + '\n';
  }

  return { isArtworkId, isImageName, images, parse, parseDocument, serialize };
})();
