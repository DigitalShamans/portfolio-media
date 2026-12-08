'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const script = fs.readFileSync(path.join(root, 'galleries/gallery-desktop-panels.js'), 'utf8');
const markup = fs.readFileSync(path.join(root, '_includes/gallery-navigation.html'), 'utf8');
const styles = fs.readFileSync(path.join(root, 'galleries/gallery.css'), 'utf8');
const locked = fs.readFileSync(path.join(root, '_layouts/locked-gallery.html'), 'utf8');
const exitLinks = fs.readFileSync(path.join(root, '_includes/rz-gallery-exit.html'), 'utf8');

function browser({ desktop = true, reduced = false, prefix = '', gsap = true, arrival = null,
    artwork = { left: 120, right: 1320 }, nextHref, previousHref, folder = 'hb-egypt', activeTag = 'body',
    navigationType = 'navigate', galleryLoop = 'hard-bullet', nextGalleryName,
    innerWidth = 1440, clientWidth = innerWidth, diagnostics, shotRects = [] } = {}) {
  const events = {};
  const calls = [];
  const tweens = [];
  const historyCalls = [];
  const timers = new Map();
  let now = 0;
  let nextId = 0;
  let hoveredLink;
  const setTimer = (callback, ms) => {
    const id = ++nextId;
    timers.set(id, { callback, at: now + ms });
    return id;
  };
  const cancelTimer = id => timers.delete(id);
  function advance(ms) {
    const end = now + ms;
    for (;;) {
      const first = [...timers.entries()].filter(([, timer]) => timer.at <= end)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!first) break;
      now = first[1].at;
      timers.delete(first[0]);
      first[1].callback();
    }
    now = end;
  }
  class Element {
    constructor(tag = 'div') {
      this.tagName = tag.toUpperCase();
      this.children = [];
      this.dataset = {};
      this.hidden = false;
      this.style = { setProperty(name, value) { this[name] = value; } };
      this.className = '';
      this.events = {};
      this.classes = new Set();
      this.classList = {
        add: name => this.classes.add(name),
        remove: name => this.classes.delete(name),
        contains: name => this.classes.has(name)
      };
    }
    getBoundingClientRect() { return { height: 96 }; }
    append(...nodes) { this.children.push(...nodes); }
    setAttribute(name, value) { this[name] = value; }
    addEventListener(type, listener) { this.events[type] = listener; }
    dispatch(type, options) { this.events[type]?.(options); }
    matches(selector) { return selector === ':hover' && hoveredLink === this; }
    closest(selector) {
      if (selector === '.gallery-navigation__link') return this.className === 'gallery-navigation__link' ? this : null;
      return selector.split(',').some(part => part.trim() === this.tagName.toLowerCase()) ? this : null;
    }
  }
  const previous = Object.assign(new Element('a'), {
    className: 'gallery-navigation__link',
    href: previousHref || 'https://example.test' + prefix + '/galleries/' +
      (galleryLoop === 'full' ? 'high-poly-models' : 'hb-rzstart') + '/',
    dataset: { galleryName: galleryLoop === 'full' ? 'High-Poly Models' : 'RZ Start (password required)' }
  });
  const next = Object.assign(new Element('a'), {
    className: 'gallery-navigation__link',
    href: nextHref || 'https://example.test' + prefix + '/galleries/' +
      (galleryLoop === 'full' ? 'phantom-covert-ops' : 'hb-helipad') + '/',
    dataset: { galleryName: nextGalleryName || (galleryLoop === 'full' ? 'Phantom: Covert Ops - Oculus VR' : 'Helipad') }
  });
  const navigation = Object.assign(new Element('nav'), {
    hidden: true, dataset: { galleryLoop }, querySelector: key => key.endsWith('--next') ? next : previous
  });
  let dialog = false;
  const body = new Element('body');
  const siteHeader = new Element('header');
  siteHeader.className = 'site-header';
  body.append(siteHeader);
  const activeElement = activeTag === 'body' ? body : new Element(activeTag);
  const document = {
    currentScript: { src: 'https://example.test/galleries/gallery-desktop-panels.js?v=3' },
    hidden: false, fullscreenElement: null,
    documentElement: { clientWidth },
    activeElement, body, head: new Element('head'),
    createElement(tag) { return new Element(tag); },
    querySelector(key) {
      if (key === '.gallery-navigation') return navigation;
      if (key === 'body > .site-header') return siteHeader;
      if (key === '.gallery-content, .gallery-access' && artwork) return { getBoundingClientRect: () => artwork };
      if (key === 'dialog[open]' && dialog) return {};
      return null;
    },
    querySelectorAll() { return shotRects.map(rect => ({ getBoundingClientRect: () => rect })); },
    addEventListener(type, handler) { events['document:' + type] = handler; }
  };
  const storage = new Map();
  if (arrival) storage.set('gallery-desktop-edge-arrival', JSON.stringify(arrival));
  const media = { matches: desktop, addEventListener(type, cb) { events['media:' + type] = cb; } };
  const motion = { matches: reduced };
  const window = {
    PortfolioDiagnostics: diagnostics,
    innerWidth, innerHeight: 900, visualViewport: { scale: 1 },
    location: {
      origin: 'https://example.test',
      pathname: prefix + '/galleries/' + folder + '/',
      href: 'https://example.test' + prefix + '/galleries/' + folder + '/',
      assign(url) { calls.push(url); }
    },
    history: {
      back() { historyCalls.push('back'); },
      forward() { historyCalls.push('forward'); }
    },
    performance: { getEntriesByType() { return [{ type: navigationType }]; } },
    matchMedia(query) { return query.includes('prefers-reduced-motion') ? motion : media; },
    getSelection() { return { isCollapsed: true }; },
    sessionStorage: {
      getItem(key) { return storage.has(key) ? storage.get(key) : null; },
      setItem(key, value) { storage.set(key, value); },
      removeItem(key) { storage.delete(key); }
    },
    addEventListener(type, handler) { events['window:' + type] = handler; },
    requestAnimationFrame(cb) { cb(); }
  };
  if (gsap) {
    const animations = new Map();
    window.gsap = {
      killTweensOf(node) { cancelTimer(animations.get(node)); animations.delete(node); },
      fromTo(node, start, options) {
        tweens.push({ node, start, options });
        const id = setTimer(() => { animations.delete(node); options.onComplete?.(); },
          options.duration * 1000);
        animations.set(node, id);
      },
      to(node, options) {
        const id = setTimer(() => { animations.delete(node); options.onComplete?.(); },
          options.duration * 1000);
        animations.set(node, id);
      }
    };
  }
  vm.runInNewContext(script, {
    window, document, URL,
    Date: { now: () => now },
    setTimeout: setTimer, clearTimeout: cancelTimer
  }, { filename: 'gallery-desktop-panels.js' });

  function pointer(x, { type = 'mouse', target = body } = {}) {
    if (type === 'mouse') {
      const old = hoveredLink;
      hoveredLink = !navigation.hidden && (target === next || target === previous) ? target : undefined;
      if (old && old !== hoveredLink) old.dispatch('pointerleave', { pointerType: type });
    }
    events['window:pointermove']?.({ pointerType: type, clientX: x, target });
  }
  function hover(which = 'next', extra) {
    pointer(undefined, { target: which === 'next' ? next : previous, ...extra });
  }
  function click(which = 'next', options = {}) {
    const event = { button: 0, ...options, prevented: false, preventDefault() { this.prevented = true; } };
    (which === 'next' ? next : previous).dispatch('click', event);
    return event;
  }
  function keydown(key, target = body, modifiers = {}) {
    const e = { key, target, ...modifiers, prevented: false,
      preventDefault() { this.prevented = true; } };
    events['window:keydown']?.(e);
    return e;
  }
  return {
    window, document, siteHeader, events, calls, historyCalls, tweens, pointer, hover, click, advance, keydown,
    next, previous, navigation, Element,
    storedArrival() { return JSON.parse(storage.get('gallery-desktop-edge-arrival') || 'null'); },
    setDialog(value) { dialog = value; },
    get panel() { return body.children.find(node => node.className === 'gallery-desktop-edge-panel'); },
    event(type, payload = {}) { events['window:' + type]?.(payload); }
  };
}

