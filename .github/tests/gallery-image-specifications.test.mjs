import assert from 'node:assert/strict';
import { test } from 'node:test';
import fixtures from './fixtures/gallery-image-specifications.cjs';
import { inspectImageBytes } from '../../assets/gallery-image-specifications.js';

test('JPEG, WebP and PNG specifications come from the encoded file and its ICC profile', async () => {
  for (const [file, width, height, format, ratio] of [
    ['original', 128, 72, 'JPEG', '16:9'],
    ['preview', 96, 64, 'WebP', '3:2'],
    ['pngProfile', 21, 15, 'PNG', '7:5'],
  ]) {
    const image = await inspectImageBytes(fixtures[file]);
    assert.deepEqual([image.width, image.height, image.format, image.aspectRatio], [width, height, format, ratio]);
    assert.equal(image.bitDepth, 8);
    assert.match(image.iccProfile, /sRGB/i);
    assert.equal(image.colorSpace, image.iccProfile);
  }
});

test('native 16-bit PNG and 10-bit AVIF report their stored precision', async () => {
  const png = await inspectImageBytes(fixtures.png16);
  assert.deepEqual([png.width, png.height, png.bitDepth, png.aspectRatio], [13, 7, 16, '13:7']);
  const avif = await inspectImageBytes(fixtures.avif10);
  assert.deepEqual([avif.width, avif.height, avif.bitDepth, avif.aspectRatio], [48, 30, 10, '8:5']);
  assert.equal(avif.format, 'AVIF');
  assert.match(avif.colorSpace, /BT\.2020.*PQ/);
});

test('files without an embedded profile report only their actual color declaration or format default', async () => {
  const jpeg = await inspectImageBytes(fixtures.unprofiledJpeg);
  assert.equal(jpeg.colorSpace, '');
  assert.equal(jpeg.iccProfile, undefined);
  for (const [file, width, height] of [['simpleWebp', 32, 19], ['losslessWebp', 31, 17]]) {
    const webp = await inspectImageBytes(fixtures[file]);
    assert.deepEqual([webp.width, webp.height, webp.bitDepth], [width, height, 8]);
    assert.equal(webp.colorSpace, 'sRGB (WebP default)');
    assert.equal(webp.iccProfile, undefined);
  }
});

test('unsupported and incomplete image headers fail without supplying invented values', async () => {
  await assert.rejects(inspectImageBytes(Buffer.from('not an image')));
  await assert.rejects(inspectImageBytes(fixtures.preview.subarray(0, 40)));
  await assert.rejects(inspectImageBytes(fixtures.original.subarray(0, 100)));
});
