'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '../..');
const bootstrap = fs.readFileSync(path.join(root, '_includes/portfolio-diagnostics.html'), 'utf8')
  .replace(/<script[^>]*>|<\/script>/g, '')
  .replace(/{{ include\.section \| jsonify }}/, '"gallery"')
  .replace(/{{ '([^']+)' \| relative_url \| jsonify }}/g, (_, asset) => JSON.stringify(asset));
const core = fs.readFileSync(path.join(root, 'assets/portfolio-diagnostics.js'), 'utf8');

function visit(url, timeOrigin, stored = new Map()) {
  const listeners = {};
  const loaded = [];
  const location = new URL(url);
  const window = {
    innerWidth: 1440, innerHeight: 900, devicePixelRatio: 1,
    matchMedia: query => ({ matches: ['(pointer: fine)', '(hover: hover)', '(any-pointer: coarse)'].includes(query) }),
    addEventListener: (name, callback) => { listeners[name] = callback; }
  };
  const document = {
    scripts: [], currentScript: { dataset: { eveKnowledge: fs.readFileSync(path.join(root, '_data/eve_knowledge_versions.json'), 'utf8') } },
    readyState: 'loading', baseURI: location.href, addEventListener: (name, callback) => { listeners[name] = callback; },
    head: { append: element => loaded.push(element.src) },
    createElement: tagName => ({ tagName: tagName.toUpperCase(), addEventListener() {} })
  };
  const context = vm.createContext({
    AbortController, URL, URLSearchParams, document, location, window,
    navigator: { userAgent: 'Chrome/145.0.0.0', maxTouchPoints: 10 },
    performance: { timeOrigin, now: () => 17 },
    sessionStorage: {
      getItem: key => stored.get(key),
      setItem: (key, value) => stored.set(key, value),
      removeItem: key => stored.delete(key)
    }
  });
  vm.runInContext(bootstrap, context);
  return { window, scripts: document.scripts, loaded, listeners, stored, load: () => vm.runInContext(core, context) };
}

test('ordinary visits do not request diagnostics or install observers', () => {
  const current = visit('https://example.test/galleries/hb-egypt/', 1);
  assert.equal(current.window.PortfolioDiagnostics, undefined);
  assert.deepEqual(current.loaded, []);
  assert.deepEqual(current.listeners, {});
});

test('a bare diagnostics query enables opt-in diagnostics in the current tab', () => {
  const current = visit('https://example.test/?diagnostics', 1);
  assert.ok(current.window.PortfolioDiagnostics);
  assert.ok(visit('https://example.test/galleries/example/', 2, current.stored).window.PortfolioDiagnostics);
});

test('diagnostics carry early failures and the actual transition engine across gallery pages', () => {
  const first = visit('https://example.test/galleries/hb-egypt/?diagnostics=1&privateQuery=omit', 1);
  const diagnostic = first.window.PortfolioDiagnostics;
  first.listeners.error({
    target: { tagName: 'SCRIPT', src: 'https://example.test/assets/gsap.min.js?secret=omit' }
  });
  diagnostic.state('gallery-edge', 'CSS fallback');
  first.load();
  diagnostic.event('gallery-edge', 'navigation started', { engine: 'CSS fallback', destination: '/galleries/hb-helipad/' });
  first.listeners.pagehide();
  const next = visit('https://example.test/galleries/hb-helipad/', 2, first.stored);
  next.load();
  const report = next.window.PortfolioDiagnostics.report();
  assert.equal(report.pages.length, 2);
  assert.equal(report.pages[0].events[0].details.file, 'gsap.min.js');
  assert.equal(report.pages[0].events[1].details.engine, 'CSS fallback');
  assert.equal(report.pages[1].environment.touchPoints, 10);
  assert.equal(report.pages[1].environment.primaryPointer, 'fine');
  assert.doesNotMatch(JSON.stringify(report), /privateQuery|secret|omit/);
  const closed = visit('https://example.test/?diagnostics=0', 3, first.stored);
  assert.equal(closed.window.PortfolioDiagnostics, undefined);
  assert.equal(first.stored.size, 0);
});

test('diagnostics distinguish a pending library from a loaded or failed request', () => {
  const current = visit('https://example.test/galleries/hb-egypt/?diagnostics=1', 1);
  const gsap = { tagName: 'SCRIPT', src: 'https://example.test/assets/gsap.min.js' };
  const scrollTrigger = { tagName: 'SCRIPT', src: 'https://example.test/assets/ScrollTrigger.min.js' };
  const flip = { tagName: 'SCRIPT', src: 'https://example.test/assets/Flip.min.js' };
  current.scripts.push(gsap, scrollTrigger, flip);
  current.load();
  const diagnostic = current.window.PortfolioDiagnostics;
  assert.deepEqual([...diagnostic.report().pages[0].loadingLibraries], ['gsap', 'ScrollTrigger', 'Flip']);

  current.window.gsap = { version: '3.15.1' };
  current.listeners.load({ target: gsap });
  current.window.Flip = { version: '3.15.1' };
  current.listeners.load({ target: flip });
  current.listeners.error({ target: scrollTrigger });
  const page = diagnostic.report().pages[0];
  assert.equal(page.loadingLibraries, undefined);
  assert.equal(page.libraries.gsap, '3.15.1');
  assert.equal(page.libraries.Flip, '3.15.1');
  assert.equal(page.events[0].details.file, 'gsap.min.js');
  assert.equal(page.events[0].activity, 'loaded');
  assert.equal(page.events[1].details.file, 'Flip.min.js');
  assert.equal(page.events[1].activity, 'loaded');
  assert.equal(page.events[2].activity, 'load failed');
  assert.equal(page.features['gallery-map-preview'], undefined, 'loading Flip alone does not claim that a map animation ran');
  assert.equal(page.motion['gallery-map-preview'], undefined);
  assert.equal(page.tallies['gallery-map-preview'], undefined);
  assert.equal(page.input.wheel, 0);
});

test('a failed Flip request stops loading without inventing library or animation success', () => {
  const current = visit('https://example.test/experiments/atrium-overview/?diagnostics=1', 1);
  const flip = { tagName: 'SCRIPT', src: 'https://example.test/assets/Flip.min.js' };
  current.scripts.push(flip);
  current.load();
  current.listeners.error({ target: flip });
  const page = current.window.PortfolioDiagnostics.report().pages[0];
  assert.equal(page.loadingLibraries, undefined);
  assert.equal(page.libraries.Flip, false);
  assert.equal(page.events[0].details.file, 'Flip.min.js');
  assert.equal(page.events[0].activity, 'load failed');
  assert.equal(page.motion['gallery-map-preview'], undefined);
  assert.equal(page.tallies['gallery-map-preview'], undefined);
});

test('callbacks at the same position are separate from motion and trace storage is bounded', () => {
  const current = visit('https://example.test/artur/resume/?diagnostics=1', 1);
  current.load();
  const diagnostic = current.window.PortfolioDiagnostics;
  diagnostic.sample('resume-smoother', 10, 50);
  diagnostic.sample('resume-smoother', 10, 50);
  diagnostic.sample('resume-smoother', 35, 50);
  for (let index = 0; index < 80; index++) diagnostic.event('resume-reveals', 'reveal completed');
  const page = diagnostic.report().pages[0];
  assert.equal(page.motion['resume-smoother'].callbacks, 3);
  assert.equal(page.motion['resume-smoother'].advances, 1);
  assert.equal(page.motion['resume-smoother'].maxNativeDifferencePx, 40);
  assert.equal(page.tallies['resume-reveals']['reveal completed'], 80);
  assert.equal(page.events.length, 64);
});


test('EVE coverage snapshots appear in the existing diagnostic report without extra requests', () => {
  const current = visit('https://example.test/?diagnostics=1', 1);
  const diagnostic = current.window.PortfolioDiagnostics;
  const coverage = { voice: 'studio', gallery: { expected: 27, retrieved: 26 },
    artwork: { indexedPlacements: 100 }, status: 'Incomplete or unverified' };
  diagnostic.state('eve-search', 'Last search', undefined, coverage);
  current.load();
  const report = diagnostic.report();
  assert.equal(report.pages[0].features['eve-search'].details.gallery.retrieved, 26);
  assert.equal(report.pages[0].features['eve-search'].details.artwork.indexedPlacements, 100);
  assert.equal(current.loaded.length, 1, 'only existing diagnostics script requested');
});

test('website and EVE diagnostics have independent, initially collapsed sections and shared report controls', () => {
  const markup = core.slice(core.indexOf("panel.innerHTML ="), core.indexOf("summary = panel.querySelector('summary')"));
  const website = markup.match(/<details class="portfolio-diagnostics__website" data-website-diagnostics><summary>Website diagnostics<\/summary>([\s\S]*?)<\/details>/);
  const eve = markup.match(/<details class="portfolio-diagnostics__eve" data-eve-diagnostics><summary>EVE diagnostics<\/summary>([\s\S]*?)<\/details>/);
  assert.ok(website, 'website diagnostics are independently collapsible and initially closed');
  assert.ok(eve, 'EVE diagnostics remain independently collapsible and initially closed');
  for (const selector of ['data-environment', 'data-libraries', '<dl>', 'data-record']) {
    assert.ok(website[1].includes(selector), selector + ' belongs inside website diagnostics');
  }
  assert.ok(eve[1].includes('data-eve-run'));
  assert.doesNotMatch(website[1] + eve[1], /data-copy|data-exit/);
  assert.match(markup.slice(markup.indexOf(eve[0]) + eve[0].length), /data-copy[\s\S]*data-exit/);
  assert.match(core, /results = panel\.querySelector\('\[data-website-diagnostics\] dl'\)/);
});

test('diagnostics restore the open panel, sections and selected portfolio when navigating', () => {
  const stored = new Map();
  const source = core.slice(core.indexOf('  function savePage()'), core.indexOf('  async function copyReport()'));
  function view() {
    const context = {
      viewKey: 'portfolio-diagnostics-view-v1', reportKey: 'reports',
      panel: { open: false }, website: { open: false }, eve: { open: false }, eveVoice: 'studio',
      portfolios: { studio: 'Studio portfolio', personal: 'Personal portfolio' },
      activeTest: false, report: () => ({ pages: [] }),
      sessionStorage: { getItem: key => stored.get(key), setItem: (key, value) => stored.set(key, value) },
    };
    vm.runInNewContext(source, context);
    return context;
  }
  const first = view();
  first.restoreView(true);
  assert.equal(first.panel.open, true);
  first.eve.open = true;
  first.eveVoice = 'personal';
  first.savePage();
  const next = view();
  next.restoreView();
  assert.equal(next.panel.open, true);
  assert.equal(next.website.open, false);
  assert.equal(next.eve.open, true);
  assert.equal(next.eveVoice, 'personal');
  next.panel.open = false;
  next.savePage();
  first.restoreView();
  assert.equal(first.panel.open, false);
  first.restoreView(true);
  assert.equal(first.panel.open, true, 'the footer shortcut explicitly opens the panel');
  visit('https://example.test/?diagnostics=0', 2, stored);
  assert.equal(stored.has(first.viewKey), false);
});

function floatingWindow(stored = new Map(), width = 900, height = 700) {
  const handlers = {}, windowHandlers = {}, panelHandlers = {}, properties = new Map();
  const controller = new AbortController();
  const positionKey = 'portfolio-diagnostics-position-v1';
  const window = { innerWidth: width, innerHeight: height,
    addEventListener: (type, callback) => { windowHandlers[type] = callback; } };
  const summary = { setAttribute() {}, setPointerCapture() {}, getBoundingClientRect: () => ({ height: 36 }),
    addEventListener: (type, callback) => { handlers[type] = callback; } };
  const panel = {
    dataset: {}, width: 200, height: 100,
    querySelector: () => ({ getBoundingClientRect: () => ({ height: 35 }) }),
    style: { setProperty: (key, value) => properties.set(key, value) },
    addEventListener: (type, callback) => { panelHandlers[type] = callback; },
    getBoundingClientRect() { return {
      left: this.dataset.positioned !== undefined ? parseFloat(properties.get('--diagnostics-x')) : 350,
      top: this.dataset.positioned !== undefined ? parseFloat(properties.get('--diagnostics-y')) : 500,
      width: this.width, height: this.height,
    }; },
  };
  const sessionStorage = { getItem: key => stored.get(key), setItem: (key, value) => stored.set(key, value) };
  const source = core.slice(core.indexOf('  function installWindowMovement()'), core.indexOf('  function mount()'));
  vm.runInNewContext(source + '\ninstallWindowMovement();', { window, panel, summary,
    sessionStorage, positionKey, signal: controller.signal });
  function fire(type, overrides = {}) {
    const event = { type, button: 0, pointerId: 1, clientX: 400, clientY: 520, detail: 1,
      preventDefault() { this.prevented = true; }, stopPropagation() {}, stopImmediatePropagation() {}, ...overrides };
    handlers[type](event);
    return event;
  }
  return { fire, window, panel, stored, positionKey, resize: windowHandlers.resize,
    toggle: panelHandlers.toggle };
}

test('diagnostics title bar retains clicks but dragging moves the window without toggling it', () => {
  const floating = floatingWindow();
  floating.fire('pointerdown');
  floating.fire('pointermove', { clientX: 402 });
  floating.fire('pointerup');
  assert.equal(floating.fire('click').prevented, undefined, 'small movement remains a normal click');
  assert.equal(floating.stored.size, 0);
  floating.fire('pointerdown');
  floating.fire('pointermove', { clientX: 500, clientY: 220 });
  assert.equal(floating.panel.dataset.dragging, '');
  floating.fire('pointerup');
  assert.equal(floating.panel.dataset.dragging, undefined);
  assert.equal(floating.fire('click').prevented, true, 'drag does not collapse the panel');
  assert.equal(floating.panel.getBoundingClientRect().left, 450);
  assert.equal(floating.panel.getBoundingClientRect().top, 200);
  assert.deepEqual(JSON.parse(floating.stored.get(floating.positionKey)), { x: 450, y: 200 });
  assert.equal(floating.fire('click', { detail: 0 }).prevented, undefined, 'keyboard click can toggle');
});

test('floating diagnostics stay within the viewport, restore on navigation and support keyboard movement', () => {
  const floating = floatingWindow();
  floating.fire('pointerdown');
  floating.fire('pointermove', { clientX: 3000, clientY: 2000, pointerType: 'touch' });
  floating.fire('pointerup', { pointerType: 'touch' });
  assert.equal(floating.panel.getBoundingClientRect().left, 688);
  assert.equal(floating.panel.getBoundingClientRect().top, 588);
  const next = floatingWindow(floating.stored);
  assert.equal(next.panel.getBoundingClientRect().left, 688);
  next.fire('keydown', { key: 'ArrowLeft' });
  assert.equal(next.panel.getBoundingClientRect().left, 664);
  next.window.innerWidth = 500;
  next.resize();
  assert.equal(next.panel.getBoundingClientRect().left, 288);
  next.panel.height = 400;
  next.toggle();
  assert.equal(next.panel.getBoundingClientRect().top, 288);
  next.fire('pointerdown', { pointerId: 2 });
  next.fire('pointermove', { pointerId: 2, clientX: -500, clientY: -500 });
  next.fire('pointercancel', { pointerId: 2 });
  assert.equal(next.panel.getBoundingClientRect().left, 12);
  assert.equal(next.panel.getBoundingClientRect().top, 12);
  assert.equal(next.panel.dataset.dragging, undefined);
  visit('https://example.test/?diagnostics=0', 2, next.stored);
  assert.equal(next.stored.has(next.positionKey), false);
});

test('diagnostics restore a valid scale and can still scale with browser storage blocked', () => {
  const source = core.slice(core.indexOf('  function installWindowScale('), core.indexOf('  function mount()'));
  const properties = new Map(), listeners = {};
  const select = { value: '100', addEventListener: (type, callback) => { listeners[type] = callback; } };
  let saved = '125', blocked = false, placements = 0;
  const window = { addEventListener: (type, callback) => { listeners[type] = callback; } };
  const localStorage = {
    getItem() { if (blocked) throw new Error('Storage disabled'); return saved; },
    setItem(key, value) { if (blocked) throw new Error('Storage disabled'); saved = value; }
  };
  const panel = { querySelector: () => select, style: { setProperty: (key, value) => properties.set(key, value) } };
  const signal = new AbortController().signal;
  const scaleOptions = core.match(/const windowScales = \[[^\]]+\];/)[0];
  vm.runInNewContext(scaleOptions + source + '\ninstallWindowScale(place);',
    { panel, window, localStorage, signal, place: () => placements++ });

  assert.equal(select.value, '125');
  assert.equal(properties.get('--diagnostics-scale'), 1.25);
  select.value = '150';
  listeners.change();
  assert.equal(saved, '150');
  assert.equal(properties.get('--diagnostics-scale'), 1.5);
  assert.equal(placements, 2);

  saved = '2000';
  listeners.pageshow({ persisted: true });
  assert.equal(properties.get('--diagnostics-scale'), 1);
  blocked = true;
  select.value = '75';
  listeners.change();
  listeners.pageshow({ persisted: true });
  assert.equal(properties.get('--diagnostics-scale'), .75);
});