test('desktop rails expose the shared links as framed hit targets outside fullscreen', () => {
  assert.match(markup, /gallery-navigation[^>]+hidden/);
  assert.match(markup, /gallery-navigation__destination/);
  assert.match(markup, /gallery-desktop-panels\.js'.*\?v=17/);
  assert.match(styles, /\.gallery-navigation\s*\{\s*display:\s*none/);
  assert.match(styles, /\.viewer-arrows button/);
  assert.doesNotMatch(styles, /gallery-desktop-scroll-stage/);
  assert.match(styles, /\.gallery-desktop-edge-panel\s*\{/);
  assert.match(styles, /\.gallery-navigation:not\(\[hidden\]\)\s*\{[^}]*position: fixed;[^}]*pointer-events: none/);
  assert.match(styles, /\.gallery-navigation__link\s*\{[^}]*border: 1px solid[^}]*border-radius:[^}]*pointer-events: auto/);
  assert.match(styles, /\.gallery-navigation__link\s*\{[^}]*width: calc\(var\(--gallery-edge-rail-width\) \* 1\.5\);[^}]*max-width: var\(--gallery-edge-rail-available-width\);[^}]*opacity: \.25;/);
  assert.match(styles, /\[data-edge-state="counting"\]::after\s*\{[^}]*var\(--gallery-edge-hold\)/);
  assert.match(styles, /body:has\(dialog\[open\]\) \.gallery-navigation\s*\{\s*display: none/);

  const desktop = browser({ artwork: { left: 72, right: 1368 } });
  assert.equal(desktop.navigation.hidden, false);
  assert.equal(desktop.navigation.style['--gallery-edge-rail-width'], '27px');
  assert.equal(desktop.navigation.style['--gallery-edge-left-inset'], '17px');
  assert.equal(desktop.navigation.style['--gallery-edge-right-inset'], '41px');
  assert.equal(desktop.navigation.style['--gallery-edge-header-height'], '96px');
  assert.equal(desktop.navigation.style['--gallery-edge-hold'], '500ms');
  assert.equal(browser({ desktop: false }).navigation.hidden, true);
  assert.equal(browser({ nextHref: 'https://example.test/artur/galleries/hb-egypt/' }).navigation.hidden, true);
});

