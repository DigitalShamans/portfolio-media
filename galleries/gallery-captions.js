// Saved captions follow the visible artwork UUID, with authored captions as a fallback.
(() => {
  const gallery = document.querySelector('.gallery');
  const template = document.querySelector('#gallery-caption-data');
  if (!gallery || !template?.content) return;

  const captions = new Map();
  for (const row of template.content.querySelectorAll('[data-image]')) {
    const filename = row.dataset.image;
    const text = row.textContent;
    if (!filename || !text.trim()) continue;
    captions.set(filename, text);
    captions.set(filename.replace(/\.[^.]+$/, '.webp'), text);
  }
  let sequence = 0;
  function showCaption(shot, text) {
    const row = shot.closest('.gallery-asset') ?? shot;
    if (row.nextElementSibling?.classList.contains('shot--joined-above')) text = '';
    let caption = shot.querySelector('.shot-caption');
    if (!text) {
      if (caption) {
        const descriptions = (shot.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(id => id && id !== caption.id);
        if (descriptions.length) shot.setAttribute('aria-describedby', descriptions.join(' '));
        else shot.removeAttribute('aria-describedby');
        caption.remove();
      }
      return;
    }
    if (!caption) {
      caption = document.createElement('span');
      caption.className = 'shot-caption';
      caption.id = 'gallery-source-caption-' + (++sequence);
      const descriptions = [shot.getAttribute('aria-describedby'), caption.id].filter(Boolean);
      shot.append(caption);
      shot.setAttribute('aria-describedby', descriptions.join(' '));
    }
    caption.textContent = text;
  }

  function mount() {
    for (const shot of gallery.querySelectorAll('.shot')) {
      let filename;
      try {
        const url = new URL(shot.getAttribute('href'), document.baseURI);
        filename = decodeURIComponent(url.pathname.split('/').pop());
      } catch { continue; }
      showCaption(shot, captions.get(filename));
    }
  }

  function observeRows(mountCaptions) {
    if (typeof MutationObserver !== 'undefined') {
      // Observe gallery rows only; adding a caption inside a shot cannot loop.
      new MutationObserver(mountCaptions).observe(gallery, { childList: true });
    }
  }

  function bindLegacy() {
    if (!captions.size) return;
    mount();
    observeRows(mount);
  }

  const catalogueUrl = template.dataset?.artworks;
  const access = globalThis.window?.galleryAccess;
  const ready = globalThis.window?.GalleryViewer?.ready;
  if ((!catalogueUrl && !access) || typeof PortfolioMetadata === 'undefined' || !ready) {
    bindLegacy();
    return;
  }
  const catalogue = access
    ? PortfolioMetadata.loadProtectedArtworkCatalogue(access, ready)
    : PortfolioMetadata.loadArtworkCatalogue(catalogueUrl);
  void Promise.all([ready, catalogue])
    .then(([rendered, records]) => {
      if (!rendered?.items?.length) { bindLegacy(); return; }
      function mountByIdentity() {
        if (access && !access.isActive()) return;
        for (const [index, item] of rendered.items.entries()) {
          const variant = item.visibleVariant ?? 0;
          const id = rendered.entries[index]?.artworkIds?.[variant];
          const record = id && Object.hasOwn(records, id) ? records[id] : undefined;
          const saved = typeof record?.caption === 'string' ? record.caption : '';
          const fallback = captions.get(item.filenames[variant]);
          const caption = saved.trim() ? saved : record?.fieldOrigins?.caption?.source === 'manual' ? '' : fallback;
          showCaption(item.link, caption);
        }
      }
      mountByIdentity();
      if (rendered.items.some(item => item.element?.classList.contains('shot--joined-above'))) {
        observeRows(mountByIdentity);
      }
      gallery.addEventListener('gallery-artworkchange', mountByIdentity);
    }).catch(bindLegacy);
})();