test('EVE scoring evidence persists across navigation for both portfolio voices', () => {
  for (const voice of ['studio', 'personal']) {
    const prefix = voice === 'personal' ? '/artur' : '';
    const first = visit('https://example.test' + prefix + '/?diagnostics=1', 1);
    first.load();
    const details = { voice, title: 'Dungeon', method: 'Direct match', score: 29,
      contributions: [{ label: 'Artwork title', points: 9 }, { label: 'Exact title bonus', points: 20 }],
      competitors: [{ title: 'Cellar', score: 8 }] };
    first.window.PortfolioDiagnostics.state('eve-result', 'Last search result', undefined, details);
    first.listeners.pagehide();
    const next = visit('https://example.test' + prefix + '/galleries/dungeon/', 2, first.stored);
    next.load();
    const saved = next.window.PortfolioDiagnostics.report().pages[0].features['eve-result'].details;
    assert.deepEqual(JSON.parse(JSON.stringify(saved)), details);
  }
});

test('a recent miss supersedes the result on a restored page and older reports remain readable', () => {
  const source = core.slice(core.indexOf('  function latestMeasurement('), core.indexOf('  function renderEve('));
  const feature = 'eve-result';
  const result = { details: { voice: 'studio', score: 29, method: 'Direct match' } };
  const miss = { recordedAt: 27, details: { voice: 'studio', method: 'No result' } };
  const otherVoice = { recordedAt: 28, details: { voice: 'personal', score: 30 } };
  const restored = {
    eveVoice: 'studio', features: { [feature]: result }, pageId: 1,
    priorPages: [{ id: 2, features: { [feature]: miss } }, { id: 3, features: { [feature]: otherVoice } }],
  };
  vm.runInNewContext(source, restored);
  assert.equal(restored.latestMeasurement(feature), miss);
  restored.priorPages = [{ id: 2, features: { [feature]: result } }];
  restored.features = {};
  assert.equal(restored.latestMeasurement(feature), result);
});

