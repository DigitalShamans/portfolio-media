'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { after, before, test } = require('node:test');
const { chromium } = require('playwright');

const root = resolve(__dirname, '../..');
const read = path => readFileSync(resolve(root, path), 'utf8');
const origin = 'https://portfolio.example.test';
const galleryPath = '/galleries/example/';
const inspectorPath = '/assets/gallery-metadata-inspector.js';
const stylesheetPath = '/assets/gallery-metadata-inspector.css';
const galleryStylesheet = '/galleries/gallery.css';
const cataloguePath = '/artworks.json';
const primaryId = '647b0b10-3f21-4973-93ca-91cb298b9fa5';
const comparisonId = 'baf32eab-f45f-4052-9192-511c31896099';
const catalogue = {
  schemaVersion: 1,
  artworks: {
    [primaryId]: { title: 'Primary artwork', description: '', themes: [], tags: ['Landscape'], width: 96 },
    [comparisonId]: {
      title: 'Comparison artwork',
      description: '<b>Read as text</b>',
      width: 96,
      height: 64,
      artStyle: 'Painterly',
      themes: ['Winter', 'Coastal settlement'],
      tags: ['Snow', 'Cabin'],
      contributors: [{ name: 'Mara Voss', role: 'Concept artist' }, { name: 'Quinn Shore' }],
      externalLinks: [{ label: 'Catalogue source', url: 'https://records.example.test/gallery' }],
      media: [{ role: 'original', url: 'https://assets.example.test/source.tif' }],
      fieldOrigins: { title: { source: 'record', reference: 'https://archive.example.test/provenance' } },
      proposals: { description: { source: 'visual', value: 'Unconfirmed draft description' } },
    },
  },
};

function renderBootstrap() {
  const [bootstrap] = read('_layouts/gallery.html').match(
    /<script type="module" id="gallery-metadata-inspector-bootstrap">[\s\S]*?<\/script>/,
  ) ?? [];
  assert.ok(bootstrap, 'the public gallery layout enables the inspector');
  return bootstrap
    .replace(/"{{\s*'([^']+)'\s*\|[^}]+}}"/g, (_, url) => JSON.stringify(url))
    .replace(/"{{\s*site\.data\.portfolio_metadata_versions\.artworks\s*}}"/g, '"fixture"')
    .replace('</script>', 'window.fixtureInspectorBootComplete = true;\n</script>');
}