test('rails scale across window widths and stay inside their available gutters', () => {
  for (const [width, railWidth] of [[1024, 24], [1440, 27], [2560, 33]]) {
    const b = browser({ innerWidth: width, artwork: { left: 70, right: width - 70 } });
    assert.equal(b.navigation.hidden, false);
    assert.equal(b.navigation.style['--gallery-edge-rail-width'], `${railWidth}px`);
  }
  const narrow = browser({ artwork: { left: 67, right: 1373 } });
  assert.equal(narrow.navigation.hidden, false);
  assert.equal(narrow.navigation.style['--gallery-edge-rail-width'], '27px');
  assert.equal(narrow.navigation.style['--gallery-edge-rail-available-width'], '31px');
  assert.equal(narrow.navigation.style['--gallery-edge-left-inset'], '12px');
  assert.equal(narrow.navigation.style['--gallery-edge-right-inset'], '36px');
  const cramped = browser({ artwork: { left: 35, right: 1405 } });
  assert.equal(cramped.navigation.hidden, true);
  assert.equal(cramped.keydown('ArrowRight').prevented, true);
  cramped.advance(420);
  assert.deepEqual(cramped.calls, [cramped.next.href]);
});

test('diagnostics identify the engine used for each completed edge navigation', () => {
  for (const [gsap, reduced, engine] of [[true, false, 'GSAP'], [false, false, 'CSS fallback'], [true, true, 'Reduced motion']]) {
    const events = [];
    const diagnostics = { state() {}, sample() {}, event: (feature, action, data) => events.push({ feature, action, data }) };
    const b = browser({ gsap, reduced, diagnostics });
    if (reduced) b.click('previous');
    else b.hover('previous');
    b.advance(1000);
    assert.equal(b.calls.length, 1);
    assert.deepEqual(events.map(event => [event.action, event.data.engine]), [
      ['transition started', engine], ['navigation started', engine]
    ]);
  }
});

