const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const code = fs.readFileSync(path.join(root, 'galleries/gallery-captions.js'), 'utf8');

function shot(href) {
  return { href, children: [], attrs: {},
    closest(selector) { return selector === '.shot-entry' ? this.entry : this.asset; },
    addEventListener(name, callback) { if (name === 'gallery-artworkchange') this.artworkChange = callback; },
    getAttribute(name) { return name === 'href' ? this.href : this.attrs[name]; },
    setAttribute(name, value) { this.attrs[name] = value; },
    removeAttribute(name) { delete this.attrs[name]; },
    querySelector() { return this.children.find(child => child.className === 'shot-caption'); },
    append(child) { this.children.push(child); child.remove = () => this.children.splice(this.children.indexOf(child), 1); } };
}
function run(rows, shots = [], options = {}) {
  let notify;
  let observed;
  const gallery = { shots, querySelectorAll() { return this.shots; } };
  const template = rows === null ? null : { dataset: { artworks: options.online ? '/artworks.json?v=revision' : undefined }, content: {
    querySelectorAll() { return rows.map(([image, textContent]) => ({ dataset: { image }, textContent })); }
  } };
  const document = { baseURI: 'https://example.test/galleries/test/',
    querySelector(selector) { return selector === '.gallery' ? gallery : template; },
    createElement(tag) {
      assert.equal(tag, 'span');
      return { set innerHTML(_) { throw new Error('Captions must never parse HTML'); } };
    }
  };
  const context = { document, URL };
  if (options.online) {
    context.window = { GalleryViewer: { ready: Promise.resolve(options.online.rendered) } };
    context.PortfolioMetadata = { loadArtworkCatalogue(url) {
      assert.equal(url, '/artworks.json?v=revision');
      return options.online.failCatalogue ? Promise.reject(new Error('Offline')) : Promise.resolve(options.online.records);
    } };
  }
  if (!options.noObserver) context.MutationObserver = class {
    constructor(callback) { notify = callback; }
    observe(target, config) { observed = { target, config }; }
  };
  vm.runInNewContext(code, context);
  return { gallery, notify, observed };
}

test('galleries without caption metadata remain untouched', () => {
  const image = shot('first.jpg');
  const state = run(null, [image]);
  assert.equal(image.children.length, 0);
  assert.equal(state.notify, undefined);
});
test('canonical original and versioned WebP URLs retain exact caption text', () => {
  const original = shot('https://media.test/public-media/revision/test/Exact.JPG');
  const reduced = shot('1440p/Exact.webp?v=abc&webp=q92');
  run([['Exact.JPG', 'First paragraph.\n\nSecond paragraph.']], [original, reduced]);
  for (const image of [original, reduced]) {
    assert.equal(image.children[0].textContent, 'First paragraph.\n\nSecond paragraph.');
    assert.equal(image.attrs['aria-describedby'], image.children[0].id);
  }
  assert.notEqual(original.children[0].id, reduced.children[0].id);
});
test('async replacement and image reorder use filenames rather than positions', () => {
  const fallback = shot('first.jpg');
  const state = run([['first.jpg', 'First'], ['second.jpg', 'Second']], [fallback]);
  const second = shot('1440p/second.webp');
  const first = shot('first.jpg');
  state.gallery.shots = [second, first];
  state.notify();
  assert.equal(second.children[0].textContent, 'Second');
  assert.equal(first.children[0].textContent, 'First');
  state.notify();
  assert.equal(second.children.length, 1);
  assert.equal(first.children.length, 1);
  assert.equal(state.observed.target, state.gallery);
  assert.equal(state.observed.config.childList, true);
  assert.equal(state.observed.config.subtree, undefined);
});
test('unknown case, malformed encoded names and empty captions do not block images', () => {
  const images = [shot('exact.jpg'), shot('%E0%A4%A'), shot('empty.jpg'), shot('Exact.jpg')];
  run([['Exact.jpg', 'Known'], ['empty.jpg', '  ']], images);
  assert.deepEqual(images.map(image => image.children.length), [0, 0, 0, 1]);
});
test('encoded filenames resolve and markup remains plain text', () => {
  const image = shot('1440p/Name%20One.webp');
  run([['Name One.jpg', '<img src=x onerror=alert(1)>']], [image]);
  assert.equal(image.children[0].textContent, '<img src=x onerror=alert(1)>');
});
test('initial captions still mount if MutationObserver is unavailable', () => {
  const image = shot('first.jpg');
  run([['first.jpg', 'Caption']], [image], { noObserver: true });
  assert.equal(image.children[0].textContent, 'Caption');
});
test('a comparison shares its saved caption without restoring a manually cleared variant caption', async () => {
  const image = shot('old-first.jpg');
  const entry = image.entry = shot();
  image.setAttribute('aria-describedby', 'other-description');
  const item = { link: image, filenames: ['old-first.jpg', 'old-second.jpg'], visibleVariant: 0 };
  const records = {
    first: { caption: 'Saved artwork caption' },
    second: { fieldOrigins: { caption: { source: 'manual' } } },
  };
  run([['old-first.jpg', 'Old caption'], ['old-second.jpg', 'Old alternate']], [image], {
    online: { records, rendered: { items: [item], entries: [{ artworkIds: ['first', 'second'] }] } },
  });
  await new Promise(setImmediate);
  const caption = entry.children[0];
  assert.equal(caption.textContent, 'Saved artwork caption');
  assert.equal(image.children.length, 0);
  item.visibleVariant = 1;
  image.artworkChange?.();
  assert.deepEqual(entry.children, [caption]);
  assert.equal(caption.textContent, 'Saved artwork caption');
  assert.equal(image.attrs['aria-describedby'], `other-description ${caption.id}`);
});

