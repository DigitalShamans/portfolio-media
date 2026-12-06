'use strict';

const PortfolioMetadata = (() => {
  const requests = new Map();
  const protectedRequests = new WeakMap();
  const topicInventories = new WeakMap();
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

  function read(url, parse, persist = false, options = {}) {
    const parsed = publicUrl(url);
    const store = options.store ?? requests;
    const previous = store.get(parsed.href);
    if (previous && (!previous.failed || previous.attempts >= maximumAttempts)) return previous.promise;
    const request = { attempts: (previous?.attempts ?? 0) + 1, failed: false, state: 'pending' };
    const started = Date.now();
    request.promise = (async () => {
      const key = parsed.origin + parsed.pathname;
      // Keep one last valid copy at the unversioned cache key for an offline refresh.
      const cache = persist && !options.fresh && globalThis.caches
        ? await globalThis.caches.open(cacheName).catch(() => undefined) : undefined;
      try {
        const response = await fetch(parsed.href, {
          cache: options.fresh ? 'no-store' : previous ? 'reload' : parsed.searchParams.get('v') ? 'force-cache' : 'no-cache',
          signal: AbortSignal.timeout(6000),
        });
        if (!response.ok) {
          request.httpStatus = response.status;
          throw new Error('Portfolio metadata is unavailable.');
        }
        const copy = cache && response.clone();
        const value = parse(await response.text());
        if (copy) void cache.put(key, copy).catch(() => {});
        request.state = 'retrieved';
        return value;
      } catch (error) {
        request.state = 'failed';
        request.failure = request.httpStatus ? `HTTP ${request.httpStatus}` :
          /^(?:TimeoutError|AbortError)$/.test(error?.name) ? 'Request timeout' :
          error?.name === 'SyntaxError' ? 'Invalid JSON' : 'Network or metadata validation error';
        try {
          const saved = cache && await cache.match(key).catch(() => undefined);
          if (saved) {
            const value = parse(await saved.text());
            request.state = 'offline fallback';
            return value;
          }
          throw error;
        } finally {
          request.failed = true;
        }
      } finally {
        request.elapsedMs = Date.now() - started;
      }
    })();
    store.set(parsed.href, request);
    return request.promise;
  }

  function parseCatalogue(text) {
    const data = JSON.parse(text);
    if (data?.schemaVersion !== 1 || !data.artworks || Array.isArray(data.artworks) ||
        typeof data.artworks !== 'object') throw new Error('Unrecognised artwork catalogue.');
    return data.artworks;
  }

  function loadArtworkCatalogue(url, options) {
    return url ? read(url, parseCatalogue, true, options) : Promise.resolve({});
  }

  async function loadProtectedArtworkCatalogue(access, galleryReady) {
    if (!access?.isActive()) throw new Error('Gallery unlock required.');
    if (!protectedRequests.has(access)) {
      const request = (async () => {
        const gallery = await galleryReady;
        if (!gallery?.entries || !access.isActive()) throw new Error('Protected gallery is unavailable.');
        const records = parseCatalogue(await (await access.artworkCatalogue()).text());
        const ids = new Set(gallery.entries.flatMap(row => row.artworkIds ?? []));
        return Object.fromEntries([...ids].filter(id => id && Object.hasOwn(records, id) &&
          records[id] && typeof records[id] === 'object' && !Array.isArray(records[id])).map(id => [id, records[id]]));
      })().catch(error => {
        protectedRequests.delete(access);
        throw error;
      });
      protectedRequests.set(access, request);
    }
    const records = await protectedRequests.get(access);
    if (!access.isActive()) throw new Error('Gallery unlock required.');
    return records;
  }

  function loadTopics(url, voice, options) {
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
    }, true, options).then(topics => {
      const entries = topics[voice] ?? [];
      // Preserve the published topic list independently of later index enrichment.
      topicInventories.set(entries, true);
      return entries;
    });
  }

  async function loadGallery(entry, current, options = {}) {
    if (!entry.manifest) return undefined;
    if (!options.fresh && current?.url === entry.url) {
      const loaded = await current.ready;
      if (loaded) {
        options.audit?.reused.add(entry.url);
        return loaded.fullDocument ?? loaded;
      }
    }
    try {
      const document = await read(entry.manifest, text => GalleryData.parseDocument(text), false, options);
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

  function projectUrl(value) {
    if (typeof value !== 'string' || /[\x00-\x1f\x7f]/.test(value)) return;
    try {
      const url = new URL(value);
      if (/^https?:$/.test(url.protocol) && url.host && !url.username && !url.password) return url.href;
    } catch { /* Skip malformed destinations. */ }
  }

  function projectLinks(record) {
    const links = Array.isArray(record?.externalLinks) ? record.externalLinks : [];
    return links.flatMap(link => {
      const url = projectUrl(link?.url);
      const label = typeof link?.label === 'string' ? link.label.trim() : '';
      return label && url ? [{ label, url }] : [];
    });
  }

  function createProjectLink(link, text = link?.label) {
    const url = projectUrl(link?.url);
    if (!url || typeof text !== 'string' || !text.trim()) return;
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.textContent = text;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    return anchor;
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
    const links = projectLinks(record);
    return label === fallback?.label && note === fallback?.note && !links.length
      ? fallback : { ...fallback, label, note, ...(links.length ? { projectLinks: links } : {}) };
  }

  function artworkEvidenceOrigins(record, authored, title, description, fields) {
    const origin = field => record.fieldOrigins?.[field]?.source ?? 'catalogue';
    const origins = {};
    if (title) origins.Title = publishedText(record, 'title') === undefined ? 'commentary' : origin('title');
    if (description) {
      origins.Description = publishedText(record, 'description') !== undefined ? origin('description') :
        authored?.context?.note ? 'commentary' : origin('caption');
    }
    const labels = new Set(fields.map(field => field.label));
    for (const [key, label] of artworkFieldLabels) {
      if (labels.has(label)) origins[label] = origin(key);
    }
    return origins;
  }

  function addGalleryMetadata(topic, document, catalogue) {
    if (!document) return topic.excluded?.length ? { ...topic, artworks: [] } : topic;
    const galleryPlatforms = platformValues(document.metadata ?? {}, true);
    const galleryFields = metadataFields(document.metadata, fieldLabels, { platforms: galleryPlatforms.values });
    const links = projectLinks(document.metadata);
    const context = links.length ? { ...topic.context, projectLinks: links } : topic.context;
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
        const fields = metadataFields(record, artworkFieldLabels, { platforms: artworkPlatforms.values });
        artworks.push({
          ...authored, reference, title: title ?? `${topic.title}, image ${imageNumber}`, searchTitle: title ?? '',
          description: description ?? '',
          context: { ...context, label: title, note: description ?? `An artwork in ${topic.title}.` },
          artworkEvidence: [title, description].filter(Boolean).join(' '),
          metadataFields: fields,
          evidenceOrigins: artworkEvidenceOrigins(record, authored, title, description, fields),
          artworkPlatforms, catalogueArtwork: true,
        });
      }
    }
    const authoredArtworks = [...artworkById.values()].map(artwork => ({
      ...artwork, artworkEvidence: [artwork.title, artwork.context?.note].filter(Boolean).join(' '),
      evidenceOrigins: { Title: 'commentary', Description: 'commentary' },
    }));
    return { ...topic, context, metadataFields: galleryFields, galleryPlatforms, artworks: [...authoredArtworks, ...artworks] };
  }

  async function enrichTopics(topics, catalogue, current, options = {}) {
    const results = [...topics];
    let next = 0;
    const finished = Promise.all(Array.from({ length: Math.min(topics.length, 6) }, async () => {
      while (next < topics.length) {
        const index = next++;
        const topic = topics[index];
        const document = await loadGallery(topic, current, options);
        if (document) options.audit?.documents.set(topic.url, document);
        results[index] = addGalleryMetadata(topic, document, catalogue);
      }
    }));
    if (options.full) await finished;
    else {
      let timer;
      await Promise.race([finished, new Promise(resolve => {
        timer = setTimeout(() => {
          if (options.audit) options.audit.timedOut = true;
          resolve();
        }, 6000);
      })]);
      clearTimeout(timer);
    }
    return results;
  }

  function createAudit() {
    return { documents: new Map(), reused: new Set(), timedOut: false, started: Date.now() };
  }

  function requestInfo(url, store = requests) {
    if (!url) return { state: 'not configured' };
    let parsed;
    try { parsed = publicUrl(url); } catch { return { state: 'invalid URL' }; }
    const request = store.get(parsed.href);
    const { state = 'not requested', attempts = 0, failure, elapsedMs } = request ?? {};
    return { path: parsed.pathname, revision: parsed.searchParams.get('v') || undefined,
      state, attempts, failure, elapsedMs };
  }

  function countFields(target, fields) {
    for (const { label } of fields ?? []) target[label] = (target[label] ?? 0) + 1;
  }

  function countArtworkKnowledge(knowledge, artwork) {
    const labels = new Set(artwork.metadataFields?.map(field => field.label));
    const has = (...fields) => fields.some(field => labels.has(field));
    if (artwork.searchTitle ?? artwork.title) knowledge.titles++;
    if ((artwork.description ?? artwork.context?.note) || has('Caption')) knowledge.descriptions++;
    if (has('Tags', 'Themes', 'Art style')) knowledge.subjects++;
    if (has('Project')) knowledge.projects++;
    if (has('Engine', 'Software', 'Platforms')) knowledge.production++;
    if (has('Contributors', 'Responsibilities')) knowledge.credits++;
    const origins = new Set(Object.values(artwork.evidenceOrigins ?? {}));
    if (artwork.context?.questions?.length || Object.keys(artwork.context?.dialogue ?? {}).length) origins.add('commentary');
    for (const key of Object.keys(knowledge.sources)) {
      if (origins.has(key)) knowledge.sources[key]++;
    }
  }

  // Counts the exact projection EVE receives, not merely the contents of the catalogue.
  // Artwork placements include comparison variants and repeated UUIDs across galleries.
  function coverageReport({ voice, topics, catalogue, entries, audit, topicsUrl, artworksUrl,
    store = requests, sitemap, mode = 'search' }) {
    const topicRequest = requestInfo(topicsUrl, store);
    const artworkRequest = requestInfo(artworksUrl, store);
    const topicsAvailable = topicInventories.has(topics);
    const catalogueAvailable = ['retrieved', 'offline fallback'].includes(artworkRequest.state);
    const galleryTopics = topics.filter(topic => topic.manifest);
    const indexedByUrl = new Map(entries.map(entry => [entry.url, entry]));
    const allIds = new Set(), resolvedIds = new Set(), indexedIds = new Set();
    const galleryFields = {}, artworkFields = {};
    const knowledge = { titles: 0, descriptions: 0, subjects: 0, projects: 0, production: 0, credits: 0,
      sources: { record: 0, visual: 0, manual: 0, commentary: 0 } };
    let loaded = 0, structured = 0, galleryIndexed = 0, images = 0, resolved = 0, indexed = 0;
    let missingIds = 0, unassignedCount = 0, notIndexed = 0;
    const galleries = galleryTopics.map(topic => {
      const document = audit.documents.get(topic.url);
      const entry = indexedByUrl.get(topic.url);
      const request = audit.reused.has(topic.url)
        ? { ...requestInfo(topic.manifest, store), state: 'reused gallery renderer' }
        : requestInfo(topic.manifest, store);
      const detail = { path: topic.url, title: topic.title, request,
        retrieved: Boolean(document), structured: document?.metadata?.schemaVersion === 1,
        indexed: Boolean(document && entry?.metadataFields),
        authoredCommentary: topic.authoredCommentary === true };
      if (!document) return detail;
      loaded++;
      if (detail.structured) structured++;
      if (detail.indexed) {
        galleryIndexed++;
        if (entry.title) countFields(galleryFields, [{ label: 'Title' }]);
        if (entry.description) countFields(galleryFields, [{ label: 'Description' }]);
        countFields(galleryFields, entry.metadataFields);
      }
      const projected = new Map((entry?.artworks ?? []).map(art => [art.reference, art]));
      const missing = [], unassigned = [], omitted = [];
      let expected = 0, retrieved = 0, searchable = 0;
      for (const row of document.entries) {
        GalleryData.images(row).forEach((filename, index) => {
          expected++;
          const id = row.artworkIds?.[index];
          const art = projected.get(id) ?? projected.get(filename);
          if (art) countArtworkKnowledge(knowledge, art);
          if (!id) { unassigned.push(filename); return; }
          allIds.add(id);
          const record = Object.hasOwn(catalogue, id) && catalogue[id];
          if (!record || typeof record !== 'object' || Array.isArray(record)) {
            missing.push({ id, filename });
            return;
          }
          retrieved++;
          resolvedIds.add(id);
          if (!art?.catalogueArtwork) { omitted.push({ id, filename }); return; }
          searchable++;
          indexedIds.add(id);
          if (art.searchTitle) countFields(artworkFields, [{ label: 'Title' }]);
          if (art.description) countFields(artworkFields, [{ label: 'Description' }]);
          countFields(artworkFields, art.metadataFields);
        });
      }
      images += expected;
      resolved += retrieved;
      indexed += searchable;
      missingIds += missing.length;
      unassignedCount += unassigned.length;
      notIndexed += omitted.length;
      return { ...detail, expected, resolved: catalogueAvailable ? retrieved : null, indexedArtworks: searchable,
        missingIds: catalogueAvailable ? missing : [], unassigned, notIndexed: omitted };
    });
    const allManifestsLoaded = topicsAvailable && galleryTopics.length > 0 && loaded === galleryTopics.length;
    const sitemapPaths = sitemap?.paths;
    const topicPaths = new Set(galleryTopics.map(topic => topic.url));
    const missingTopicPaths = sitemapPaths?.filter(path => !topicPaths.has(path));
    const extraTopicPaths = sitemapPaths && [...topicPaths].filter(path => !sitemapPaths.includes(path));
    const allProjected = allManifestsLoaded && structured === loaded && galleryIndexed === loaded &&
      catalogueAvailable && indexed === images;
    const noFallback = topicRequest.state === 'retrieved' && artworkRequest.state === 'retrieved';
    const complete = allProjected && noFallback && !audit.timedOut &&
      (!sitemap || (sitemapPaths && !missingTopicPaths.length && !extraTopicPaths.length));
    return {
      mode, voice, durationMs: Date.now() - audit.started, timedOut: audit.timedOut,
      status: complete ? (sitemapPaths ? 'Complete against published sitemap and topics' : 'Complete for retrieved topic list') :
        'Incomplete or unverified',
      topics: topicRequest, artworkCatalogue: artworkRequest,
      sitemap: sitemap && { state: sitemap.state, galleryPaths: sitemapPaths?.length,
        missingTopicPaths, extraTopicPaths },
      gallery: { expected: topicsAvailable ? galleryTopics.length : null, retrieved: loaded,
        structured, indexed: galleryIndexed,
        failed: galleries.filter(gallery => gallery.request.state === 'failed').length,
        pendingOrNotRequested: galleries.filter(gallery => !gallery.retrieved && gallery.request.state !== 'failed').length },
      artwork: { catalogueRecords: catalogueAvailable ? Object.keys(catalogue).length : null,
        expectedPlacements: allManifestsLoaded ? images : null, inspectedPlacements: images,
        resolvedPlacements: catalogueAvailable ? resolved : null, indexedPlacements: indexed,
        knownUniqueIds: allIds.size, resolvedUniqueIds: catalogueAvailable ? resolvedIds.size : null,
        indexedUniqueIds: indexedIds.size, unresolvedIds: catalogueAvailable ? missingIds : null,
        unassignedImages: unassignedCount, notIndexed },
      commentary: { pageTopics: topicsAvailable ? topics.filter(topic => !topic.manifest).length : null,
        galleriesWithAuthoredNotes: topicsAvailable ? galleryTopics.filter(topic => topic.authoredCommentary === true).length : null },
      knowledge,
      fields: { gallery: galleryFields, artwork: artworkFields },
      galleries,
    };
  }

  // An independent check of the public gallery routes, not another artwork download.
  async function readSitemap(voice) {
    try {
      const response = await fetch('/sitemap.xml', { cache: 'no-store', signal: AbortSignal.timeout(6000) });
      if (!response.ok) throw new Error('Sitemap request failed');
      const document = new DOMParser().parseFromString(await response.text(), 'application/xml');
      if (document.querySelector('parsererror') || document.documentElement.localName !== 'urlset') {
        throw new Error('Invalid sitemap');
      }
      const paths = [...document.getElementsByTagNameNS('*', 'loc')].map(node => new URL(node.textContent.trim()))
        .filter(url => url.origin === location.origin && (voice === 'personal'
          ? /^\/artur\/galleries\/[^/]+\/$/.test(url.pathname)
          : /^\/galleries\/[^/]+\/$/.test(url.pathname))).map(url => url.pathname);
      return { state: 'retrieved', paths: [...new Set(paths)] };
    } catch { return { state: 'unavailable' }; }
  }

  async function validateCoverage({ voice, topicsUrl, artworksUrl }) {
    const audit = createAudit();
    const store = new Map();
    const options = { store, fresh: true, full: true, audit };
    const [topics, catalogue, sitemap] = await Promise.all([
      loadTopics(topicsUrl, voice, options).catch(() => []),
      loadArtworkCatalogue(artworksUrl, options).catch(() => ({})),
      readSitemap(voice),
    ]);
    const entries = await enrichTopics(topics, catalogue, undefined, options);
    return coverageReport({ voice, topics, catalogue, entries, audit, topicsUrl, artworksUrl,
      store, sitemap, mode: 'full validation' });
  }

  return { loadArtworkCatalogue, loadProtectedArtworkCatalogue, loadTopics, enrichTopics, addGalleryMetadata, artworkContext,
    projectLinks, createProjectLink,
    createAudit, coverageReport, validateCoverage };
})();
