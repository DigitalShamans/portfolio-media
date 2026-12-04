'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const script = fs.readFileSync(path.join(__dirname, '../../assets/gallery-commentary.js'), 'utf8');
const helpers = script.slice(script.indexOf('  function historyLocation()'), script.indexOf('  function setMode('));
const home = 'https://digitalshamans.co.uk/artur/';

function navigation(href, storage = new Map(), position = null) {
  const location = new URL(href);
  const locationBack = {};
  const history = {
    state: { other: 'preserved' },
    replaceState(state) { this.state = state; },
    pushState(state, _title, url) {
      this.state = state;
      location.href = url;
    }
  };
  const controls = vm.runInNewContext(helpers + `
    ({ captureHistorySource, pushHistoryLocation, claimHistoryArrival, rememberCrossPageArrival, updateLocationBack });
  `, {
    history, location, locationBack, window: { scrollY: 210 }, mode: 'opening', activeProject: {}, about: undefined,
    dockPosition: () => position,
    sessionStorage: { setItem: (key, value) => storage.set(key, value), getItem: key => storage.get(key),
      removeItem: key => storage.delete(key) },
    arrivalKey: 'assistant-arrival'
  });
  return { ...controls, history, location, locationBack, storage };
}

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

test('only an assistant-initiated cross-page search enables navigation Back on arrival', () => {
  const gallery = new URL('galleries/battlezone-vr/#show-work=1', home);
  const corner = { x: 0, y: 0 };
  const sharedLink = navigation(gallery.href);
  assert.equal(sharedLink.claimHistoryArrival(corner), false);
  assert.equal(sharedLink.locationBack.hidden, true);

  const start = { x: .6, y: .5 };
  const source = navigation(home, new Map(), start);
  source.rememberCrossPageArrival(gallery, source.captureHistorySource());
  assert.equal(source.history.state.portfolioAssistant.top, 210);
  assert.deepEqual(source.history.state.portfolioAssistant.dockPosition, start);
  const arrival = navigation(gallery.href, source.storage);
  assert.equal(arrival.claimHistoryArrival(corner), true);
  assert.equal(arrival.locationBack.hidden, false);
  assert.equal(arrival.history.state.portfolioAssistant.destination, 'search');
  assert.deepEqual(arrival.history.state.portfolioAssistant.dockPosition, corner);
  assert.equal(arrival.storage.size, 0);
});
