'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { after, before, test } = require('node:test');
const { chromium } = require('playwright');
const images = require('./fixtures/gallery-image-specifications.cjs');

const root = resolve(__dirname, '../..');
const read = path => readFileSync(resolve(root, path), 'utf8');
const origin = 'https://portfolio.example.test';
const galleryPath = '/galleries/example/';
const collectionPath = '/galleries/another-collection/';
const protectedPath = '/galleries/locked-fixture/';
const protectedCataloguePath = '/media/artworks.json';
const metadataScript = '/assets/portfolio-metadata.js';
const inspectorPath = '/assets/gallery-metadata-inspector.js';
const specificationsPath = '/assets/gallery-image-specifications.js';
const stylesheetPath = '/assets/gallery-metadata-inspector.css';
const galleryStylesheet = '/galleries/gallery.css';
const cataloguePath = '/artworks.json';
const primaryId = '647b0b10-3f21-4973-93ca-91cb298b9fa5';
const comparisonId = 'baf32eab-f45f-4052-9192-511c31896099';
const previewUrl = 'https://assets.example.test/gallery/originals/preview-with-a-long-filename-used-by-the-artwork-metadata-card.webp?variant=01&revision=abc123#image';
const artworkFieldLabels = [
  'Title', 'Project', 'Engine', 'Genre', 'Platforms', 'Art style',
  'Description', 'Caption', 'Themes', 'Tags', 'Responsibilities', 'Contributors', 'Project links', 'Image Versions',
];
const emptyArtworkFields = Object.fromEntries(artworkFieldLabels.map(label => [label, 'Not set']));
const catalogue = {
  schemaVersion: 1,
  artworks: {
    [primaryId]: { title: 'Primary artwork', description: '', themes: [], tags: ['Landscape'], width: 96,
      platforms: [], workPlatforms: ['PC VR'], platformEvidence: { roles: { 'PC VR': ['work'] } },
      fieldOrigins: { platforms: { source: 'manual' } } },
    [comparisonId]: {
      title: 'Comparison artwork',
      project: 'Snowboarding concept art',
      engine: 'Unreal Engine 4',
      genre: ['Sports', 'Simulation'],
      platforms: ['Oculus VR', 'Meta Quest 3'],
      workPlatforms: ['oculus vr', 'PC VR'],
      platformEvidence: { roles: { 'Oculus VR': ['release'], 'Meta Quest 3': ['work'] } },
      description: '<b>Read as text</b>',
      caption: 'An annotated colour study.',
      notes: 'Retired note text.',
      width: 9999,
      height: 8888,
      bitDepth: 32,
      colorSpace: 'Incorrect catalogue color',
      fileType: 'Incorrect catalogue type',
      artStyle: 'Painterly',
      themes: ['Winter', 'Coastal settlement'],
      tags: ['Snow', 'Cabin'],
      responsibilities: ['Concept art', 'Colour studies'],
      contributors: [{ name: 'Mara Voss', role: 'Concept artist' }, { name: 'Quinn Shore' }],
      externalLinks: [{ label: 'Catalogue source', url: 'https://records.example.test/gallery' }],
      media: [
        { role: 'preview', url: previewUrl },
        { role: 'original', url: 'https://assets.example.test/source.tif' },
      ],
      fieldOrigins: {
        media: { source: 'derived' },
        title: { source: 'record', reference: 'https://archive.example.test/provenance' },
        notes: { source: 'manual', reference: 'https://archive.example.test/retired-note-source' },
      },
      proposals: {
        description: { source: 'visual', value: 'Unconfirmed draft description' },
        notes: { source: 'record', value: 'Retired note proposal.' },
      },
    },
  },
};

