'use strict';

const assert = require('node:assert/strict');
const { existsSync, readFileSync, readdirSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { runInNewContext } = require('node:vm');

const root = join(__dirname, '../..');
const source = path => readFileSync(join(root, path), 'utf8');
const origin = 'https://portfolio.example';
const artworkId = '20f7e468-46bb-4a46-8664-32389c0842ea';
const galleryId = '9202ab2b-6e8f-47ff-9789-efd873968255';
const album = {
  schemaVersion: 1, galleryId, slug: 'example', title: 'Example Project', description: 'Project description',
  themes: ['Ancient Egypt'], engine: 'Unity', software: ['Blender'], unknownMetadata: { preserve: true },
  items: [{ image: 'Image.jpg', artworkIds: [artworkId], unknownImageProperty: true }],
};
const documentUrl = '/galleries/example/gallery.json?v=gallery';
const topic = { title: album.title, key: 'example', context: { note: album.description },
  url: '/galleries/example/', manifest: documentUrl };
const data = { schemaVersion: 1, artworks: { [artworkId]: {
  title: 'Dockyard warehouse', tags: ['Industrial', 'Environment', 'Architecture'], artStyle: 'Realistic',
} } };

const asObject = result => JSON.parse(JSON.stringify(result));
const commentaryScript = source('assets/gallery-commentary.js');

function initializeSearch() {
  return runInNewContext(
    commentaryScript.slice(commentaryScript.indexOf('  function dialogueTurns('), commentaryScript.indexOf('  function showTurn(')) +
    commentaryScript.slice(commentaryScript.indexOf('  const searchStopWords'), commentaryScript.indexOf('  function loadTopics')) +
    '\nfindTopic',
  );
}

function initialize(fetch) {
  const saved = new Map();
  const context = { fetch, location: { origin }, URL, AbortSignal, setTimeout, clearTimeout,
    caches: { open: async () => ({
      match: async path => saved.get(path)?.clone(), put: async (path, response) => saved.set(path, response),
    }) },
  };
  const files = `${source('galleries/gallery-data.js')}\n${source('assets/portfolio-metadata.js')}`;
  return runInNewContext(`${files}\n({ GalleryData, PortfolioMetadata })`, context);
}

function response(data, ok = true) {
  return { ok, text: async () => JSON.stringify(data), clone() { return response(data, ok); } };
}

test('gallery renderer reads legacy and extended manifests, and ordering saves preserve metadata', () => {
  const { GalleryData } = initialize();
  const encoded = JSON.stringify(album);
  const legacy = JSON.stringify(album.items);
  assert.deepEqual(asObject(GalleryData.parse(encoded)), album.items);
  assert.deepEqual(asObject(GalleryData.parse(legacy)), album.items);
  assert.deepEqual(JSON.parse(GalleryData.serialize(GalleryData.parse(encoded), encoded)), album);
  assert.throws(() => GalleryData.parse(JSON.stringify({ ...album, schemaVersion: 10 })), /supported schema/);
});

test('metadata requests are deduplicated and refresh by content revision', async () => {
  const requests = [];
  const { PortfolioMetadata } = initialize(async url => {
    requests.push(url);
    return response(data, !url.endsWith('v=temporary-failure'));
  });
  const first = PortfolioMetadata.loadArtworkCatalogue('/artworks.json?v=one');
  const second = PortfolioMetadata.loadArtworkCatalogue('/artworks.json?v=one');
  assert.strictEqual(first, second);
  assert.deepEqual(asObject(await first), data.artworks);
  assert.deepEqual(asObject(await PortfolioMetadata.loadArtworkCatalogue('/artworks.json?v=temporary-failure')), data.artworks);
  await PortfolioMetadata.loadArtworkCatalogue('/artworks.json?v=one');
  await PortfolioMetadata.loadArtworkCatalogue('/artworks.json?v=two');
  assert.deepEqual(requests.map(url => new URL(url).search), ['?v=one', '?v=temporary-failure', '?v=two']);
});

test('unopened discoverable galleries are loaded once and an open gallery reuses the renderer document', async () => {
  const requests = [];
  const { GalleryData, PortfolioMetadata } = initialize(async url => {
    requests.push(url);
    return response(album);
  });
  const current = { url: topic.url, ready: Promise.resolve(GalleryData.parseDocument(JSON.stringify(album))) };
  const result = await PortfolioMetadata.enrichTopics([topic], data.artworks, current);
  assert.equal(requests.length, 0);
  assert.equal(result[0].artworks[0].reference, artworkId);
  const other = { ...topic, url: '/galleries/unopened/' };
  const [unopened] = await PortfolioMetadata.enrichTopics([other], data.artworks, current);
  await PortfolioMetadata.enrichTopics([other], data.artworks, current);
  assert.equal(requests.length, 1);
  assert.equal(unopened.artworks[0].title, 'Dockyard warehouse');
  assert.deepEqual(asObject(unopened.artworks[0].galleryFields), [
    { label: 'Engine', value: 'Unity' }, { label: 'Software', value: 'Blender' }, { label: 'Themes', value: 'Ancient Egypt' },
  ]);
  const [filtered] = await PortfolioMetadata.enrichTopics([{ ...other, excluded: ['Image.jpg'],
    artworks: [{ reference: artworkId, context: { note: 'Authored but excluded here' } }] }], data.artworks, current);
  assert.equal(filtered.artworks.length, 0);
});

test('Assistant uses real artwork tags and distinguishes gallery-only evidence', () => {
  const findTopic = initializeSearch();
  const { GalleryData, PortfolioMetadata } = initialize();
  const gallery = PortfolioMetadata.addGalleryMetadata(topic, GalleryData.parseDocument(JSON.stringify(album)), data.artworks);
  const items = [gallery, ...gallery.artworks];
  const match = input => findTopic(input, items, () => false);
  assert.equal(match('Show me realistic architecture').entry.reference, artworkId);
  assert.equal(match('Show me industrial environments').entry.reference, artworkId);
  assert.equal(match('Show me work with an Ancient Egypt theme').entry.reference, undefined);
  assert.equal(match('Which projects are associated with Unity engine').entry.reference, undefined);
  assert.match(match('Blender production tool').context.note, /Software: Blender/);
  assert.equal(match('Unity architecture').entry.reference, artworkId);
  assert.match(match('Unity architecture').context.note, /Artwork metadata — .*Architecture\s*Gallery context — Engine: Unity/);
  assert.equal(match('Responsibilities'), undefined);
});

test('ordinary Unity and Quest 3 searches find published work in both portfolios', () => {
  const { GalleryData, PortfolioMetadata } = initialize();
  const findTopic = initializeSearch();
  const catalogue = JSON.parse(source('artworks.json')).artworks;
  const commentary = JSON.parse(source('_data/gallery_commentary.json'));
  const pages = JSON.parse(source('_data/page_commentary.json'));
  const galleries = readdirSync(join(root, 'galleries'), { withFileTypes: true });
  for (const [voice, prefix] of [['studio', ''], ['personal', '/artur']]) {
    const candidates = Object.entries(pages).filter(([, page]) => page[voice]?.note)
      .map(([key, page]) => ({ key, title: page[voice].label, context: page[voice], url: key === 'about' ? `${prefix}/#about-us` : `${prefix}/` }));
    for (const gallery of galleries) {
      const { name: key } = gallery;
      const manifestPath = `galleries/${key}/gallery.json`;
      const url = `${prefix}/galleries/${key}/`;
      const pagePath = `${url.slice(1)}index.html`;
      if (!gallery.isDirectory() || !existsSync(join(root, manifestPath)) || !existsSync(join(root, pagePath))) continue;
      const frontMatter = source(pagePath).split('---', 3)[1] ?? '';
      if (!/^layout: (?:gallery|"gallery")\s*$/m.test(frontMatter) ||
          /^(?:seo_noindex: true|sitemap: false|published: false)$/m.test(frontMatter)) continue;
      const document = GalleryData.parseDocument(source(manifestPath));
      const { title, description } = document.metadata;
      const authored = commentary[key];
      const artworks = (authored?.artworks ?? []).filter(artwork => artwork[voice]?.note)
        .map(artwork => ({ reference: artwork.artworkId ?? artwork.image, title: artwork.label, context: artwork[voice] }));
      const topic = PortfolioMetadata.addGalleryMetadata({ key, title, description, url, aliases: authored?.aliases,
        context: authored?.[voice] ?? { note: description || title }, artworks }, document, catalogue);
      candidates.push(topic, ...topic.artworks.map(artwork => ({ ...artwork, url, key, parent: topic.context })));
    }
    const match = input => findTopic(input, candidates, () => false);
    for (const query of ['Unity', 'Show me projects using Unity']) {
      const answer = match(query);
      assert.match(answer?.entry.url ?? '', /\/galleries\/hb-/, `${voice}: ${query}`);
      assert.match(answer.context.note, /Engine: Unity/);
      assert.equal(answer.entry.reference, undefined);
    }
    for (const query of ['Quest 3', 'Show me Quest 3 environments']) {
      const answer = match(query);
      assert.match(answer?.entry.url ?? '', /\/galleries\/hb-/, `${voice}: ${query}`);
      assert.match([answer.context.note, answer.reply?.answer].join('\n'), /Quest 3/i);
    }
  }
});

test('a generated image number cannot substitute for part of a named platform', () => {
  const { GalleryData, PortfolioMetadata } = initialize();
  const findTopic = initializeSearch();
  const items = [
    { image: 'Before.jpg', artworkIds: ['d68c4fb4-ac10-450f-981c-e691ca277265'] },
    { image: 'Second.jpg', artworkIds: ['ecca9570-0caf-444b-8bd5-fd9c7bc8d4cd'] },
    ...album.items,
  ];
  const document = GalleryData.parseDocument(JSON.stringify({ ...album, items }));
  const [unlabelled] = PortfolioMetadata.addGalleryMetadata({ ...topic, title: 'Props' }, document,
    { [artworkId]: { tags: ['Environment', 'Quest', '3'] } }).artworks;
  assert.equal(unlabelled.title, 'Props, image 3');
  const unsupported = { ...unlabelled, metadataFields: [{ label: 'Tags', value: 'Environment, Quest 30' }] };
  assert.equal(findTopic('Show me Quest 3 environments', [unsupported], () => false), undefined);
  const indexed = { ...unlabelled, metadataFields: [{ label: 'Tags', value: 'Environment, Quest, 3' }] };
  assert.equal(findTopic('Show me Quest 3 environments', [indexed], () => false), undefined);
  assert.equal(findTopic('3', [{ ...unlabelled, metadataFields: [] }], () => false), undefined);
});

test('the Assistant honours authored online text and intentional clears while retaining separate dialogue', () => {
  const { GalleryData, PortfolioMetadata } = initialize();
  const findTopic = initializeSearch();
  const document = GalleryData.parseDocument(JSON.stringify(album));
  const dialogue = [{ question: 'What did the studio review?', answer: 'Baked lighting.' }];
  const local = { label: 'Legacy caption', note: 'Retired warehouse description', questions: dialogue };
  const annotated = { ...topic, artworks: [{ reference: artworkId, title: local.label, context: local }] };
  const render = record => PortfolioMetadata.addGalleryMetadata(annotated, document, { [artworkId]: record }).artworks[0];
  const fieldOrigins = { title: { source: 'manual' }, description: { source: 'manual' } };
  const manual = { title: 'Approved title', description: 'Current gallery artwork description', fieldOrigins };
  const changed = render(manual);
  assert.equal(changed.title, manual.title);
  assert.equal(changed.context.note, manual.description);
  assert.doesNotMatch(changed.artworkEvidence, /legacy|retired/i);
  assert.equal(PortfolioMetadata.artworkContext(manual, local).note, manual.description);

  const clearedRecord = { description: null, fieldOrigins, tags: ['Industrial'],
    proposals: { title: { value: 'Suggested title', source: 'visual' } } };
  const cleared = render(clearedRecord);
  assert.equal(cleared.title, '');
  assert.equal(cleared.context.note, '');
  assert.equal(cleared.artworkEvidence, '');
  assert.equal(cleared.context.questions, dialogue);
  assert.deepEqual(asObject(PortfolioMetadata.artworkContext(clearedRecord, local)), { label: '', note: '', questions: dialogue });
  assert.equal(findTopic('Retired warehouse', [cleared], () => false), undefined);
  assert.equal(findTopic('Industrial', [cleared], () => false).context.note, 'Artwork metadata — Tags: Industrial');

  const unknown = render({ description: null });
  assert.equal(unknown.title, local.label);
  assert.equal(unknown.context.note, local.note);
});

test('a transient catalogue failure rebuilds the Assistant index and retries only once per revision', async () => {
  const artworkUrl = '/artworks.json?v=recovery';
  const topicUrl = '/assets/gallery-commentary-topics.json?v=topics';
  const calls = [];
  const { PortfolioMetadata } = initialize(async (url, options) => {
    const { pathname, search } = new URL(url);
    calls.push({ pathname, search, cache: options.cache });
    if (pathname === '/artworks.json') {
      if (search === '?v=unavailable' || calls.filter(call => call.pathname === pathname).length === 1) return response({}, false);
      return response(data);
    }
    return response(pathname === '/galleries/example/gallery.json' ? album : { studio: [topic], personal: [] });
  });
  const loadSearchIndex = runInNewContext([
    commentaryScript.slice(commentaryScript.indexOf('    async function loadArtworks()'), commentaryScript.indexOf('    function currentImage()')),
    commentaryScript.slice(commentaryScript.indexOf('    async function loadSearchIndex()'), commentaryScript.indexOf('    function showMatch(')),
    'loadSearchIndex',
  ].join('\n'), {
    metadata: PortfolioMetadata, searchForm: { dataset: { artworks: artworkUrl } },
    loadTopics: () => PortfolioMetadata.loadTopics(topicUrl, 'studio'), isCurrent: () => true,
    catalogue: {}, noArtworks: {}, noTopics: [], schedulePreview() {}, searchIndex: undefined,
    galleryReady: undefined, location: { pathname: '/' },
  });

  const unavailable = await loadSearchIndex();
  assert.equal(unavailable[0].artworks.length, 0);
  const recovered = await loadSearchIndex();
  assert.equal(recovered[0].artworks[0].title, 'Dockyard warehouse');
  assert.equal(await loadSearchIndex(), recovered);
  assert.deepEqual(calls.map(call => call.cache), ['force-cache', 'force-cache', 'force-cache', 'reload']);

  // An older cached snapshot survives a temporary failure, with only one network retry.
  const first = await PortfolioMetadata.loadArtworkCatalogue('/artworks.json?v=unavailable');
  const second = PortfolioMetadata.loadArtworkCatalogue('/artworks.json?v=unavailable');
  assert.equal(PortfolioMetadata.loadArtworkCatalogue('/artworks.json?v=unavailable'), second);
  assert.deepEqual(asObject(await second), asObject(first));
  await PortfolioMetadata.loadArtworkCatalogue('/artworks.json?v=unavailable');
  assert.equal(calls.filter(call => call.search === '?v=unavailable').length, 2);
});

test('opening a search result reveals the image while waiting for online artwork text', async () => {
  const { GalleryData, PortfolioMetadata } = initialize();
  const document = GalleryData.parseDocument(JSON.stringify(album));
  const { promise, resolve } = Promise.withResolvers();
  const recorded = [];
  const artwork = { reference: artworkId, title: 'Legacy caption', context: { note: 'Retired description' } };
  const openMatchFromUrl = runInNewContext(
    commentaryScript.slice(commentaryScript.indexOf('    function openMatchFromUrl('), commentaryScript.indexOf('    searchForm.addEventListener(\'submit\'')) +
    '\nopenMatchFromUrl', {
      localArtworks: [artwork], project: topic.context, metadata: PortfolioMetadata,
      galleryReady: Promise.resolve(document), loadArtworks: () => promise,
      searchRequest: 0, location: { hash: `#show-work=1&artwork=${artworkId}` }, URLSearchParams,
      currentTopic: () => ({ ...topic, artworks: [artwork] }),
      searchTopic: entry => ({ entry, replies: [] }),
      revealMatch: entry => recorded.push({ revealed: entry.reference }),
      showMatch: ({ entry }, _query, _focus, jump) => recorded.push({ shown: entry.title, note: entry.context.note, jump }),
    },
  );
  assert.equal(openMatchFromUrl(), true);
  assert.deepEqual(recorded, [{ revealed: artworkId }]);
  resolve({ [artworkId]: { fieldOrigins: { title: { source: 'manual' }, description: { source: 'manual' } } } });
  await new Promise(setImmediate);
  assert.deepEqual(recorded, [{ revealed: artworkId }, { shown: '', note: '', jump: false }]);
});

test('missing extended data leaves lightweight order and cached authored topics usable', async () => {
  const { GalleryData, PortfolioMetadata } = initialize(async () => response({}, false));
  await assert.rejects(PortfolioMetadata.loadArtworkCatalogue('/artworks.json?v=offline'));
  assert.deepEqual(asObject(GalleryData.parse(JSON.stringify(album))), album.items);
  const [result] = await PortfolioMetadata.enrichTopics([topic], {}, undefined);
  assert.equal(result.context.note, topic.context.note);
});
