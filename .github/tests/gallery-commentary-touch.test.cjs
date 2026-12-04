'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { runInNewContext } = require('node:vm');

const script = readFileSync(join(__dirname, '../../assets/gallery-commentary.js'), 'utf8');
const movement = script.slice(script.indexOf('  function enableDockMovement('), script.indexOf('  function visitState('));

function initialize({ scale = 1, reducedMotion = false, scrollable = false } = {}) {
  const dockEvents = {};
  const windowEvents = {};
  const rect = { left: 20, top: 100, width: 200 * scale, height: 100 * scale };
  const viewport = { clientWidth: 412, clientHeight: 800 };
  const captures = [];
  const clicks = [];
  const styles = new Map();
  const animations = [];
  const panelBody = { contains: () => scrollable, scrollTop: 100, scrollHeight: 400, clientHeight: 100 };
  let frame;

  function click(target, detail = 1) {
    let suppressed = false;
    dockEvents.click({ target, detail, preventDefault() { suppressed = true; }, stopImmediatePropagation() {} });
    if (!suppressed) clicks.push(target);
  }

  function button() {
    const control = {
      click: () => click(control, 0),
      contains: element => element === control,
      getClientRects: () => [rect],
    };
    return control;
  }

  const trigger = button();
  const panelToggle = button();
  const dismiss = button();
  const dock = {
    offsetWidth: 200,
    offsetHeight: 100,
    dataset: {},
    style: { setProperty: (key, value) => styles.set(key, value) },
    getBoundingClientRect: () => dock.dataset.positioned === '' && styles.has('--commentary-left')
      ? { ...rect, left: parseFloat(styles.get('--commentary-left')), top: parseFloat(styles.get('--commentary-top')) }
      : rect,
    animate(keyframes, options) {
      const { promise, resolve, reject } = Promise.withResolvers();
      animations.push({ keyframes, options, finish: resolve });
      return { finished: promise, cancel: reject };
    },
    setPointerCapture: id => captures.push(id),
    addEventListener: (type, handler) => { dockEvents[type] = handler; },
  };

  const placement = runInNewContext(movement + '\nenableDockMovement();', {
    dock, trigger, panelToggle, searchInput: {}, panelBody,
    window: { matchMedia: () => ({ matches: reducedMotion }), addEventListener: (type, handler) => { windowEvents[type] = handler; } },
    document: { documentElement: viewport, elementFromPoint: () => null },
    localStorage: { getItem: () => null, setItem() {} },
    ResizeObserver: class { observe() {} },
    requestAnimationFrame: callback => { frame = callback; return 1; },
    cancelAnimationFrame: () => { frame = undefined; },
  });

  function begin(control, pointerType = 'touch') {
    const start = { isPrimary: true, button: 0, pointerId: 1, pointerType, clientX: 100, clientY: 100,
      timeStamp: 0, target: { closest: () => control } };
    dockEvents.pointerdown(start);
    return (type, dx, dy) => windowEvents[type]({ ...start, type, clientX: start.clientX + dx,
      clientY: start.clientY + dy, timeStamp: 100 });
  }

  function draw() {
    const callback = frame;
    frame = undefined;
    callback?.();
  }

  return { trigger, panelToggle, dismiss, captures, clicks, styles, begin, click, draw, placement, animations, viewport, panelBody };
}

test('touching either assistant toggle can drift just under 10 px and activate once', () => {
  for (const controlName of ['trigger', 'panelToggle']) {
    const assistant = initialize();
    const toggle = assistant[controlName];
    const pointer = assistant.begin(toggle);
    pointer('pointermove', 8, 5);
    pointer('pointerup', 8, 5);
    if (controlName === 'trigger') assistant.click(toggle);
    assistant.draw();
    if (controlName === 'panelToggle') assistant.click(toggle);
    assert.deepEqual(assistant.captures, []);
    assert.equal(assistant.styles.has('--commentary-left'), false);
    assert.deepEqual(assistant.clicks, [toggle]);
  }
});