test('hover on either rail displays the countdown and commits only after the slide', () => {
  for (const prefix of ['', '/artur']) {
    for (const which of ['next', 'previous']) {
      const b = browser({ prefix });
      b.hover(which);
      assert.equal(b[which].dataset.edgeState, 'counting');
      assert.equal(b.panel.hidden, true);
      b.advance(499);
      assert.equal(b.panel.hidden, true);
      b.advance(1);
      assert.equal(b[which].dataset.edgeState, 'sliding');
      assert.equal(b.panel.hidden, false);
      assert.equal(b.panel.dataset.direction, which);
      assert.equal(b.calls.length, 0, 'animation must be visible before navigation');
      b.advance(419);
      assert.equal(b.calls.length, 0);
      b.advance(1);
      assert.deepEqual(b.calls, [which === 'next' ? b.next.href : b.previous.href]);
    }
  }
});

test('Full Portfolio edges loop through personal galleries and never touch Hard Bullet', () => {
  const b = browser({ prefix: '/artur', folder: 'nfs-unbound', galleryLoop: 'full' });
  b.hover('next');
  b.advance(500);
  assert.equal(b.panel.children[0].children[0].textContent, 'Full Portfolio');
  assert.equal(b.panel.children[0].children[1].textContent, 'Phantom: Covert Ops - Oculus VR');
  b.advance(420);
  assert.deepEqual(b.calls, [b.next.href]);
  assert.equal(b.storedArrival().loop, 'full');
  const first = browser({ prefix: '/artur', folder: 'nfs-unbound', galleryLoop: 'full' });
  first.hover('previous'); first.advance(920);
  assert.deepEqual(first.calls, [first.previous.href]);
  const last = browser({ prefix: '/artur', folder: 'high-poly-models', galleryLoop: 'full',
    nextHref: 'https://example.test/artur/galleries/nfs-unbound/' });
  last.hover('next'); last.advance(920);
  assert.deepEqual(last.calls, [last.next.href]);
});

test('studio Full Portfolio slides and wraps in its own card order', () => {
  const b = browser({ prefix: '', folder: 'nfs-unbound', galleryLoop: 'full',
    nextHref: 'https://example.test/galleries/vehicles-aircrafts/',
    previousHref: 'https://example.test/galleries/vegetation/',
    nextGalleryName: 'Vehicles - Aircrafts' });
  b.hover('next');
  b.advance(500);
  assert.equal(b.panel.children[0].children[0].textContent, 'Full Portfolio');
  assert.equal(b.panel.children[0].children[1].textContent, 'Vehicles - Aircrafts');
  b.advance(420);
  assert.deepEqual(b.calls, [b.next.href]);
  assert.equal(b.storedArrival().loop, 'full');
  const backwards = browser({ prefix: '', folder: 'nfs-unbound', galleryLoop: 'full',
    previousHref: 'https://example.test/galleries/vegetation/' });
  backwards.hover('previous');
  backwards.advance(920);
  assert.deepEqual(backwards.calls, [backwards.previous.href]);
  const last = browser({ prefix: '', folder: 'vegetation', galleryLoop: 'full',
    nextHref: 'https://example.test/galleries/nfs-unbound/' });
  last.hover('next');
  last.advance(920);
  assert.deepEqual(last.calls, [last.next.href]);
});

test('studio Full Portfolio rejects Hard Bullet, personal, external and unsafe destinations', () => {
  for (const nextHref of [
    'https://example.test/galleries/hb-egypt/',
    'https://example.test/artur/galleries/nfs-unbound/',
    'https://another.test/galleries/nfs-unbound/',
    'https://example.test/galleries/vegetation/?unsafe=1',
    'https://example.test/galleries/vegetation/#fragment'
  ]) {
    const b = browser({ prefix: '', folder: 'nfs-unbound', galleryLoop: 'full',
      nextHref, previousHref: 'https://example.test/galleries/vegetation/' });
    assert.equal(b.events['window:pointermove'], undefined, nextHref);
  }
});

