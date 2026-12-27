'use strict';

const { createHash } = require('node:crypto');
const { readFileSync, rmSync, writeFileSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { run } = require('node:test');

const standardAssets = [
  '/assets/site.css', '/assets/portfolio-metadata.js', '/galleries/gallery-data.js',
  '/galleries/gallery-viewer.js', '/galleries/gallery.css', '/galleries/gallery-captions.js',
  '/galleries/gallery-captions.css',
];
const scenarios = {
  'vertical-join-bottom-caption': ['stylised-artworks', standardAssets],
  'persistent-comparison-captions': ['hb-egypt', standardAssets],
  'ten-image-comparison': ['stylised-artworks', standardAssets],
  'branding-vertical-join': ['branding', [...standardAssets, '/galleries/branding/branding.css']],
  'studio-gallery-metadata': ['vegetation', standardAssets, 'studio'],
  'personal-gallery-metadata': ['vegetation', standardAssets, 'personal'],
  'gallery-classification-lists': ['vegetation', [...standardAssets, '/assets/portfolio-filters.js'], 'studio'],
  'full-resolution-avif': ['sniper-elite-4', ['/assets/gallery-resolution.js', '/galleries/gallery-data.js', '/galleries/gallery-viewer.js']],
  'resilient-renditions': ['sniper-elite-4', ['/assets/gallery-resolution.js', '/galleries/gallery-data.js', '/galleries/gallery-viewer.js']],
};
const origin = 'https://digitalshamans.co.uk';
const sha256 = content => createHash('sha256').update(content).digest('hex');

function readScenario(site, [gallery, expectedAssets, scope]) {
  const page = (scope === 'personal' ? '/artur' : '') + '/galleries/' + gallery + '/';
  const html = readFileSync(join(site, page, 'index.html'));
  const markup = html.toString('utf8');
  const branding = /<html\b[^>]*\bdata-gallery-local-images="true"/i.test(markup);
  if (branding !== (gallery === 'branding') || !/<template\s+id="gallery-caption-data"/.test(markup)) {
    throw new Error(`Unexpected renderer markup in ${page}`);
  }
  if (scope && !markup.includes('data-gallery-metadata-scope="' + scope + '"')) {
    throw new Error('The built gallery at ' + page + ' cannot select its portfolio metadata.');
  }
  const baseHref = markup.match(/<base\b[^>]*\bhref="([^"]+)"/i)?.[1];
  const baseUrl = new URL(baseHref?.replaceAll('&amp;', '&') ?? page, origin + page);
  if (baseUrl.origin !== origin) throw new Error('The gallery base URL must remain on the portfolio site.');
  const links = [...markup.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="([^"]+)"[^>]*>/gi)]
    .map(([, link]) => new URL(link.replaceAll('&amp;', '&'), baseUrl));
  const assets = Object.fromEntries(expectedAssets.map(path => {
    const matches = new Set(links.filter(url => url.origin === origin && url.pathname === path)
      .map(url => url.pathname + url.search));
    if (matches.size !== 1) throw new Error(`Expected one ${path} on ${page}`);
    return [path, { url: [...matches][0], sha256: sha256(readFileSync(join(site, path))) }];
  }));
  return { page, pageSha256: sha256(html), assets };
}

async function main() {
  if (process.argv.length !== 3) throw new Error('Provide the built portfolio directory.');
  const site = resolve(process.argv[2]);
  const certificate = join(site, 'gallery-renderer-checks.json');
  rmSync(certificate, { force: true });
  const checks = Object.fromEntries(Object.entries(scenarios).map(([name, scenario]) =>
    [name, readScenario(site, scenario)]));
  process.env.GALLERY_RENDERER_BUILT_SITE = site;
  const testNames = Object.keys(checks).map(name => `renderer release: ${name}`);
  const passed = new Set();
  let failed = false;
  const tests = run({
    files: [resolve(__dirname, '../tests/gallery-delivery.browser.test.cjs')],
    testNamePatterns: ['^renderer release:'],
  });
  for await (const event of tests) {
    if (event.type === 'test:pass') passed.add(event.data.name);
    if (event.type === 'test:fail') {
      failed = true;
      console.error(event.data.name, event.data.details.error);
    }
  }
  if (failed || testNames.some(name => !passed.has(name))) {
    throw new Error('The required gallery renderer browser checks did not pass.');
  }
  writeFileSync(certificate, JSON.stringify({ schemaVersion: 1, checks }) + '\n');
  console.log(`Verified ${Object.keys(checks).join(' and ')} on the built gallery renderer.`);
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
