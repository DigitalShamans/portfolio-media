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

function initializeSearchSubmit(context) {
  let submit;
  runInNewContext([
    commentaryScript.slice(commentaryScript.indexOf('  function dialogueTurns('), commentaryScript.indexOf('  function showTurn(')),
    commentaryScript.slice(commentaryScript.indexOf('  const searchStopWords'), commentaryScript.indexOf('  function loadTopics')),
    commentaryScript.slice(commentaryScript.indexOf("    searchForm.addEventListener('submit'"), commentaryScript.indexOf("    searchInput.addEventListener('input'")),
  ].join('\n'), {
    URL, URLSearchParams, searchRequest: 0, isCurrent: () => false, protectedAccess: undefined, filters: undefined,
    searchForm: { addEventListener(_type, handler) { submit = handler; } },
    ...context,
  });
  return query => { context.searchInput.value = query; return submit({ preventDefault() {} }); };
}

function initialize(fetch, overrides = {}) {
  const saved = new Map();
  const context = { fetch, location: { origin }, URL, AbortSignal, setTimeout, clearTimeout,
    caches: { open: async () => ({
      match: async path => saved.get(path)?.clone(), put: async (path, response) => saved.set(path, response),
    }) }, ...overrides,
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

test('protected artwork metadata stays in the unlocked gallery session and follows the comparison ID', async () => {
  const comparisonId = '647b0b10-3f21-4973-93ca-91cb298b9fa5';
  const unrelated = 'baf32eab-f45f-4052-9192-511c31896099';
  const { PortfolioMetadata, GalleryData } = initialize(() => assert.fail('Unexpected public metadata request'), {
    caches: { open: () => assert.fail('Unexpected persistent cache') },
  });
  const gallery = GalleryData.parseDocument(JSON.stringify({ ...album, items: [
    { image: 'Image.jpg', compare: 'Compare.jpg', artworkIds: [artworkId, comparisonId] },
  ] }));
  const fixture = { schemaVersion: 1, artworks: {
    [artworkId]: { title: 'Private original', description: 'First artwork' },
    [comparisonId]: { title: 'Private comparison', fieldOrigins: { description: { source: 'manual' } } },
    [unrelated]: { title: 'Outside this gallery' },
  } };
  let requests = 0;
  let active = true;
  const access = { isActive: () => active, artworkCatalogue: async () => { requests++; return response(fixture); } };
  const first = PortfolioMetadata.loadProtectedArtworkCatalogue(access, Promise.resolve(gallery));
  const second = PortfolioMetadata.loadProtectedArtworkCatalogue(access, Promise.resolve(gallery));
  const records = await first;
  assert.strictEqual(await second, records);
  assert.equal(requests, 1);
  assert.deepEqual(Object.keys(records), [artworkId, comparisonId]);
  const items = PortfolioMetadata.addGalleryMetadata(topic, gallery, records).artworks;
  assert.deepEqual(asObject(items.map(item => [item.reference, item.title, item.description])), [
    [artworkId, 'Private original', 'First artwork'],
    [comparisonId, 'Private comparison', ''],
  ]);
  active = false;
  await assert.rejects(PortfolioMetadata.loadProtectedArtworkCatalogue(access, Promise.resolve(gallery)), /unlock required/);
  assert.equal(requests, 1);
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

test('EVE renders saved project links and clears them for the next artwork', () => {
  const document = { createElement: tag => ({ tag, append(child) { this.child = child; } }) };
  const { PortfolioMetadata, GalleryData } = initialize(undefined, { document });
  const entries = [];
  const list = { hidden: true, replaceChildren(...children) { entries.splice(0, entries.length, ...children); } };
  const render = runInNewContext(
    commentaryScript.slice(commentaryScript.indexOf('  function showNote('), commentaryScript.indexOf('  function showQuestionList(')) +
    '\nshowNote',
    { displayed: undefined, galleryTitle: album.title, metadata: PortfolioMetadata, document, subject: {}, note: {}, projectLinks: list },
  );
  const link = { label: 'Studio <project>', url: 'https://projects.example/work?a=1&b=2' };
  const blockedLinks = [
    { label: 'Script', url: 'javascript:alert(1)' },
    { label: 'Relative', url: '/somewhere' },
    { label: 'Credentials', url: 'https://user:pass@projects.example' },
  ];
  const catalogue = { [artworkId]: { ...data.artworks[artworkId], externalLinks: [link, ...blockedLinks] } };
  const gallery = GalleryData.parseDocument(JSON.stringify({ ...album, externalLinks: [link] }));
  const result = PortfolioMetadata.addGalleryMetadata(topic, gallery, catalogue);
  assert.deepEqual(asObject(result.context.projectLinks), [link]);
  render(result.artworks[0].context);
  assert.equal(list.hidden, false);
  assert.deepEqual(entries.map(({ tag, child }) => [tag, child.tag, child.textContent, child.href, child.target, child.rel]), [
    ['li', 'a', link.label, link.url, '_blank', 'noopener noreferrer'],
  ]);
  render(topic.context);
  assert.equal(list.hidden, true);
  assert.equal(entries.length, 0);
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
  assert.deepEqual(asObject(unopened.metadataFields), [
    { label: 'Engine', value: 'Unity' }, { label: 'Software', value: 'Blender' }, { label: 'Themes', value: 'Ancient Egypt' },
  ]);
  assert.equal(unopened.artworks[0].galleryFields, undefined);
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
  assert.equal(match('Unity architecture'), undefined);
  assert.equal(match('Responsibilities'), undefined);
});

test('gallery Platforms combines legacy lists and keeps scoped search tied to documented roles', () => {
  const findTopic = initializeSearch();
  const { GalleryData, PortfolioMetadata } = initialize();
  const read = fields => PortfolioMetadata.addGalleryMetadata(topic,
    GalleryData.parseDocument(JSON.stringify({ ...album, ...fields })), {});
  const legacy = read({ platforms: ['PC VR'], workPlatforms: ['pc vr', 'Meta Quest 3'] });
  assert.deepEqual(asObject(legacy.metadataFields.filter(field => /platforms/i.test(field.label))),
    [{ label: 'Platforms', value: 'PC VR, Meta Quest 3' }]);
  assert.deepEqual(asObject(legacy.galleryPlatforms), {
    values: ['PC VR', 'Meta Quest 3'], release: ['PC VR'], work: ['PC VR', 'Meta Quest 3'],
  });
  const merged = read({
    platforms: ['PC VR', 'Meta Quest 3', 'PlayStation 5'],
    platformEvidence: { roles: { 'PC VR': ['release'], 'Meta Quest 3': ['work'] } },
  });
  const match = input => findTopic(input, [merged], () => false);
  assert.ok(match('Show me PlayStation 5'));
  assert.ok(match('Projects released on PC VR'));
  assert.equal(match('Projects released on Meta Quest 3'), undefined);
  assert.match(match('Work created for Meta Quest 3').context.note, /Platforms: Meta Quest 3/);
  assert.equal(match('Work created for PlayStation 5'), undefined);
});

test('ordinary production tool and work platform searches find published work in both portfolios', async () => {
  const rawTopics = {};
  const { GalleryData, PortfolioMetadata } = initialize(async () => response(rawTopics));
  const findTopic = initializeSearch();
  const catalogue = JSON.parse(source('artworks.json')).artworks;
  const commentary = Object.fromEntries(['studio', 'personal'].map(voice =>
    [voice, JSON.parse(source(`_data/gallery_commentary_${voice}.json`))]));
  const galleries = readdirSync(join(root, 'galleries'), { withFileTypes: true });
  const documents = new Map();
  for (const [voice, prefix] of [['studio', ''], ['personal', '/artur']]) {
    const pages = JSON.parse(source(`_data/page_commentary_${voice}.json`));
    rawTopics[voice] = Object.entries(pages).filter(([key, page]) => key !== 'jobs' && page?.note)
      .map(([key, page]) => ({ key, title: page.label, context: page, url: key === 'about' || key === 'resume' ? `${prefix}/resume/` : `${prefix}/` }));
    for (const gallery of galleries) {
      const { name: key } = gallery;
      const manifestPath = `galleries/${key}/gallery.json`;
      const url = `${prefix}/galleries/${key}/`;
      const pagePath = `${url.slice(1)}index.html`;
      if (!gallery.isDirectory() || !existsSync(join(root, manifestPath)) || !existsSync(join(root, pagePath))) continue;
      const frontMatter = source(pagePath).split('---', 3)[1] ?? '';
      if (!/^layout: (?:gallery|"gallery")\s*$/m.test(frontMatter) ||
          /^(?:seo_noindex: true|sitemap: false|published: false)$/m.test(frontMatter)) continue;
      if (!documents.has(key)) documents.set(key, GalleryData.parseDocument(source(manifestPath)));
      const document = documents.get(key);
      const { title, description } = document.metadata;
      const authored = commentary[voice][key];
      const artworks = (authored?.artworks ?? [])
        .map(artwork => ({ reference: artwork.artworkId ?? artwork.image, title: artwork.label, context: artwork.context }));
      rawTopics[voice].push({ key, title, description, url, aliases: authored?.aliases, manifest: manifestPath,
        context: authored?.context ?? { note: description || title }, artworks });
    }
  }
  for (const [voice, prefix] of [['studio', ''], ['personal', '/artur']]) {
    const topicsUrl = '/assets/gallery-commentary-topics.json?v=published';
    const topics = await PortfolioMetadata.loadTopics(topicsUrl, voice);
    assert.strictEqual(await PortfolioMetadata.loadTopics(topicsUrl, voice), topics);
    assert.ok(topics.every(topic => !topic.url.includes('hb-rzstart')));
    const galleriesWithArtworks = topics.map(entry => entry.manifest
      ? PortfolioMetadata.addGalleryMetadata(entry, documents.get(entry.key), catalogue) : entry);
    const candidates = [...galleriesWithArtworks, ...galleriesWithArtworks.flatMap(gallery =>
      (gallery.artworks ?? []).map(artwork => ({ ...artwork, url: gallery.url, parent: gallery.context })))];
    const kestrelRecord = { title: 'Kestrel', project: 'Kestrel', engine: 'Unity',
      description: 'An environment from the project.', platforms: ['Meta Quest 3'],
      fieldOrigins: { platforms: { source: 'manual' } } };
    const kestrel = PortfolioMetadata.addGalleryMetadata(topic, GalleryData.parseDocument(JSON.stringify(album)),
      { [artworkId]: kestrelRecord }).artworks[0];
    assert.ok(candidates.some(entry => entry.artworkPlatforms?.work.length), 'the index also includes historical platform evidence');
    for (const subject of ['artwork', 'work', 'environments']) {
      const query = `Show me Kestrel ${subject} for Quest 3`;
      const answer = findTopic(query, [...candidates, kestrel], () => false);
      assert.equal(answer?.entry, kestrel, `${voice}: ${query}`);
      assert.match(answer.context.note, /Platforms: Meta Quest 3/);
    }
    const match = input => findTopic(input, candidates, () => false);
    for (const query of ['SpeedTree', 'Show me work using SpeedTree', 'Show me artwork using SpeedTree', 'Show me artworks created with SpeedTree']) {
      const answer = match(query);
      assert.equal(answer?.entry.url, `${prefix}/galleries/vegetation/`, `${voice}: ${query}`);
      assert.match(answer.context.note, /Software: SpeedTree/);
      assert.equal(answer.entry.reference, undefined);
    }
    const standalone = match('Show me standalone VR work');
    assert.equal(standalone?.entry.url, `${prefix}/galleries/hb-egypt/`, voice);
    assert.match(standalone.context.note, /Platforms: Meta Quest 3.*standalone VR headset/s);
    assert.doesNotMatch(standalone.context.note, /Platforms: PC VR/);
    assert.ok(standalone.context.note.startsWith(commentary[voice]['hb-egypt'].context.note));
    const unityQueries = ['Unity', 'Show me projects using Unity', 'Show me projects made in Unity',
      'Show me projects created in Unity', 'Show me work built in Unity', 'Show me games developed with Unity'];
    const unityDestinations = new Set();
    for (const query of unityQueries) {
      const answer = match(query);
      assert.match(answer?.entry.url ?? '', /\/galleries\/hb-/, `${voice}: ${query}`);
      assert.match(answer.context.note, /Engine: Unity/);
      assert.equal(answer.entry.reference, undefined);
      unityDestinations.add(answer.entry.url);
    }
    assert.equal(unityDestinations.size, 1, voice);
    for (const query of ['Quest 3', 'Show me Quest 3 environments']) {
      const answer = match(query);
      assert.match(answer?.entry.url ?? '', /\/galleries\/hb-/, `${voice}: ${query}`);
      assert.match([answer.context.note, answer.reply?.answer].join('\n'), /Quest 3/i);
    }
    assert.equal(match('Show me Quest 3 environments using Unreal'), undefined, voice);
    assert.equal(match('Show me Unity environments with dinosaurs'), undefined, voice);
    const nonUnity = match('Show me VR work without Unity');
    assert.match(nonUnity.entry.url, new RegExp(`^${prefix}/galleries/`), voice);
    assert.ok(nonUnity.entry.metadataFields.some(field => field.label === 'Engine' && !/Unity/i.test(field.value)));
    assert.match(nonUnity.context.note, /Engine: [^\n]+/);
    for (const wording of ['without the Unity engine', 'without using the Unity engine']) {
      assert.equal(match(`Show me VR work ${wording}`)?.entry, nonUnity.entry, `${voice}: ${wording}`);
    }
    const scienceFiction = match('Show me science fiction, not fantasy');
    assert.match(scienceFiction.entry.url, new RegExp(`^${prefix}/galleries/`), voice);
    assert.doesNotMatch(scienceFiction.context.note, /\bFantasy\b/i);
    assert.match(scienceFiction.context.note, /Science Fiction/i);
    assert.equal(match('Show me science fiction, not fantasy themes')?.entry, scienceFiction.entry, voice);
  }
});

test('compound searches require matching technical evidence and subjects on the same entry', () => {
  const findTopic = initializeSearch();
  const field = (label, value) => ({ label, value });
  const item = (title, metadataFields, note = '') => ({ title, metadataFields, context: { note }, url: `/${title}/` });
  const unity = item('Arena', [field('Engine', 'Unity'), field('Work platforms', 'Meta Quest 3'), field('Tags', 'Environment')],
    'We compared against a separate Unreal project.');
  const release = item('Preview', [field('Engine', 'Unreal Engine 4'), field('Platforms', 'Meta Quest 3'), field('Tags', 'Environment')]);
  const studio = item('Environment', [field('Engine', 'Unreal Engine 4, Example Engine 5'), field('Tags', 'Environment')]);
  const request = 'Show me Quest 3 environments using Unreal';
  const match = (query, entries) => findTopic(query, entries, () => false);
  assert.equal(match(request, [unity, release, studio]), undefined);
  const mixed = item('Combined overview', [field('Engine', 'Unity, Unreal Engine 4'),
    field('Work platforms', 'Meta Quest 3'), field('Tags', 'Environment')]);
  assert.equal(match(request, [unity, release, mixed]), undefined);
  const verified = item('Documented scene', [field('Engine', 'Unreal Engine 4'), field('Work platforms', 'Meta Quest 3'), field('Tags', 'Environment')]);
  assert.equal(match(request, [unity, release, verified]).entry, verified);
  assert.equal(match('Show me Unity environments with dinosaurs', [unity]), undefined);
  const dinosaur = { ...unity, metadataFields: [...unity.metadataFields, field('Tags', 'Dinosaurs')] };
  assert.equal(match('Show me Unity environments with dinosaurs', [unity, dinosaur]).entry, dinosaur);
  assert.equal(match('Unreal Engine 5 environments', [studio]), undefined);
});

test('spelling fallback uses up to two letter edits and prefers the original search and then the fewest edits', () => {
  const findTopic = initializeSearch();
  const dungeon = {
    title: 'Cellar', reference: artworkId, context: { note: 'Authored note.' },
    metadataFields: [{ label: 'Tags', value: 'Stone, Dungeon' }],
  };
  const danger = { title: 'Danger', context: { note: 'Authored note.' } };
  const match = (query, entries = [danger, dungeon]) => findTopic(query, entries, () => false);
  for (const typo of ['dangeon', 'dungon', 'dungeoon', 'dugneon', 'dngeox']) {
    const result = match(typo);
    assert.equal(result?.entry, dungeon, typo);
    assert.equal(result.corrections.get(typo), 'dungeon', typo);
    assert.match(result.context.note, /Tags: Stone, Dungeon/);
  }
  const exact = { ...danger, title: 'Dangeon' };
  assert.equal(match('dangeon', [dungeon, exact])?.entry, exact);
  assert.equal(match('dungeon')?.corrections, undefined);
  assert.equal(match('stome dangeon')?.entry, dungeon);
  assert.equal(match('stome dangoen'), undefined);
  assert.equal(match('dangeon', [danger])?.entry, danger);
  assert.equal(match('dangeon', []), undefined);
});

test('spelling fallback keeps documented words, platform versions and explicit exclusions', () => {
  const findTopic = initializeSearch();
  const gallery = (title, tags, engine, platform) => ({
    title, context: { note: 'Authored note.' }, metadataFields: [
      { label: 'Tags', value: tags }, { label: 'Engine', value: engine },
      { label: 'Work platforms', value: platform },
    ],
  });
  const quest = gallery('Cellar', 'Dungeon', 'Unity', 'Meta Quest 3');
  const asura = gallery('Catacombs', 'Dungeon', 'Asura', 'PC VR');
  const stones = gallery('Quarry', 'Stone', 'Unity', 'Meta Quest 3');
  const match = query => findTopic(query, [quest, asura, stones], () => false);
  assert.equal(match('dangeon made for Quset 3')?.entry, quest);
  assert.equal(match('dangeon made for Quset 2'), undefined);
  assert.equal(match('dangeon without Unity')?.entry, asura);
  assert.equal(match('dangeon without Untiy'), undefined);
  assert.equal(match('Stone dangeon'), undefined);
});

test('Assistant recognizes subject phrases in both directions and keeps every other requirement', () => {
  const findTopic = initializeSearch();
  const scene = (title, tags, engine = 'Unity') => ({ title, reference: artworkId, context: { note: 'Authored work' },
    metadataFields: [{ label: 'Tags', value: tags }, { label: 'Engine', value: engine },
      { label: 'Work platforms', value: 'Meta Quest 3' }] });
  const docks = scene('Scene 1', 'Dockyard, Night');
  const day = scene('Scene 2', 'Dockyard, Daylight');
  const search = (query, entries = [day, docks]) => findTopic(query, entries, () => false);

  const match = search('Show me pictures of docks after dark');
  assert.equal(match?.entry, docks);
  assert.equal(match.recognizedSubject, true);
  assert.equal(match.corrections, undefined);
  assert.match(match.context.note, /Tags: Dockyard, Night/);
  assert.equal(search('docks after dark made for Quest 2'), undefined);
  assert.equal(search('docks after dark without Unity'), undefined);
  assert.equal(search('docks after dark', [day]), undefined);

  const named = scene('Docks After Dark', 'Environment');
  assert.equal(search('docks after dark', [docks, named])?.entry, named);
  const hallway = scene('Scene 3', 'Stone Hallway', 'Asura');
  assert.equal(search('stone corridor without Unity', [docks, hallway])?.entry, hallway);
  const corridor = scene('Scene 4', 'Stone Corridor');
  const typo = search('stone hallawy', [corridor]);
  assert.equal(typo?.entry, corridor);
  assert.equal(typo.corrections.get('hallawy'), 'hallway');
});

test('exclusions require a documented alternative on the same facet and reject ambiguous syntax', () => {
  const findTopic = initializeSearch();
  const field = (label, value) => ({ label, value });
  const item = (title, metadataFields) => ({ title, metadataFields, context: { note: 'Authored note.' }, url: `/${title}/` });
  const unity = item('VR', [field('Engine', 'Unity'), field('Platforms', 'PC VR')]);
  const noEngine = item('VR study', [field('Platforms', 'PC VR')]);
  const documented = item('Known work', [field('Engine', 'Asura'), field('Platforms', 'PlayStation VR')]);
  const query = 'Show me VR work without Unity';
  const match = (request, entries) => findTopic(request, entries, () => false);
  assert.equal(match(query, [unity, noEngine]), undefined);
  assert.equal(match(query, [unity, noEngine, documented]).entry, documented);
  assert.match(match('Show me VR work without using Unity', [unity, documented]).context.note, /Engine: Asura/);
  assert.equal(match('Show me VR work without Unity or Asura', [unity, documented]), undefined);
  assert.equal(match('Show me VR work without', [unity, documented]), undefined);
  const unreal5 = item('UE5', [field('Engine', 'Unreal Engine 5'), field('Platforms', 'PC VR')]);
  const unrealUnknown = item('Unversioned', [field('Engine', 'Unreal'), field('Platforms', 'PC VR')]);
  const unreal4 = item('UE4', [field('Engine', 'Unreal Engine 4'), field('Platforms', 'PC VR')]);
  assert.equal(match('Show me VR work without Unreal Engine 5', [unreal5, unrealUnknown]), undefined);
  assert.equal(match('Show me VR work without Unreal Engine 5', [unreal5, unrealUnknown, unreal4]).entry, unreal4);
  assert.equal(match('Show me VR work without the Unreal Engine 5 engine', [unreal5, unrealUnknown]), undefined);
  assert.equal(match('Show me VR work without the Unreal Engine 5 engine', [unreal5, unrealUnknown, unreal4]).entry, unreal4);

  const mixed = item('Science Fiction Fantasy', [field('Themes', 'Science Fiction, Fantasy')]);
  const sciFi = item('Space', [field('Themes', 'Science Fiction')]);
  const noClassification = { ...noEngine, context: { note: 'Science fiction environment.' } };
  const onlyStyle = { ...noClassification, metadataFields: [field('Art style', 'Stylised')] };
  const sciFiQuery = 'Show me science fiction, not fantasy';
  assert.equal(match(sciFiQuery, [mixed, noClassification, onlyStyle]), undefined);
  assert.equal(match(sciFiQuery, [mixed, noClassification, onlyStyle, sciFi]).entry, sciFi);
});

test('GO reveals the curated fallback artwork and preserves searches with supporting evidence', async () => {
  for (const prefix of ['', '/artur']) {
    const navigation = [];
    const diagnostics = [];
    const recordedDestinations = [];
    const samePageJumps = [];
    const shown = [];
    const shownQueries = [];
    const searchInput = {};
    const searchStatus = {};
    const fallbackArtworkId = '24299ccf-0938-87fb-b138-9a7e50b72d9d';
    const fallbackGalleries = [{ gallery: 'unity-work', artwork: fallbackArtworkId }];
    const voice = prefix ? 'personal' : 'studio';
    const fallbackKey = `gallery-commentary:${voice}:fallback-artwork`;
    const storage = new Map();
    const sessionStorage = { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) };
    const filters = { active: false, matchesTopic: entry => entry.reference !== fallbackArtworkId };
    const topLeft = { x: 0, y: 0 };
    const source = { top: 120, dockPosition: { x: .6, y: .5 } };
    const location = new URL(`${origin}${prefix}/`);
    location.assign = href => navigation.push(new URL(href));
    const takeoff = Promise.withResolvers();
    let flight = takeoff.promise;
    let flights = 0;
    const candidate = (key, engine) => ({ key, title: key, url: `${prefix}/galleries/${key}/`, context: { note: 'Authored work' },
      manifest: `/galleries/${key}/gallery.json`,
      metadataFields: [{ label: 'Engine', value: engine }, { label: 'Platforms', value: 'PC VR' },
        { label: 'Tags', value: 'Dungeon, Corridor' }] });
    const gallery = candidate('asura-work', 'Asura');
    gallery.artworks = [{ title: 'Vault Study', reference: artworkId, context: { note: 'The vault from above.' } }];
    const go = initializeSearchSubmit({
      searchInput, searchStatus, filters, sessionStorage, fallbackKey, lastFallback: undefined,
      window: { PortfolioDiagnostics: { state(_feature, _mode, _reason, details) { diagnostics.push(details); } } },
      voice,
      location, staticPage: true, galleryLanding: topLeft, captureHistorySource: () => source, dockPosition: () => topLeft,
      flyDockTo: destination => { assert.equal(destination, topLeft); flights++; return flight; },
      pushHistoryLocation: (href, destination, originState) => samePageJumps.push({ href, destination, originState }),
      showMatch: (match, query) => { shown.push(match.entry.reference); shownQueries.push(query); },
      fallbackGalleries,
      loadSearchIndex: async () => [candidate('unity-work', 'Unity'), gallery],
      rememberCrossPageArrival: (url, originState, flying) => {
        assert.equal(originState, source);
        assert.equal(flying, true);
        recordedDestinations.push(url.href);
      },
    });
    const miss = 'Show me VR work using Unity with dinosaurs';
    const fallback = go(miss);
    await new Promise(setImmediate);
    assert.equal(flights, 1);
    assert.equal(navigation.length, 1, 'the browser navigates while the flight is pending');
    takeoff.resolve(true);
    await fallback;
    assert.equal(navigation[0].pathname, `${prefix}/galleries/unity-work/`);
    assert.equal(navigation[0].hash, `#show-work=1&artwork=${fallbackArtworkId}`);
    assert.equal(storage.get(fallbackKey), fallbackArtworkId);
    assert.equal(diagnostics.at(-1).method, 'Gallery fallback');
    assert.equal(diagnostics.at(-1).score, undefined);
    assert.equal(diagnostics.at(-1).contributions, undefined);
    assert.deepEqual(recordedDestinations, [navigation[0].href]);
    await go('Show me VR work without Unity or Asura');
    assert.match(searchStatus.textContent, /state each exclusion separately/);
    assert.equal(navigation.length, 1);
    const valid = 'Show me VR work without Unity';
    await go(valid);
    assert.equal(navigation[1].pathname, `${prefix}/galleries/asura-work/`);
    assert.deepEqual(recordedDestinations, navigation.map(url => url.href));
    const selection = new URLSearchParams(navigation[1].hash.slice(1));
    assert.equal(selection.get('show-work'), '1');
    assert.equal(selection.get('query'), valid);
    assert.equal(selection.get('evidence'), 'Engine');
    assert.equal(selection.has('spelling'), false);
    assert.ok(diagnostics.at(-1).score > 0);
    await go('Show me VR work without Unity or Asura');
    assert.equal(diagnostics.at(-1).method, 'No result');
    assert.equal(diagnostics.at(-1).score, undefined);
    assert.equal(diagnostics.at(-1).competitors, undefined);

    const typo = 'Show me dangoen without Unity';
    await go(typo);
    assert.equal(navigation[2].pathname, `${prefix}/galleries/asura-work/`);
    const corrected = new URLSearchParams(navigation[2].hash.slice(1));
    assert.equal(corrected.get('query'), typo);
    assert.equal(corrected.get('spelling'), 'dangoen:dungeon');
    assert.equal(corrected.get('evidence'), 'Engine');

    await go('A hallway without Unity');
    assert.equal(navigation[3].pathname, `${prefix}/galleries/asura-work/`);
    const subject = new URLSearchParams(navigation[3].hash.slice(1));
    assert.equal(subject.get('query'), 'A hallway without Unity');
    assert.equal(subject.get('subject'), '1');
    assert.equal(subject.get('evidence'), 'Engine');

    await go('A hallawy without Unity');
    assert.equal(diagnostics.at(-1).method, 'Spelling correction and subject recognition');

    location.href = `${origin}${gallery.url}`;
    const samePage = Promise.withResolvers();
    flight = samePage.promise;
    const artworkJump = go('Vault Study');
    await new Promise(setImmediate);
    assert.equal(samePageJumps.length, 0);
    samePage.resolve(true);
    await artworkJump;
    assert.equal(flights, 6);
    assert.deepEqual(shown, [artworkId]);
    assert.equal(samePageJumps[0].destination.dockPosition, topLeft);
    assert.equal(samePageJumps[0].originState, source);
    flight = Promise.resolve(false);
    await go('Vault Study');
    assert.equal(navigation.length, 5);
    assert.equal(samePageJumps.length, 1);
    assert.equal(searchStatus.textContent, '');

    location.href = `${origin}${prefix}/galleries/unity-work/`;
    flight = Promise.resolve(true);
    await go(miss);
    assert.equal(navigation.length, 5);
    assert.equal(new URL(samePageJumps.at(-1).href).hash, `#show-work=1&artwork=${fallbackArtworkId}`);
    assert.deepEqual(shown, [artworkId, fallbackArtworkId]);
    assert.equal(shownQueries.at(-1), miss, 'the missed query stays ready for the next Go');

    location.href = `${origin}${prefix}/`;
    filters.active = true;
    await go(miss);
    assert.equal(navigation.at(-1).pathname, `${prefix}/galleries/unity-work/`);
    assert.equal(navigation.at(-1).hash, '#show-work=1', 'a hidden pick can only fall back to the gallery');
    assert.equal(storage.get(fallbackKey), fallbackArtworkId, 'a gallery-only result does not advance the artwork sequence');

    fallbackGalleries.push({ gallery: 'asura-work', artwork: artworkId });
    await go(miss);
    assert.equal(navigation.at(-1).pathname, gallery.url);
    assert.equal(navigation.at(-1).hash, `#show-work=1&artwork=${artworkId}`);
    assert.equal(diagnostics.at(-1).title, 'Vault Study');
    assert.equal(diagnostics.at(-1).galleryTitle, gallery.title);
  }
});

test('GO cycles through every configured artwork in order and resumes the sequence after navigation', async () => {
  const fallbackGalleries = JSON.parse(source('_data/assistant_fallback_galleries.json'));
  const [first, second] = fallbackGalleries;
  assert.equal(new Set(fallbackGalleries.map(pick => pick.artwork)).size, fallbackGalleries.length);
  const storage = new Map();
  const sessionStorage = { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) };

  for (const [voice, prefix] of [['studio', ''], ['personal', '/artur']]) {
    const fallbackKey = `gallery-commentary:${voice}:fallback-artwork`;
    const route = gallery => `${prefix}/galleries/${gallery}/`;
    const topics = [...new Set(fallbackGalleries.map(pick => pick.gallery))].reverse().map(key => ({
      key, title: key, url: route(key), manifest: `/galleries/${key}/gallery.json`,
      context: { note: 'Authored work' },
    }));
    topics.find(topic => topic.key === second.gallery).artworks = [
      { title: 'Vault Study', reference: artworkId, context: { note: 'Stone arches from above.' } },
    ];
    const location = new URL(`${origin}${prefix}/`);
    const navigate = href => { location.href = href; };
    location.assign = navigate;
    const initializeVisit = () => initializeSearchSubmit({
      searchInput: {}, searchStatus: {}, window: {}, voice, location, fallbackGalleries, fallbackKey, sessionStorage,
      lastFallback: sessionStorage.getItem(fallbackKey), staticPage: false, galleryLanding: { x: 0, y: 0 },
      loadSearchIndex: async () => topics, flyDockTo: async () => true,
      captureHistorySource() {}, dockPosition() {}, pushHistoryLocation: navigate, showMatch() {}, rememberCrossPageArrival() {},
    });
    const assertDestination = ({ gallery, artwork }) => {
      assert.equal(location.pathname, route(gallery));
      assert.equal(location.hash, `#show-work=1&artwork=${artwork}`);
    };
    const miss = 'qxzvptk wzzfhnq';
    const go = initializeVisit();
    await go(miss);
    assertDestination(first);
    await go('Vault Study');
    assertDestination({ gallery: second.gallery, artwork: artworkId });
    assert.equal(storage.get(fallbackKey), first.artwork, 'a search hit does not advance the fallback');

    const nextGo = initializeVisit();
    for (const pick of [...fallbackGalleries.slice(1), first]) {
      await nextGo(miss);
      assertDestination(pick);
      assert.equal(storage.get(fallbackKey), pick.artwork);
    }
  }
});

test('a gallery search commits even if EVE’s flight is interrupted', async () => {
  const url = new URL('https://digitalshamans.co.uk/galleries/example/#show-work=1');
  const page = {};
  const match = {};
  const calls = [];
  const searchStatus = {};
  const source = commentaryScript.slice(commentaryScript.indexOf('    async function showGalleryResult('),
    commentaryScript.indexOf('    function mountGallery('));
  const showGalleryResult = runInNewContext(source + '\nshowGalleryResult;', {
    location: new URL('https://digitalshamans.co.uk/'), searchRequest: 1, galleryNavigationRequest: undefined,
    canUseOriginalPage: () => false, searchStatus, galleryLanding: {}, dockPosition: () => ({}),
    prepareGallery: async () => page, flyDockTo: async () => false,
    pushHistoryLocation: href => calls.push(href), mountGallery: view => calls.push(view),
    showMatch: result => calls.push(result)
  });
  assert.equal(await showGalleryResult(url, {}, 1, match, 'example'), true);
  assert.deepEqual(calls, [url.href, page, match]);
});

test('standalone VR requires affirmative gallery evidence for a recorded work platform', async () => {
  const sourceUrl = '/assets/gallery-commentary-topics.json';
  const { GalleryData, PortfolioMetadata } = initialize(async () => response({
    studio: [{ ...topic, context: { note: 'We designed this arena for a standalone VR headset. We built and profiled it on PICO 4.' } },
      { ...topic, key: 'other-voice-only', url: '/galleries/other-voice-only/' }],
    personal: [topic],
  }));
  const personal = await PortfolioMetadata.loadTopics(sourceUrl, 'personal');
  const studio = await PortfolioMetadata.loadTopics(sourceUrl, 'studio');
  assert.deepEqual(asObject(personal.map(entry => entry.url)), [topic.url]);
  assert.equal(personal[0].context.note, topic.context.note);
  const findTopic = initializeSearch();
  const match = (fields, entry = studio[0]) => {
    const document = GalleryData.parseDocument(JSON.stringify({ ...album, platforms: ['PC VR'], ...fields }));
    return findTopic('Show me work for stand-alone virtual reality headsets',
      [PortfolioMetadata.addGalleryMetadata(entry, document, data.artworks)], () => false);
  };
  assert.match(match({ workPlatforms: ['PICO 4', 'PICO 5'] }).context.note, /Platforms: PICO 4\./);
  assert.equal(match({ workPlatforms: ['PICO 4', 'PICO 5'] }, personal[0]), undefined);
  assert.equal(match({}), undefined);
  assert.equal(match({ workPlatforms: ['PC VR'] }), undefined);
  assert.equal(match({ workPlatforms: ['PICO 5'] }), undefined);
  assert.equal(match({ fieldOrigins: { workPlatforms: { source: 'manual' } },
    proposals: { workPlatforms: { value: ['PICO 4'], source: 'record' } } }), undefined);
  assert.equal(match({ workPlatforms: ['PICO 4'] }, { ...topic,
    authoredGalleryEvidence: ['We tested the PC VR release using PICO 4.'] }), undefined);
  assert.equal(match({ workPlatforms: ['PICO 4'] }, { ...topic,
    authoredGalleryEvidence: ['We did not develop it for a standalone VR headset. We tested on PICO 4.'] }), undefined);
});

test('EVE loads and searches the active gallery profile with a shared artwork UUID', async () => {
  const topicsUrl = '/assets/gallery-commentary-topics.json?v=profiles';
  const profiles = {
    studio: { title: 'Studio example', url: '/galleries/example/', manifest: '/galleries/example/gallery-studio.json?v=ds',
      description: 'Studio scope', context: { note: 'Studio scope' }, engine: 'Unity' },
    personal: { title: 'Personal example', url: '/artur/galleries/example/', manifest: '/galleries/example/gallery-personal.json?v=ap',
      description: 'Personal scope', context: { note: 'Personal scope' }, engine: 'Unreal Engine' },
  };
  const rawTopics = Object.fromEntries(Object.entries(profiles).map(([voice, profile]) => [voice, [{ ...topic, ...profile }]]));
  const findTopic = initializeSearch();
  for (const [voice, profile] of Object.entries(profiles)) {
    const calls = [];
    const { PortfolioMetadata } = initialize(async url => {
      const path = url.slice(origin.length);
      calls.push(path);
      if (path === topicsUrl) return response(rawTopics);
      assert.equal(path, profile.manifest);
      return response({ ...album, title: profile.title, description: profile.description, engine: profile.engine });
    });
    const topics = await PortfolioMetadata.loadTopics(topicsUrl, voice);
    const [entry] = await PortfolioMetadata.enrichTopics(topics, data.artworks);
    const match = findTopic(`Work created with ${profile.engine}`, [entry], () => false);
    assert.equal(match.entry.url, profile.url);
    assert.match(match.context.note, new RegExp(`^${profile.context.note}.*Engine: ${profile.engine}`, 's'));
    assert.equal(findTopic(`Work created with ${voice === 'studio' ? profiles.personal.engine : profiles.studio.engine}`,
      [entry], () => false), undefined);
    assert.equal(entry.artworks[0].reference, artworkId);
    assert.equal(entry.artworks[0].title, data.artworks[artworkId].title);
    assert.deepEqual(calls, [topicsUrl, profile.manifest]);
  }
});

test('a gallery software field cannot establish how an individual artwork was made', () => {
  const { GalleryData, PortfolioMetadata } = initialize();
  const findTopic = initializeSearch();
  const document = GalleryData.parseDocument(JSON.stringify(album));
  const gallery = PortfolioMetadata.addGalleryMetadata(topic, document, data.artworks);
  const query = 'Show me industrial artworks created with Blender';
  assert.equal(findTopic(query, gallery.artworks, () => false), undefined);
  const direct = PortfolioMetadata.addGalleryMetadata(topic, document,
    { [artworkId]: { ...data.artworks[artworkId], software: ['Blender'] } });
  assert.equal(findTopic(query, direct.artworks, () => false)?.entry.reference, artworkId);
});

test('multiple gallery classifications are visible in EVE without changing artwork classifications', () => {
  const { GalleryData, PortfolioMetadata } = initialize();
  const document = GalleryData.parseDocument(JSON.stringify({
    ...album, artStyle: ['Stylised', 'Realistic'], engine: ['Unity', 'Unreal Engine 5'], genre: ['Adventure', 'Puzzle'],
  }));
  const record = { ...data.artworks[artworkId], artStyle: 'Stylised', engine: 'Asura', genre: ['Simulation'] };
  const entry = PortfolioMetadata.addGalleryMetadata(topic, document, { [artworkId]: record });
  const fields = result => Object.fromEntries(result.metadataFields.map(field => [field.label, field.value]));
  for (const [label, expected] of [['Art style', 'Stylised, Realistic'], ['Engine', 'Unity, Unreal Engine 5'], ['Genre', 'Adventure, Puzzle']]) {
    assert.equal(fields(entry)[label], expected);
  }
  for (const [label, expected] of [['Art style', 'Stylised'], ['Engine', 'Asura'], ['Genre', 'Simulation']]) {
    assert.equal(fields(entry.artworks[0])[label], expected);
  }
});

test('one artwork has the same project facts and search evidence in every gallery', () => {
  const { GalleryData, PortfolioMetadata } = initialize();
  const findTopic = initializeSearch();
  const reused = { ...album, slug: 'reused', title: 'Mixed collection', engine: 'Unreal', genre: ['Puzzle'],
    items: [{ image: 'Moved.jpg', artworkIds: [artworkId] }] };
  const record = { ...data.artworks[artworkId], project: 'Harbour Project', engine: 'Asura', platforms: ['PC'], genre: ['Tactical Shooter'],
    workPlatforms: ['Xbox'], artStyle: 'Realistic', caption: 'An authored courtyard caption.', notes: 'Original lighting pass.' };
  const [first, second] = [album, reused].map(gallery => {
    const source = { ...topic, key: gallery.slug, title: gallery.title, url: `/galleries/${gallery.slug}/` };
    const doc = GalleryData.parseDocument(JSON.stringify(gallery));
    return PortfolioMetadata.addGalleryMetadata(source, doc, { [artworkId]: record }).artworks[0];
  });
  assert.deepEqual(asObject(first.metadataFields), asObject(second.metadataFields));
  for (const artwork of [first, second]) {
    const match = input => findTopic(input, [artwork], () => false);
    const result = match('Harbour Project Asura architecture');
    assert.match(result.context.note, /Project: Harbour Project · Engine: Asura/);
    assert.doesNotMatch(result.context.note, /Original lighting pass|Notes:/);
    assert.ok(!result.entry.metadataFields.some(field => field.label === 'Notes'));
    assert.equal(match('Courtyard').context.note, record.caption);
    assert.equal(match('original lighting pass'), undefined);
    assert.match(match('Xbox').context.note, /Platforms: PC, Xbox/);
    assert.match(match('Show me artwork targeting Xbox').context.note, /Platforms: Xbox/);
    assert.equal(match('industrial architecture using Unity'), undefined);
    assert.equal(match('Unreal architecture'), undefined);
    assert.match(match('Tactical Shooter').context.note, /Genre: Tactical Shooter/);
    assert.equal(match('Puzzle'), undefined);
  }
});

test('artwork platform projection merges legacy fields and keeps only current canonical role evidence', () => {
  const { GalleryData, PortfolioMetadata } = initialize();
  const findTopic = initializeSearch();
  const document = GalleryData.parseDocument(JSON.stringify(album));
  const project = record => PortfolioMetadata.addGalleryMetadata(topic, document, { [artworkId]: record }).artworks[0];
  const legacy = project({ platforms: ['Windows', 'Meta Quest 3'], workPlatforms: ['meta quest 3', 'PICO 4'] });
  assert.deepEqual(asObject(legacy.metadataFields), [{ label: 'Platforms', value: 'Windows, Meta Quest 3, PICO 4' }]);
  assert.deepEqual(asObject(legacy.artworkPlatforms), {
    values: ['Windows', 'Meta Quest 3', 'PICO 4'], release: ['Windows', 'Meta Quest 3'], work: ['Meta Quest 3', 'PICO 4'],
  });
  const input = {
    platforms: ['Windows', 'Meta Quest 3', 'Cloud Deck 9', 'PICO 4'], workPlatforms: ['Ghost VR'],
    platformEvidence: { roles: { Windows: ['release'], 'Meta Quest 3': ['work'], 'PICO 4': ['work'], 'Ghost VR': ['work'] },
      releaseOrigin: { source: 'record', reference: 'https://example.test/release' } },
  };
  const original = JSON.stringify(input);
  const migrated = project(input);
  assert.equal(JSON.stringify(input), original);
  assert.deepEqual(asObject(migrated.metadataFields), [{ label: 'Platforms', value: 'Windows, Meta Quest 3, Cloud Deck 9, PICO 4' }]);
  assert.deepEqual(asObject(migrated.artworkPlatforms), {
    values: ['Windows', 'Meta Quest 3', 'Cloud Deck 9', 'PICO 4'], release: ['Windows'], work: ['Meta Quest 3', 'PICO 4'],
  });
  const match = input => findTopic(input, [migrated], () => false);
  assert.match(match('Show me artwork released on Windows').context.note, /Platforms: Windows$/);
  assert.match(match('Show me artwork targeting PICO 4').context.note, /Platforms: Meta Quest 3, PICO 4$/);
  assert.equal(match('Show me artwork released on PICO 4'), undefined);
  assert.equal(match('Show me artwork targeting Windows'), undefined);
  assert.equal(match('Show me artwork targeting Ghost VR'), undefined);
  assert.equal(match('Show me artwork for Ghost VR'), undefined);
  assert.ok(match('Show me artwork Cloud Deck 9'));
  assert.equal(match('Show me artwork targeting Cloud Deck 9'), undefined);
  assert.equal(match('Show me artwork released on Cloud Deck 9'), undefined);
  const generic = project({ platforms: ['Cloud Deck 9'] });
  assert.ok(findTopic('Cloud Deck 9', [generic], () => false));
  assert.equal(findTopic('Show me artwork released on Cloud Deck 9', [generic], () => false), undefined);
  const genericPico = project({ platforms: ['PICO 4'] });
  assert.equal(findTopic('Show me artwork PICO 4', [genericPico, migrated], () => false).entry, genericPico);
  assert.equal(findTopic('Show me artwork targeting PICO 4', [genericPico, migrated], () => false).entry, migrated);
  const cleared = project({ ...input, platforms: [], fieldOrigins: { platforms: { source: 'manual' } } });
  assert.deepEqual(asObject(cleared.artworkPlatforms), { values: [], release: [], work: [] });
  assert.equal(findTopic('Show me work for Quest 3', [cleared, migrated], () => false).entry, migrated);
});

test('an unnamed standalone artwork target requires adjacent evidence for a current work platform', () => {
  const { GalleryData, PortfolioMetadata } = initialize();
  const findTopic = initializeSearch();
  const document = GalleryData.parseDocument(JSON.stringify({ ...album, workPlatforms: ['Meta Quest 3'] }));
  const description = 'We built this scene for a standalone VR headset. We profiled the build on Meta Quest 3.';
  const match = (platforms, roles, text = { description }) => {
    const catalogue = { [artworkId]: { ...text, platforms, platformEvidence: { roles } } };
    const gallery = PortfolioMetadata.addGalleryMetadata(topic, document, catalogue);
    return findTopic('Show me standalone VR work', gallery.artworks, () => false);
  };
  const result = match(['Windows', 'Meta Quest 3'], { Windows: ['release'], 'Meta Quest 3': ['work'] });
  assert.match(result.context.note, /Platforms: Meta Quest 3.*artwork documentation.*standalone VR headset/s);
  assert.doesNotMatch(result.context.note, /Work platforms:|Windows/);
  assert.equal(match(['Meta Quest 3'], { 'Meta Quest 3': ['release'] }), undefined);
  assert.equal(match(['Meta Quest 3'], {}), undefined);
  assert.equal(match(['Windows'], { 'Meta Quest 3': ['work'] }), undefined);
  assert.equal(match(['Meta Quest 3'], { 'Meta Quest 3': ['work'] }, { notes: description }), undefined);
  assert.ok(match(['Meta Quest 3'], { 'Meta Quest 3': ['work'] }, { description: 'Indoor scene.', caption: description }));
});

test('a named standalone target is scoped to its platform even without historical roles', () => {
  const { GalleryData, PortfolioMetadata } = initialize();
  const findTopic = initializeSearch();
  const document = GalleryData.parseDocument(JSON.stringify(album));
  const artwork = (platforms, description) => PortfolioMetadata.addGalleryMetadata(topic, document, { [artworkId]: {
    title: 'Kestrel', platforms, description, fieldOrigins: { platforms: { source: 'manual' } },
  } }).artworks[0];
  const query = platform => `Show me Kestrel standalone VR work for ${platform}`;
  const match = (platform, candidate) => findTopic(query(platform), [candidate], () => false);
  const direct = artwork(['Meta Quest 3'], 'We built the Kestrel scene for standalone VR on Meta Quest 3.');
  assert.match(match('Quest 3', direct).context.note, /Platforms: Meta Quest 3\./);

  for (const sentence of [
    'We built the Kestrel scene for standalone VR on PICO 4. We tested the PC VR release on Meta Quest 3.',
    'We built the Kestrel scene for standalone VR on PICO 4 and tested it on Meta Quest 3 later.',
    'We tested the scene on Meta Quest 3 after we built it for standalone VR on PICO 4.',
  ]) {
    const mixed = artwork(['PICO 4', 'Meta Quest 3'], sentence);
    assert.equal(match('Quest 3', mixed), undefined, sentence);
    assert.match(match('PICO 4', mixed).context.note, /Platforms: PICO 4\./);
  }
});

test('Assistant projection never reads retired notes and preserves description, caption and authored gallery text', () => {
  const { GalleryData, PortfolioMetadata } = initialize();
  const findTopic = initializeSearch();
  const document = GalleryData.parseDocument(JSON.stringify(album));
  const gallery = PortfolioMetadata.addGalleryMetadata({ ...topic, context: { note: 'Authored gallery commentary about masonry.' } },
    document, { [artworkId]: {
      description: 'Ceramic tile study.', caption: 'Backlit stained glass.',
      get notes() { throw new Error('Public Notes were read.'); },
    } });
  const [artwork] = gallery.artworks;
  const match = (query, entries) => findTopic(query, entries, () => false);
  assert.equal(match('masonry', [gallery]).context.note, 'Authored gallery commentary about masonry.');
  assert.equal(match('masonry', [artwork]), undefined);
  assert.equal(match('Ceramic tile', [artwork]).context.note, 'Ceramic tile study.');
  assert.match(match('stained glass', [artwork]).context.note, /Ceramic tile study\.[\s\S]*Caption: Backlit stained glass\./);
});

test('artwork responsibilities are authored separately from contributors', () => {
  const { GalleryData, PortfolioMetadata } = initialize();
  const findTopic = initializeSearch();
  const document = GalleryData.parseDocument(JSON.stringify({ ...album, responsibilities: ['Gallery scheduling'] }));
  const contributors = [{ name: 'Avery', role: 'Art lead' }];
  const project = record => PortfolioMetadata.addGalleryMetadata(topic, document, { [artworkId]: record }).artworks[0];
  const artwork = project({ responsibilities: ['Lighting', 'Set dressing'], contributors });
  assert.deepEqual(asObject(artwork.metadataFields), [
    { label: 'Responsibilities', value: 'Lighting, Set dressing' }, { label: 'Contributors', value: 'Avery — Art lead' },
  ]);
  const match = (query, record = artwork) => findTopic(query, [record], () => false);
  assert.match(match('Lighting').context.note, /Responsibilities: Lighting, Set dressing/);
  assert.match(match('Avery').context.note, /Contributors: Avery — Art lead/);
  assert.equal(match('Gallery scheduling'), undefined);
  const cleared = project({ contributors, fieldOrigins: { responsibilities: { source: 'manual' } } });
  assert.equal(match('Responsibilities', cleared), undefined);
});

test('artwork search keeps authored answers while leaving inherited discussion out of artwork facts', () => {
  const findTopic = initializeSearch();
  const context = { note: 'Authored lighting caption.', dialogue: {
    start: { choices: [{ label: 'How was the lantern lit?', to: 'lantern' },
      { label: 'What engine was used?', to: 'gallery-engine' }] },
    lantern: { reply: 'The lantern used baked lighting.' },
  } };
  const parent = { note: 'An Unreal gallery.', dialogue: { 'gallery-engine': { reply: 'This gallery uses Unreal.' } } };
  const artwork = { reference: artworkId, title: 'Study', context, parent, key: 'unreal-gallery', aliases: ['Unreal'] };
  const match = input => findTopic(input, [artwork], () => false);
  assert.equal(match('Unreal'), undefined);
  assert.equal(match('artwork engine'), undefined);
  assert.equal(match('baked lighting').reply.id, 'lantern');
  assert.equal(match('baked lighting').turns.get('gallery-engine').reply, 'This gallery uses Unreal.');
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

test('Page notes and its return control switch between the result and gallery overview', () => {
  const { PortfolioMetadata } = initialize();
  let scrollTop = 0;
  let previewTimer;
  const displayed = [];
  const items = [0, 1].map(index => ({
    element: { getBoundingClientRect() { const top = 620 * index - scrollTop; return { top, bottom: top + 600, height: 600 }; } },
    image: { alt: `Gallery screenshot ${index + 1}` },
    filenames: index === 0 ? ['First.jpg'] : ['Second.jpg', 'Comparison.jpg'],
    visibleVariant: 0,
  }));
  const elements = items.map(item => item.element);
  let pageNotes;
  const searchBack = {
    addEventListener(_type, handler) { pageNotes = handler; },
    setAttribute(_name, value) { this.label = value; },
    focus() {},
  };
  const searchInput = {};
  const panelBody = { scrollTop: 12 };
  const conversation = { history: ['start', 'detail'] };
  let restoredView;
  const context = runInNewContext([
    commentaryScript.slice(commentaryScript.indexOf('    function currentImage('), commentaryScript.indexOf('    function collapse(')),
    commentaryScript.slice(commentaryScript.indexOf('    function showCurrentContext('), commentaryScript.indexOf('    invitation?.querySelector(')),
    commentaryScript.slice(commentaryScript.indexOf('    function setPageNotesResult('), commentaryScript.indexOf('    function revealMatch(')),
    commentaryScript.slice(commentaryScript.indexOf("    searchBack.addEventListener('click'"), commentaryScript.indexOf('    if (restart) {')),
    '({ showMatch, schedulePreview })',
  ].join('\n'), {
    mode: 'questions', staticPage: false, protectedAccess: undefined, shownArtwork: undefined, galleryMatch: undefined, pageNotesResult: undefined,
    conversation, panelBody, questions: { children: [{ open: false }, { open: true }] },
    metadata: PortfolioMetadata,
    document: { documentElement: { clientHeight: 600 }, querySelector: () => null },
    items, visible: new Set(elements), itemIndex: new Map(elements.map((element, index) => [element, index])),
    rendered: { entries: [{ artworkIds: ['first'] }, { artworkIds: ['second', 'comparison'] }] },
    catalogue: { first: { title: 'Vault', description: 'First description' },
      second: { title: 'Atrium', description: 'Second description' }, comparison: { caption: 'Comparison caption' } },
    activeProject: { label: 'Gallery', note: 'Gallery notes' }, notesById: new Map(), notesByFilename: new Map(),
    searchForm: { dataset: { artworks: '/artworks.json' } }, searchInput, searchStatus: {}, searchBack, about: undefined,
    searchRequest: 0,
    artworkApproach: undefined,
    timer: undefined, setTimeout: callback => { previewTimer = callback; }, clearTimeout: () => { previewTimer = undefined; },
    showQuestions: (note, _match, moveFocus, view) => {
      restoredView = view;
      displayed.push({ label: note.label, note: note.note, moveFocus });
    },
  });
  function settlePreview() {
    context.schedulePreview();
    assert.equal(typeof previewTimer, 'function');
    previewTimer();
  }

  context.showMatch({ entry: { reference: 'first', title: 'Vault' }, context: { label: 'Vault', note: 'Search result notes' } },
    'vault', true, false);
  settlePreview();
  assert.deepEqual(displayed, [{ label: 'Vault', note: 'Search result notes', moveFocus: true }]);
  assert.equal(searchBack.hidden, false);
  assert.equal(searchBack.textContent, 'Page notes');

  pageNotes();
  settlePreview();
  assert.deepEqual(displayed.at(-1), { label: 'Gallery', note: 'Gallery notes', moveFocus: false });
  assert.equal(searchBack.hidden, false);
  assert.equal(searchBack.textContent, '>>');
  assert.equal(searchBack.label, 'Return to search result');
  assert.equal(displayed.length, 2);
  assert.equal(searchInput.value, 'vault');

  panelBody.scrollTop = 0;
  pageNotes();
  settlePreview();
  assert.deepEqual(displayed.at(-1), { label: 'Vault', note: 'Search result notes', moveFocus: false });
  assert.equal(restoredView.conversation, conversation);
  assert.equal(restoredView.openQuestion, 1);
  assert.equal(panelBody.scrollTop, 12);
  assert.equal(searchBack.textContent, 'Page notes');

  scrollTop = 620;
  settlePreview();
  assert.deepEqual(displayed.at(-1), { label: 'Atrium', note: 'Second description', moveFocus: false });
  assert.equal(searchBack.hidden, true);
  settlePreview();
  assert.equal(displayed.length, 4);

  items[1].visibleVariant = 1;
  settlePreview();
  assert.deepEqual(displayed.at(-1), { label: 'Gallery screenshot 2, view 2', note: 'Comparison caption', moveFocus: false });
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
    commentaryScript.slice(commentaryScript.indexOf('    async function loadArtworks()'), commentaryScript.indexOf('    function currentImage(')),
    commentaryScript.slice(commentaryScript.indexOf('    async function loadSearchIndex()'), commentaryScript.indexOf('    function showMatch(')),
    'loadSearchIndex',
  ].join('\n'), {
    metadata: PortfolioMetadata, protectedAccess: undefined, searchForm: { dataset: { artworks: artworkUrl } },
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

test('opening a search result expands the panel and reveals the image before online artwork text loads', async () => {
  const { GalleryData, PortfolioMetadata } = initialize();
  const document = GalleryData.parseDocument(JSON.stringify(album));
  const { promise, resolve } = Promise.withResolvers();
  const recorded = [];
  const artwork = { reference: artworkId, title: 'Legacy caption', context: { note: 'Retired description' } };
  const openMatchFromUrl = runInNewContext(
    commentaryScript.slice(commentaryScript.indexOf('    function openMatchFromUrl('), commentaryScript.indexOf('    searchForm.addEventListener(\'submit\'')) +
    '\nopenMatchFromUrl', {
      mode: 'collapsed', localArtworks: [artwork], project: topic.context, metadata: PortfolioMetadata,
      galleryReady: Promise.resolve(document), loadCurrentArtworks: () => promise,
      searchRequest: 0, searchStatus: {}, standaloneVR: 'standalone vr',
      location: { hash: `#show-work=1&artwork=${artworkId}` }, URLSearchParams,
      currentTopic: () => ({ ...topic, artworks: [artwork] }),
      searchTopic: entry => ({ entry, replies: [] }),
      revealMatch: entry => recorded.push({ revealed: entry.reference }),
      showMatch: ({ entry }, _query, _focus, jump) => recorded.push({ shown: entry.title, note: entry.context.note, jump }),
    },
  );
  assert.equal(openMatchFromUrl(), true);
  assert.deepEqual(recorded, [{ shown: '', note: '', jump: false }, { revealed: artworkId }]);
  resolve({ [artworkId]: { fieldOrigins: { title: { source: 'manual' }, description: { source: 'manual' } } } });
  await new Promise(setImmediate);
  assert.deepEqual(recorded, [{ shown: '', note: '', jump: false }, { revealed: artworkId },
    { shown: '', note: '', jump: false }]);
});

test('a dismissed assistant can reveal a linked artwork without reopening', () => {
  const revealed = [];
  const openMatchFromUrl = runInNewContext(
    commentaryScript.slice(commentaryScript.indexOf('    function openMatchFromUrl('), commentaryScript.indexOf('    searchForm.addEventListener(\'submit\'')) +
    '\nopenMatchFromUrl', {
      mode: 'dismissed', location: { hash: `#show-work=1&artwork=${artworkId}` }, URLSearchParams,
      revealMatch: ({ reference }, top) => revealed.push({ reference, top }),
    },
  );
  assert.equal(openMatchFromUrl(true, 480), true);
  assert.deepEqual(revealed, [{ reference: artworkId, top: 480 }]);
});

test('a tile opens its gallery with an approach to an artwork that is visible under the active filters', async () => {
  const { GalleryData } = initialize();
  const revealed = [];
  const location = new URL('https://digitalshamans.co.uk/galleries/example/#show-work=1&from-tile=1&artwork=hidden');
  const history = {
    state: { portfolioAssistant: { destination: 'tile', href: location.href } },
    replaceState(state, _title, url) {
      this.state = state;
      location.href = url;
    },
  };
  const source = commentaryScript.slice(commentaryScript.indexOf('    function openMatchFromUrl('),
    commentaryScript.indexOf("    searchForm.addEventListener('submit'"));
  const openMatchFromUrl = runInNewContext(source + '\nopenMatchFromUrl;', {
    mode: 'collapsed', location, history, URL, URLSearchParams, GalleryData, searchRequest: 0,
    historyLocation: () => history.state.portfolioAssistant,
    galleryReady: Promise.resolve({ entries: [{ image: 'Visible.jpg', artworkIds: [artworkId] }] }),
    revealMatch: ({ reference }, top, approach) => revealed.push({ reference, top, approach }),
  });
  assert.equal(openMatchFromUrl(true, undefined, true), true);
  await new Promise(setImmediate);
  assert.equal(new URLSearchParams(location.hash.slice(1)).get('artwork'), artworkId);
  assert.equal(history.state.portfolioAssistant.href, location.href);
  assert.deepEqual(revealed, [{ reference: artworkId, top: undefined, approach: true }]);
});

test('arrival restores work-platform and recognized subject evidence in the selected portfolio voice', async () => {
  const { GalleryData, PortfolioMetadata } = initialize();
  const document = GalleryData.parseDocument(JSON.stringify({ ...album, platforms: ['PC VR'], workPlatforms: ['PICO 4'] }));
  const gallery = { ...topic, context: { label: album.title, note: 'Personal notes for this arena.' } };
  const query = 'Show me standalone VR work';
  const evidence = ['We built this arena for standalone VR on PICO 4.'];
  const matches = [];
  const location = { pathname: gallery.url, hash: `#show-work=1&query=${encodeURIComponent(query)}` };
  const openMatchFromUrl = runInNewContext([
    commentaryScript.slice(commentaryScript.indexOf('  function dialogueTurns('), commentaryScript.indexOf('  function showTurn(')),
    commentaryScript.slice(commentaryScript.indexOf('  const searchStopWords'), commentaryScript.indexOf('  function loadTopics')),
    commentaryScript.slice(commentaryScript.indexOf('    function openMatchFromUrl('), commentaryScript.indexOf('    searchForm.addEventListener(\'submit\'')),
    'openMatchFromUrl',
  ].join('\n'), {
    mode: 'collapsed', localArtworks: [], project: gallery.context, metadata: PortfolioMetadata,
    galleryReady: Promise.resolve(document),
    loadCurrentArtworks: async () => ({ [artworkId]: { ...data.artworks[artworkId], tags: ['Dockyard'] } }),
    loadTopics: async () => [{ ...gallery, authoredGalleryEvidence: evidence }], searchRequest: 0,
    currentTopic: () => gallery, searchStatus: {}, URLSearchParams,
    location,
    revealMatch() {}, showMatch: match => matches.push(match.context.note),
  });
  assert.equal(openMatchFromUrl(), true);
  assert.deepEqual(matches, ['']);
  await new Promise(setImmediate);
  assert.match(matches[1], /^Personal notes for this arena\.\n\nPlatforms: PICO 4.*standalone VR headset/s);
  assert.doesNotMatch(matches[1], /PC VR|We built this arena/);

  location.hash = `#show-work=1&artwork=${artworkId}&query=docks&subject=1`;
  assert.equal(openMatchFromUrl(), true);
  await new Promise(setImmediate);
  assert.match(matches.at(-1), /Artwork metadata — Tags: Dockyard/);
});

test('missing extended data leaves lightweight order and cached authored topics usable', async () => {
  const { GalleryData, PortfolioMetadata } = initialize(async () => response({}, false));
  await assert.rejects(PortfolioMetadata.loadArtworkCatalogue('/artworks.json?v=offline'));
  assert.deepEqual(asObject(GalleryData.parse(JSON.stringify(album))), album.items);
  const [result] = await PortfolioMetadata.enrichTopics([topic], {}, undefined);
  assert.equal(result.context.note, topic.context.note);
});

test('EVE coverage separates resolved records, indexed placements, missing UUIDs and unassigned images', async () => {
  const unknown = '3ab08c45-ef35-4057-a801-629fc5c677f0';
  const manifest = { ...album, items: [
    { image: 'Image.jpg', artworkIds: [artworkId] },
    { image: 'Unknown.jpg', artworkIds: [unknown] },
    { image: 'Unassigned.jpg' },
  ] };
  const topicsUrl = '/assets/gallery-commentary-topics.json?v=topics';
  const artworksUrl = '/artworks.json?v=artworks';
  const record = { ...data.artworks[artworkId], project: 'Dockyards',
    fieldOrigins: { title: { source: 'manual' }, tags: { source: 'visual' }, project: { source: 'record' } } };
  const authored = { title: 'Port warehouse', reference: artworkId, context: { note: 'Baked lighting in the warehouse.' } };
  const { PortfolioMetadata } = initialize(async url => response(url.includes('topics.json')
    ? { studio: [{ ...topic, authoredCommentary: true, artworks: [authored] }], personal: [] }
    : url.includes('artworks.json') ? { ...data, artworks: { [artworkId]: record } } : manifest));
  const audit = PortfolioMetadata.createAudit();
  const topics = await PortfolioMetadata.loadTopics(topicsUrl, 'studio');
  const catalogue = await PortfolioMetadata.loadArtworkCatalogue(artworksUrl);
  const entries = await PortfolioMetadata.enrichTopics(topics, catalogue, undefined, { audit, full: true });
  const result = PortfolioMetadata.coverageReport({ voice: 'studio', topics, catalogue, entries,
    audit, topicsUrl, artworksUrl });
  assert.equal(result.gallery.expected, 1);
  assert.equal(result.gallery.indexed, 1);
  assert.equal(result.artwork.expectedPlacements, 3);
  assert.equal(result.artwork.resolvedPlacements, 1);
  assert.equal(result.artwork.indexedPlacements, 1);
  assert.equal(result.artwork.unresolvedIds, 1);
  assert.equal(result.artwork.unassignedImages, 1);
  assert.equal(result.galleries[0].missingIds[0].id, unknown);
  assert.equal(result.commentary.galleriesWithAuthoredNotes, 1);
  assert.equal(result.fields.artwork.Tags, 1);
  assert.deepEqual(asObject(result.knowledge), { titles: 1, descriptions: 1, subjects: 1, projects: 1,
    production: 0, credits: 0, sources: { record: 1, visual: 1, manual: 1, commentary: 1 } });
  const findTopic = initializeSearch();
  const search = query => findTopic(query, entries[0].artworks, () => false, true);
  assert.deepEqual(asObject(search('Dockyard warehouse').sources), [['Artwork title', 'manual']]);
  assert.deepEqual(asObject(search('Industrial').sources), [['Artwork metadata · Tags', 'visual']]);
  assert.deepEqual(asObject(search('Baked lighting').sources), [['Artwork description / caption', 'commentary']]);
  assert.equal(result.status, 'Incomplete or unverified');
  entries[0] = { ...entries[0], artworks: [] };
  const omitted = PortfolioMetadata.coverageReport({ voice: 'studio', topics, catalogue, entries,
    audit, topicsUrl, artworksUrl });
  assert.equal(omitted.artwork.notIndexed, 1);
  assert.equal(omitted.artwork.indexedPlacements, 0);
  assert.equal(omitted.knowledge.subjects, 0);
});

test('EVE full validation bypasses ordinary cached catalogue and reports incomplete gallery inventory', async () => {
  const topicsUrl = '/assets/gallery-commentary-topics.json?v=topics';
  const artworksUrl = '/artworks.json?v=artworks';
  const requestOptions = [];
  const { PortfolioMetadata } = initialize(async (url, options) => {
    requestOptions.push({ url, cache: options.cache });
    if (url.includes('topics.json')) return response({ studio: [topic, { ...topic, url: '/galleries/missing/',
      manifest: '/galleries/missing/gallery.json?v=missing' }], personal: [] });
    if (url.includes('artworks.json')) return response(data);
    return response(album, !url.includes('/missing/') && !url.includes('sitemap.xml'));
  });
  await PortfolioMetadata.loadArtworkCatalogue(artworksUrl);
  const result = await PortfolioMetadata.validateCoverage({ voice: 'studio', topicsUrl, artworksUrl });
  assert.equal(result.gallery.expected, 2);
  assert.equal(result.gallery.retrieved, 1);
  assert.equal(result.gallery.failed, 1);
  assert.equal(result.artwork.expectedPlacements, null);
  assert.equal(result.artwork.inspectedPlacements, 1);
  assert.equal(result.artwork.indexedPlacements, 1);
  assert.equal(result.sitemap.state, 'unavailable');
  assert.equal(result.status, 'Incomplete or unverified');
  assert.equal(requestOptions.filter(item => item.url.includes('artworks.json')).length, 2);
  assert.ok(requestOptions.slice(1).every(item => item.cache === 'no-store'));
});

test('EVE diagnostic does not treat an unavailable catalogue as missing UUID records', async () => {
  const topicsUrl = '/assets/gallery-commentary-topics.json?v=topics';
  const artworksUrl = '/artworks.json?v=artworks';
  const { PortfolioMetadata } = initialize(async url => {
    if (url.includes('topics.json')) return response({ studio: [topic], personal: [] });
    if (url.includes('artworks.json')) return response(data, false);
    return response(album);
  });
  const audit = PortfolioMetadata.createAudit();
  const topics = await PortfolioMetadata.loadTopics(topicsUrl, 'studio');
  const catalogue = await PortfolioMetadata.loadArtworkCatalogue(artworksUrl).catch(() => ({}));
  const entries = await PortfolioMetadata.enrichTopics(topics, catalogue, undefined, { audit, full: true });
  const result = PortfolioMetadata.coverageReport({ voice: 'studio', topics, catalogue, entries,
    audit, topicsUrl, artworksUrl });
  assert.equal(result.artwork.expectedPlacements, 1);
  assert.equal(result.artwork.resolvedPlacements, null);
  assert.equal(result.artwork.unresolvedIds, null);
  assert.equal(result.artwork.indexedPlacements, 0);
  assert.equal(result.artworkCatalogue.state, 'failed');
});

test('EVE full validation detects public gallery routes missing from its topic list', async () => {
  const topicsUrl = '/assets/gallery-commentary-topics.json?v=topics';
  const artworksUrl = '/artworks.json?v=artworks';
  class SitemapParser {
    parseFromString() {
      return {
        querySelector: () => null,
        documentElement: { localName: 'urlset' },
        getElementsByTagNameNS: () => [
          { textContent: origin + topic.url },
          { textContent: origin + '/galleries/not-indexed/' },
          { textContent: origin + '/artur/galleries/personal-only/' },
        ],
      };
    }
  }
  const { PortfolioMetadata } = initialize(async url => response(url.includes('topics.json')
    ? { studio: [topic], personal: [] } : url.includes('artworks.json') ? data : album),
    { DOMParser: SitemapParser });
  const result = await PortfolioMetadata.validateCoverage({ voice: 'studio', topicsUrl, artworksUrl });
  assert.equal(result.gallery.expected, 1);
  assert.equal(result.gallery.retrieved, 1);
  assert.equal(result.artwork.indexedPlacements, 1);
  assert.deepEqual(asObject(result.sitemap.missingTopicPaths), ['/galleries/not-indexed/']);
  assert.equal(result.sitemap.galleryPaths, 2);
  assert.equal(result.status, 'Incomplete or unverified');
});

test('EVE full validation confirms complete coverage for the matching public route inventory', async () => {
  const topicsUrl = '/assets/gallery-commentary-topics.json?v=topics';
  const artworksUrl = '/artworks.json?v=artworks';
  class SitemapParser {
    parseFromString() {
      return { querySelector: () => null, documentElement: { localName: 'urlset' },
        getElementsByTagNameNS: () => [{ textContent: origin + topic.url }] };
    }
  }
  const { PortfolioMetadata } = initialize(async url => response(url.includes('topics.json')
    ? { studio: [topic], personal: [] } : url.includes('artworks.json') ? data : album),
    { DOMParser: SitemapParser });
  const result = await PortfolioMetadata.validateCoverage({ voice: 'studio', topicsUrl, artworksUrl });
  assert.equal(result.status, 'Complete against published sitemap and topics');
  assert.equal(result.artwork.expectedPlacements, 1);
  assert.equal(result.artwork.indexedPlacements, 1);
});

test('EVE coverage identifies offline fallback rather than asserting current metadata', async () => {
  const topicsUrl = '/assets/gallery-commentary-topics.json?v=topics';
  const artworksUrl = '/artworks.json?v=artworks';
  let offline = false;
  const { PortfolioMetadata } = initialize(async url => response(url.includes('topics.json')
    ? { studio: [topic], personal: [] } : url.includes('artworks.json') ? data : album,
    !offline || !url.includes('artworks.json')));
  await PortfolioMetadata.loadArtworkCatalogue(artworksUrl);
  offline = true;
  const audit = PortfolioMetadata.createAudit();
  const topics = await PortfolioMetadata.loadTopics(topicsUrl, 'studio');
  const nextUrl = '/artworks.json?v=new-revision';
  const catalogue = await PortfolioMetadata.loadArtworkCatalogue(nextUrl);
  const entries = await PortfolioMetadata.enrichTopics(topics, catalogue, undefined, { audit, full: true });
  const result = PortfolioMetadata.coverageReport({ voice: 'studio', topics, catalogue, entries,
    audit, topicsUrl, artworksUrl: nextUrl });
  assert.equal(result.artworkCatalogue.state, 'offline fallback');
  assert.equal(result.artwork.indexedPlacements, 1);
  assert.equal(result.status, 'Incomplete or unverified');
});

test('EVE ranking evidence reconciles with scores without changing search decisions in either portfolio', () => {
  const findTopic = initializeSearch();
  for (const prefix of ['', '/artur']) {
    const winner = { title: 'Dungeon', url: prefix + '/galleries/dungeon/', context: { note: 'Authored note.' },
      metadataFields: [{ label: 'Tags', value: 'Dungeon' }, { label: 'Engine', value: 'Unity' }] };
    const competitor = { title: 'Cellar', url: prefix + '/galleries/cellar/', context: { note: 'Authored note.' },
      metadataFields: [{ label: 'Tags', value: 'Dungeon' }, { label: 'Engine', value: 'Unity' }] };
    const entries = [competitor, winner];
    for (const query of ['Dungeon', 'dangeon', 'Unity dungeon', 'zzzzzzzzzz']) {
      const plain = findTopic(query, entries, () => false);
      const traced = findTopic(query, entries, () => false, true);
      assert.equal(traced?.entry, plain?.entry, query);
      if (!plain) { assert.equal(traced, undefined); continue; }
      assert.equal(traced.reply, plain.reply);
      assert.equal(traced.contributions.reduce((sum, item) => sum + item.points, 0), traced.score);
      assert.ok(traced.competitors.every(item => item.score <= traced.score));
    }
    const exact = findTopic('Dungeon', entries, () => false, true);
    assert.equal(exact.score, 29);
    assert.equal(exact.competitors[0].score, 8);
    assert.equal(findTopic('Dungeon', entries, entry => entry === winner, true).score, 30);
    assert.equal(findTopic('dangeon', entries, () => false, true).corrections.get('dangeon'), 'dungeon');
    assert.equal(findTopic('zzzzzzzzzz', entries, () => false, true), undefined);
  }
});

test('EVE evidence separates bonuses, eligibility and duplicate competing entries', () => {
  const findTopic = initializeSearch();
  const winner = { title: 'Dungeon', url: '/galleries/dungeon/', context: { note: 'Stone walls' },
    metadataFields: [{ label: 'Engine', value: 'Unity' }, { label: 'Tags', value: 'Dungeon' }] };
  const rival = { ...winner, title: 'Cellar', url: '/galleries/cellar/' };
  const tied = { ...winner, url: '/galleries/other/' };
  const result = findTopic('Dungeon', [winner, { ...winner }, rival, { ...rival }, tied], () => false, true);
  assert.equal(result.entry, winner);
  assert.equal(result.competitors.length, 2);
  assert.equal(result.competitors[0].score, result.score);
  assert.equal(result.competitors[1].score, 8);
  assert.equal(result.contributions.find(item => item.label === 'Exact title bonus').points, 20);
  const technical = findTopic('Unity dungeon', [winner], () => false, true);
  assert.ok(technical.sources.some(([label]) => label.startsWith('Required metadata')));
  assert.ok(technical.contributions.every(item => !item.label.startsWith('Required metadata')));
  assert.equal(technical.contributions.reduce((sum, item) => sum + item.points, 0), technical.score);
});

test('EVE records the actual points and provenance for every scoring branch', () => {
  const findTopic = initializeSearch();
  const gallery = {
    title: 'Stone Vault', url: '/galleries/vault/',
    context: { note: 'Corridor', questions: [{ question: 'Baked lighting?', answer: 'Lanterns' }] },
    description: 'Masonry',
    metadataFields: [{ label: 'Engine', value: 'Unity' }, { label: 'Work platforms', value: 'PICO 4' }],
    evidenceOrigins: { Engine: 'record', Platforms: 'record' },
    authoredGalleryEvidence: ['We built this environment for standalone VR on PICO 4.'],
  };
  const cases = [
    ['Stone Vault', 39, [['Current page bonus', 1], ['Page or gallery title / alias', 18], ['Exact title bonus', 20]]],
    ['Baked lighting', 25, [['Current page bonus', 1], ['Dialogue question', 12, 'commentary'], ['Exact dialogue question bonus', 12]]],
    ['Baked lanterns vault Unity', 26, [['Current page bonus', 1], ['Dialogue question', 6, 'commentary'],
      ['Dialogue answer', 2, 'commentary'], ['Page or gallery title / alias', 9], ['Gallery metadata · Engine', 8, 'record']]],
    ['Corridor masonry', 5, [['Current page bonus', 1], ['Page or gallery commentary', 2, 'commentary'],
      ['Page or gallery description', 2]]],
    ['Hallway', 3, [['Current page bonus', 1], ['Page or gallery commentary', 2, 'commentary']]],
    ['Standalone VR', 9, [['Current page bonus', 1], ['Standalone VR platform evidence', 8, 'record']]],
  ];
  for (const [query, score, expected] of cases) {
    const result = findTopic(query, [gallery], () => true, true);
    assert.equal(result.score, score, query);
    assert.equal(result.contributions.reduce((sum, item) => sum + item.points, 0), score);
    assert.deepEqual(Array.from(result.contributions, ({ label, points, origin, kind }) => {
      assert.equal(kind, label.endsWith(' bonus') ? 'bonus' : undefined);
      return origin ? [label, points, origin] : [label, points];
    }), expected);
  }
  assert.equal(findTopic('Hallway', [gallery], () => true, true).recognizedSubject, true);
});

test('EVE ranks distinct eligible artworks on the successful spelling pass', () => {
  const findTopic = initializeSearch();
  const item = (title, reference, galleryTitle, engine) => ({
    title, reference, galleryTitle, url: `/galleries/${galleryTitle}/`,
    catalogueArtwork: true, context: { note: 'Sandstone', questions: [] },
    metadataFields: [{ label: 'Engine', value: engine }, { label: 'Tags', value: 'Dungeon' }],
  });
  const winner = item('Dungeon', 'one', 'A', 'Asura');
  const duplicate = item('Dungeon', 'one', 'B', 'Asura');
  const tied = item('Dungeon', 'two', 'C', 'Asura');
  const excluded = item('Dungeon', 'three', 'D', 'Unity');
  const secondary = item('Cellar', 'four', 'E', 'Asura');
  const alternative = { ...item('Dangan', 'five', 'F', 'Asura'), metadataFields: [{ label: 'Engine', value: 'Asura' }] };
  const entries = [winner, duplicate, tied, excluded, secondary, alternative];
  const query = 'Dangeon Asura without Unity';
  const result = findTopic(query, entries, () => false, true);
  assert.equal(result.entry, findTopic(query, entries, () => false).entry);
  assert.equal(result.entry, winner);
  assert.equal(result.corrections.get('dangeon'), 'dungeon');
  assert.deepEqual(Array.from(result.competitors, item => [item.reference, item.galleryTitle, item.score]),
    [['two', 'C', 17], ['four', 'E', 16]]);
  assert.deepEqual(Array.from(result.checks, item => [item.kind, item.field, item.terms.join(' ')]),
    [['required', 'Engine', 'asura'], ['excluded', 'Engine', 'unity']]);
});

test('searches started in a protected gallery keep private evidence out of diagnostics for every winner', async () => {
  const start = commentaryScript.indexOf("    searchForm.addEventListener('submit'");
  const end = commentaryScript.indexOf("    searchInput.addEventListener('input'");
  const restricted = '/galleries/restricted-fixture/';
  const publicPage = '/galleries/public-fixture/';
  for (const [url, method] of [[restricted, 'Protected match — evidence not persisted'], [publicPage, 'Restricted gallery search']]) {
    const entry = url === restricted ? { title: 'Private fixture title', reference: 'private-fixture-artwork', url }
      : { title: 'Public fixture title', url };
    const match = {
      entry, score: 29, contributions: [{ label: 'Title', points: 29 }], supportingFields: ['Engine'],
      checks: [{ kind: 'excluded', field: 'Engine', terms: ['private-fixture-engine'] }],
      competitors: [{ title: 'Other fixture', score: 8 }],
    };
    const report = [];
    const location = new URL(restricted, origin);
    let submit, shown, destination;
    location.assign = href => { destination = new URL(href); };
    runInNewContext(commentaryScript.slice(start, end), {
      searchForm: { addEventListener(_type, callback) { submit = callback; } },
      searchInput: { value: 'sample' }, searchStatus: {}, searchRequest: 0, voice: 'studio',
      window: { PortfolioDiagnostics: { state(_feature, _mode, _reason, details) { report.push(details); } } },
      loadSearchIndex: async () => [], parseSearchQuery: () => ({}), isCurrent: () => true,
      findTopic: (_conditions, _candidates, _current, trace) => { assert.equal(trace, false); return match; },
      protectedAccess: { isActive: () => true }, metadata: undefined, filters: undefined, location,
      showMatch: result => { shown = result; }, URL, URLSearchParams, staticPage: false,
      captureHistorySource: () => ({}), rememberCrossPageArrival: () => {},
      rememberFallback: entry => assert.equal(entry, undefined),
    });
    await submit({ preventDefault() {} });
    if (url === restricted) assert.equal(shown, match);
    else assert.equal(destination.pathname, publicPage);
    assert.deepEqual(JSON.parse(JSON.stringify(report.at(-1))), { voice: 'studio', method });
  }
});
