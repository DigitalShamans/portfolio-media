'use strict';

const GalleryResolution = (() => {
  const settings = document.documentElement.dataset;
  const wide = window.matchMedia(settings.gallery4kMedia);
  const originalsOrigin = settings.galleryOriginalsOrigin;
  const originalsRevision = settings.galleryOriginalsRevision;
  const localImages = settings.galleryLocalImages === 'true';
  const sitePreviews = settings.gallerySitePreviews === 'true';
  const allowsPublishedOriginals = !sitePreviews || settings.galleryApprovedOriginals === 'true';
  const imageTimeout = 12_000;
  const revisionPattern = /^[a-f0-9]{40}$/;
  let galleryRevisions = {};
  try {
    const parsed = JSON.parse(settings.galleryOriginalsGalleryRevisions || '{}');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) galleryRevisions = parsed;
  } catch { /* Older pages can continue using their existing media revision. */ }

  function current() {
    return !sitePreviews && wide.matches ? '4k' : '1440p';
  }

  function webpUrl(url) {
    const split = url.pathname.lastIndexOf('/') + 1;
    const filename = url.pathname.slice(split).replace(/\.[^/.]+$/, '.webp');
    url.pathname = url.pathname.slice(0, split) + '1440p/' + filename;
    const revision = settings.galleryWebpRevision;
    if (revision) url.searchParams.set('webp', revision);
    return url.href;
  }

  function select(files, resolution = current(), avifSupported = true) {
    const base = settings.galleryBaseUrl || '';
    const resolve = path => new URL(path.startsWith('/') ? base + path : path, document.baseURI).href;
    const preview = avifSupported ? ['avif', 'preview'] : ['preview'];
    const full = !allowsPublishedOriginals ? [] : avifSupported ? ['originalAvif', 'original'] : ['original'];
    const order = resolution === '4k' ? [...full, ...preview] : [...preview, ...full];
    const candidates = [];
    for (const kind of order) {
      if (!files[kind]) continue;
      const url = resolve(files[kind]);
      if (!candidates.some(candidate => candidate.url === url)) candidates.push({ url, kind });
    }
    return { url: candidates[0]?.url, fallbackUrl: candidates[1]?.url, candidates };
  }

  function publicImageSource(original, resolution, published, avifSupported = true) {
    if (published) return select(published, resolution, avifSupported);
    const url = new URL(original, document.baseURI);
    if (localImages) return { url: url.href };
    if (sitePreviews) return { url: webpUrl(url) };
    if (originalsOrigin && originalsRevision && url.origin === new URL(document.baseURI).origin) {
      const match = url.pathname.match(/\/galleries\/([a-z0-9-]+)\/([A-Za-z0-9_.-]+\.jpe?g)$/i);
      if (match) {
        const [, gallery, filename] = match;
        const override = galleryRevisions[gallery];
        const revision = revisionPattern.test(override || '') ? override : originalsRevision;
        return select({
          original: `${originalsOrigin}/public-media/${revision}/${gallery}/${filename}`,
          preview: webpUrl(url),
        }, resolution);
      }
    }
    return { url: resolution === '1440p' ? webpUrl(url) : url.href };
  }

  function publicImageUrl(original, resolution, published) {
    return publicImageSource(original, resolution, published).url;
  }

  return { current, select, publicImageSource, publicImageUrl, imageTimeout };
})();
