'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { runInNewContext } = require('node:vm');

const script = readFileSync(join(__dirname, '../../assets/gallery-commentary.js'), 'utf8');
const greetingFixture = readFileSync(join(__dirname, 'fixtures/eve-greeting-rotation.json'), 'utf8');
const greetingStart = script.indexOf('  function enableIconGreetings(');
const movement = script.slice(script.indexOf('  function galleryWindow()'), greetingStart);
const greetings = script.slice(greetingStart, script.indexOf('  function visitState('));
const panelHeader = script.slice(script.indexOf('  function updatePanelHeader('), script.indexOf('  function setMode('));
const panelMode = script.slice(script.indexOf('  function setMode('), script.indexOf('  function showNote('));

function initialize({ scale = 1, reducedMotion = false, scrollable = false, desktop = true } = {}) {
  const dockEvents = {};
  const windowEvents = {};
  const rect = { left: 20, top: 100, width: 200 * scale, height: 100 * scale };
  const viewport = { clientWidth: 412, clientHeight: 800 };
  const captures = [];
  const clicks = [];
  const styles = new Map();
  const animations = [];
  const frames = new Map();
  const timers = new Map();
  const greetingEvents = [];
  const storage = new Map();
  const panelBody = { contains: () => scrollable, scrollTop: 100, scrollHeight: 400, clientHeight: 100 };
  let frameId = 0;
  let timerId = 0;
  let clock = 0;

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
  const logoRestore = {
    getBoundingClientRect: () => ({ left: 140, top: 50, bottom: 74, width: 32, height: 24 }),
  };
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
  const robot = {
    getBoundingClientRect() {
      const { left, top } = dock.getBoundingClientRect();
      return { left: left + 9 * scale, top: top + 5 * scale, width: 20 * scale, height: 22 * scale };
    },
  };
  trigger.querySelector = () => robot;

  const media = { '(prefers-reduced-motion: reduce)': reducedMotion, '(hover: hover) and (pointer: fine)': desktop };
  const placement = runInNewContext(movement + '\nenableDockMovement();', {
    dock, trigger, panelToggle, searchInput: {}, panel: { hidden: true }, panelBody, logoRestore,
    window: {
      matchMedia: query => ({ matches: media[query] ?? false }),
      getComputedStyle: () => ({ inlineSize: '352px' }),
      addEventListener: (type, handler) => { windowEvents[type] = handler; },
    },
    document: { documentElement: viewport, elementFromPoint: () => null },
    localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
    ResizeObserver: class { observe() {} unobserve() {} },
    performance: { now: () => clock },
    requestAnimationFrame: callback => { frames.set(++frameId, callback); return frameId; },
    cancelAnimationFrame: id => frames.delete(id),
    setTimeout: (callback, delay) => { timers.set(++timerId, { callback, at: clock + delay }); return timerId; },
    clearTimeout: id => timers.delete(id),
    showGreeting: icon => { greetingEvents.push(['show', icon]); return true; },
    hideGreeting: () => greetingEvents.push(['hide']),
    hideGreetingAfter: delay => greetingEvents.push(['hideAfter', delay]),
  });

  function begin(control, pointerType = 'touch', icon = null) {
    const start = { isPrimary: true, button: 0, pointerId: 1, pointerType, clientX: 100, clientY: 100,
      timeStamp: clock, target: { closest: selector => selector === '.gallery-commentary__robot' ? icon : control } };
    dockEvents.pointerdown(start);
    return (type, dx, dy, elapsed = 100) => {
      clock = start.timeStamp + elapsed;
      windowEvents[type]({ ...start, type, clientX: start.clientX + dx, clientY: start.clientY + dy, timeStamp: clock });
    };
  }

  function draw(time = clock + 16) {
    clock = time;
    for (const id of [...frames.keys()]) {
      const callback = frames.get(id);
      frames.delete(id);
      callback?.(time);
    }
  }

  function advanceTimers(elapsed) {
    clock += elapsed;
    for (const [id, timer] of timers) {
      if (timer.at > clock) continue;
      timers.delete(id);
      timer.callback();
    }
  }

  return { trigger, panelToggle, dismiss, captures, clicks, styles, begin, click, draw, placement, animations,
    viewport, panelBody, storage, frames, advanceTimers, greetingEvents };
}

test('touching either assistant toggle can drift just under 10 px and activate once', () => {
  for (const controlName of ['trigger', 'panelToggle']) {
    const assistant = initialize();
    const toggle = assistant[controlName];
    const pointer = assistant.begin(toggle, 'touch', {});
    pointer('pointermove', 8, 5);
    pointer('pointerup', 8, 5);
    if (controlName === 'trigger') assistant.click(toggle);
    assistant.draw();
    if (controlName === 'panelToggle') assistant.click(toggle);
    assert.deepEqual(assistant.captures, []);
    assert.equal(assistant.styles.has('--commentary-left'), false);
    assert.deepEqual(assistant.clicks, [toggle]);
    assistant.advanceTimers(500);
    assert.deepEqual(assistant.greetingEvents, []);
  }
});