function galleryPage() {
  return `<!doctype html>
<title>Inspector fixture</title>
<link rel="stylesheet" href="${galleryStylesheet}">
<style>.gallery { max-width: 18rem; }</style>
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
  const entries = [{ artworkIds: ${JSON.stringify([primaryId, comparisonId])} }, {}];
  const items = [comparison, unlisted].map((link, index) => ({
    link,
    element: link.parentElement,
    image: link.querySelector('img'),
    filenames: index === 0 ? ['main.jpg', 'detail.jpg'] : ['unlisted.jpg'],
    artworkIds: entries[index].artworkIds,
    get visibleVariant() { return Number(link.dataset.fixtureVariant ?? 0); },
  }));
  window.GalleryViewer = { ready: Promise.resolve({ entries, items }) };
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

async function openGallery(t) {
  const page = await browser.newPage();
  t.after(() => page.close());
  page.setDefaultTimeout(5000);
  const requests = [];
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route(`${origin}/**`, async route => {
    const { pathname } = new URL(route.request().url());
    requests.push(pathname);
    if (pathname === galleryPath) return route.fulfill({ contentType: 'text/html', body: galleryPage() });
    if (pathname === inspectorPath) return route.fulfill({ contentType: 'text/javascript', body: read(pathname.slice(1)) });
    if (pathname === stylesheetPath || pathname === galleryStylesheet) {
      return route.fulfill({ contentType: 'text/css', body: read(pathname.slice(1)) });
    }
    if (pathname === cataloguePath) return route.fulfill({ json: catalogue });
    if (pathname.endsWith('.svg')) return route.fulfill({ contentType: 'image/svg+xml', body:
      '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="64"><path fill="navy" d="M0 0h96v64H0z"/></svg>',
    });
    return route.fulfill({ status: 404 });
  });
  await page.goto(`${origin}${galleryPath}`);
  await page.waitForFunction(() => window.fixtureInspectorBootComplete);
  return { page, requests, errors, panel: page.locator('aside.gallery-metadata-inspector') };
}

async function assertRecord(panel, id, filename) {
  const expected = catalogue.artworks[id];
  await panel.waitFor({ state: 'visible' });
  const record = panel.locator('[data-inspector-record]');
  const title = record.locator('[data-inspector-title]');
  await record.getByText(expected.title, { exact: true }).waitFor({ state: 'visible' });
  assert.equal(await title.textContent(), expected.title);
  const identity = panel.locator('[data-inspector-identity]');
  assert.deepEqual(await identity.locator('dd').allTextContents(), [filename, id]);

  const description = record.locator('[data-inspector-description]');
  if (expected.description) {
    assert.ok(await description.isVisible());
    assert.equal(await description.textContent(), expected.description);
    assert.equal(await description.locator('b').count(), 0, 'metadata is displayed as text');
  } else {
    assert.equal(await description.isVisible(), false, 'a missing description takes up no space');
  }

  const fields = record.locator('[data-inspector-fields]');
  const labels = await fields.locator('dt').allTextContents();
  const values = await fields.locator('dd').allTextContents();
  const metadata = Object.fromEntries(labels.map((label, index) => [label, values[index]]));
  if (id === comparisonId) {
    assert.deepEqual(labels, ['Dimensions', 'Style', 'Themes', 'Tags', 'Contributors']);
    assert.match(metadata.Dimensions, /^96\s*×\s*64(?:\s*px)?$/);
    assert.equal(metadata.Style, 'Painterly');
    assert.equal(metadata.Themes, 'Winter, Coastal settlement');
    assert.equal(metadata.Tags, 'Snow, Cabin');
    assert.match(metadata.Contributors, /Mara Voss.+Concept artist.+Quinn Shore/s);
  } else {
    assert.deepEqual(metadata, { Width: '96 px', Tags: 'Landscape' }, 'only available fields are shown');
  }

  assert.equal(await panel.locator('pre').count(), 0, 'there is no raw JSON view');
  assert.doesNotMatch(await panel.innerText(), /fieldOrigins|proposals|https:\/\/|Unconfirmed draft description/);
}

test('ordinary gallery hover leaves metadata hidden and normal clicks retain their action', async t => {
  const { page, requests, errors, panel } = await openGallery(t);
  await page.locator('#comparison img').hover();
  assert.equal(await panel.isVisible(), false);
  assert.ok(!requests.some(path => [inspectorPath, stylesheetPath, cataloguePath].includes(path)),
    'ordinary hover leaves the inspector module, stylesheet and catalogue unloaded');
  await page.locator('#comparison img').click();
  await page.locator('#comparison img').click({ modifiers: ['Shift'] });
  assert.equal(await page.evaluate(() => window.fixtureGalleryClicks), 2);
  await panel.waitFor({ state: 'hidden' });
  assert.deepEqual(errors, []);
});

test('pressing Shift over an already-hovered comparison shows its metadata until release', async t => {
  const { page, requests, errors, panel } = await openGallery(t);
  const image = page.locator('#comparison img');
  await image.hover();
  await page.keyboard.down('Shift');
  await assertRecord(panel, comparisonId, 'detail.jpg');
  assert.equal(await panel.locator('button').count(), 0);
  assert.equal(await panel.evaluate(element => getComputedStyle(element).pointerEvents), 'none');

  await page.locator('#comparison').evaluate(link => {
    link.dataset.fixtureVariant = '0';
    link.dispatchEvent(new Event('gallery-artworkchange', { bubbles: true }));
  });
  await assertRecord(panel, primaryId, 'main.jpg');
  await page.keyboard.up('Shift');
  await panel.waitFor({ state: 'hidden' });

  await page.keyboard.down('Shift');
  await assertRecord(panel, primaryId, 'main.jpg');
  assert.equal(requests.filter(path => path === cataloguePath).length, 1);
  await page.keyboard.up('Shift');
  await panel.waitFor({ state: 'hidden' });
  await image.click();
  assert.equal(await page.evaluate(() => window.fixtureGalleryClicks), 1);
  assert.deepEqual(errors, []);
});

test('with Shift held, the preview follows the image and hides when the pointer leaves', async t => {
  const { page, errors, panel } = await openGallery(t);
  await page.locator('#open-viewer').hover();
  await page.keyboard.down('Shift');
  await page.locator('#comparison img').hover();
  await assertRecord(panel, comparisonId, 'detail.jpg');

  await page.locator('#unlisted img').hover();
  await panel.waitFor({ state: 'visible' });
  await panel.locator('[data-inspector-identity]').getByText('unlisted.jpg', { exact: true }).waitFor({ state: 'visible' });
  await panel.locator('[data-inspector-status]').waitFor({ state: 'visible' });
  assert.match(await panel.locator('[data-inspector-status]').textContent(), /\b(no|not)\b.*(artwork|record|metadata|catalogue)/i);
  assert.equal(await panel.locator('[data-inspector-record]').isVisible(), false);

  await page.locator('#open-viewer').hover();
  await panel.waitFor({ state: 'hidden' });
  await page.keyboard.up('Shift');
  assert.deepEqual(errors, []);
});

test('Shift hover inspects the current fullscreen image and release keeps the viewer open', async t => {
  const { page, errors, panel } = await openGallery(t);
  await page.locator('#open-viewer').click();
  await page.waitForFunction(() => document.fullscreenElement?.id === 'viewer-frame');
  await page.locator('#original').hover();
  await page.keyboard.down('Shift');
  await assertRecord(panel, primaryId, 'main.jpg');
  await page.keyboard.up('Shift');
  await panel.waitFor({ state: 'hidden' });
  assert.equal(await page.locator('#viewer').evaluate(viewer => viewer.open), true);
  assert.equal(await page.evaluate(() => document.fullscreenElement?.id), 'viewer-frame');
  assert.deepEqual(errors, []);
});