function renderBootstrap() {
  assert.match(read('_layouts/gallery.html'), /{% include gallery-metadata-inspector-bootstrap\.html %}/);
  return read('_includes/gallery-metadata-inspector-bootstrap.html')
    .replace(/"{{\s*'([^']+)'\s*\|[^}]+}}"/g, (_, url) => JSON.stringify(url))
    .replace(/"{{\s*site\.data\.portfolio_metadata_versions\.artworks\s*}}"/g, '"fixture"')
    .replace('</script>', 'window.fixtureInspectorBootComplete = true;\n</script>');
}

function galleryPage(pathname) {
  const collection = pathname === collectionPath ? 'Another Collection' : 'Original Gallery';
  const locked = pathname === protectedPath;
  return `<!doctype html>
<title>${collection}</title>
<link rel="stylesheet" href="${galleryStylesheet}">
<style>.gallery { max-width: 18rem; }</style>
<script src="${metadataScript}"></script>
${locked ? `<div id="gallery-access"><button id="unlock">Unlock fixture</button></div>
<script>
  document.querySelector('#unlock').addEventListener('click', () => {
    window.galleryAccess = {
      isActive: () => true,
      resolution: '1440p',
      image: async (name, priority, size) => {
        const response = await fetch('/media/' + encodeURIComponent(name), {
          headers: { Authorization: 'Bearer fixture-gallery-session' }, cache: 'no-store',
        });
        if (!response.ok || size !== '4k') throw Error('Fixture original unavailable');
        return URL.createObjectURL(await response.blob());
      },
      artworkCatalogue: () => fetch('${protectedCataloguePath}', {
        headers: { Authorization: 'Bearer fixture-gallery-session' }, cache: 'no-store',
      }),
    };
    document.querySelector('#gallery-access').remove();
    document.dispatchEvent(new Event('gallery-unlocked'));
  });
</script>` : ''}
<section class="gallery">
  <article>
    <a class="shot" id="comparison" href="/main.svg" data-fixture-variant="1"><img class="shot-primary" src="/main.svg" alt="Comparison row"></a>
  </article>
  <article>
    <a class="shot" id="unlisted" href="/unlisted.svg"><img class="shot-primary" src="/unlisted.svg" alt="Unlisted artwork"></a>
  </article>
</section>
<button id="open-viewer" type="button">Open fixture viewer</button>
<dialog id="viewer" aria-label="Fullscreen image viewer">
  <div id="viewer-frame" class="viewer-frame">
    <div id="stage" class="stage"><div id="viewer-canvas" class="viewer-canvas"><img id="original" src="/detail.svg" alt="Fullscreen artwork"></div></div>
  </div>
</dialog>
<script>
  const comparison = document.querySelector('#comparison');
  const unlisted = document.querySelector('#unlisted');
  document.body.dataset.galleryAssetVersions = JSON.stringify({ images: {
    'main.jpg': { original: '/main-original.jpg?v=' + 'a'.repeat(40) },
    'detail.jpg': { original: '/detail-original.jpg?v=' + 'b'.repeat(40) },
    'unlisted.jpg': { original: '/missing-original.jpg' },
  } });
  const entries = [{ artworkIds: ${JSON.stringify([primaryId, comparisonId])} }, {}];
  const items = [comparison, unlisted].map((link, index) => ({
    link,
    element: link.parentElement,
    image: link.querySelector('img'),
    filenames: index === 0 ? ['main.jpg', 'detail.jpg'] : ['unlisted.jpg'],
    artworkIds: entries[index].artworkIds,
    get visibleVariant() { return Number(link.dataset.fixtureVariant ?? 0); },
  }));
  window.GalleryViewer = { ready: Promise.resolve({ entries, items, metadata: { title: ${JSON.stringify(collection)}, engine: 'Gallery engine' } }) };
  window.fixtureGalleryClicks = 0;
  for (const link of [comparison, unlisted]) {
    link.addEventListener('click', event => {
      if (event.defaultPrevented) return;
      event.preventDefault();
      window.fixtureGalleryClicks++;
    });
  }
  document.querySelector('#open-viewer').addEventListener('click', async () => {
    const viewer = document.querySelector('#viewer');
    viewer.dispatchEvent(new CustomEvent('gallery-imagechange', { detail: {
      index: 0, variant: 0, filename: 'main.jpg', url: '/main.svg',
    } }));
    viewer.showModal();
    await document.querySelector('#viewer-frame').requestFullscreen();
  });
</script>
${renderBootstrap()}`;
}

