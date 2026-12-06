export function enableGalleryMetadataInspector({ catalogueUrl, access, stylesheetUrl, onClose }) {
  const body = document.body;
  const viewer = document.querySelector('#viewer');
  const frame = viewer?.querySelector('#viewer-frame');
  let catalogue;
  let selection;
  let pinned = false;
  const noteFields = new Set(['notes', 'publicNotes', 'privateNotes']);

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
    <header class="gallery-metadata-inspector__header">
      <h2>Artwork metadata</h2>
      <button type="button" data-inspector-pin aria-pressed="false">Keep open</button>
      <button type="button" data-inspector-close>Close</button>
    </header>
    <p role="status" data-inspector-status hidden></p>
    <dl data-inspector-record hidden></dl>
    <dl data-inspector-identity hidden></dl>
    <details data-inspector-technical hidden>
      <summary>Technical metadata</summary>
      <dl data-inspector-bookkeeping></dl>
    </details>`;
  const identity = panel.querySelector('[data-inspector-identity]');
  const status = panel.querySelector('[data-inspector-status]');
  const record = panel.querySelector('[data-inspector-record]');
  const technical = panel.querySelector('[data-inspector-technical]');
  const bookkeeping = panel.querySelector('[data-inspector-bookkeeping]');
  const pin = panel.querySelector('[data-inspector-pin]');

  function setPinned(value) {
    pinned = value;
    pin.setAttribute('aria-pressed', String(value));
  }

  pin.addEventListener('click', event => {
    setPinned(!pinned);
    if (!pinned && !(event.ctrlKey && event.shiftKey)) hide();
  });
  panel.querySelector('[data-inspector-close]').addEventListener('click', () => {
    hide();
    onClose?.();
  });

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

  function platforms(artwork) {
    const evidence = artwork.platformEvidence;
    const migrated = evidence && typeof evidence === 'object' && !Array.isArray(evidence);
    const values = [artwork.platforms, migrated ? [] : artwork.workPlatforms].flat().map(text).filter(Boolean);
    const seen = new Set();
    return values.filter(value => {
      const key = value.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).join(', ');
  }

  function fieldLabel(field) {
    if (field === 'url') return 'URL';
    if (field === 'workPlatforms') return 'Platforms (legacy source)';
    if (field === 'externalLinks') return 'Project links';
    if (field === 'media') return 'Image Versions';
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
    const links = typeof PortfolioMetadata === 'undefined' ? [] : PortfolioMetadata.projectLinks(artwork)
      .map(link => [link.label, PortfolioMetadata.createProjectLink(link, link.url)]);
    const media = Array.isArray(artwork.media) ? artwork.media.map((file, index) =>
      [fieldLabel(text(file?.role)) || `File ${index + 1}`, text(file?.url)]) : [];
    const sources = Object.entries(artwork.fieldOrigins ?? {}).filter(([field]) => !noteFields.has(field))
      .map(([field, value]) => [fieldLabel(field), valueText(value)]);
    const proposals = Object.entries(artwork.proposals ?? {}).filter(([field]) => !noteFields.has(field))
      .map(([field, value]) => [fieldLabel(field), valueText(value)]);
    const platformEvidence = Object.entries(artwork.platformEvidence ?? {}).map(([field, value]) =>
      [fieldLabel(field), valueText(value)]);

    showFields(record, [
      ['Title', text(artwork.title)],
      ['Project', text(artwork.project)],
      ['Engine', terms(artwork.engine)],
      ['Genre', terms(artwork.genre)],
      ['Platforms', platforms(artwork)],
      ['Art style', terms(artwork.artStyle)],
      ['Description', text(artwork.description)],
      ['Caption', text(artwork.caption)],
      ['Themes', terms(artwork.themes)],
      ['Tags', terms(artwork.tags)],
      ['Responsibilities', terms(artwork.responsibilities)],
      ['Contributors', contributors],
      ['Project links', details(links, 'link', 'links')],
      ['Width', pixels(artwork.width)],
      ['Height', pixels(artwork.height)],
      ['Image Versions', details(media)],
      ...Object.entries(artwork).filter(([field]) => !noteFields.has(field) && ![
        'title', 'project', 'engine', 'genre', 'platforms', 'workPlatforms', 'artStyle', 'description', 'caption',
        'themes', 'tags', 'responsibilities', 'contributors', 'externalLinks', 'width', 'height', 'media',
        'fieldOrigins', 'proposals', 'platformEvidence',
      ].includes(field)).map(([field, value]) => [fieldLabel(field), valueText(value)]),
    ]);
    showFields(bookkeeping, [
      ['Metadata sources', details(sources)],
      ['Proposed changes', details(proposals, 'field', 'fields')],
      ...(platformEvidence.length ? [['Platform evidence', details(platformEvidence)]] : []),
    ]);
    technical.hidden = false;
  }

  async function fetchCatalogue() {
    if (access) return PortfolioMetadata.loadProtectedArtworkCatalogue(access, window.GalleryViewer?.ready);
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
    setPinned(false);
    selection = undefined;
    panel.hidden = true;
  }

  function moveToViewer(open) {
    const host = open && frame ? frame : body;
    if (panel.parentElement !== host) host.append(panel);
  }

  async function show(target, displayed, { force = false, keepOpen = false } = {}) {
    if (access && !access.isActive()) { hide(); return; }
    if (pinned) return;
    if (keepOpen) setPinned(true);
    if (!force && selection?.target === target && selection?.displayed === displayed) return;
    const current = selection = { target, displayed };
    identity.hidden = true;
    record.hidden = true;
    technical.hidden = true;
    technical.open = false;
    showStatus('Loading artwork metadata…');
    moveToViewer(Boolean(displayed && viewer?.open));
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
      if (access && !access.isActive()) { hide(); return; }
      if (!Object.hasOwn(artworks, id)) {
        showRecord();
        showStatus(access ? 'This artwork has no protected catalogue record.' : 'This artwork has no public catalogue record.');
        return;
      }
      showRecord(artworks[id]);
      showStatus('');
    } catch {
      if (selection === current) showStatus('Could not load artwork metadata. Try hovering again.');
    }
  }

  return {
    show,
    hidePreview() { if (!pinned) hide(); },
    followViewer(open) { if (pinned) moveToViewer(open); },
    isHovered: () => !panel.hidden && panel.matches(':hover'),
  };
}
