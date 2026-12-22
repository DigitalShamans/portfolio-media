import { inspectImageBytes } from './gallery-image-specifications.js?v=1';

export function enableGalleryMetadataInspector({ catalogueUrl, access, stylesheetUrl, onClose }) {
  const body = document.body;
  const viewer = document.querySelector('#viewer');
  const frame = viewer?.querySelector('#viewer-frame');
  let catalogue;
  let selection;
  let pinned = false;
  const noteFields = new Set(['notes', 'publicNotes', 'privateNotes']);
  const fileFields = new Set(['width', 'height', 'resolution', 'dimensions', 'aspectratio', 'ratio',
    'colorspace', 'colourspace', 'colorprofile', 'colourprofile', 'iccprofile', 'bitdepth', 'pixeldepth',
    'format', 'filetype', 'sizebytes', 'technicalmetadata', 'technical', 'cicp']);
  const authoredField = field => !noteFields.has(field) && !fileFields.has(field.toLowerCase());
  const assetVersions = JSON.parse(body.dataset.galleryAssetVersions || '{}').images ?? {};
  const measured = new Map();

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
    <details data-inspector-specifications open hidden>
      <summary>Image specifications</summary>
      <div data-inspector-file-specifications></div>
    </details>
    <dl data-inspector-record hidden></dl>
    <dl data-inspector-identity hidden></dl>
    <details data-inspector-technical hidden>
      <summary>Catalogue provenance</summary>
      <dl data-inspector-bookkeeping></dl>
    </details>`;
  const identity = panel.querySelector('[data-inspector-identity]');
  const status = panel.querySelector('[data-inspector-status]');
  const record = panel.querySelector('[data-inspector-record]');
  const specifications = panel.querySelector('[data-inspector-specifications]');
  const fileSpecifications = panel.querySelector('[data-inspector-file-specifications]');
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

  function absoluteUrl(url) {
    if (!url) return '';
    try { return new URL(url, document.baseURI).href; } catch { return ''; }
  }

  function shownUrl(target, displayed) {
    const image = target.querySelector?.('.shot-comparison.is-visible') ?? target.querySelector?.('.shot-primary');
    return absoluteUrl(displayed?.url || image?.currentSrc || image?.src);
  }

  async function measure(url, signal) {
    // A versioned public URL or a protected session's object URL identifies
    // immutable bytes. Never cache specifications of an unversioned file.
    const address = new URL(url);
    const immutable = address.protocol === 'blob:' || /^[a-f0-9]{40,64}$/.test(address.searchParams.get('v') || '') ||
      /\/(?:public-media|public-replacements)\/(?:[a-z0-9-]+\/)?[a-f0-9]{40}\//.test(address.pathname);
    if (immutable && measured.has(url)) return measured.get(url);
    const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]) });
    if (!response.ok) throw new Error('Image file unavailable');
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength > 100_000_000) throw new Error('Image file too large');
    const result = await inspectImageBytes(bytes);
    if (immutable) {
      if (measured.size >= 64) measured.delete(measured.keys().next().value);
      measured.set(url, result);
    }
    return result;
  }

  function displaySpecifications(container, spec) {
    showFields(container, [
      ['File type', spec.format],
      ['Resolution', `${spec.width} × ${spec.height} px`],
      ['Aspect ratio', spec.aspectRatio],
      ['Bit depth', spec.bitDepth ? `${spec.bitDepth} ${spec.depthUnit || 'bits per sample'}` : 'Unavailable'],
      ['Color space', spec.colorSpace || 'Unspecified by file'],
      ['ICC profile', spec.iccProfile || 'None detected'],
    ]);
  }

  async function showFileSpecifications(current, filename) {
    const signal = current.controller.signal;
    const addFile = async (label, resolveUrl) => {
      const section = document.createElement('section');
      const heading = document.createElement('h3');
      const message = document.createElement('p');
      const list = document.createElement('dl');
      heading.textContent = label;
      message.textContent = 'Reading image file…';
      list.hidden = true;
      section.append(heading, message, list);
      fileSpecifications.append(section);
      try {
        const url = absoluteUrl(await resolveUrl());
        if (selection !== current || signal.aborted || (access && !access.isActive())) return;
        if (label === 'Original file' && url === current.url && url) {
          section.remove();
          return;
        }
        if (!url) throw new Error('Image file unavailable');
        const result = await measure(url, signal);
        if (selection !== current || signal.aborted || (access && !access.isActive())) return;
        message.hidden = true;
        displaySpecifications(list, result);
      } catch {
        if (selection === current && !signal.aborted) message.textContent = 'Image specifications unavailable.';
      }
    };
    specifications.hidden = false;
    const versions = assetVersions[filename];
    const original = access ? '' : absoluteUrl(versions?.original || versions?.originalAvif);
    const jobs = [addFile(original && current.url === original ? 'Displayed original' : 'Displayed image',
      () => current.url)];
    if (original && current.url !== original) jobs.push(addFile('Original file', () => original));
    if (access?.image && access.resolution !== '4k' && filename && access.isActive()) {
      jobs.push(addFile('Original file', () => access.image(filename, 'low', '4k')));
    }
    await Promise.all(jobs);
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
    const contributors = Array.isArray(artwork.contributors) ? artwork.contributors.map(contributor => {
      const name = text(contributor?.name);
      const role = text(contributor?.role);
      return name && (role ? `${name} (${role})` : name);
    }).filter(Boolean).join(', ') : '';
    const links = typeof PortfolioMetadata === 'undefined' ? [] : PortfolioMetadata.projectLinks(artwork)
      .map(link => [link.label, PortfolioMetadata.createProjectLink(link, link.url)]);
    const media = Array.isArray(artwork.media) ? artwork.media.map((file, index) =>
      [fieldLabel(text(file?.role)) || `File ${index + 1}`, text(file?.url)]) : [];
    const sources = Object.entries(artwork.fieldOrigins ?? {}).filter(([field]) => authoredField(field))
      .map(([field, value]) => [fieldLabel(field), valueText(value)]);
    const proposals = Object.entries(artwork.proposals ?? {}).filter(([field]) => authoredField(field))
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
      ['Image Versions', details(media)],
      ...Object.entries(artwork).filter(([field]) => authoredField(field) && ![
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
    selection?.controller.abort();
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
    const url = shownUrl(target, displayed);
    if (!force && selection?.target === target && selection?.displayed === displayed && selection?.url === url) return;
    selection?.controller.abort();
    const current = selection = { target, displayed, url, controller: new AbortController() };
    identity.hidden = true;
    record.hidden = true;
    technical.hidden = true;
    technical.open = false;
    specifications.hidden = true;
    fileSpecifications.replaceChildren();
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
      void showFileSpecifications(current, filename);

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
