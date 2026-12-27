// Captions belong to the gallery row. A variant can supply its own wording.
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
  function showCaption(shot, text, choices = []) {
    const host = shot.closest('.shot-entry') ?? shot;
    const row = shot.closest('.gallery-asset') ?? host;
    if (row.nextElementSibling?.classList.contains('shot--joined-above')) text = '';
    let caption = host.querySelector('.shot-caption');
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
      host.append(caption);
      shot.setAttribute('aria-describedby', descriptions.join(' '));
      if (choices.length > 1) {
        for (const choice of choices) {
          const line = document.createElement('span');
          line.textContent = choice;
          caption.append(line);
        }
      }
    }
    if (choices.length > 1) {
      for (const line of caption.children) {
        line.setAttribute('aria-hidden', String(line.textContent !== text));
      }
    } else if (caption.textContent !== text) {
      caption.textContent = text;
    }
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
  if (!ready) {
    bindLegacy();
    return;
  }
  let catalogue = Promise.resolve({});
  if (typeof PortfolioMetadata !== 'undefined') {
    if (access) catalogue = PortfolioMetadata.loadProtectedArtworkCatalogue(access, ready);
    else if (catalogueUrl) catalogue = PortfolioMetadata.loadArtworkCatalogue(catalogueUrl);
  }
  void Promise.all([ready, catalogue.catch(() => ({}))])
    .then(([rendered, records]) => {
      if (!rendered?.items?.length) { bindLegacy(); return; }
      const mounts = rendered.items.map((item, index) => {
        const texts = item.filenames.map((filename, variant) => {
          const id = rendered.entries[index]?.artworkIds?.[variant];
          const record = id && Object.hasOwn(records, id) ? records[id] : undefined;
          const saved = typeof record?.caption === 'string' ? record.caption : '';
          if (saved.trim()) return saved;
          if (record?.fieldOrigins?.caption?.source !== 'manual') return captions.get(filename);
        });
        const choices = [...new Set(texts.filter(Boolean))];
        function update() {
          if (access && !access.isActive()) return;
          showCaption(item.link, texts[item.visibleVariant ?? 0] || choices[0], choices);
        }
        if (choices.length > 1) item.link.addEventListener('gallery-artworkchange', update);
        return update;
      });
      const mountRows = () => mounts.forEach(update => update());
      mountRows();
      if (rendered.items.some(item => item.element?.classList.contains('shot--joined-above'))) {
        observeRows(mountRows);
      }
    }).catch(bindLegacy);
})();
