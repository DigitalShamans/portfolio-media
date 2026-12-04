'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '../..');
const bootstrap = fs.readFileSync(path.join(root, '_includes/portfolio-diagnostics.html'), 'utf8')
  .replace(/<\/?script>/g, '')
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
    scripts: [],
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
  const eve = markup.match(/<details class="portfolio-diagnostics__eve" data-eve-diagnostics><summary>EVE — Metadata diagnostics<\/summary>([\s\S]*?)<\/details>/);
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
