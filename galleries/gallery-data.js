'use strict';

const GalleryData = (() => {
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

  function parse(text, availableFiles) {
    let entries;
    try {
      entries = JSON.parse(text);
    } catch {
      throw new Error('gallery.json is not valid JSON.');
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
    return entries;
  }

  return { isArtworkId, isImageName, images, parse };
})();
