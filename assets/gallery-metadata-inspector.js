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
    <p role="status" data-inspector-status hidden></p>
    <dl data-inspector-record hidden></dl>
    <dl data-inspector-identity hidden></dl>`;
  const identity = panel.querySelector('[data-inspector-identity]');
  const status = panel.querySelector('[data-inspector-status]');
  const record = panel.querySelector('[data-inspector-record]');

  panel.addEventListener('wheel', event => {
    event.stopPropagation();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? panel.clientHeight : 1;
    panel.scrollTop += (event.deltaY || event.deltaX) * unit;
    event.preventDefault();
  }, { passive: false });

  function showStatus(message) {
    status.textContent = message;
    status.hidden = !message;
  }

  function showFields(list, fields) {
    list.replaceChildren();
    for (const [label, value] of fields) {
      const term = document.createElement('dt');
      const description = document.createElement('dd');
      term.textContent = label;
      if (value instanceof Node) {
        description.append(value);
      } else {
        description.textContent = value || 'Not set';
        description.classList.toggle('is-empty', !value);
      }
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

  function fieldLabel(field) {
    if (field === 'url') return 'URL';
    if (field === 'externalLinks') return 'Project links';
    if (field === 'media') return 'Image files';
    return field.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, letter => letter.toUpperCase());
  }

  function valueText(value) {
    if (Array.isArray(value)) return value.map(valueText).filter(Boolean).join(', ');
    if (value && typeof value === 'object') {
      return Object.entries(value).map(([key, item]) => `${fieldLabel(key)}  ${valueText(item) || 'Not set'}`).join('\n');
    }
    return typeof value === 'number' || typeof value === 'boolean' ? String(value) : text(value);
  }

  function details(fields, singular, plural) {
    if (!fields.length) return '';
    const expandable = document.createElement('details');
    const summary = document.createElement('summary');
    const list = document.createElement('dl');
    summary.textContent = singular
      ? `${fields.length} ${fields.length === 1 ? singular : plural}`
      : fields.map(([label]) => label).join(', ');
    showFields(list, fields);
    expandable.append(summary, list);
    return expandable;
  }

  function showRecord(artwork = {}) {
    const pixels = number => Number.isFinite(number) && number > 0 ? `${number} px` : '';
    const contributors = Array.isArray(artwork.contributors) ? artwork.contributors.map(contributor => {
      const name = text(contributor?.name);
      const role = text(contributor?.role);
      return name && (role ? `${name} (${role})` : name);
    }).filter(Boolean).join(', ') : '';
    const links = Array.isArray(artwork.externalLinks) ? artwork.externalLinks.map((link, index) =>
      [text(link?.label) || `Link ${index + 1}`, text(link?.url)]) : [];
    const media = Array.isArray(artwork.media) ? artwork.media.map((file, index) =>
      [fieldLabel(text(file?.role)) || `File ${index + 1}`, text(file?.url)]) : [];
    const sources = Object.entries(artwork.fieldOrigins ?? {}).map(([field, value]) => [fieldLabel(field), valueText(value)]);
    const proposals = Object.entries(artwork.proposals ?? {}).map(([field, value]) => [fieldLabel(field), valueText(value)]);

    showFields(record, [
      ['Title', text(artwork.title)],
      ['Description', text(artwork.description)],
      ['Art style', terms(artwork.artStyle)],
      ['Themes', terms(artwork.themes)],
      ['Tags', terms(artwork.tags)],
      ['Contributors', contributors],
      ['Project links', details(links, 'link', 'links')],
      ['Width', pixels(artwork.width)],
      ['Height', pixels(artwork.height)],
      ['Image files', details(media)],
      ['Metadata sources', details(sources)],
      ['Proposed changes', details(proposals, 'field', 'fields')],
    ]);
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
    panel.scrollTop = 0;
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
        showRecord();
        showStatus('This image has no artwork ID in the gallery.');
        return;
      }
      const artworks = await loadCatalogue();
      if (selection !== current) return;
      if (!Object.hasOwn(artworks, id)) {
        showRecord();
        showStatus('This artwork has no public catalogue record.');
        return;
      }
      showRecord(artworks[id]);
      showStatus('');
    } catch {
      if (selection === current) showStatus('Could not load artwork metadata. Try hovering again.');
    }
  }

  return { show, hide, isHovered: () => !panel.hidden && panel.matches(':hover') };
}