let browser;
before(async () => {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
});
after(async () => browser?.close());

async function openGallery(t, path = galleryPath) {
  const page = await browser.newPage();
  t.after(() => page.close());
  page.setDefaultTimeout(5000);
  const requests = [];
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route(`${origin}/**`, async route => {
    const { pathname } = new URL(route.request().url());
    requests.push(pathname);
    if ([galleryPath, collectionPath, protectedPath].includes(pathname)) return route.fulfill({ contentType: 'text/html', body: galleryPage(pathname) });
    if (pathname === metadataScript) return route.fulfill({ contentType: 'text/javascript', body: read(pathname.slice(1)) });
    if (pathname === protectedCataloguePath) {
      assert.equal(route.request().headers().authorization, 'Bearer fixture-gallery-session');
      return route.fulfill({ json: catalogue });
    }
    if (pathname === '/media/main.jpg' || pathname === '/media/detail.jpg') {
      assert.equal(route.request().headers().authorization, 'Bearer fixture-gallery-session');
      return route.fulfill({ contentType: 'image/jpeg', body: images.original });
    }
    if (pathname === inspectorPath || pathname === specificationsPath) return route.fulfill({ contentType: 'text/javascript', body: read(pathname.slice(1)) });
    if (pathname === stylesheetPath || pathname === galleryStylesheet) {
      return route.fulfill({ contentType: 'text/css', body: read(pathname.slice(1)) });
    }
    if (pathname === cataloguePath) return route.fulfill({ json: catalogue });
    if (pathname.endsWith('.svg')) return route.fulfill({ contentType: 'image/webp', body: images.preview });
    if (pathname === '/main-original.jpg' || pathname === '/detail-original.jpg') {
      return route.fulfill({ contentType: 'image/jpeg', body: images.original });
    }
    return route.fulfill({ status: 404 });
  });
  await page.goto(`${origin}${path}`);
  await page.waitForFunction(() => window.fixtureInspectorBootComplete);
  return { page, requests, errors, panel: page.locator('aside.gallery-metadata-inspector') };
}

async function artworkFields(record) {
  const rows = await record.locator(':scope > dt').evaluateAll(terms =>
    terms.map(term => [term.textContent.trim(), term.nextElementSibling.innerText.trim()]));
  const metadata = Object.fromEntries(rows);
  assert.deepEqual(Object.keys(metadata), artworkFieldLabels);
  return metadata;
}

async function assertRecord(panel, id, filename) {
  const expected = catalogue.artworks[id];
  await panel.waitFor({ state: 'visible' });
  const record = panel.locator('[data-inspector-record]');
  await record.getByText(expected.title, { exact: true }).waitFor({ state: 'visible' });
  const identity = panel.locator('[data-inspector-identity]');
  assert.deepEqual(await identity.locator('dd').allTextContents(), [filename, id]);

  const metadata = await artworkFields(record);
  if (id === comparisonId) {
    assert.equal(metadata.Title, expected.title);
    assert.equal(metadata.Project, expected.project);
    assert.equal(metadata.Engine, expected.engine);
    assert.equal(metadata.Genre, 'Sports, Simulation');
    assert.equal(metadata.Platforms, 'Oculus VR, Meta Quest 3');
    assert.equal(metadata.Description, expected.description);
    assert.equal(metadata.Caption, expected.caption);
    assert.equal(await record.locator('b').count(), 0, 'metadata is displayed as text');
    assert.equal(metadata['Art style'], 'Painterly');
    assert.equal(metadata.Themes, 'Winter, Coastal settlement');
    assert.equal(metadata.Tags, 'Snow, Cabin');
    assert.equal(metadata.Responsibilities, 'Concept art, Colour studies');
    assert.match(metadata.Contributors, /Mara Voss.+Concept artist.+Quinn Shore/s);
    assert.equal(metadata['Project links'], '1 link');
    assert.equal(metadata['Image Versions'], 'Preview, Original');
  } else {
    assert.deepEqual(metadata, { ...emptyArtworkFields, Title: expected.title, Tags: 'Landscape' });
  }

  assert.equal(await panel.locator('pre').count(), 0, 'there is no raw JSON view');
  return record;
}

