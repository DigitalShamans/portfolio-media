'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const script = fs.readFileSync(path.join(__dirname, '../../assets/gallery-commentary.js'), 'utf8');
const readWindow = script.slice(script.indexOf('  function galleryWindow()'), script.indexOf('  function enableDockMovement('));
const helpers = readWindow + script.slice(script.indexOf('  function historyLocation()'), script.indexOf('  function setMode('));
const drafts = script.slice(script.indexOf('  function rememberSearchDraft('), script.indexOf('  function historyLocation('));
const home = 'https://digitalshamans.co.uk/artur/';

function navigation(href, storage = new Map(), position = null, snapshot, readManualPlacement = () => undefined) {
  const location = new URL(href);
  const locationBack = {};
  const events = {};
  const history = {
    state: { other: 'preserved' },
    replaceState(state) { this.state = state; },
    pushState(state, _title, url) {
      this.state = state;
      location.href = url;
    }
  };
  const controls = vm.runInNewContext(helpers + `
    ({ captureHistorySource, historyDockPosition, pushHistoryLocation, claimHistoryArrival, rememberCrossPageArrival, updateLocationBack });
  `, {
    history, location, locationBack,
    window: { scrollY: 210, addEventListener: (type, handler) => { events[type] = handler; } },
    mode: 'opening', activeProject: {}, about: undefined,
    dockPosition: () => position,
    manualDockPlacement: readManualPlacement,
    snapshotDockFlight: () => snapshot,
    sessionStorage: { setItem: (key, value) => storage.set(key, value), getItem: key => storage.get(key),
      removeItem: key => storage.delete(key) },
    arrivalKey: 'assistant-arrival',
    arrivalFlightKey: 'assistant-arrival:flight'
  });
  return { ...controls, history, location, locationBack, storage, events };
}

test('a pasted search draft can be recovered by the next portfolio page', () => {
  const saved = new Map();
  function page(voice, value) {
    return vm.runInNewContext(drafts + '\n({ rememberSearchDraft, homeSearchDraft });', {
      searchInput: { value }, searchDraft: '', searchDraftKey: 'gallery-commentary:' + voice + ':search-draft',
      sessionStorage: { setItem: (key, text) => saved.set(key, text), getItem: key => saved.get(key) },
    });
  }
  const pasted = '  Chinook structural ribs  ';
  page('studio', pasted).rememberSearchDraft();
  assert.equal(page('studio', '').homeSearchDraft(), pasted);
  assert.equal(page('personal', '').homeSearchDraft(), '');
  page('studio', '').rememberSearchDraft();
  assert.equal(page('studio', '').homeSearchDraft(), '');
});

test('a same-page assistant jump exposes Back only on its recorded destination', () => {
  const state = navigation(home);
  state.claimHistoryArrival();
  assert.equal(state.locationBack.hidden, true);
  const source = state.captureHistorySource();
  let origin;
  const replace = state.history.replaceState.bind(state.history);
  state.history.replaceState = value => { origin = value; replace(value); };
  state.pushHistoryLocation(home, { destination: 'grid', top: 750 }, source);
  assert.equal(state.locationBack.hidden, false);
  assert.equal(origin.portfolioAssistant.top, 210);
  assert.equal(origin.portfolioAssistant.mode, 'opening');
  assert.equal(state.history.state.other, 'preserved');
  state.location.hash = '#portfolio';
  state.updateLocationBack();
  assert.equal(state.locationBack.hidden, true, 'another hash can inherit history.state without becoming an assistant destination');
});

test('Back keeps a newer manual placement and otherwise restores the recorded position', () => {
  const old = { x: .86, y: .82 };
  let manual = { ...old, revision: 1 };
  const source = navigation(home, new Map(), old, undefined, () => manual);
  const record = source.captureHistorySource();
  assert.equal(record.dockPlacementRevision, 1);
  assert.deepEqual(source.historyDockPosition(record), old);
  manual = { x: .045, y: .79, revision: 2 };
  assert.equal(JSON.stringify(source.historyDockPosition(record)), JSON.stringify({ x: .045, y: .79 }));
});

test('only an assistant-initiated cross-page search enables navigation Back on arrival', () => {
  const gallery = new URL('galleries/battlezone-vr/#show-work=1', home);
  const corner = { x: 0, y: 0 };
  const sharedLink = navigation(gallery.href);
  assert.equal(sharedLink.claimHistoryArrival(corner), undefined);
  assert.equal(sharedLink.locationBack.hidden, true);

  const start = { x: .6, y: .5 };
  const source = navigation(home, new Map(), start);
  source.rememberCrossPageArrival(gallery, source.captureHistorySource());
  assert.equal(source.history.state.portfolioAssistant.top, 210);
  assert.deepEqual(source.history.state.portfolioAssistant.dockPosition, start);
  const arrival = navigation(gallery.href, source.storage);
  assert.equal(arrival.claimHistoryArrival(corner).flight, undefined);
  assert.equal(arrival.locationBack.hidden, false);
  assert.equal(arrival.history.state.portfolioAssistant.destination, 'search');
  assert.deepEqual(arrival.history.state.portfolioAssistant.dockPosition, corner);
  assert.equal(arrival.storage.size, 0);
});

test('a document swap hands off the current flight frame to its matching gallery only once', () => {
  const gallery = new URL('galleries/battlezone-vr/#show-work=1', home);
  const snapshot = { keyframes: [{ translate: '500px 300px' }, { translate: '0px 0px' }], elapsed: 220, duration: 800 };
  const source = navigation(home, new Map(), { x: .6, y: .5 }, snapshot);
  source.rememberCrossPageArrival(gallery, source.captureHistorySource(), true);
  assert.equal(source.storage.has('assistant-arrival:flight'), false);
  source.events.pagehide();

  const arrival = navigation(gallery.href, source.storage);
  const claimed = arrival.claimHistoryArrival({ x: 0, y: 0 });
  assert.equal(JSON.stringify(claimed.flight), JSON.stringify(snapshot));
  assert.equal(arrival.claimHistoryArrival({ x: 0, y: 0 }), undefined);
  assert.equal(arrival.storage.size, 0);
});

test('an EVE page transition resumes from the frame captured before the outgoing snapshot', () => {
  const gallery = new URL('galleries/battlezone-vr/#show-work=1', home);
  const snapshot = { keyframes: [{ translate: '500px 300px' }, { translate: '0px 0px' }], elapsed: 180, duration: 800 };
  const source = navigation(home, new Map(), { x: .6, y: .5 }, snapshot);
  source.rememberCrossPageArrival(gallery, source.captureHistorySource(), true);
  source.events.pageswap({ viewTransition: { types: new Set(['eve-gallery']) } });
  snapshot.elapsed = 240;
  source.events.pagehide();

  const arrival = navigation(gallery.href, source.storage);
  assert.equal(arrival.claimHistoryArrival({ x: 0, y: 0 }).flight.elapsed, 180);
});