test('the two loops reject cross-set, cross-portfolio and injected URL destinations', () => {
  for (const nextHref of [
    'https://example.test/artur/galleries/hb-egypt/',
    'https://example.test/galleries/nfs-unbound/',
    'https://elsewhere.test/artur/galleries/phantom-covert-ops/',
    'https://example.test/artur/galleries/props/?redirect=1'
  ]) {
    const b = browser({ prefix: '/artur', folder: 'nfs-unbound', galleryLoop: 'full', nextHref });
    assert.equal(b.events['window:pointermove'], undefined);
  }
  const hb = browser({ prefix: '/artur', nextHref: 'https://example.test/artur/galleries/nfs-unbound/' });
  assert.equal(hb.events['window:pointermove'], undefined);
});

test('unframed gutters, including the space above and below the rails, never start a slide', () => {
  const b = browser();
  for (const x of [1, 30, 75, 1350, 1400, 1439]) {
    b.pointer(x);
    b.advance(1000);
    assert.equal(b.panel.hidden, true);
    assert.deepEqual(b.calls, []);
  }
});

test('standard, wide and overlay scrollbar gutters never start a gallery slide', () => {
  for (const clientWidth of [1440, 1425, 1392]) {
    const b = browser({ clientWidth });
    const boundary = Math.min(clientWidth, 1416);
    for (const x of [boundary, 1439]) {
      b.pointer(x);
      b.advance(700);
      assert.equal(b.panel.hidden, true);
      assert.deepEqual(b.calls, []);
    }
    b.hover('next');
    b.advance(920);
    assert.deepEqual(b.calls, [b.next.href]);
  }
});

test('moving onto a scrollbar cancels both the hover delay and an in-progress slide', () => {
  for (const elapsed of [100, 650]) {
    const b = browser({ clientWidth: 1425 });
    b.hover('next');
    b.advance(elapsed);
    b.pointer(1432);
    b.advance(700);
    assert.equal(b.panel.hidden, true);
    assert.deepEqual(b.calls, []);
  }
});

test('leaving page content for a native scrollbar can cancel without another pointermove', () => {
  const b = browser();
  b.hover('next');
  b.advance(650);
  assert.equal(b.panel.hidden, false);
  b.event('pointerout', { pointerType: 'mouse', relatedTarget: null });
  b.advance(700);
  assert.equal(b.panel.hidden, true);
  assert.deepEqual(b.calls, []);
});

test('moving out of the edge before or during animation cancels the transition', () => {
  for (const elapsed of [80, 680]) {
    const b = browser();
    b.hover('next');
    b.advance(elapsed);
    b.pointer(720);
    b.advance(1500);
    assert.equal(b.calls.length, 0);
    assert.equal(b.panel.hidden, true);
    assert.equal(b.next.dataset.edgeState, undefined);
  }
});

test('Esc, wheel and page scroll cancel countdown and slide without rearming a stationary pointer', () => {
  for (const cancel of [b => b.keydown('Escape'), b => b.event('wheel'), b => b.event('scroll')]) {
    for (const elapsed of [250, 919]) {
      const b = browser();
      b.hover('next');
      b.advance(elapsed);
      cancel(b);
      b.hover('next');
      b.advance(1000);
      assert.equal(b.next.dataset.edgeState, undefined);
      assert.equal(b.panel.hidden, true);
      assert.deepEqual(b.calls, []);
      assert.equal(b.storedArrival(), null, 'a canceled gesture cannot leave a destination cover marker');
      b.pointer(700);
      b.hover('next');
      b.advance(920);
      assert.deepEqual(b.calls, [b.next.href]);
    }
  }
});

test('click starts immediately and can be canceled with Esc during its slide', () => {
  const b = browser();
  assert.equal(b.click('next', { ctrlKey: true }).prevented, false);
  assert.equal(b.panel.hidden, true);
  assert.equal(b.click('next').prevented, true);
  assert.equal(b.panel.hidden, false);
  b.pointer(700);
  b.advance(300);
  assert.equal(b.panel.hidden, false, 'leaving the rail does not cancel an intentional click');
  assert.equal(b.keydown('Escape').prevented, true);
  b.advance(500);
  assert.equal(b.panel.hidden, true);
  assert.deepEqual(b.calls, []);
});