test('the locked inspector requests metadata after unlock and follows the current comparison UUID', async t => {
  const { page, requests, errors, panel } = await openGallery(t, protectedPath);
  const image = page.locator('#comparison');
  await image.hover();
  await page.keyboard.down('Control');
  await page.keyboard.down('Shift');
  assert.equal(await panel.count(), 0);
  await page.keyboard.up('Shift');
  await page.keyboard.up('Control');
  assert.ok(!requests.includes(protectedCataloguePath));
  await page.locator('#unlock').click();
  await image.hover();
  await page.keyboard.down('Control');
  await page.keyboard.down('Shift');
  await assertRecord(panel, comparisonId, 'detail.jpg');
  await panel.locator('[data-inspector-file-specifications]').getByText('128 × 72 px', { exact: true }).waitFor();
  assert.ok(requests.includes('/media/detail.jpg'));
  assert.ok(!requests.includes('/detail-original.jpg'));
  await image.evaluate(link => {
    link.dataset.fixtureVariant = '0';
    link.dispatchEvent(new Event('gallery-artworkchange', { bubbles: true }));
  });
  await assertRecord(panel, primaryId, 'main.jpg');
  await image.locator('img').click();
  await page.keyboard.up('Shift');
  await page.keyboard.up('Control');
  await assertRecord(panel, primaryId, 'main.jpg');
  assert.equal(await panel.getByRole('button', { name: 'Keep open' }).getAttribute('aria-pressed'), 'true');
  assert.equal(requests.filter(path => path === protectedCataloguePath).length, 1);
  assert.ok(!requests.includes(cataloguePath));
  assert.deepEqual(errors, []);
});

test('ordinary gallery hover and single modifiers leave the inspector unloaded', async t => {
  const { page, requests, errors, panel } = await openGallery(t);
  const image = page.locator('#comparison img');
  await image.hover();
  assert.equal(await panel.isVisible(), false);
  for (const key of ['Control', 'Shift']) {
    await page.keyboard.down(key);
    await image.hover();
    assert.equal(await panel.isVisible(), false);
    await page.keyboard.up(key);
  }
  await image.click();
  await image.click({ modifiers: ['Control'] });
  await image.click({ modifiers: ['Shift'] });
  assert.ok(!requests.some(path => [inspectorPath, specificationsPath, stylesheetPath, cataloguePath].includes(path)),
    'ordinary and single-modifier input leave the inspector resources unloaded');
  assert.equal(await page.evaluate(() => window.fixtureGalleryClicks), 3);
  await panel.waitFor({ state: 'hidden' });
  assert.deepEqual(errors, []);
});

