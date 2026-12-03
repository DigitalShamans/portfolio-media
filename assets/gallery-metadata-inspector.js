export function enableGalleryMetadataInspector({ catalogueUrl, stylesheetUrl }) {
  const body = document.body;
  const frame = document.querySelector('#viewer-frame');
  let catalogue;
  let selection;

  const stylesReady = stylesheetUrl ? new Promise(resolve => {
    const stylesheet = document.createElement('link');
    stylesheet.rel = 'stylesheet';
    stylesheet.href = stylesheetUrl;
    stylesheet.addEventListener('load', () => resolve(true), { once: true });
    stylesheet.addEventListener('error', () => resolve(false), { once: true });
    document.head.append(stylesheet);
  }) : Promise.resolve(true);

  const panel = document.createElement('aside');
  panel.className = 'gallery-metadata-inspector';
  panel.hidden = true;
  panel.setAttribute('aria-label', 'Artwork metadata');
  panel.innerHTML = `
    <h2>Artwork metadata</h2>
    <div data-inspector-record hidden>
      <h3 data-inspector-title hidden></h3>
      <p data-inspector-description hidden></p>
      <dl data-inspector-fields hidden></dl>
    </div>
    <p role="status" data-inspector-status hidden></p>
    <dl data-inspector-identity hidden></dl>`;
  const identity = panel.querySelector('[data-inspector-identity]');
  const status = panel.querySelector('[data-inspector-status]');
  const record = panel.querySelector('[data-inspector-record]');
  const title = panel.querySelector('[data-inspector-title]');
  const description = panel.querySelector('[data-inspector-description]');
  const facts = panel.querySelector('[data-inspector-fields]');

  function showStatus(message) {
    status.textContent = message;
    status.hidden = !message;
  }

  function showFields(list, fields) {
    list.replaceChildren();
    for (const [label, value] of fields) {
      if (!value) continue;
      const term = document.createElement('dt');
      const description = document.createElement('dd');
      term.textContent = label;
      description.textContent = value;
      list.append(term, description);
    }
    list.hidden = !list.hasChildNodes();
  }

  function text(value) {
    return typeof value === 'string' ? value.trim() : '';
  }

  function terms(values) {
    return Array.isArray(values) ? values.map(text).filter(Boolean).join(', ') : text(values);
  }

  function showText(element, value) {
    element.textContent = text(value);
    element.hidden = !element.textContent;
  }

  function showRecord(artwork) {
    const { width, height } = artwork;
    const hasWidth = Number.isFinite(width) && width > 0;
    const hasHeight = Number.isFinite(height) && height > 0;
    const dimensions = hasWidth && hasHeight ? `${width} × ${height} px` : '';
    const contributors = Array.isArray(artwork.contributors) ? artwork.contributors.map(contributor => {
      const name = text(contributor?.name);
      const role = text(contributor?.role);
      return name && (role ? `${name} (${role})` : name);
    }).filter(Boolean).join(', ') : '';

    showText(title, artwork.title);
    showText(description, artwork.description);
    showFields(facts, [
      ['Dimensions', dimensions],
      ['Width', hasWidth && !hasHeight ? `${width} px` : ''],
      ['Height', hasHeight && !hasWidth ? `${height} px` : ''],
      ['Style', terms(artwork.artStyle)],
      ['Themes', terms(artwork.themes)],
      ['Tags', terms(artwork.tags)],
      ['Contributors', contributors],
    ]);
    record.hidden = title.hidden && description.hidden && facts.hidden;
  }

  async function fetchCatalogue() {
    if (typeof PortfolioMetadata !== 'undefined') return PortfolioMetadata.loadArtworkCatalogue(catalogueUrl);
    const response = await fetch(catalogueUrl, { signal: AbortSignal.timeout(6000) });
    if (!response.ok) throw new Error('Artwork catalogue unavailable.');
    const data = await response.json();
    if (data?.schemaVersion !== 1 || !data.artworks || Array.isArray(data.artworks) ||
        typeof data.artworks !== 'object') throw new Error('Unrecognised artwork catalogue.');
    return data.artworks;
  }

  function loadCatalogue() {
    catalogue ??= fetchCatalogue().catch(error => {
      catalogue = undefined;
      throw error;
    });
    return catalogue;
  }

  function hide() {
    selection = undefined;
    panel.hidden = true;
  }

  async function show(target, displayed, force = false) {
    if (!force && selection?.target === target && selection?.displayed === displayed) return;
    const current = selection = { target, displayed };
    identity.hidden = true;
    record.hidden = true;
    showStatus('Loading artwork metadata…');
    const host = displayed && frame ? frame : body;
    if (panel.parentElement !== host) host.append(panel);
    if (!(await stylesReady) || selection !== current) return;
    panel.hidden = false;

    try {
      const gallery = await window.GalleryViewer?.ready;
      if (selection !== current) return;
      const index = displayed?.index ?? gallery?.items.findIndex(item => item.link === target);
      const item = gallery?.items[index];
      const variant = displayed?.variant ?? item?.visibleVariant ?? 0;
      const filename = displayed?.filename ?? item?.filenames[variant] ?? target.dataset.galleryImage;
      const id = gallery?.entries[index]?.artworkIds?.[variant];
      showFields(identity, [['Image file', filename], ['Artwork ID', id]]);

      if (!id) {
        showStatus('This image has no artwork ID in the gallery.');
        return;
      }
      const artworks = await loadCatalogue();
      if (selection !== current) return;
      if (!Object.hasOwn(artworks, id)) {
        showStatus('This artwork has no public catalogue record.');
        return;
      }
      showRecord(artworks[id]);
      showStatus(record.hidden ? 'This artwork has no descriptive metadata.' : '');
    } catch {
      if (selection === current) showStatus('Could not load artwork metadata. Try hovering again.');
    }
  }

  return { show, hide };
}