test('moving between edges changes direction instead of leaving a stale navigation', () => {
  const b = browser();
  b.hover('next');
  b.advance(520);
  b.hover('previous');
  b.advance(920);
  assert.deepEqual(b.calls, [b.previous.href]);
});

test('page visits do not automatically chain to another gallery until the mouse exits the edge', () => {
  const b = browser({ arrival: { direction: 'next', pathname: '/galleries/hb-egypt/', at: 0 } });
  b.hover('next');
  b.advance(1700);
  assert.equal(b.calls.length, 0);
  b.pointer(700);
  b.hover('next');
  b.advance(920);
  assert.deepEqual(b.calls, [b.next.href]);
});

test('touch and coarse-pointer devices do not install desktop navigation handlers', () => {
  const coarse = browser({ desktop: false });
  assert.equal(coarse.events['window:pointermove'], undefined);
  assert.equal(coarse.panel, undefined);
  const touch = browser();
  touch.hover('next', { type: 'touch' });
  touch.advance(2000);
  assert.deepEqual(touch.calls, []);
});

test('gallery fullscreen, dialogs, editable targets and zoom block edge navigation', () => {
  for (const setup of [
    b => { b.document.fullscreenElement = {}; },
    b => b.setDialog(true),
    b => { b.window.visualViewport.scale = 1.3; }
  ]) {
    const b = browser();
    setup(b);
    b.hover('next');
    b.advance(2000);
    assert.deepEqual(b.calls, []);
  }
  for (const tag of ['a', 'input', 'button', 'label']) {
    const b = browser({ activeTag: 'input' });
    b.pointer(1400, { target: new b.Element(tag) });
    b.advance(1000);
    assert.equal(b.calls.length, 0, 'interactive element: ' + tag);
  }
});

test('mouse button press cancels an active edge transition', () => {
  const b = browser();
  b.hover('next');
  b.advance(560);
  b.event('pointerdown');
  b.advance(1000);
  assert.equal(b.calls.length, 0);
});

test('keyboard arrows remain a click-free fallback outside interactive elements', () => {
  const b = browser();
  assert.equal(b.keydown('ArrowRight').prevented, true);
  b.advance(420);
  assert.deepEqual(b.calls, [b.next.href]);
  const c = browser();
  assert.equal(c.keydown('ArrowLeft', new c.Element('input')).prevented, false);
  c.advance(1000);
  assert.equal(c.calls.length, 0);
});

test('reduced motion uses deliberate controls and the CSS fallback preserves hover navigation', () => {
  const reduced = browser({ reduced: true });
  reduced.hover('next');
  reduced.advance(1000);
  assert.deepEqual(reduced.calls, []);
  assert.equal(reduced.next.dataset.edgeState, undefined);
  assert.equal(reduced.click('next').prevented, true);
  assert.deepEqual(reduced.calls, [reduced.next.href]);
  const css = browser({ gsap: false });
  css.hover('next');
  css.advance(500 + 460);
  assert.deepEqual(css.calls, [css.next.href]);
});

test('invalid, cross-origin or cross-portfolio destinations do not activate', () => {
  for (const href of [
    'https://other.example/galleries/hb-helipad/',
    'https://example.test/artur/galleries/hb-helipad/',
    'https://example.test/galleries/other-product/'
  ]) {
    const b = browser({ nextHref: href });
    assert.equal(b.events['window:pointermove'], undefined);
    b.hover('next');
    b.advance(2000);
    assert.deepEqual(b.calls, []);
  }
});

test('RZ Start password focus does not trap edge navigation on either portfolio', () => {
  for (const prefix of ['', '/artur']) {
    const options = {
      prefix, folder: 'hb-rzstart', activeTag: 'input',
      previousHref: 'https://example.test' + prefix + '/galleries/hb-spybase/',
      nextHref: 'https://example.test' + prefix + '/galleries/hb-egypt/'
    };
    for (const [which, expected] of [['previous', options.previousHref], ['next', options.nextHref]]) {
      const b = browser(options);
      b.hover(which);
      b.advance(920);
      assert.deepEqual(b.calls, [expected], 'RZ Start escape must work: ' + expected);
    }
  }
});