test('technical facts describe the actual preview and original even when the catalogue is wrong', async t => {
  const { page, panel, requests, errors } = await openGallery(t);
  await page.locator('#comparison img').hover();
  await page.keyboard.down('Control');
  await page.keyboard.down('Shift');
  await assertRecord(panel, comparisonId, 'detail.jpg');
  const specs = panel.locator('[data-inspector-file-specifications]');
  const shown = specs.locator('section').filter({ has: page.getByRole('heading', { name: 'Displayed image' }) });
  const original = specs.locator('section').filter({ has: page.getByRole('heading', { name: 'Original file' }) });
  await shown.getByText('96 × 64 px', { exact: true }).waitFor();
  await original.getByText('128 × 72 px', { exact: true }).waitFor();
  const fields = async section => Object.fromEntries(await section.locator('dt').evaluateAll(terms =>
    terms.map(term => [term.textContent, term.nextElementSibling.textContent])));
  assert.deepEqual(await fields(shown), {
    'File type': 'WebP', Resolution: '96 × 64 px', 'Aspect ratio': '3:2',
    'Bit depth': '8 bits per sample', 'Color space': 'sRGB built-in', 'ICC profile': 'sRGB built-in',
  });
  assert.equal((await fields(original)).Resolution, '128 × 72 px');
  assert.equal((await fields(original))['File type'], 'JPEG');
  assert.equal((await fields(original))['Aspect ratio'], '16:9');
  assert.doesNotMatch(await panel.innerText(), /9999|8888|Incorrect catalogue/);
  assert.ok(requests.includes('/detail-original.jpg'));
  assert.ok(!requests.includes('/main-original.jpg'));
  await page.locator('#unlisted img').hover();
  await specs.getByText('Image specifications unavailable.', { exact: true }).waitFor();
  await specs.getByText('96 × 64 px', { exact: true }).waitFor();
  assert.doesNotMatch(await specs.innerText(), /128 × 72/);
  await page.keyboard.up('Shift');
  await page.keyboard.up('Control');
  assert.deepEqual(errors, []);
});

test('Ctrl+Shift+left click keeps the clicked artwork open when the inspector is still loading', async t => {
  const { page, errors, panel } = await openGallery(t);
  const { promise, resolve } = Promise.withResolvers();
  await page.route(url => url.pathname === inspectorPath, async route => {
    await promise;
    await route.fallback();
  });
  try {
    await page.locator('#comparison img').click({ modifiers: ['Control', 'Shift'] });
    await page.locator('#unlisted img').hover();
    assert.equal(await panel.count(), 0);
    assert.equal(await page.evaluate(() => window.fixtureGalleryClicks), 0);
  } finally {
    resolve();
  }
  await assertRecord(panel, comparisonId, 'detail.jpg');
  assert.equal(await panel.getByRole('button', { name: 'Keep open' }).getAttribute('aria-pressed'), 'true');
  assert.deepEqual(errors, []);
});

test('either order of Ctrl and Shift works over an already-hovered image, and releasing either key closes it', async t => {
  const { page, requests, errors, panel } = await openGallery(t);
  const image = page.locator('#comparison img');
  await image.hover();
  await page.keyboard.down('Control');
  await page.keyboard.down('Shift');
  await assertRecord(panel, comparisonId, 'detail.jpg');
  assert.equal(await panel.getByRole('button', { name: 'Keep open' }).count(), 1);
  assert.equal(await panel.getByRole('button', { name: 'Close', exact: true }).count(), 1);

  await page.locator('#comparison').evaluate(link => {
    link.dataset.fixtureVariant = '0';
    link.dispatchEvent(new Event('gallery-artworkchange', { bubbles: true }));
  });
  await assertRecord(panel, primaryId, 'main.jpg');
  await page.keyboard.up('Control');
  await panel.waitFor({ state: 'hidden' });

  await page.keyboard.down('Control');
  await assertRecord(panel, primaryId, 'main.jpg');
  assert.equal(requests.filter(path => path === cataloguePath).length, 1);
  await page.keyboard.up('Shift');
  await panel.waitFor({ state: 'hidden' });
  await page.keyboard.up('Control');
  await image.click();
  assert.equal(await page.evaluate(() => window.fixtureGalleryClicks), 1);
  assert.deepEqual(errors, []);
});

