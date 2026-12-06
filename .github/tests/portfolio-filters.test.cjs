'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { runInNewContext } = require('node:vm');

const root = join(__dirname, '../..');
const source = path => readFileSync(join(root, path), 'utf8');
const origin = 'https://portfolio.example';
const data = {
  routes: Object.fromEntries(['', '/artur'].flatMap(prefix => [
    [`${prefix}/galleries/mixed/`, { folder: 'mixed', matches: [['realistic', 'pc', 'unity'], ['stylised', 'vr', 'unreal']], galleryLabels: [] }],
    [`${prefix}/galleries/flat/`, { folder: 'flat', matches: [['realistic', 'pc', 'unity']], galleryLabels: ['realistic', 'pc', 'unity'] }],
    [`${prefix}/galleries/vr/`, { folder: 'vr', matches: [['stylised', 'vr', 'unreal']], galleryLabels: ['vr', 'unreal'] }],
    [`${prefix}/galleries/couch-heroes/`, { folder: 'couch-heroes', matches: [['stylised', 'pc']], galleryLabels: ['stylised'] }],
  ])),
  artworks: { mixed: { 'realistic-id': ['realistic', 'pc', 'unity'], 'stylised-id': ['stylised', 'vr', 'unreal'],
    'compare.jpg': ['stylised', 'vr', 'unreal'] }, flat: {}, vr: {} },
};

function node() {
  const children = [];
  return {
    hidden: false, dataset: {}, addEventListener() {}, setAttribute() {}, toggleAttribute() {},
    append(...items) { children.push(...items); }, prepend() {},
    querySelector(selector) { return selector === 'button' ? children.at(-1) : null; },
  };
}

function page(path, { stored, isHome = false, prefix = '', failed = false, filteredFolders = [] } = {}) {
  const requests = [], loads = [], events = {}, window = {};
  const location = new URL(origin + path);
  location.assign = url => loads.push(url);
  location.reload = () => loads.push('reload');
  const main = isHome ? node() : null;
  const links = Array.from({ length: 2 }, () => ({ ...node(), querySelector: () => node() }));
  const order = ['mixed', 'flat', 'vr'].map(folder => ({ url: `${prefix}/galleries/${folder}/`, title: folder }));
  const nav = !isHome ? { dataset: { galleryOrder: JSON.stringify(order) },
    querySelector: selector => links[Number(selector.endsWith('--next'))] } : null;
  const tiles = [...order, ...filteredFolders.map(folder => ({ url: `${prefix}/galleries/${folder}/`, filterOnly: true }))];
  const cards = main ? tiles.map(({ url, filterOnly = false }) => ({ hidden: filterOnly,
    hasAttribute: name => name === 'data-filter-only' && filterOnly, querySelector: () => ({ href: url }) })) : [];
  const sessionStorage = { getItem: () => stored, setItem: (_, value) => { stored = value; }, removeItem: () => { stored = undefined; } };
  window.addEventListener = (name, handler) => { events[name] = handler; };
  const document = { currentScript: { dataset: { index: '/index.json?v=revision', base: '/', home: prefix + '/' } },
    documentElement: node(), body: node(), createElement: node, dispatchEvent() {},
    querySelector: selector => selector === '.portfolio-main' ? main : selector === '.gallery-navigation' ? nav : null,
    querySelectorAll: () => cards };
  runInNewContext(source('galleries/gallery-data.js') + '\n' + source('assets/portfolio-filters.js'), {
    document, window, location, sessionStorage, URL, URLSearchParams, AbortSignal,
    CustomEvent: class {}, history: { replaceState() {} },
    fetch: async url => { requests.push(url); return { ok: !failed, json: async () => data }; },
  });
  return { filters: window.PortfolioFilters, cards, loads, links, requests, events, stored: () => stored };
}