test('a toggle drag starts at 10 px and stays a drag after the finger moves back', () => {
  const assistant = initialize();
  const pointer = assistant.begin(assistant.panelToggle);
  pointer('pointermove', 6, 8);
  assert.deepEqual(assistant.captures, [1]);
  assert.equal(assistant.styles.get('--commentary-left'), '26px');
  pointer('pointermove', 4, 0);
  pointer('pointerup', 4, 0);
  assistant.click(assistant.panelToggle);
  assistant.draw();
  assert.deepEqual(assistant.clicks, []);
});

test('a touch toggle ignores a cancelled tap or a release beyond its tolerance', () => {
  const assistant = initialize();
  assistant.begin(assistant.trigger)('pointercancel', 5, 0);
  assistant.draw();
  assistant.begin(assistant.trigger)('pointerup', 10, 0);
  assistant.click(assistant.trigger);
  assistant.draw();
  assert.deepEqual(assistant.clicks, []);
});

test('a mouse gesture or a touch on another control still starts a drag at 6 px', () => {
  for (const [controlName, pointerType] of [['trigger', 'mouse'], ['dismiss', 'touch']]) {
    const assistant = initialize();
    const control = assistant[controlName];
    const pointer = assistant.begin(control, pointerType);
    pointer('pointermove', 6, 0);
    pointer('pointerup', 6, 0);
    assistant.click(control);
    assistant.draw();
    assert.deepEqual(assistant.captures, [1]);
    assert.deepEqual(assistant.clicks, []);
  }
});

test('drag and inner scroll use the scaled touch window dimensions', () => {
  const assistant = initialize({ scale: .8 });
  assistant.begin(assistant.panelToggle)('pointermove', 300, 0);
  assert.equal(assistant.styles.get('--commentary-left'), '240px');

  const scrollable = initialize({ scale: .8, scrollable: true });
  scrollable.begin(scrollable.dismiss)('pointermove', 0, -20);
  assert.equal(scrollable.panelBody.scrollTop, 125);
  assert.equal(scrollable.styles.has('--commentary-top'), false);
});

test('a flight starts at the displayed position and keeps its corner on resize', async () => {
  const assistant = initialize({ scale: .8 });
  const flight = assistant.placement.flyTo({ x: 0, y: 0 });
  const animation = assistant.animations[0];
  assert.equal(animation.keyframes[0].translate, '8px 88px');
  assert.equal(animation.keyframes[1].translate, '0px 0px');
  assert.equal(assistant.styles.get('--commentary-left'), '12px');
  assert.equal(assistant.styles.get('--commentary-top'), '12px');
  animation.finish();
  assert.equal(await flight, true);

  assistant.viewport.clientWidth = 800;
  assistant.placement.place();
  assert.equal(assistant.styles.get('--commentary-left'), '12px');
});

test('reduced motion lands immediately and manual movement cancels a flight', async () => {
  const reduced = initialize({ reducedMotion: true });
  assert.equal(await reduced.placement.flyTo({ x: 0, y: 0 }), true);
  assert.equal(reduced.styles.get('--commentary-top'), '12px');
  assert.equal(reduced.animations.length, 0);

  const assistant = initialize();
  const flight = assistant.placement.flyTo({ x: 0, y: 0 });
  assistant.begin(assistant.panelToggle)('pointermove', 20, 0);
  assert.equal(await flight, false);
});

test('collapsing after a tap preserves keyboard focus return for Escape and keyboard clicks', () => {
  const transitions = [];
  const source = script.slice(script.indexOf('    function collapse('), script.indexOf('    function selectSection('));
  const collapse = runInNewContext(source + '\ncollapse;', {
    setMode: mode => transitions.push(mode),
    trigger: { focus: () => transitions.push('focus') },
  });

  collapse({ detail: 1, isTrusted: true });
  collapse({ detail: 0, isTrusted: false });
  assert.deepEqual(transitions, ['collapsed', 'collapsed']);

  collapse({ detail: 0, isTrusted: true });
  collapse();
  assert.deepEqual(transitions.slice(2), ['collapsed', 'focus', 'collapsed', 'focus']);
});