test('with Ctrl and Shift held, the preview follows the image and hides when the pointer leaves', async t => {
  const { page, errors, panel } = await openGallery(t);
  await page.locator('#open-viewer').hover();
  await page.keyboard.down('Control');
  await page.keyboard.down('Shift');
  await page.locator('#comparison img').hover();
  await assertRecord(panel, comparisonId, 'detail.jpg');

  await page.locator('#unlisted img').hover();
  await panel.waitFor({ state: 'visible' });
  await panel.locator('[data-inspector-identity]').getByText('unlisted.jpg', { exact: true }).waitFor({ state: 'visible' });
  await panel.locator('[data-inspector-status]').waitFor({ state: 'visible' });
  assert.match(await panel.locator('[data-inspector-status]').textContent(), /\b(no|not)\b.*(artwork|record|metadata|catalogue)/i);
  const record = panel.locator('[data-inspector-record]');
  await record.waitFor({ state: 'visible' });
  assert.deepEqual(await artworkFields(record), emptyArtworkFields);

  await page.locator('#open-viewer').hover();
  await panel.waitFor({ state: 'hidden' });
  await page.keyboard.up('Shift');
  await page.keyboard.up('Control');
  assert.deepEqual(errors, []);
});

test('technical groups can be expanded while Ctrl and Shift are held', async t => {
  const { page, errors, panel } = await openGallery(t);
  await page.locator('#comparison img').hover();
  await page.keyboard.down('Control');
  await page.keyboard.down('Shift');
  const record = await assertRecord(panel, comparisonId, 'detail.jpg');
  const card = await panel.boundingBox();
  await page.mouse.move(card.x + 12, card.y + 12, { steps: 8 });
  assert.equal(await panel.evaluate(element => element.matches(':hover')), true);

  for (const [label, content] of [
    ['Project links', ['Catalogue source', 'https://records.example.test/gallery']],
    ['Image Versions', ['preview', 'original', previewUrl, 'https://assets.example.test/source.tif']],
  ]) {
    const term = record.locator(':scope > dt').filter({ hasText: new RegExp(`^${label}$`) });
    const details = term.locator('xpath=following-sibling::dd[1]').locator('details').first();
    assert.equal(await details.getAttribute('open'), null);
    await details.locator('summary').click();
    assert.notEqual(await details.getAttribute('open'), null);
    const rendered = await details.evaluate(element => [element.innerText, ...[...element.querySelectorAll('a')]
      .map(link => link.href)].join('\n').toLowerCase());
    for (const value of content) assert.ok(rendered.includes(value.toLowerCase()), `${label} displays ${value}`);
    if (label === 'Project links') {
      const link = details.getByRole('link');
      assert.equal(await link.getAttribute('href'), content[1]);
      assert.equal(await link.getAttribute('target'), '_blank');
      assert.equal(await link.getAttribute('rel'), 'noopener noreferrer');
    }
    await details.locator('summary').click();
  }
  const technical = panel.locator('[data-inspector-technical]');
  assert.equal(await technical.getAttribute('open'), null);
  await technical.getByText('Catalogue provenance', { exact: true }).click();
  const bookkeeping = technical.locator('[data-inspector-bookkeeping]');
  const groups = await bookkeeping.locator(':scope > dt').allTextContents();
  assert.deepEqual(groups, ['Metadata sources', 'Proposed changes', 'Platform evidence']);
  await bookkeeping.getByText('Image Versions, Title', { exact: true }).click();
  assert.match(await bookkeeping.innerText(), /https:\/\/archive\.example\.test\/provenance/);
  await bookkeeping.locator('summary').filter({ hasText: /^Roles$/ }).click();
  assert.match(await bookkeeping.innerText(), /Meta Quest 3\s+work/i);
  await bookkeeping.getByText('1 field', { exact: true }).click();
  assert.match(await bookkeeping.innerText(), /Unconfirmed draft description/);
  assert.doesNotMatch(await panel.textContent(), /retired.note/i);

  await page.locator('#open-viewer').hover();
  await panel.waitFor({ state: 'hidden' });
  await page.keyboard.up('Shift');
  await page.keyboard.up('Control');
  assert.deepEqual(errors, []);
});

