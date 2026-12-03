'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { runInNewContext } = require('node:vm');

const script = readFileSync(join(__dirname, '../../assets/gallery-commentary.js'), 'utf8');
const movement = script.slice(script.indexOf('  function enableDockMovement('), script.indexOf('  function visitState('));

function initialize() {
  const dockEvents = {};
  const windowEvents = {};
  const rect = { left: 20, top: 100, width: 200, height: 100 };
  const captures = [];
  const clicks = [];
  const styles = new Map();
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
    offsetWidth: rect.width,
    dataset: {},
    style: { setProperty: (key, value) => styles.set(key, value) },
    getBoundingClientRect: () => rect,
    setPointerCapture: id => captures.push(id),
    addEventListener: (type, handler) => { dockEvents[type] = handler; },
  };

  runInNewContext(movement + '\nenableDockMovement();', {
    dock, trigger, panelToggle, searchInput: {}, panelBody: { contains: () => false },
    window: { addEventListener: (type, handler) => { windowEvents[type] = handler; } },
    document: { documentElement: { clientWidth: 412, clientHeight: 800 }, elementFromPoint: () => null },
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

  return { trigger, panelToggle, dismiss, captures, clicks, styles, begin, click, draw };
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