test('a report written before point tracing still explains the recorded matching fields', () => {
  const source = core.slice(core.indexOf('  function renderLastResult('), core.indexOf('  function renderCoverage('));
  const container = () => ({
    textContent: '', children: [], append(...items) { this.children.push(...items); },
  });
  const body = container();
  const context = {
    body, document: { createElement: container }, identifyMatch: match => match.title,
    sourceName: origin => origin === 'commentary' ? 'Authored EVE commentary' : undefined,
    legacy: { title: 'Vault', method: 'Direct match', sources: [['Dialogue question', 'commentary']] },
  };
  vm.runInNewContext(source + '\nrenderLastResult(body, legacy);', context);
  assert.equal(body.children[1].textContent, 'Vault · Direct match');
  assert.equal(body.children[2].textContent, 'Matching fields (legacy report)');
  assert.equal(body.children[3].children[0].textContent, 'Dialogue question - Authored EVE commentary');
  body.children.length = 0;
  context.legacy = { method: 'Protected match \u2014 evidence not persisted' };
  vm.runInNewContext(source + '\nrenderLastResult(body, legacy);', context);
  assert.equal(body.children[1].textContent, 'Protected match - evidence not persisted');
});

test('knowledge versions are included in copied reports without an extra request', () => {
  const current = visit('https://example.test/?diagnostics=1', 42);
  current.load();
  const registry = JSON.parse(fs.readFileSync(path.join(root, '_data/eve_knowledge_versions.json'), 'utf8'));
  const versions = current.window.PortfolioDiagnostics.report().pages.at(-1).knowledgeVersions;
  for (const [key, history] of Object.entries(registry.components)) {
    assert.equal(versions[key].version, history.at(-1).version);
    assert.equal(versions[key].blob, history.at(-1).blob);
  }
  assert.equal(current.loaded.length, 1);
  assert.match(core, /data-eve-knowledge-versions/);
});