test('the same artwork UUID presents the same fields in two galleries', async t => {
  const records = [];
  for (const path of [galleryPath, collectionPath]) {
    const { page, panel, errors } = await openGallery(t, path);
    await page.locator('#comparison img').hover();
    await page.keyboard.down('Control');
    await page.keyboard.down('Shift');
    records.push(await artworkFields(await assertRecord(panel, comparisonId, 'detail.jpg')));
    await page.keyboard.up('Shift');
    await page.keyboard.up('Control');
    assert.deepEqual(errors, []);
  }
  assert.deepEqual(records[0], records[1]);
});

test('Ctrl+Shift+left click pins the hovered comparison and allows copying its wrapped URL', async t => {
  const { page, panel, errors } = await openGallery(t);
  const image = page.locator('#comparison img');
  await image.hover();
  await page.keyboard.down('Control');
  await page.keyboard.down('Shift');
  await assertRecord(panel, comparisonId, 'detail.jpg');
  const pin = panel.getByRole('button', { name: 'Keep open' });
  await image.click();
  assert.equal(await pin.getAttribute('aria-pressed'), 'true');
  assert.equal(await page.evaluate(() => window.fixtureGalleryClicks), 0);
  await page.keyboard.up('Shift');
  await page.keyboard.up('Control');
  await page.locator('#unlisted img').hover();
  await assertRecord(panel, comparisonId, 'detail.jpg');
  await panel.getByText('Preview, Original', { exact: true }).click();
  const url = panel.getByText(previewUrl, { exact: true });
  assert.equal(await panel.evaluate(element => getComputedStyle(element).userSelect), 'text');
  const selected = await url.evaluate(element => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    document.addEventListener('copy', event => {
      // Capture the real browser copy action without writing the user's system clipboard.
      const selectedText = getSelection().toString();
      event.clipboardData.setData('text/plain', selectedText);
      window.fixtureCopy = { trusted: event.isTrusted, text: event.clipboardData.getData('text/plain') };
      event.preventDefault();
    }, { once: true });
    return { text: selection.toString(), lines: range.getClientRects().length };
  });
  assert.equal(selected.text, previewUrl);
  assert.ok(selected.lines > 1, 'long URL wraps without adding characters to the selection');
  await page.keyboard.press('Control+c');
  await page.waitForFunction(() => window.fixtureCopy);
  assert.deepEqual(await page.evaluate(() => window.fixtureCopy), { trusted: true, text: previewUrl });
  await panel.getByRole('button', { name: 'Close', exact: true }).click();
  await panel.waitFor({ state: 'hidden' });
  assert.deepEqual(errors, []);
});

test('Ctrl+Shift hover inspects the current fullscreen image and release keeps the viewer open', async t => {
  const { page, errors, panel } = await openGallery(t);
  await page.locator('#open-viewer').click();
  await page.waitForFunction(() => document.fullscreenElement?.id === 'viewer-frame');
  await page.locator('#original').hover();
  await page.keyboard.down('Control');
  await page.keyboard.down('Shift');
  await assertRecord(panel, primaryId, 'main.jpg');
  await page.keyboard.up('Control');
  await panel.waitFor({ state: 'hidden' });
  await page.keyboard.up('Shift');
  assert.equal(await page.locator('#viewer').evaluate(viewer => viewer.open), true);
  assert.equal(await page.evaluate(() => document.fullscreenElement?.id), 'viewer-frame');
  await page.keyboard.down('Shift');
  await page.keyboard.down('Control');
  await assertRecord(panel, primaryId, 'main.jpg');
  await panel.getByRole('button', { name: 'Keep open' }).click();
  await page.keyboard.up('Control');
  await page.keyboard.up('Shift');
  await assertRecord(panel, primaryId, 'main.jpg');
  await panel.getByRole('button', { name: 'Close', exact: true }).click();
  await panel.waitFor({ state: 'hidden' });
  assert.equal(await page.locator('#viewer').evaluate(viewer => viewer.open), true);
  assert.equal(await page.evaluate(() => document.fullscreenElement?.id), 'viewer-frame');
  assert.deepEqual(errors, []);
});