test('homepage filters intersect at artwork level, persist in the tab and clear without fetching again', async () => {
  for (const prefix of ['', '/artur']) {
    const home = page(prefix + '/', { isHome: true, prefix });
    const { filters, cards } = home;
    assert.deepEqual(home.requests, []);
    await filters.select('style', 'stylised');
    assert.deepEqual(cards.map(card => card.hidden), [false, true, false]);
    await filters.select('platform', 'pc');
    assert.deepEqual(cards.map(card => card.hidden), [true, true, true], 'matching different artworks cannot qualify a gallery');
    await filters.select('style');
    assert.deepEqual(cards.map(card => card.hidden), [false, false, true]);
    const next = page(prefix + '/', { isHome: true, prefix, stored: home.stored() });
    await next.filters.ready;
    assert.deepEqual(next.cards.map(card => card.hidden), [false, false, true]);
    await filters.select();
    assert.deepEqual(cards.map(card => card.hidden), [false, false, false]);
    assert.equal(home.stored(), undefined);
    assert.deepEqual(home.requests, ['/index.json?v=revision']);
  }
});

test('filter-only Couch Heroes tiles appear for matching filters and hide when all work is shown', async () => {
  for (const prefix of ['', '/artur']) {
    const options = { isHome: true, prefix, filteredFolders: ['couch-heroes'] };
    const home = page(prefix + '/', options);
    const tile = home.cards.at(-1);
    assert.equal(tile.hidden, true);
    await home.filters.select('style', 'stylised');
    assert.equal(tile.hidden, false);
    await home.filters.select('platform', 'pc');
    assert.equal(tile.hidden, false);
    await home.filters.select('style', 'realistic');
    assert.equal(tile.hidden, true);
    await home.filters.select('style');
    assert.equal(tile.hidden, false);
    const reopened = page(prefix + '/', { ...options, stored: home.stored() });
    await reopened.filters.ready;
    assert.equal(reopened.cards.at(-1).hidden, false);
    await home.filters.select('platform', 'vr');
    assert.equal(tile.hidden, true);
    await home.filters.select('platform', 'pc');
    await home.filters.select();
    assert.equal(tile.hidden, true);
    assert.equal(home.stored(), undefined);
  }
});

test('engine selection intersects other facets and keeps matching artwork variants', async () => {
  const home = page('/', { isHome: true, stored: '{"platform":"pc"}' });
  const { filters, cards } = home;
  await filters.ready;
  await filters.select('engine', 'unreal');
  assert.deepEqual(cards.map(card => card.hidden), [true, true, true]);
  await filters.select('platform');
  assert.deepEqual(cards.map(card => card.hidden), [false, true, false]);

  const gallery = page('/galleries/mixed/', { stored: home.stored() });
  await gallery.filters.ready;
  const entries = [{ image: 'primary.jpg', compare: 'compare.jpg',
    artworkIds: ['realistic-id', 'stylised-id'] }, { image: 'unspecified.jpg' }];
  assert.deepEqual(JSON.parse(JSON.stringify(gallery.filters.filterEntries(entries))),
    [{ image: 'compare.jpg', artworkIds: ['stylised-id'] }]);
  assert.equal(gallery.filters.matchesTopic({ url: '/galleries/mixed/', reference: 'realistic-id' }), false);

  await filters.select('engine', 'unity');
  assert.deepEqual(cards.map(card => card.hidden), [false, false, true]);
  await filters.select();
  assert.deepEqual(cards.map(card => card.hidden), [false, false, false]);
  assert.equal(home.stored(), undefined);
});

