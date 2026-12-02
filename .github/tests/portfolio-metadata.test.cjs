'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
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
  const code = source('assets/gallery-commentary.js');
  const findTopic = runInNewContext(
    code.slice(code.indexOf('  const searchStopWords'), code.indexOf('  function loadTopics')) + '\nfindTopic',
    { dialogueTurns: () => new Map() },
  );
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

test('missing extended data leaves lightweight order and cached authored topics usable', async () => {
  const { GalleryData, PortfolioMetadata } = initialize(async () => response({}, false));
  await assert.rejects(PortfolioMetadata.loadArtworkCatalogue('/artworks.json?v=offline'));
  assert.deepEqual(asObject(GalleryData.parse(JSON.stringify(album))), album.items);
  const [result] = await PortfolioMetadata.enrichTopics([topic], {}, undefined);
  assert.equal(result.context.note, topic.context.note);
});