test('Alt+Left and Alt+Right traverse history even while a password input is focused', () => {
  const b = browser({ folder: 'hb-rzstart', activeTag: 'input' });
  const password = new b.Element('input');
  assert.equal(b.keydown('ArrowLeft', password, { altKey: true }).prevented, true);
  assert.equal(b.keydown('ArrowRight', password, { altKey: true }).prevented, true);
  assert.deepEqual(b.historyCalls, ['back', 'forward']);
  assert.deepEqual(b.calls, [], 'history shortcuts must not create new gallery entries');
});

test('Back/Forward history restoration stays disarmed until mouse leaves edge', () => {
  for (const [options, event] of [
    [{}, { persisted: true }],
    [{ navigationType: 'back_forward' }, { persisted: false }]
  ]) {
    const b = browser(options);
    b.event('pageshow', event);
    b.hover('next');
    b.advance(1400);
    assert.deepEqual(b.calls, [], 'history restore must not automatically advance');
    b.pointer(700);
    b.hover('next');
    b.advance(920);
    assert.deepEqual(b.calls, [b.next.href]);
  }
});

test('RZ gate provides visible previous and looping-next fallback links before and after unlock', () => {
  assert.match(locked, /<main id="gallery-access"/);
  assert.equal(locked.split('include rz-gallery-exit.html').length - 1, 2);
  assert.match(exitLinks, /rz_previous\.folder/);
  assert.match(exitLinks, /rz_next\.folder/);
  assert.match(exitLinks, /Previous gallery:/);
  assert.match(exitLinks, /Next gallery:/);
  assert.match(exitLinks, /include\.portfolio_url/);
  assert.doesNotMatch(exitLinks, /onclick=|type="button"/);
});