test('gallery filtering keeps only matching comparison variants and offers matching adjacent galleries', async () => {
  const current = page('/artur/galleries/mixed/', { prefix: '/artur', stored: '{"style":"stylised","platform":"vr"}' });
  const { filters, links } = current;
  await filters.ready;
  const entries = [{ image: 'primary.jpg', compare: 'compare.jpg', additionalImages: ['another.jpg'],
    artworkIds: ['realistic-id', 'stylised-id', 'unknown-id'] }, { image: 'undocumented.jpg' }];
  const subset = JSON.parse(JSON.stringify(filters.filterEntries(entries)));
  assert.deepEqual(subset, [{ image: 'compare.jpg', artworkIds: ['stylised-id'] }]);
  assert.equal(entries[0].image, 'primary.jpg');
  assert.equal(filters.matchesGalleryMedia(), false);
  assert.equal(filters.matchesTopic({ url: '/artur/galleries/mixed/', reference: 'realistic-id' }), false);
  assert.equal(filters.matchesTopic({ url: '/artur/galleries/mixed/', reference: 'compare.jpg' }), true);
  assert.equal(filters.matchesTopic({ url: '/artur/galleries/flat/' }), false);
  assert.equal(filters.matchesTopic({ url: '/artur/resume/' }), true);
  assert.deepEqual(links.map(link => link.href), ['/artur/galleries/vr/', '/artur/galleries/vr/']);
  await filters.select();
  assert.deepEqual(current.loads, ['reload']);
  assert.equal(current.stored(), undefined);
  assert.equal(filters.filterEntries(entries), entries);
});

test('unavailable filter data preserves access to the portfolio', async () => {
  const home = page('/', { isHome: true, stored: '{"style":"realistic"}', failed: true });
  await home.filters.ready;
  assert.equal(home.filters.active, false);
  assert.deepEqual(home.cards.map(card => card.hidden), [false, false, false]);
  assert.equal(await home.filters.select('platform', 'vr'), false);
  assert.equal(home.filters.active, false);
});

test('EVE opens, switches and closes filter options independently of its dialogue', async () => {
  const commentary = source('assets/gallery-commentary.js');
  const setup = commentary.slice(commentary.indexOf('  function enableFilterControls('), commentary.indexOf('  async function start('));
  function button(dataset = {}, attributes = {}) {
    let activate;
    return { dataset, getAttribute: name => attributes[name], setAttribute: (name, value) => { attributes[name] = value; },
      addEventListener: (_, listener) => { activate = listener; }, click: () => activate() };
  }
  const style = button({ eveFilter: 'style' }, { 'aria-controls': 'style' });
  const platform = button({ eveFilter: 'platform' }, { 'aria-controls': 'platform' });
  const stylised = button({ eveFilterValue: 'stylised' });
  const sections = { style: { hidden: true, querySelectorAll: () => [stylised] },
    platform: { hidden: true, querySelectorAll: () => [] } };
  const clear = button();
  const toolbar = { hidden: true, querySelectorAll: () => [style, platform], querySelector: () => clear };
  const home = page('/', { isHome: true });
  let updateChoices;
  const filters = {
    get state() { return home.filters.state; },
    async select(...args) {
      const applied = await home.filters.select(...args);
      updateChoices();
      return applied;
    },
  };
  const close = runInNewContext(setup + '\nenableFilterControls(filters);', {
    panel: { querySelector: selector => selector === '.gallery-commentary__filters' ? toolbar : null },
    panelBody: { scrollTop: 0 }, filters, searchStatus: {}, placeDock() {},
    document: { getElementById: id => sections[id], addEventListener: (_, handler) => { updateChoices = handler; } },
  });
  assert.equal(toolbar.hidden, false);
  style.click();
  assert.equal(sections.style.hidden, false);
  assert.equal(style.getAttribute('aria-expanded'), 'true');
  await stylised.click();
  assert.equal(stylised.getAttribute('aria-pressed'), 'true');
  platform.click();
  assert.equal(sections.style.hidden, true);
  assert.equal(sections.platform.hidden, false);
  await clear.click();
  assert.equal(stylised.getAttribute('aria-pressed'), 'false');
  platform.click();
  assert.equal(sections.platform.hidden, true);
  style.click();
  close();
  assert.equal(style.getAttribute('aria-expanded'), 'false');
});