test('holding either EVE icon opens its greeting and consumes the tap', () => {
  for (const controlName of ['trigger', 'panelToggle']) {
    const assistant = initialize();
    const toggle = assistant[controlName];
    const icon = {};
    const pointer = assistant.begin(toggle, 'touch', icon);
    assistant.advanceTimers(449);
    assert.deepEqual(assistant.greetingEvents, []);
    assistant.advanceTimers(1);
    assert.deepEqual(assistant.greetingEvents, [['show', icon]]);
    pointer('pointerup', 0, 0, 500);
    assistant.click(toggle);
    assistant.draw();
    assert.deepEqual(assistant.clicks, []);
    assert.deepEqual(assistant.greetingEvents, [['show', icon], ['hideAfter', 3000]]);
  }
});

test('moving an icon cancels a pending hold or dismisses its visible greeting', () => {
  for (const hold of [false, true]) {
    const assistant = initialize();
    const icon = {};
    const pointer = assistant.begin(assistant.panelToggle, 'touch', icon);
    if (hold) assistant.advanceTimers(450);
    pointer('pointermove', 20, 0, hold ? 500 : 50);
    assistant.advanceTimers(500);
    pointer('pointerup', 20, 0, hold ? 1050 : 600);
    assistant.click(assistant.panelToggle);
    assistant.draw();
    assert.deepEqual(assistant.greetingEvents, hold ? [['show', icon], ['hide']] : []);
    assert.deepEqual(assistant.captures, [1]);
    assert.deepEqual(assistant.clicks, []);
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
  assistant.begin(assistant.trigger, 'touch', {})('pointercancel', 5, 0);
  assistant.advanceTimers(500);
  assert.deepEqual(assistant.greetingEvents, []);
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
  const scroll = scrollable.begin(scrollable.dismiss);
  scroll('pointermove', 0, -20, 16);
  scroll('pointerup', 0, -20, 20);
  scrollable.draw();
  assert.equal(scrollable.panelBody.scrollTop, 125);
  assert.equal(scrollable.styles.has('--commentary-top'), false);
});

test('desktop pointers coast one eighth as far and touch keeps its full flick distance', () => {
  const touchTravelY = 48 / 56 * (300 + 110 * Math.hypot(24, 48) / 56) / 3;
  for (const [pointerType, desktop, travelScale] of [
    ['mouse', true, .125], ['touch', true, 1], ['touch', false, 1], ['mouse', false, 1],
  ]) {
    const assistant = initialize({ scale: desktop ? 1 : .8, desktop });
    const pointer = assistant.begin(assistant.panelToggle, pointerType);
    pointer('pointermove', 12, 18, 20);
    pointer('pointermove', 24, 48, 50);
    pointer('pointerup', 24, 48, 56);
    assistant.click(assistant.panelToggle);
    assert.deepEqual(assistant.clicks, []);
    assert.equal(assistant.styles.get('--commentary-top'), '148px');

    assistant.draw(72);
    const first = parseFloat(assistant.styles.get('--commentary-top'));
    assistant.draw(88);
    const second = parseFloat(assistant.styles.get('--commentary-top'));
    assert.ok(first > 148 && second > first && second - first < first - 148);
    assert.ok(parseFloat(assistant.styles.get('--commentary-left')) > 44);

    assistant.draw(700);
    assert.equal(assistant.frames.size, 0);
    const restingTop = parseFloat(assistant.styles.get('--commentary-top'));
    assert.ok(Math.abs(restingTop - (148 + touchTravelY * travelScale)) < 1e-9, `${pointerType}, desktop=${desktop}`);
    const saved = JSON.parse(assistant.storage.get('gallery-commentary:position'));
    assert.ok(Math.abs(restingTop - saved.y * assistant.viewport.clientHeight) < 1e-9);
  }
});

test('a short burst at desktop release can flick, while touch and paused releases settle', () => {
  for (const [pointerType, releasedAt, shouldGlide] of [
    ['mouse', 131, true], ['mouse', 167, false], ['touch', 131, false],
  ]) {
    const assistant = initialize();
    const pointer = assistant.begin(assistant.panelToggle, pointerType);
    pointer('pointermove', 0, 8, 100);
    pointer('pointermove', 0, 12, 118);
    pointer('pointermove', 0, 18, 128);
    pointer('pointerup', 0, 22, releasedAt);
    assert.equal(assistant.styles.get('--commentary-top'), '118px');
    assert.equal(assistant.frames.size, Number(shouldGlide));

    assistant.draw(700);
    const travel = parseFloat(assistant.styles.get('--commentary-top')) - 118;
    const speed = 14 / 31;
    const expected = shouldGlide ? speed * (300 + 110 * speed) / 3 * .125 : 0;
    assert.ok(Math.abs(travel - expected) < 1e-9);
  }
});

test('a slight pointer move on release retains the preceding desktop burst', () => {
  const assistant = initialize();
  const pointer = assistant.begin(assistant.panelToggle, 'mouse');
  for (const [x, y, elapsed] of [[8, 8, 100], [14, 23, 117], [16, 35, 133], [14, 46, 150], [9, 55, 167], [4, 61, 183]]) {
    pointer('pointermove', x, y, elapsed);
  }
  pointer('pointerup', 3, 62, 200);
  assert.equal(assistant.frames.size, 1);
  assistant.draw(700);
  assert.ok(parseFloat(assistant.styles.get('--commentary-top')) > 161);
});

test('slow and paused drags, cancellation and reduced motion settle on release', () => {
  for (const reason of ['slow', 'paused', 'cancelled', 'reduced motion']) {
    const assistant = initialize({ reducedMotion: reason === 'reduced motion' });
    const pointer = assistant.begin(assistant.panelToggle);
    pointer('pointermove', 0, 20, reason === 'slow' ? 50 : 16);
    pointer('pointermove', 0, reason === 'slow' ? 40 : 96, reason === 'slow' ? 100 : 32);
    const releasedAt = { slow: 112, paused: 108 }[reason] ?? 40;
    pointer(reason === 'cancelled' ? 'pointercancel' : 'pointerup', 0, reason === 'slow' ? 40 : 96, releasedAt);
    const dropped = assistant.styles.get('--commentary-top');
    assert.equal(assistant.frames.size, 0, reason);
    assistant.draw(700);
    assert.equal(assistant.styles.get('--commentary-top'), dropped, reason);
    assert.ok(assistant.storage.has('gallery-commentary:position'), reason);
  }
});

test('a flick stays inside the scaled viewport and can be grabbed mid-glide', () => {
  const assistant = initialize({ scale: .8 });
  const pointer = assistant.begin(assistant.panelToggle);
  pointer('pointermove', 120, 0, 24);
  pointer('pointerup', 120, 0, 30);
  assistant.draw(80);
  assert.equal(assistant.styles.get('--commentary-left'), '240px');
  assert.equal(assistant.styles.get('--commentary-top'), '100px');
  assistant.draw(96);
  assert.equal(assistant.frames.size, 0);

  const second = assistant.begin(assistant.panelToggle);
  second('pointermove', 0, 50, 25);
  second('pointerup', 0, 50, 30);
  assistant.draw(142);
  assert.ok(parseFloat(assistant.styles.get('--commentary-top')) > 150);
  const grabbed = assistant.styles.get('--commentary-top');
  const grab = assistant.begin(assistant.panelToggle);
  assert.equal(assistant.frames.size, 0);
  grab('pointermove', -20, 0, 120);
  grab('pointerup', -20, 0, 150);
  assistant.draw(700);
  assert.equal(assistant.styles.get('--commentary-top'), grabbed);
  assert.equal(assistant.styles.get('--commentary-left'), '220px');
});

test('a gallery landing leaves clearance below the Home button on desktop and touch', () => {
  for (const scale of [1, .8]) {
    const assistant = initialize({ scale });
    assistant.placement.placeAt({ x: 0, y: 0, belowGalleryHome: true });
    assert.equal(assistant.styles.get('--commentary-top'), '76px');
    assert.equal(assistant.styles.get('--commentary-max-height'), '712px');
    assistant.placement.placeAt({ x: 0, y: 0 });
    assert.equal(assistant.styles.get('--commentary-top'), '12px');
  }
});

test('a flight starts at the displayed position and keeps its corner on resize', async () => {
  const assistant = initialize({ scale: .8 });
  const flight = assistant.placement.flyTo({ x: 0, y: 0 });
  const animation = assistant.animations[0];
  assert.equal(animation.keyframes[0].translate, '8px 88px');
  assert.equal(animation.keyframes.at(-1).translate, '0px 0px');
  assert.equal(assistant.styles.get('--commentary-left'), '12px');
  assert.equal(assistant.styles.get('--commentary-top'), '12px');
  animation.finish();
  assert.equal(await flight, true);

  assistant.viewport.clientWidth = 800;
  assistant.placement.place();
  assert.equal(assistant.styles.get('--commentary-left'), '12px');
});

test('a gallery crossing lands on the moving artwork and follows it until a drag', async () => {
  const assistant = initialize();
  let artworkTop = 220;
  const artwork = {
    getBoundingClientRect: () => ({ left: 30, right: 382, top: artworkTop, bottom: artworkTop + 300, height: 300 }),
  };
  const crossing = assistant.placement.crossGallery(true, () => [artwork]);
  assistant.draw(120);
  artworkTop -= 70;
  assistant.draw(900);
  assert.equal(await crossing, true);
  assert.equal(assistant.styles.get('--commentary-left'), '174px');
  assert.equal(assistant.styles.get('--commentary-top'), '280px');

  artworkTop -= 40;
  assistant.placement.followArtwork();
  assert.equal(assistant.styles.get('--commentary-top'), '240px');
  artworkTop -= 500;
  assistant.placement.followArtwork();
  assert.equal(assistant.styles.get('--commentary-top'), '108px');

  const pointer = assistant.begin(assistant.panelToggle);
  pointer('pointermove', -35, 40, 100);
  pointer('pointerup', -35, 40, 200);
  artworkTop += 500;
  assistant.placement.followArtwork();
  assert.equal(assistant.styles.get('--commentary-left'), '139px');
  assert.equal(assistant.styles.get('--commentary-top'), '148px');
});

test('a gallery crossing can target artwork entering from either scroll direction', async () => {
  for (const travel of [600, -600]) {
    const assistant = initialize();
    let remaining = travel;
    let scrolled = 0;
    const art = (top, right) => ({
      getBoundingClientRect: () => ({ left: 30, right, top: top - scrolled, bottom: top + 300 - scrolled, height: 300 }),
    });
    const passing = art(160, 370);
    const incoming = art(235 + travel, 399);
    const crossing = assistant.placement.crossGallery(true, () => [passing, incoming], () => remaining);

    assistant.draw(120);
    scrolled = travel;
    remaining = 0;
    assistant.draw(900);
    assert.equal(await crossing, true);
    assert.equal(assistant.styles.get('--commentary-left'), '191px');
    assert.equal(assistant.styles.get('--commentary-top'), '350px');
  }
});

test('a level gallery target still produces a vertical arc', async () => {
  for (const jump of [true, false]) {
    const assistant = initialize();
    assistant.placement.placeAt({ x: 0, y: 350 / 800 });
    const artwork = {
      getBoundingClientRect: () => ({ left: 30, right: 382, top: 303, bottom: 358, height: 55 }),
    };
    const crossing = assistant.placement.crossGallery(jump, () => [artwork]);
    assistant.draw(jump ? 230 : 560);
    assert.ok(Math.abs(parseFloat(assistant.styles.get('--commentary-top')) - 350) > 40);
    assistant.draw(1800);
    assert.equal(await crossing, true);
    assert.equal(assistant.styles.get('--commentary-top'), '350px');
  }
});

async function completeFlight(assistant, start) {
  assistant.placement.placeAt(start);
  const flight = assistant.placement.flyTo({ x: 0, y: 0 });
  const animation = assistant.animations.at(-1);
  animation.finish();
  assert.equal(await flight, true);
  return animation;
}

async function flightPath(x, y, width = 2000, height = 1000) {
  const assistant = initialize();
  Object.assign(assistant.viewport, { clientWidth: width, clientHeight: height });
  const animation = await completeFlight(assistant, { x, y });
  return Array.from(animation.keyframes, frame => frame.translate.split(' ').map(value => parseFloat(value) + 12));
}

test('the seven reference starts bank toward the same corner with distinct takeoffs', async () => {
  const cases = [
    { start: [.06, .5], xDirection: 1, yDirection: -1 },
    { start: [.06, .87], xDirection: 1, yDirection: -1 },
    { start: [.42, .18], xDirection: -1, yDirection: -1 },
    { start: [.42, .87], xDirection: -1, yDirection: -1 },
    { start: [.76, .18], xDirection: -1, yDirection: 1 },
    { start: [.76, .5], xDirection: -1, yDirection: -1 },
    { start: [.76, .87], xDirection: -1, yDirection: -1 },
  ];
  const paths = await Promise.all(cases.map(({ start }) => flightPath(...start)));
  for (const [index, path] of paths.entries()) {
    const { start, xDirection, yDirection } = cases[index];
    const [[x, y], [nextX, nextY]] = path;
    assert.deepEqual([x, y], [start[0] * 2000, start[1] * 1000]);
    assert.deepEqual(path.at(-1), [12, 12]);
    assert.equal(Math.sign(nextX - x), xDirection, start.join(', '));
    assert.equal(Math.sign(nextY - y), yDirection, start.join(', '));
  }
  const widest = path => Math.max(...path.map(([x]) => x)) - path[0][0];
  assert.ok(widest(paths[1]) > 2 * widest(paths[0]));
  assert.ok(Math.max(...paths[4].map(([, y]) => y)) > paths[4][0][1] + 100);
  const approach = path => path.at(-2).map((value, axis) => value - path.at(-1)[axis]);
  for (const index of [2, 5, 6]) {
    const [x, y] = approach(paths[index]);
    assert.ok(x > 5 * y);
  }
  const [approachX, approachY] = approach(paths[3]);
  assert.ok(approachY > 5 * approachX);
});

test('nearby starts blend across both middle anchors and paths stay within a narrow viewport', async () => {
  const [before, after] = await Promise.all([flightPath(.419, .499), flightPath(.421, .501)]);
  assert.ok(before.every(([x, y], index) => Math.hypot(x - after[index][0], y - after[index][1]) < 5));

  const narrow = await flightPath(.8, .15, 320, 600);
  assert.ok(narrow.every(([x, y]) => x >= 12 && x <= 108 && y >= 12 && y <= 488));
});

test('flight timing follows the curve length and stays consistent after the first flight', async () => {
  const assistant = initialize();
  Object.assign(assistant.viewport, { clientWidth: 2000, clientHeight: 1000 });
  const far = { x: .76, y: .87 };
  const first = await completeFlight(assistant, far);
  const short = await completeFlight(assistant, { x: .06, y: .5 });
  const repeat = await completeFlight(assistant, far);
  assert.deepEqual(repeat.options, first.options);
  assert.deepEqual(repeat.keyframes, first.keyframes);
  assert.equal(first.options.easing, 'ease-in-out');
  assert.ok(first.options.duration > 900 && first.options.duration > short.options.duration);

  const { keyframes } = first;
  const points = keyframes.map(frame => frame.translate.split(' ').map(parseFloat));
  const distances = [0];
  for (let index = 1; index < points.length; index++) {
    const [x, y] = points[index];
    const [previousX, previousY] = points[index - 1];
    distances.push(distances.at(-1) + Math.hypot(x - previousX, y - previousY));
  }
  const length = distances.at(-1);
  assert.ok(keyframes.every((frame, index) => Math.abs(frame.offset - distances[index] / length) < 1e-10));
  assert.ok(first.options.duration > 300 + 820 * Math.hypot(...points[0]) / Math.hypot(2000, 1000));
});

test('returning from the logo runs the dismissal flight backward with the same timing', async () => {
  const assistant = initialize();
  const position = { x: .23, y: .61 };
  assistant.placement.placeAt(position);
  for (const direction of ['normal', 'reverse']) {
    const flight = assistant.placement.flyBetweenDockAndLogo(direction);
    assistant.animations.at(-1).finish();
    assert.equal(await flight, true);
    assert.equal(assistant.placement.getPosition(), position);
    assistant.placement.place();
  }
  const [outbound, returning] = assistant.animations;
  assert.deepEqual(returning.keyframes, outbound.keyframes);
  assert.deepEqual({ ...returning.options }, { ...outbound.options, direction: 'reverse' });
});

test('About Us flights take different arcs to the same dock beside the heading', async () => {
  const section = {
    querySelector: () => ({ getBoundingClientRect: () => ({ left: 720, top: 520 }) }),
    getBoundingClientRect: () => ({ left: 280 }),
  };
  const routes = [];
  for (const x of [.154, .751]) {
    const assistant = initialize();
    Object.assign(assistant.viewport, { clientWidth: 2560, clientHeight: 1305 });
    assistant.placement.placeAt({ x, y: .14 });
    const flight = assistant.placement.flyToAbout(section);
    const { keyframes, options, finish } = assistant.animations.at(-1);
    finish();
    assert.equal(await flight, true);
    assert.equal(assistant.styles.get('--commentary-left'), '280px');
    assert.equal(assistant.styles.get('--commentary-top'), '526px');
    assert.equal(keyframes.at(-1).translate, '0px 0px');
    assert.equal(keyframes.at(-1).offset, 1);
    routes.push({ duration: options.duration, points: keyframes.map(frame => frame.translate.split(' ').map(parseFloat)) });
  }
  const [short, sweep] = routes;
  assert.ok(short.points.some(([x]) => x < -20));
  assert.ok(short.points.every(([, y]) => y <= 0));
  assert.ok(sweep.points.some(([x]) => x > sweep.points[0][0] + 40));
  assert.ok(sweep.points.some(([, y]) => y > 500));
  assert.ok(sweep.duration > short.duration);
});

test('low About Us flights bank away from the right edge at takeoff', async () => {
  const section = {
    querySelector: () => ({ getBoundingClientRect: () => ({ left: 720, top: 520 }) }),
    getBoundingClientRect: () => ({ left: 280 }),
  };
  for (const [x, y] of [[.84, .85], [.84, .90], [.96, .97]]) {
    const assistant = initialize();
    Object.assign(assistant.viewport, { clientWidth: 2560, clientHeight: 1305 });
    assistant.placement.placeAt({ x, y });
    const flight = assistant.placement.flyToAbout(section);
    const { keyframes, finish } = assistant.animations.at(-1);
    finish();
    assert.equal(await flight, true);
    const points = keyframes.map(frame => frame.translate.split(' ').map(parseFloat));
    const [start, next] = points;
    assert.ok(next[0] < start[0] && next[1] < start[1]);
    assert.ok(points.every(([horizontal]) => horizontal <= start[0]));
    assert.deepEqual(points.at(-1), [0, 0]);
  }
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

function initializeGreetings({ random, storage, tooltipTop = 100, reload = false, onFirstGreeting = () => {} }) {
  const element = properties => {
    const listeners = new Map();
    const attributes = new Map();
    return { ...properties, attributes,
      addEventListener: (type, listener) => listeners.set(type, listener),
      emit: (type, event = {}) => listeners.get(type)?.(event),
      setAttribute: (name, value) => attributes.set(name, value),
      removeAttribute: name => attributes.delete(name),
    };
  };
  const tooltip = element({ id: 'gallery-commentary-greeting', hidden: true, style: {},
    contains: target => target === tooltip, getClientRects: () => tooltip.hidden ? [] : [{}],
    getBoundingClientRect: () => ({ top: tooltipTop }),
  });
  const icon = () => element({ parentElement: element(), getClientRects: () => [{}],
    getBoundingClientRect: () => ({ bottom: 36 }),
  });
  const icons = [icon(), icon()];
  const dock = element({ dataset: { evePersonality: greetingFixture },
    offsetWidth: 350, querySelector: () => tooltip, querySelectorAll: () => icons,
    contains: target => icons.includes(target) || tooltip.contains(target),
    getBoundingClientRect: () => ({ top: 12, width: 350 }),
  });
  const document = element();
  const window = element();
  const math = Object.create(Math);
  math.random = typeof random === 'function' ? random : () => random;
  let pending;
  let pendingDelay;
  const { show, hideAfter, hasGreeted } = runInNewContext(greetings + '\nenableIconGreetings(reload, onFirstGreeting);', {
    dock, document, window, Math: math, reload, onFirstGreeting,
    sessionStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value),
      removeItem: key => storage.delete(key),
    },
    setTimeout: (callback, delay) => { pending = callback; pendingDelay = delay; return 1; },
    clearTimeout: () => { pending = undefined; },
  });
  function flush() {
    const callback = pending;
    pending = undefined;
    callback?.();
  }
  function hover(index = 0) {
    icons[index].emit('pointerenter', { pointerType: 'mouse' });
    flush();
    assert.equal(tooltip.hidden, false);
    const text = tooltip.textContent;
    icons[index].emit('pointerleave');
    flush();
    assert.equal(tooltip.hidden, true);
    return text;
  }
  return { icons, tooltip, document, window, flush, hover, show, hideAfter, hasGreeted, delay: () => pendingDelay };
}

test('a timed greeting survives scrolling touches and keeps its one-second timer', () => {
  const page = initializeGreetings({ random: .25, storage: new Map() });
  const [icon] = page.icons;
  assert.equal(page.show(icon, 1000), true);
  assert.equal(page.delay(), 1000);
  assert.equal(page.tooltip.style.pointerEvents, 'none');

  icon.emit('pointerenter', { pointerType: 'mouse' });
  icon.emit('pointerleave', { pointerType: 'mouse' });
  page.document.emit('pointerdown', { pointerType: 'touch', target: {} });
  page.window.emit('resize');
  assert.equal(page.delay(), 1000);
  assert.equal(page.tooltip.hidden, false);

  page.flush();
  assert.equal(page.tooltip.hidden, true);
  assert.equal(icon.parentElement.attributes.has('aria-describedby'), false);
  assert.equal(page.show(icon), true);
  assert.equal(page.tooltip.style.pointerEvents, '');
});

test('touch and hover share one greeting rotation and outside touches dismiss the tooltip', () => {
  const page = initializeGreetings({ random: .25, storage: new Map() });
  const [icon] = page.icons;
  assert.equal(page.show(icon), true);
  assert.equal(page.tooltip.textContent, 'Hi! Let me show you around.');
  icon.emit('pointerleave', { pointerType: 'touch' });
  page.flush();
  assert.equal(page.tooltip.hidden, false);
  page.hideAfter(3000);
  page.flush();
  assert.equal(page.tooltip.hidden, true);

  const hoverReply = page.hover();
  assert.notEqual(hoverReply, 'Hi! Let me show you around.');
  page.show(icon);
  page.document.emit('pointerdown', { pointerType: 'touch', target: {} });
  assert.equal(page.tooltip.hidden, true);
  assert.equal(icon.parentElement.attributes.has('aria-describedby'), false);
});

test('both first-hover greetings are possible and the greetings continue across pages', () => {
  for (const [initial, first] of [
    [.25, 'Let me show you around.'],
    [.75, 'Let me help you out.'],
  ]) {
    const storage = new Map();
    let random = initial;
    const page = initializeGreetings({ random: () => random, storage });
    page.icons[0].emit('pointerenter', { pointerType: 'touch' });
    page.flush();
    assert.equal(page.tooltip.hidden, true);
    assert.equal(storage.size, 0);

    assert.equal(page.hover(1), `Hi! ${first}`);
    random = .4;
    assert.equal(page.hover(1), 'Got a project in mind?');

    const nextPage = initializeGreetings({ random: .4, storage });
    assert.equal(nextPage.hover(), 'What caught your eye?');
  }
});

test('tabs with a greeting from the earlier rotation can continue without another introduction', () => {
  const storage = new Map([['gallery-commentary:icon-greeting', '0']]);
  const page = initializeGreetings({ random: .4, storage });
  assert.equal(page.hover(), 'Got a project in mind?');
});

test('the opening heading gives way to the robot tab after the first tooltip', () => {
  const storage = new Map();
  const title = { dataset: { openingTitle: 'Hi! Let me help you out.' } };
  let updateHeader;
  let robotTab, label;
  const page = initializeGreetings({ random: .25, storage, onFirstGreeting: () => updateHeader() });
  updateHeader = runInNewContext(panelHeader + '\nupdatePanelHeader;', {
    dock: { toggleAttribute(name, visible) { assert.equal(name, 'data-robot-tab'); robotTab = visible; } },
    panel: { hidden: false, setAttribute() {} }, heading: { removeAttribute() {} }, panelTitle: title, panelToggle: {
      setAttribute: (_name, value) => { label = value; }, removeAttribute: () => { label = undefined; },
    },
    activeProject: {}, about: null, mode: 'opening', hasGreeted: page.hasGreeted,
  });
  updateHeader();
  assert.equal(title.textContent, 'Hi! Let me help you out.');
  assert.equal(robotTab, false);

  assert.equal(page.hover(), 'Hi! Let me show you around.');
  assert.equal(title.textContent, 'Behind the Work');
  assert.equal(robotTab, true);
  assert.equal(label, 'Collapse Behind the Work');
  assert.equal(initializeGreetings({ random: 0, storage }).hasGreeted(), true);
  assert.equal(initializeGreetings({ random: 0, storage, reload: true }).hasGreeted(), false);
});

test('About Us names the visible heading and collapse control while other expanded panels use the robot tab', () => {
  const project = {};
  const about = {};
  const views = [
    { staticPage: false, fullPortfolio: null, activeProject: project },
    { staticPage: true, fullPortfolio: {}, activeProject: about },
    { staticPage: true, fullPortfolio: null, activeProject: project },
  ];
  for (const view of views) {
    const dock = { dataset: {}, toggleAttribute(name, visible) { this.dataset[name] = visible; } };
    const panel = { hidden: true, setAttribute(name, value) { this[name] = value; } };
    const heading = { setAttribute(name, value) { this[name] = value; }, removeAttribute(name) { delete this[name]; } };
    const launcher = { hidden: false };
    const logoRestore = { hidden: true };
    const panelTitle = { dataset: {} };
    let label;
    const panelToggle = {
      setAttribute: (_name, value) => { label = value; }, removeAttribute: () => { label = undefined; },
    };
    const context = {
      ...view, project, about, dock, panel, heading, launcher, panelTitle, panelToggle, logoRestore,
      invitation: {}, panelDialogue: {}, mode: 'collapsed', searchRequest: 0, searchStatus: {},
      questions: {}, explore: {}, restore: null, trigger: { setAttribute() {} },
      hideGreeting() {}, updateLocationBack() {}, placeDock() {},
    };
    const setMode = runInNewContext(panelHeader + panelMode + '\nsetMode;', context);
    const showingAbout = view.activeProject === about;
    const title = showingAbout ? 'About Us' : 'Behind the Work';

    setMode('questions');
    assert.equal(dock.dataset['data-robot-tab'], !showingAbout);
    assert.equal(launcher.hidden, true);
    assert.equal(panelTitle.textContent, title);
    assert.equal(panel['aria-label'], title);
    assert.equal(heading['aria-label'], showingAbout ? title : undefined);
    assert.equal(label, 'Collapse ' + title);
    setMode('dismissed');
    assert.equal(dock.hidden, true);
    assert.equal(logoRestore.hidden, false);
    setMode('collapsed');
    assert.equal(dock.dataset['data-robot-tab'], false);
    assert.equal(launcher.hidden, false);
    context.activeProject = project;
    setMode('preview');
    assert.equal(dock.dataset['data-robot-tab'], true);
    assert.equal(panel.hidden, false);
    assert.equal(panel['aria-label'], 'Behind the Work');
    assert.equal(heading['aria-label'], undefined);
    assert.equal(logoRestore.hidden, true);
  }
});

test('five hovers draw from each of the first two sets before the final set takes over', () => {
  const storage = new Map();
  const page = initializeGreetings({ random: .99, storage });
  assert.equal(page.hover(), 'Hi! Let me help you out.');
  for (let index = 0; index < 5; index++) {
    assert.equal(page.hover(), index % 2 ? 'What caught your eye?' : 'Want the story behind it?');
  }

  const nextPage = initializeGreetings({ random: .99, storage });
  for (let index = 0; index < 5; index++) {
    assert.equal(nextPage.hover(), index % 2 ? 'The props have stories too.' : 'Did you spot the trick?');
  }
  assert.equal(nextPage.hover(), 'I’m quite good at hovering.');
  assert.equal(nextPage.hover(), 'Want the short version?');
  assert.equal(nextPage.hover(), 'I can do short.');
  assert.equal(nextPage.hover(), 'I’m quite good at hovering.');
});

test('Ask me follows the contribution line and uses a hover in the same set', () => {
  const storage = new Map();
  let random = .99;
  const page = initializeGreetings({ random: () => random, storage });
  page.hover();
  for (let index = 0; index < 3; index++) page.hover();
  random = 0;
  assert.equal(page.hover(), 'Ask me who did what.');

  const nextPage = initializeGreetings({ random: () => assert.fail('The follow-up must be selected without a random draw'), storage });
  assert.equal(nextPage.hover(), 'Ask me.');
  const laterPage = initializeGreetings({ random: .4, storage });
  assert.equal(laterPage.hover(), 'Ask me who did what.');
  assert.equal(laterPage.hover(), 'Ask me.');
});

test('the last hover of a five-line set can only start a standalone line', () => {
  for (const [repeats, phrase, random, expected] of [
    [4, 'Want the story behind it?', 0, 'Got a project in mind?'],
    [9, 'The props have stories too.', .5, 'What caught your eye?'],
  ]) {
    const storage = new Map([['gallery-commentary:icon-greeting', JSON.stringify({ phrase, repeats })]]);
    assert.equal(initializeGreetings({ random, storage }).hover(), expected);
  }
});

test('the final-set replies follow their setup even across navigation', () => {
  for (const [random, setup, reply] of [
    [.4, 'Want to find that scene?', 'I’ve got a few places in mind.'],
    [.8, 'Want the short version?', 'I can do short.'],
  ]) {
    const state = JSON.stringify({ phrase: 'Did you spot the trick?', repeats: 10 });
    const storage = new Map([['gallery-commentary:icon-greeting', state]]);
    assert.equal(initializeGreetings({ random, storage }).hover(), setup);
    const nextPage = initializeGreetings({ random: () => assert.fail('The follow-up must be selected without a random draw'), storage });
    assert.equal(nextPage.hover(), reply);
  }
});

test('reply lines are reserved for their follow-ups in all three sets', () => {
  const replies = ['Ask me.', 'I’ve got a few places in mind.', 'I can do short.'];
  for (const repeats of [0, 5, 10]) {
    for (let index = 0; index < 20; index++) {
      const state = JSON.stringify({ phrase: 'Let me show you around.', repeats });
      const storage = new Map([['gallery-commentary:icon-greeting', state]]);
      const page = initializeGreetings({ random: index / 20, storage });
      assert.ok(!replies.includes(page.hover()));
    }
  }
});

test('refresh brings back the first greeting without clearing other session state', () => {
  const storage = new Map([['gallery-commentary:studio', 'seen']]);
  let random = .25;
  const page = initializeGreetings({ random: () => random, storage });
  assert.equal(page.hover(), 'Hi! Let me show you around.');
  random = 0;
  assert.equal(page.hover(), 'Ask me who did what.');

  const refreshed = initializeGreetings({ random: .75, storage, reload: true });
  assert.deepEqual([...storage], [['gallery-commentary:studio', 'seen']]);
  assert.equal(refreshed.hover(), 'Hi! Let me help you out.');

  random = .4;
  assert.equal(page.hover(), 'Got a project in mind?');
});

test('a greeting fits below the icon at the top edge and dismisses on Escape', () => {
  const { icons: [icon], tooltip, document, flush } = initializeGreetings({ random: .25, storage: new Map(), tooltipTop: -12 });
  icon.emit('pointerenter', { pointerType: 'mouse' });
  flush();
  assert.equal(tooltip.style.insetBlockStart, '28px');
  assert.equal(icon.parentElement.attributes.get('aria-describedby'), tooltip.id);
  icon.emit('pointerleave');
  tooltip.emit('pointerenter');
  flush();
  assert.equal(tooltip.hidden, false);

  let consumed = false;
  document.emit('keydown', { key: 'Escape', preventDefault() { consumed = true; } });
  assert.equal(consumed, true);
  assert.equal(tooltip.hidden, true);
  assert.equal(icon.parentElement.attributes.has('aria-describedby'), false);
});