test('a filename caption on an alternate serves only its own comparison when the catalogue is offline', async () => {
  const image = shot('first.jpg');
  image.entry = shot();
  const other = shot('other.jpg');
  other.entry = shot();
  const items = [
    { link: image, filenames: ['first.jpg', 'second.jpg', 'third.jpg'] },
    { link: other, filenames: ['other.jpg', 'another.jpg'] },
  ];
  run([['third.jpg', 'Group caption']], [image, other], {
    online: { failCatalogue: true, rendered: { items, entries: [{}, {}] } },
  });
  await new Promise(setImmediate);
  assert.equal(image.entry.children[0].textContent, 'Group caption');
  assert.equal(other.entry.children.length, 0);
  assert.equal(other.attrs['aria-describedby'], undefined);
});
test('a gallery without an authored caption renders the saved artwork caption', async () => {
  const image = shot('new.jpg');
  const item = { link: image, filenames: ['new.jpg'], visibleVariant: 0 };
  run([], [image], {
    online: { records: { first: { caption: 'Saved caption' } }, rendered: { items: [item], entries: [{ artworkIds: ['first'] }] } },
  });
  await new Promise(setImmediate);
  assert.equal(image.children[0].textContent, 'Saved caption');
});

test('a manually cleared standalone caption stays empty', async () => {
  const image = shot('first.jpg');
  const item = { link: image, filenames: ['first.jpg'] };
  run([['first.jpg', 'Old caption']], [image], {
    online: { records: { first: { fieldOrigins: { caption: { source: 'manual' } } } },
      rendered: { items: [item], entries: [{ artworkIds: ['first'] }] } },
  });
  await new Promise(setImmediate);
  assert.equal(image.children.length, 0);
  assert.equal(image.attrs['aria-describedby'], undefined);
});
test('only the bottom image in a joined stack keeps its caption', () => {
  const top = shot('top.jpg');
  const middle = shot('middle.jpg');
  const bottom = shot('bottom.jpg');
  const joined = { classList: { contains: name => name === 'shot--joined-above' } };
  top.nextElementSibling = joined;
  middle.asset = { nextElementSibling: joined };
  const state = run([['top.jpg', 'Top'], ['middle.jpg', 'Middle'], ['bottom.jpg', 'Bottom']], [top, middle, bottom]);
  assert.equal(top.children.length, 0);
  assert.equal(middle.children.length, 0);
  assert.equal(bottom.children[0].textContent, 'Bottom');
  top.nextElementSibling = { classList: { contains: () => false } }; // an embed breaks the join
  state.notify();
  assert.equal(top.children[0].textContent, 'Top');
});
test('both portfolio variants render inert escaped caption metadata and dependencies', () => {
  const layout = fs.readFileSync(path.join(root, '_layouts/gallery.html'), 'utf8');
  assert.match(layout, /gallery_page = site\.pages/);
  assert.match(layout, /<template id="gallery-caption-data"/);
  assert.doesNotMatch(layout, /if gallery_page\.gallery_captions/);
  assert.match(layout, /data-artworks=".*portfolio_metadata_versions\.artworks/);
  assert.match(layout, /caption\[0\] \| escape/);
  assert.match(layout, /caption\[1\] \| escape/);
  const locked = fs.readFileSync(path.join(root, '_layouts/locked-gallery.html'), 'utf8');
  for (const markup of [layout, locked]) {
    assert.match(markup, /'\/galleries\/gallery-captions\.css' \| relative_url }}\?v=2/);
    assert.match(markup, /'\/galleries\/gallery-captions\.js' \| relative_url }}\?v=5/);
  }
});