test('transition tint is exactly RGB 21,20,23 without the old brown gradient', () => {
  assert.match(styles, /\.gallery-desktop-edge-panel\s*\{[^}]*background:\s*rgb\(21, 20, 23\)/s);
  assert.doesNotMatch(styles, /linear-gradient\(125deg, #171717/);
});

test('Alt+Back/Forward are not intercepted while the fullscreen image viewer is open', () => {
  const b = browser();
  b.document.fullscreenElement = {};
  const e = b.keydown('ArrowLeft', new b.Element('body'), { altKey: true });
  assert.equal(e.prevented, false);
  assert.deepEqual(b.historyCalls, []);
});

test('loading gallery status overlays without shifting the first image during hydration', () => {
  const content = styles.match(/\.gallery-content\s*\{([^}]*)\}/)?.[1] || '';
  const status = styles.match(/\.gallery-content\s*>\s*#gallery-status:not\(\[hidden\]\)\s*\{([^}]*)\}/)?.[1] || '';
  assert.match(content, /position:\s*relative/);
  assert.match(status, /position:\s*absolute/);
  assert.match(status, /pointer-events:\s*none/);
  assert.doesNotMatch(status, /(?:min-)?height:|top:\s*[-\d]/);
});

test('slim rails use a longer dwell with the established slide easing', () => {
  assert.match(script, /const holdDelay = 500;/);
  assert.match(script, /const slideDuration = 420;/);
  assert.match(script, /ease: 'power2\.inOut'/);
});


test('the original logo/navigation/accent header stays above the panel without cloning or reflow', () => {
  for (const prefix of ['', '/artur']) {
    const b = browser({ prefix });
    const originalHeader = b.siteHeader;
    const childrenBefore = b.document.body.children.length;
    assert.equal(b.document.body.classList.contains('gallery-edge-header-visible'), false);
    b.hover('next');
    b.advance(499);
    assert.equal(b.document.body.classList.contains('gallery-edge-header-visible'), false,
      'the countdown does not pin the header');
    b.advance(1);
    assert.equal(b.panel.hidden, false);
    assert.equal(b.document.body.classList.contains('gallery-edge-header-visible'), true);
    assert.equal(b.panel.style.top, '96px', 'only the slide panel is inset below header');
    assert.strictEqual(b.document.body.children[0], originalHeader);
    assert.equal(b.document.body.children.length, childrenBefore, 'no duplicate header was inserted');
    b.advance(419);
    assert.equal(b.document.body.classList.contains('gallery-edge-header-visible'), true);
    b.advance(1);
    assert.deepEqual(b.calls, [b.next.href], 'baseline 420ms navigation remains unchanged');
  }
});

test('navigation retains an identical cover for document snapshots and records stationary title', () => {
  const b = browser();
  b.hover('next');
  b.advance(920);
  assert.deepEqual(b.calls, [b.next.href]);
  const marker = b.storedArrival();
  assert.equal(marker.pathname, '/galleries/hb-helipad/');
  assert.equal(marker.title, 'Helipad');
  assert.equal(marker.headerHeight, 96);
  b.event('pagehide');
  assert.equal(b.panel.hidden, false, 'old cover stays painted for Chrome snapshot');
  assert.equal(b.document.body.classList.contains('gallery-edge-header-visible'), true);
  b.event('pageshow', { persisted: true });
  assert.equal(b.panel.hidden, true, 'restoring BFCache removes the cover');
});

test('cancelled edge slide restores original header and panel geometry after reverse animation', () => {
  for (const gsap of [true, false]) {
    const b = browser({ gsap });
    b.hover('next');
    b.advance(520);
    assert.equal(b.document.body.classList.contains('gallery-edge-header-visible'), true);
    b.pointer(700);
    // Header stays visible during the 180ms reverse animation.
    assert.equal(b.document.body.classList.contains('gallery-edge-header-visible'), true);
    b.advance(190);
    assert.equal(b.document.body.classList.contains('gallery-edge-header-visible'), false);
    assert.equal(b.panel.style.top, '');
    assert.equal(b.panel.hidden, true);
    b.advance(800);
    assert.deepEqual(b.calls, [], 'cancelled animation never navigates');
  }
});

test('original header is sticky above panel, with no clones, altered document height or pointer capture', () => {
  const rule = styles.match(/body\.gallery-edge-header-visible > \.site-header\s*\{([^}]*)\}/s)?.[1] || '';
  assert.match(rule, /position:\s*sticky/);
  assert.match(rule, /top:\s*0/);
  assert.match(rule, /z-index:\s*31/);
  assert.match(rule, /pointer-events:\s*none/);
  assert.doesNotMatch(rule, /position:\s*fixed/);
  assert.doesNotMatch(script, /cloneNode|outerHTML|replaceWith/);
  assert.match(script, /const slideDuration = 420;/);
  assert.match(script, /const holdDelay = 500;/);
});

test('mobile and reduced-motion navigation never enable floating original header', () => {
  const mobile = browser({ desktop: false });
  assert.equal(mobile.events['window:pointermove'], undefined);
  assert.equal(mobile.document.body.classList.contains('gallery-edge-header-visible'), false);
  const reduced = browser({ reduced: true });
  reduced.keydown('ArrowRight');
  assert.equal(reduced.document.body.classList.contains('gallery-edge-header-visible'), false);
  assert.deepEqual(reduced.calls, [reduced.next.href]);
});

test('rails follow the current artwork height across aspect ratios and viewport clipping', () => {
  const shotRects = [{ top: 100, bottom: 820 }, { top: 850, bottom: 2100 }];
  const b = browser({ shotRects });
  const style = b.navigation.style;
  assert.equal(style['--gallery-edge-artwork-start'], '4px');
  assert.equal(style['--gallery-edge-artwork-end'], '80px');

  Object.assign(shotRects[0], { top: -750, bottom: -30 });
  Object.assign(shotRects[1], { top: 0, bottom: 1250 });
  b.event('scroll');
  assert.equal(style['--gallery-edge-artwork-start'], '-96px');
  assert.equal(style['--gallery-edge-artwork-end'], '0px');

  Object.assign(shotRects[1], { top: 180, bottom: 640 });
  b.event('scroll');
  assert.equal(style['--gallery-edge-artwork-start'], '84px');
  assert.equal(style['--gallery-edge-artwork-end'], '260px');
});
