'use strict';

const PortfolioMetadata = (() => {
  const requests = new Map();
  const maximumAttempts = 2;
  const cacheName = 'portfolio-public-metadata-v1';
  const fieldLabels = [
    ['developer', 'Developer'], ['client', 'Client'], ['productionPeriod', 'Production period'],
    ['responsibilities', 'Responsibilities'], ['services', 'Services'], ['engine', 'Engine'],
    ['software', 'Software'], ['platforms', 'Platforms'],
    ['genre', 'Genre'], ['artStyle', 'Art style'],
    ['themes', 'Themes'], ['tags', 'Tags'], ['contributors', 'Contributors'], ['externalLinks', 'Project links'],
  ];
  const artworkFieldLabels = [
    ['project', 'Project'], ...fieldLabels,
    ['caption', 'Caption'],
  ];

  function publicUrl(url) {
    const parsed = new URL(url, location.origin);
    if (parsed.origin !== location.origin) throw new Error('Use published portfolio metadata.');
    return parsed;
  }

  function read(url, parse, persist = false) {
    const parsed = publicUrl(url);
    const previous = requests.get(parsed.href);
    if (previous && (!previous.failed || previous.attempts >= maximumAttempts)) return previous.promise;
    const request = { attempts: (previous?.attempts ?? 0) + 1, failed: false };
    request.promise = (async () => {
      const key = parsed.origin + parsed.pathname;
      // Keep one last valid copy at the unversioned cache key for an offline refresh.
      const cache = persist && globalThis.caches
        ? await globalThis.caches.open(cacheName).catch(() => undefined) : undefined;
      try {
        const response = await fetch(parsed.href, {
          cache: previous ? 'reload' : parsed.searchParams.get('v') ? 'force-cache' : 'no-cache',
          signal: AbortSignal.timeout(6000),
        });
        if (!response.ok) throw new Error('Portfolio metadata is unavailable.');
        const copy = cache && response.clone();
        const value = parse(await response.text());
        if (copy) void cache.put(key, copy).catch(() => {});
        return value;
      } catch (error) {
        try {
          const saved = cache && await cache.match(key).catch(() => undefined);
          if (saved) return parse(await saved.text());
          throw error;
        } finally {
          request.failed = true;
        }
      }
    })();
    requests.set(parsed.href, request);
    return request.promise;
  }

  function parseCatalogue(text) {
    const data = JSON.parse(text);
    if (data?.schemaVersion !== 1 || !data.artworks || Array.isArray(data.artworks) ||
        typeof data.artworks !== 'object') throw new Error('Unrecognised artwork catalogue.');
    return data.artworks;
  }

  function loadArtworkCatalogue(url) {
    return url ? read(url, parseCatalogue, true) : Promise.resolve({});
  }

  function loadTopics(url, voice) {
    return read(url, text => {
      const topics = JSON.parse(text);
      if (!Array.isArray(topics?.studio) || !Array.isArray(topics.personal)) throw new Error('Invalid portfolio topics.');
      // Share factual evidence only for gallery topics discoverable in the requested voice.
      const evidence = new Map();
      for (const topic of [...topics.studio, ...topics.personal]) {
        if (!topic.manifest) continue;
        const context = topic.context ?? {};
        const texts = [topic.description, context.note, ...(context.questions ?? []).map(item => item.answer),
          ...Object.values(context.dialogue ?? {}).map(item => item.reply)].filter(value => typeof value === 'string');
        evidence.set(topic.key, [...(evidence.get(topic.key) ?? []), ...texts]);
      }
      for (const entries of [topics.studio, topics.personal]) {
        for (const topic of entries) {
          if (topic.manifest) topic.authoredGalleryEvidence = evidence.get(topic.key);
        }
      }
      return topics;
    }, true).then(topics => topics[voice] ?? []);
  }

  async function loadGallery(entry, current) {
    if (!entry.manifest) return undefined;
    if (current?.url === entry.url) {
      const loaded = await current.ready;
      if (loaded) return loaded;
    }
    try {
      const document = await read(entry.manifest, text => GalleryData.parseDocument(text));
      return entry.excluded?.length
        ? { ...document, entries: document.entries.filter(item => !entry.excluded.includes(item.image)) }
        : document;
    } catch {
      return undefined;
    }
  }

  function fieldText(value) {
    if (typeof value === 'string') return value.trim();
    if (typeof value === 'number') return String(value);
    if (Array.isArray(value)) return value.map(fieldText).filter(Boolean).join(', ');
    if (value && typeof value === 'object') {
      if (value.name || value.label) return [value.name ?? value.label, value.role].map(fieldText).filter(Boolean).join(' — ');
      if (value.start || value.end) return [value.start, value.end].map(fieldText).filter(Boolean).join('–');
    }
    return '';
  }

  function metadataFields(record, labels = fieldLabels, overrides = {}) {
    return labels.map(([key, label]) => ({ label, value: fieldText(overrides[key] ?? record?.[key]) }))
      .filter(field => field.value);
  }

  function platformTerms(value) {
    const terms = typeof value === 'string' ? value.split(',') : value;
    return Array.isArray(terms) ? terms.filter(term => typeof term === 'string').map(term => term.trim()).filter(Boolean) : [];
  }

  function platformValues(record, gallery = false) {
    const canonical = platformTerms(record.platforms);
    const evidence = record.platformEvidence;
    const migrated = evidence && typeof evidence === 'object' && !Array.isArray(evidence);
    const legacy = !migrated && (gallery || Object.hasOwn(record, 'workPlatforms') ||
      Object.hasOwn(record.fieldOrigins ?? {}, 'workPlatforms'));
    const legacyWork = migrated && !gallery ? [] : platformTerms(record.workPlatforms);
    const names = new Map();
    const rolesByName = new Map();
    for (const value of [...canonical, ...legacyWork]) {
      const key = value.toLowerCase();
      if (!names.has(key)) names.set(key, value);
    }
    if (migrated) {
      const canonicalNames = new Set(canonical.map(value => value.toLowerCase()));
      for (const [platform, roles] of Object.entries(evidence.roles ?? {})) {
        const key = platform.trim().toLowerCase();
        if (canonicalNames.has(key) && Array.isArray(roles)) rolesByName.set(key, roles);
      }
    } else if (legacy) {
      for (const value of canonical) rolesByName.set(value.toLowerCase(), ['release']);
    }
    for (const value of legacyWork) {
      const key = value.toLowerCase();
      rolesByName.set(key, [...(rolesByName.get(key) ?? []), 'work']);
    }
    const values = [...names.values()];
    const withRole = role => values.filter(value => rolesByName.get(value.toLowerCase())?.includes(role));
    return { values, release: withRole('release'), work: withRole('work') };
  }

  function publishedText(record, field) {
    const value = typeof record[field] === 'string' ? record[field].trim() : '';
    if (value || record.fieldOrigins?.[field]?.source === 'manual') return value;
  }

  function artworkContext(record, fallback) {
    if (!record) return fallback;
    const label = publishedText(record, 'title') ?? fallback?.label;
    const note = publishedText(record, 'description') ?? fallback?.note ?? publishedText(record, 'caption');
    return label === fallback?.label && note === fallback?.note ? fallback : { ...fallback, label, note };
  }

  function addGalleryMetadata(topic, document, catalogue) {
    if (!document) return topic.excluded?.length ? { ...topic, artworks: [] } : topic;
    const galleryPlatforms = platformValues(document.metadata ?? {}, true);
    const galleryFields = metadataFields(document.metadata, fieldLabels, { platforms: galleryPlatforms.values });
    const selectable = new Set(document.entries.flatMap(row => [...GalleryData.images(row), ...(row.artworkIds ?? [])]));
    const artworkById = new Map((topic.artworks ?? []).filter(artwork => selectable.has(artwork.reference))
      .map(artwork => [artwork.reference, artwork]));
    const artworks = [];
    let imageNumber = 0;
    for (const row of document.entries) {
      const names = GalleryData.images(row);
      for (const [index, reference] of (row.artworkIds ?? []).entries()) {
        imageNumber++;
        if (!reference || !Object.hasOwn(catalogue, reference)) continue;
        const record = catalogue[reference];
        if (!record || typeof record !== 'object') continue;
        const authored = artworkById.get(reference) ?? artworkById.get(names[index]);
        artworkById.delete(reference);
        artworkById.delete(names[index]);
        const context = artworkContext(record, authored && { ...authored.context, label: authored.title });
        const title = context?.label;
        const description = context?.note;
        const artworkPlatforms = platformValues(record);
        artworks.push({
          ...authored, reference, title: title ?? `${topic.title}, image ${imageNumber}`, searchTitle: title ?? '',
          description: description ?? '',
          context: { ...context, label: title, note: description ?? `An artwork in ${topic.title}.` },
          artworkEvidence: [title, description].filter(Boolean).join(' '),
          metadataFields: metadataFields(record, artworkFieldLabels, { platforms: artworkPlatforms.values }),
          artworkPlatforms, catalogueArtwork: true,
        });
      }
    }
    const authoredArtworks = [...artworkById.values()].map(artwork => ({
      ...artwork, artworkEvidence: [artwork.title, artwork.context?.note].filter(Boolean).join(' '),
    }));
    return { ...topic, metadataFields: galleryFields, galleryPlatforms, artworks: [...authoredArtworks, ...artworks] };
  }

  async function enrichTopics(topics, catalogue, current) {
    const results = [...topics];
    let next = 0;
    const finished = Promise.all(Array.from({ length: Math.min(topics.length, 6) }, async () => {
      while (next < topics.length) {
        const index = next++;
        const topic = topics[index];
        const document = await loadGallery(topic, current);
        results[index] = addGalleryMetadata(topic, document, catalogue);
      }
    }));
    let timer;
    await Promise.race([finished, new Promise(resolve => { timer = setTimeout(resolve, 6000); })]);
    clearTimeout(timer);
    return results;
  }

  return { loadArtworkCatalogue, loadTopics, enrichTopics, addGalleryMetadata, artworkContext };
})();
