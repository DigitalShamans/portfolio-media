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
    [`${prefix}/galleries/mixed/`, { folder: 'mixed', matches: [['realistic', 'pc'], ['stylised', 'vr']], galleryLabels: [] }],
    [`${prefix}/galleries/flat/`, { folder: 'flat', matches: [['realistic', 'pc']], galleryLabels: ['realistic', 'pc'] }],
    [`${prefix}/galleries/vr/`, { folder: 'vr', matches: [['stylised', 'vr']], galleryLabels: ['vr'] }],
  ])),
  artworks: { mixed: { 'realistic-id': ['realistic', 'pc'], 'stylised-id': ['stylised', 'vr'],
    'compare.jpg': ['stylised', 'vr'] }, flat: {}, vr: {} },
};

function node() {
  const children = [];
  return {
    hidden: false, dataset: {}, addEventListener() {}, setAttribute() {}, toggleAttribute() {},
    append(...items) { children.push(...items); }, prepend() {},
    querySelector(selector) { return selector === 'button' ? children.at(-1) : null; },
  };
}

function page(path, { stored, isHome = false, prefix = '', failed = false } = {}) {
  const requests = [], loads = [], events = {}, window = {};
  const location = new URL(origin + path);
  location.assign = url => loads.push(url);
  location.reload = () => loads.push('reload');
  const main = isHome ? node() : null;
  const links = Array.from({ length: 2 }, () => ({ ...node(), querySelector: () => node() }));
  const order = ['mixed', 'flat', 'vr'].map(folder => ({ url: `${prefix}/galleries/${folder}/`, title: folder }));
  const nav = !isHome ? { dataset: { galleryOrder: JSON.stringify(order) },
    querySelector: selector => links[Number(selector.endsWith('--next'))] } : null;
  const cards = main ? order.map(({ url }) => ({ hidden: false, querySelector: () => ({ href: url }) })) : [];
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
