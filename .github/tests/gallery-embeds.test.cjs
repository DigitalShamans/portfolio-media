'use strict';

const assert = require('node:assert/strict');
const { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { resolve, sep } = require('node:path');
const { runInNewContext } = require('node:vm');
const test = require('node:test');
const root = resolve(__dirname, '../..');
const data = readFileSync(resolve(root, 'galleries/gallery-data.js'), 'utf8');
const source = readFileSync(resolve(root, 'galleries/gallery-embeds.js'), 'utf8');
const { GalleryData, GalleryEmbeds } = runInNewContext(data + '\n' + source + '\n({ GalleryData, GalleryEmbeds })');
const model = { type: 'sketchfab', id: '5db8dc613bc2456da7a0a84d908396b0', title: 'Cessna 340', after: 'first.jpg' };
const parse = embeds => GalleryEmbeds.parse(JSON.stringify(embeds));
const anchoredId = '11000000-0000-4000-8000-000000000001';
const otherId = '22000000-0000-4000-8000-000000000002';
const fallbackId = '33000000-0000-4000-8000-000000000003';

function element(tagName) {
  const listeners = {};
  return {
    tagName, children: [], attributes: {}, parent: null,
    append(...children) {
      for (const child of children) {
        child.parent = this;
        this.children.push(child);
      }
    },
    before(child) {
      child.parent = this.parent;
      this.parent.children.splice(this.parent.children.indexOf(this), 0, child);
    },
    after(child) {
      child.parent = this.parent;
      this.parent.children.splice(this.parent.children.indexOf(this) + 1, 0, child);
    },
    setAttribute(name, value) { this.attributes[name] = value; },
    addEventListener(name, callback) { (listeners[name] ??= []).push(callback); },
    emit(name, event) { for (const listener of listeners[name] ?? []) listener(event); },
  };
}

async function mount(entries, embeds, { ok = true, body = JSON.stringify(embeds), assetUrl } = {}) {
  const gallery = element('section');
  const images = entries.map(entry => Object.assign(element('a'), { image: entry.image }));
  gallery.append(...images);
  const errors = [];
  const api = runInNewContext(data + '\n' + source + '\nGalleryEmbeds', {
    document: { createElement: element },
    AbortSignal,
    fetch: async () => ({ ok, text: async () => body }),
    console: { error: (...args) => errors.push(args) },
  });
  await api.mount(gallery, entries, images, 'gallery-embeds.json', assetUrl);
  const sequence = gallery.children.map(child => {
    const media = child.children[1];
    return child.image ?? media?.src ?? media?.children[0]?.src ?? child.className;
  });
  return { gallery, images, errors, sequence };
}

test('viewer anchors follow reordered images and images merged as comparisons', () => {
  const reordered = [{ image: 'second.jpg' }, { image: 'first.jpg' }];
  assert.equal(GalleryEmbeds.anchorIndex(reordered, parse([model])[0].after), 1);
  const merged = [{ image: 'second.jpg', compare: 'first.jpg', additionalImages: ['third.jpg'] }];
  assert.equal(GalleryEmbeds.anchorIndex(merged, parse([model])[0].after), 0);
  assert.equal(GalleryEmbeds.source(model), 'https://sketchfab.com/models/' + model.id + '/embed');
});

test('keeps the placement metadata when an editor excludes its anchor', () => {
  const entries = [{ image: 'second.jpg' }];
  const [embed] = parse([{ ...model, before: 'second.jpg' }]);
  assert.equal(GalleryEmbeds.anchorIndex(entries, embed.after), -1);
  assert.equal(GalleryEmbeds.anchorIndex(entries, embed.before), 0);
});

test('keeps all ten comparison images in order and rejects an eleventh', () => {
  const names = Array.from({ length: 10 }, (_, index) => 'compare-' + index + '.jpg');
  const group = { image: names[0], compare: names[1], additionalImages: names.slice(2) };
  const [entry] = GalleryData.parse(JSON.stringify([group]), new Set(names));
  assert.deepEqual(Array.from(GalleryData.images(entry)), names);
  group.additionalImages.push('extra.jpg');
  assert.throws(() => GalleryData.parse(JSON.stringify([group])), /up to 10 images/);
});

test('validates optional artwork IDs in primary, comparison and additional image order', () => {
  const parseGallery = entries => GalleryData.parse(JSON.stringify(entries));
  assert.doesNotThrow(() => parseGallery([
    { image: 'legacy.jpg' },
    { image: 'first.jpg', compare: 'second.jpg', additionalImages: ['third.jpg'], artworkIds: [null, anchoredId, otherId] },
    { image: 'fourth.jpg', compare: null, artworkIds: [fallbackId] },
  ]));
  assert.throws(() => parseGallery([{ image: 'first.jpg', compare: 'second.jpg', artworkIds: [anchoredId] }]), /each gallery image/);
  assert.throws(() => parseGallery([{ image: 'first.jpg', artworkIds: null }]), /each gallery image/);
  assert.throws(() => parseGallery([{ image: 'first.jpg', compare: null, additionalImages: ['second.jpg'] }]), /after the primary and comparison/);
  for (const bad of ['00000000-0000-0000-0000-000000000000', 'bad', anchoredId + '\n', 'aA000000-0000-4000-8000-000000000001']) {
    assert.throws(() => parseGallery([{ image: 'first.jpg', artworkIds: [bad] }]), /lowercase UUIDs/);
  }
  assert.throws(() => parseGallery([
    { image: 'first.jpg', artworkIds: [anchoredId] }, { image: 'second.jpg', artworkIds: [anchoredId] },
  ]), /appears more than once/);
});

test('anchors to a renamed comparison artwork ID instead of a reused legacy filename', async () => {
  const entries = [
    { image: 'first.jpg', artworkIds: [otherId] },
    { image: 'group.jpg', compare: 'renamed.jpg', artworkIds: [null, anchoredId] },
    { image: 'last.jpg' },
  ];
  const result = await mount(entries, [{ ...model, afterArtworkId: anchoredId }]);
  assert.deepEqual(result.sequence, ['first.jpg', 'group.jpg', GalleryEmbeds.source(model), 'last.jpg']);
  assert.deepEqual(result.errors, []);
});

test('keeps existing leading, other-side and append behavior for unavailable artwork IDs', async () => {
  const entries = [
    { image: 'first.jpg', artworkIds: [otherId] },
    { image: 'middle.jpg' },
    { image: 'last.jpg', artworkIds: [fallbackId] },
  ];
  const url = GalleryEmbeds.source(model);
  const fallback = await mount(entries, [{ ...model, afterArtworkId: anchoredId, beforeArtworkId: fallbackId }]);
  assert.deepEqual(fallback.sequence, ['first.jpg', 'middle.jpg', url, 'last.jpg']);
  const appended = await mount(entries, [{ ...model, after: undefined, afterArtworkId: anchoredId }]);
  assert.deepEqual(appended.sequence, ['first.jpg', 'middle.jpg', 'last.jpg', url]);
  const leading = await mount(entries, [{ ...model, after: undefined, beforeArtworkId: anchoredId }]);
  assert.deepEqual(leading.sequence, [url, 'first.jpg', 'middle.jpg', 'last.jpg']);
});

const trailer = {
  type: 'youtube', id: 'eWHDcWZnTMY',
  title: 'Phantom: Covert Ops | Oculus Rift Gameplay Trailer', before: 'first.jpg',
};
const trailerUrl = 'https://www.youtube-nocookie.com/embed/eWHDcWZnTMY?rel=0';
const video = {
  type: 'video', file: 'phantom-covert-ops-shooting-challenge-gif-gfycat.mp4',
  title: 'Shooting challenge', after: 'first.jpg', before: 'second.jpg',
};

test('accepts only local ASCII MP4 basenames and rejects duplicate videos', () => {
  for (const file of ['clip.mp4', 'Shooting_Challenge-01.mp4', video.file]) {
    assert.equal(parse([{ ...video, file }])[0].file, file);
    assert.equal(GalleryEmbeds.source({ ...video, file }), file);
  }
  for (const file of [undefined, null, 1, '', '.mp4', '.clip.mp4', '../clip.mp4',
    '..\\clip.mp4', '/clip.mp4', 'folder/clip.mp4', 'folder\\clip.mp4',
    'https://example.test/clip.mp4', '//example.test/clip.mp4', 'data:video/mp4;base64,abc',
    'blob:clip.mp4', 'clip.mp4?v=1', 'clip.mp4#t=1', '%2e%2e%2fclip.mp4',
    'clip%2emp4', 'clip.webm', 'clip.jpg', 'clip.MP4', 'two words.mp4', 'vídeo.mp4',
    'clip.mp4\n', 'clip.mp4\r\n']) {
    assert.throws(() => parse([{ ...video, file }]), String(file));
  }
  assert.throws(() => parse([video, video]), /more than once/);
});

test('mounts a native video with metadata preload and a versioned local source', async () => {
  const url = 'https://portfolio.test/galleries/firearms/' + video.file + '?v=mp4-blob';
  const resolved = [];
  const result = await mount([{ image: 'first.jpg' }, { image: 'second.jpg' }], [video], {
    assetUrl: file => { resolved.push(file); return url; },
  });
  assert.deepEqual(result.sequence, ['first.jpg', url, 'second.jpg']);
  assert.deepEqual(resolved, [video.file]);
  const media = result.gallery.children[1].children[1];
  assert.equal(media.tagName, 'video');
  assert.equal(media.title, video.title);
  assert.equal(media.controls, true);
  assert.equal(media.playsInline, true);
  assert.equal(media.preload, 'metadata');
  assert.equal(media.width, 1280);
  assert.equal(media.height, 720);
  assert.equal(media.autoplay, undefined);
  assert.equal(media.controlsList, undefined);
  assert.equal(media.disablePictureInPicture, undefined);
  assert.equal(result.gallery.children[1].children.length, 3);
  assert.equal(result.gallery.children[1].children[2].href, url);
  assert.deepEqual(result.errors, []);
});

const pair = { ...video, hdrFile: 'clip-HDR.mp4', afterArtworkId: anchoredId, caption: 'One clip' };
const triple = { ...pair, fallbackFile: 'clip-03.mp4' };
const track = {
  codec: 'hvc1.2.4.L153.B0', width: 3840, height: 2160, framerate: 60, bitrate: 20123456,
  bitDepth: 10, chroma: '4:2:0', colorGamut: 'rec2020', transferFunction: 'pq',
};
const preferenceKey = 'ds-portfolio-video-dynamic-range';
const settle = () => new Promise(resolve => setImmediate(resolve));

test('one distinct HDR basename per native video, with unchanged caption and artwork placement', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(parse([pair]))), [pair]);
  for (const hdrFile of [null, '', [], '../clip.mp4', 'https://other.test/clip.mp4', 'clip.MP4',
    'clip.mp4#t=1', 'clip.mp4\n', 'clip%2Emp4', pair.file, pair.file.replace('phantom', 'Phantom')]) {
    assert.throws(() => parse([{ ...pair, hdrFile }]));
  }
  assert.throws(() => parse([pair, { ...video, file: pair.hdrFile }]), /more than once/);
  assert.throws(() => parse([pair, { ...pair, file: 'second.mp4' }]), /more than once/);
  assert.throws(() => parse([{ ...trailer, hdrFile: pair.hdrFile }]));
  assert.throws(() => parse([{ ...model, hdrFile: pair.hdrFile }]));
  assert.deepEqual(JSON.parse(JSON.stringify(parse([triple]))), [triple]);
  for (const fallbackFile of [null, '', '../x.mp4', 'https://other.test/x.mp4', pair.file, pair.hdrFile.toLowerCase()]) {
    assert.throws(() => parse([{ ...pair, fallbackFile }]));
  }
  assert.throws(() => parse([triple, { ...video, file: triple.fallbackFile }]), /more than once/);
  assert.throws(() => parse([{ ...trailer, fallbackFile: triple.fallbackFile }]));
});

async function pairedGallery({
  saved, storage = new Map(saved ? [[preferenceKey, saved]] : []), blocked = false,
  display = true, videoHDR = true, wide = true, videoWide = null, decoder = true, profile = track, embeds = [pair],
  decode = () => ({ supported: true, smooth: true }), understandsHDR = true,
} = {}) {
  const calls = [], writes = [], loads = [], timers = new Map();
  const gallery = element('section'), anchor = element('a'), win = element('window');
  gallery.append(anchor);
  const queries = new Map([
    ['(dynamic-range: high)', display], ['(video-dynamic-range: high)', videoHDR === true],
    ['(video-dynamic-range: standard)', videoHDR !== null],
    ['(color-gamut: srgb)', wide !== null], ['(color-gamut: p3)', wide === true],
    ['(video-color-gamut: srgb)', videoWide !== null], ['(video-color-gamut: p3)', videoWide === true],
  ].map(([key, matches]) => [key, Object.assign(element('query'), { matches })]));
  win.matchMedia = query => queries.get(query);
  function createElement(tag) {
    const node = element(tag);
    if (tag !== 'video') return node;
    return Object.assign(node, {
      paused: true, currentTime: 0, duration: 90, volume: 1, muted: false, playbackRate: 1,
      canPlayType: () => decoder ? 'probably' : '',
      load() {
        loads.push(this.src);
        Object.assign(this, { paused: true, readyState: 0, currentTime: 0, playbackRate: 1, error: null });
      },
      ready() { this.readyState = 1; this.emit('loadedmetadata'); },
      async play() { this.paused = false; this.emit('play'); },
      pause() { this.paused = true; this.emit('pause'); },
      fail() { this.error = { code: 3 }; this.paused = true; this.emit('error'); },
    });
  }
  const context = {
    document: { createElement }, window: win, AbortSignal,
    fetch: async () => ({ ok: true, text: async () => JSON.stringify(embeds) }),
    console: { error(...args) { assert.fail(String(args[1])); } },
    localStorage: {
      getItem(key) { if (blocked) throw Error(); return storage.get(key); },
      setItem(key, value) { if (blocked) throw Error(); writes.push([key, value]); storage.set(key, value); },
    },
    navigator: { mediaCapabilities: decode && {
      async decodingInfo(config) {
        const request = understandsHDR ? JSON.parse(JSON.stringify(config)) : { type: config.type };
        calls.push(request);
        return decode(request);
      },
    } },
    setTimeout(fn, delay) { timers.set(fn, delay); return fn; },
    clearTimeout(id) { timers.delete(id); },
  };
  const api = runInNewContext(data + '\n' + source + '\nGalleryEmbeds', context);
  const versions = {};
  for (const embed of embeds) {
    if (embed.hdrFile) versions[embed.hdrFile] = profile;
    if (embed.fallbackFile) versions[embed.file] = {
      ...track, codec: 'hvc1.2.4.L150.B0', transferFunction: undefined, colorGamut: undefined,
    };
  }
  await api.mount(gallery, [{ image: 'renamed.jpg', artworkIds: [anchoredId] }], [anchor],
    'gallery-embeds.json', file => '/gallery/' + file + '?v=blob', versions);
  await settle();
  function player(index) {
    const section = gallery.children[index + 1];
    const [, media, bar] = section.children;
    if (!embeds[index].hdrFile) return { section, media };
    const [, group, status] = bar.children;
    const radios = group.children.map(option => option.children[0]);
    return {
      section, media, group, status, radios,
      selected: () => radios.find(radio => radio.checked).value,
      async choose(mode) {
        const input = radios.find(radio => radio.value === mode);
        input.checked = true;
        input.emit('change');
        await settle();
      },
    };
  }
  return { ...player(0), player, gallery, loads, calls, storage, writes, queries, win, timers };
}

const sdrURL = '/gallery/' + pair.file + '?v=blob';
const hdrURL = '/gallery/' + pair.hdrFile + '?v=blob';
const fallbackURL = '/gallery/' + triple.fallbackFile + '?v=blob';

test('04-SDR stays the default and only an unsupported HEVC track needs 03', async () => {
  for (const [options, expected] of [
    [{ display: false }, sdrURL],
    [{ saved: 'sdr' }, sdrURL],
    [{ decode: null }, sdrURL],
    [{}, hdrURL],
    [{ decode: ({ video }) => ({ supported: video.contentType.includes('L150'), smooth: true }) }, sdrURL],
    [{ decode: () => ({ supported: false }) }, fallbackURL],
    ...['auto', 'sdr', 'hdr'].map(saved => [{ decoder: false, saved }, fallbackURL]),
  ]) {
    const result = await pairedGallery({ ...options, embeds: [triple] });
    assert.deepEqual(result.loads, [expected]);
    assert.equal(result.selected(), options.saved || 'auto');
    assert.deepEqual(result.writes, []);
    if (expected === fallbackURL) assert.match(result.status.textContent, /SDR \(H\.264\)/);
  }
});

test('SDR-only artwork uses the H.264 fallback without showing a range selector', async () => {
  for (const decoder of [true, false]) {
    const result = await pairedGallery({ decoder, embeds: [{ ...triple, hdrFile: undefined }], saved: 'hdr' });
    assert.deepEqual(result.loads, [decoder ? sdrURL : fallbackURL]);
    assert.deepEqual(result.section.children.map(node => node.tagName), ['h2', 'video', 'a', 'p']);
    assert.equal(result.storage.get(preferenceKey), 'hdr');
    if (decoder) {
      result.media.fail();
      await settle();
      assert.deepEqual(result.loads, [sdrURL, fallbackURL]);
    }
  }
});

test('04-HDR to 04-SDR to 03 retains playback through two errors and stops on a third', async () => {
  const { media, loads, selected, status, writes } = await pairedGallery({ embeds: [triple], saved: 'hdr' });
  media.ready();
  await media.play();
  media.emit('playing');
  Object.assign(media, { currentTime: 32, volume: 0.3, playbackRate: 1.5, muted: true });
  media.fail();
  await settle();
  media.fail();
  await settle();
  media.ready();
  media.emit('playing');
  assert.deepEqual([media.paused, media.currentTime, media.volume, media.muted, media.playbackRate],
    [false, 32, 0.3, true, 1.5]);
  assert.equal(status.textContent, 'Playing SDR (H.264) · HDR unavailable');
  media.fail();
  await settle();
  assert.deepEqual(loads, [hdrURL, sdrURL, fallbackURL]);
  assert.equal(selected(), 'hdr');
  assert.deepEqual(writes, []);
});

test('Auto resolves exactly one version against the actual track and both display signals', async t => {
  for (const [label, opts, expected] of [
    ['SDR display', { display: false, videoHDR: false }, sdrURL],
    ['HDR enabled', {}, hdrURL],
    ['display reports SDR with HDR video hardware', { display: false }, sdrURL],
    ['video plane reports SDR', { videoHDR: false }, sdrURL],
    ['HDR hardware reported while OS output is sRGB only', { wide: false }, sdrURL],
    ['sRGB-only video output despite wide-gamut desktop', { videoWide: false }, sdrURL],
    ['wide gamut alone is insufficient', { display: false, wide: true }, sdrURL],
    ['no gamut query but explicit HDR display and PQ/Rec. 2020 decode', { wide: null }, hdrURL],
    ['video query unavailable, general HDR supported', { videoHDR: null }, hdrURL],
    ['no native HEVC', { decoder: false }, sdrURL],
    ['no Media Capabilities', { decode: null }, sdrURL],
    ['HEVC only, unknown HDR fields ignored', { understandsHDR: false }, sdrURL],
    ['untagged file', { profile: { ...track, transferFunction: undefined } }, sdrURL],
    ['missing build data', { profile: null }, sdrURL],
    ['cannot decode this profile', { decode: () => ({ supported: false, smooth: true }) }, sdrURL],
    ['unsmooth', { decode: () => ({ supported: true, smooth: false }) }, sdrURL],
    ['unknown smoothness', { decode: () => ({ supported: true }) }, sdrURL],
    ['probe rejected', { decode: () => { throw Error(); } }, sdrURL],
    ['invalid preference', { saved: 'on' }, hdrURL],
  ]) {
    await t.test(label, async () => {
      const { loads, selected, writes, section } = await pairedGallery(opts);
      assert.deepEqual(loads, [expected]);
      assert.equal(selected(), 'auto');
      assert.deepEqual(writes, []);
      assert.deepEqual(section.children.map(node => node.tagName), ['h2', 'video', 'div', 'a', 'p']);
      assert.equal(section.children[4].textContent, pair.caption);
    });
  }
  const profile = { ...track, codec: 'hev1.4.10.L156.9E.08', chroma: '4:4:4', framerate: 59.94 };
  const { calls } = await pairedGallery({ profile });
  assert.deepEqual(calls, [{ type: 'file', video: {
    contentType: 'video/mp4; codecs="hev1.4.10.L156.9E.08"', width: 3840, height: 2160,
    framerate: 59.94, bitrate: 20123456, transferFunction: 'pq', colorGamut: 'rec2020',
  } }]);
});

test('manual HDR bypasses only automatic suitability, SDR bypasses all probes', async () => {
  const result = await pairedGallery({ saved: 'sdr', display: false, decode: () => ({ supported: true, smooth: false }) });
  assert.equal(result.calls.length, 0);
  await result.choose('hdr');
  assert.equal(result.calls[0].video.transferFunction, undefined);
  assert.deepEqual(result.loads, [sdrURL, hdrURL]);
  result.media.ready();
  await result.media.play();
  result.media.emit('playing');
  assert.equal(result.status.textContent, 'Playing HDR');
  for (const opts of [{ decoder: false }, { decode: () => ({ supported: false }) }]) {
    const blocked = await pairedGallery({ ...opts, saved: 'hdr' });
    assert.equal(blocked.selected(), 'hdr');
    assert.deepEqual(blocked.loads, [sdrURL]);
    assert.match(blocked.status.textContent, /SDR.*HDR unavailable/);
    assert.deepEqual(blocked.writes, []);
  }
});

test('manual switching keeps the same player, time, speed, audio and play intent through early and late failure', async () => {
  const { section, media, loads, choose, selected, status, writes } = await pairedGallery({ saved: 'sdr' });
  media.ready();
  await media.play();
  media.emit('playing');
  Object.assign(media, { currentTime: 37.5, volume: 0.4, playbackRate: 1.5, muted: true });
  await choose('hdr');
  media.currentTime = 0; // 404 before metadata
  media.fail();
  media.ready();
  media.emit('playing');
  assert.equal(section.children[1], media);
  assert.deepEqual([media.paused, media.currentTime, media.volume, media.muted, media.playbackRate],
    [false, 37.5, 0.4, true, 1.5]);
  assert.equal(selected(), 'hdr');
  assert.match(status.textContent, /Playing SDR.*HDR unavailable/);
  assert.deepEqual(writes, [[preferenceKey, 'hdr']]);
  assert.deepEqual(loads, [sdrURL, hdrURL, sdrURL]);
  await choose('sdr');
  media.pause();
  await choose('hdr');
  media.ready();
  assert.equal(media.paused, true);
  assert.equal(media.currentTime, 37.5);
  await media.play();
  media.emit('playing');
  media.currentTime = 51;
  media.fail();
  media.ready();
  assert.equal(media.currentTime, 51);
  assert.equal(media.paused, false);
  media.fail();
  assert.deepEqual(loads, [sdrURL, hdrURL, sdrURL, hdrURL, sdrURL]);
});

test('a replacement that seeks back to the start gets one retry, never overriding later user seeks', async () => {
  const { media, choose } = await pairedGallery();
  media.ready();
  media.currentTime = 25;
  await choose('sdr');
  media.seeking = true;
  media.ready();
  media.seeking = false;
  media.currentTime = 0.01;
  media.emit('seeked');
  assert.equal(media.currentTime, 25);
  media.currentTime = 0;
  media.emit('seeked');
  assert.equal(media.currentTime, 0);
});

test('shared preference persists across galleries and reloads, stays in memory if storage is denied', async () => {
  for (const blocked of [false, true]) {
    const embeds = [pair, { ...pair, file: 'second.mp4', hdrFile: 'second-HDR.mp4' }];
    const result = await pairedGallery({ blocked, embeds });
    const other = result.player(1);
    assert.notEqual(result.radios[0].name, other.radios[0].name);
    await result.choose('sdr');
    assert.equal(other.selected(), 'sdr');
    assert.equal(other.media.src, '/gallery/second.mp4?v=blob');
    const next = await pairedGallery({ storage: result.storage, blocked });
    assert.equal(next.selected(), blocked ? 'auto' : 'sdr');
    if (!blocked) {
      await result.choose('auto');
      next.win.emit('storage', { key: preferenceKey });
      await settle();
      assert.equal(next.media.src, hdrURL);
      assert.equal(next.selected(), 'auto');
      assert.deepEqual(next.writes, []);
    }
  }
});

test('late answers cannot undo a choice and Auto rechecks display changes without retrying a broken file', async () => {
  const delayed = Promise.withResolvers();
  const result = await pairedGallery({ decode: () => delayed.promise });
  assert.deepEqual(result.loads, []);
  await result.choose('sdr');
  delayed.resolve({ supported: true, smooth: true });
  await settle();
  assert.deepEqual(result.loads, [sdrURL]);
  await result.choose('auto');
  assert.equal(result.calls.length, 2);
  const display = result.queries.get('(dynamic-range: high)');
  display.matches = false;
  display.emit('change');
  display.matches = true;
  display.emit('change');
  await settle();
  result.media.fail();
  result.media.ready();
  await result.media.play();
  await settle();
  assert.deepEqual(result.loads, [sdrURL, hdrURL, sdrURL, hdrURL, sdrURL]);
  assert.equal(result.storage.get(preferenceKey), 'auto');
});

test('a hung decoder query or stalled HDR playback recovers without changing preference', async () => {
  const hung = await pairedGallery({ decode: () => new Promise(() => {}) });
  const [expire] = hung.timers.keys();
  expire();
  await settle();
  assert.equal(hung.media.src, sdrURL);
  const stalled = await pairedGallery({ saved: 'hdr' });
  await stalled.media.play();
  stalled.media.emit('waiting');
  const [timeout] = stalled.timers.keys();
  timeout();
  assert.equal(stalled.media.src, sdrURL);
  assert.deepEqual(stalled.writes, []);
});

test('local video anchors preserve reorder, comparison and exclusion behavior', async t => {
  for (const [name, entries, expected] of [
    ['reorder', [{ image: 'second.jpg' }, { image: 'first.jpg' }], ['second.jpg', 'first.jpg', video.file]],
    ['comparison', [{ image: 'third.jpg', compare: 'first.jpg' }, { image: 'second.jpg' }], ['third.jpg', video.file, 'second.jpg']],
    ['excluded after', [{ image: 'second.jpg' }], [video.file, 'second.jpg']],
    ['both excluded', [{ image: 'third.jpg' }], ['third.jpg', video.file]],
  ]) {
    await t.test(name, async () => {
      const result = await mount(entries, [video]);
      assert.deepEqual(result.sequence, expected);
      assert.deepEqual(result.gallery.children.filter(child => child.image), result.images);
      assert.deepEqual(result.errors, []);
    });
  }
});

test('mounts a before-only YouTube trailer at its exact image anchor', async () => {
  const entries = [{ image: 'first.jpg' }, { image: 'second.jpg' }];
  const result = await mount(entries, [trailer]);
  assert.deepEqual(result.sequence, [trailerUrl, 'first.jpg', 'second.jpg']);
  const [iframe, button] = result.gallery.children[0].children[1].children;
  assert.equal(iframe.title, trailer.title);
  assert.equal(iframe.inert, true);
  assert.equal(button.attributes['aria-label'], 'Play ' + trailer.title);
  assert.equal(iframe.allowFullscreen, true);
  assert.equal(iframe.referrerPolicy, 'strict-origin-when-cross-origin');
  assert.deepEqual(result.errors, []);

  const reordered = await mount([...entries].reverse(), [trailer]);
  assert.deepEqual(reordered.sequence, ['second.jpg', trailerUrl, 'first.jpg']);
});

test('keeps a leading YouTube trailer first when its image anchor is excluded', async () => {
  const result = await mount([{ image: 'second.jpg' }, { image: 'third.jpg' }], [trailer]);
  assert.deepEqual(result.sequence, [trailerUrl, 'second.jpg', 'third.jpg']);
  assert.deepEqual(result.gallery.children.slice(1), result.images);
  assert.deepEqual(result.errors, []);
});

test('preserves ordered Sketchfab viewers through paired-anchor fallbacks', async t => {
  const models = [
    { ...model, before: 'second.jpg' },
    { ...model, id: 'c80d9972936a4c8fb928099724847919', title: 'Cessna 340 Flying', before: 'second.jpg' },
  ];
  const urls = models.map(GalleryEmbeds.source);
  for (const [name, images, expected] of [
    ['after the primary anchor', ['first.jpg', 'second.jpg', 'third.jpg'], ['first.jpg', ...urls, 'second.jpg', 'third.jpg']],
    ['before the surviving fallback anchor', ['second.jpg', 'third.jpg'], [...urls, 'second.jpg', 'third.jpg']],
    ['appended when both anchors are excluded', ['third.jpg'], ['third.jpg', ...urls]],
  ]) {
    await t.test(name, async () => {
      const result = await mount(images.map(image => ({ image })), models);
      assert.deepEqual(result.sequence, expected);
      assert.deepEqual(result.gallery.children.filter(child => child.image), result.images);
      assert.deepEqual(result.errors, []);
    });
  }
});

test('an unavailable or malformed embed list preserves the image gallery', async t => {
  for (const [name, response] of [['HTTP failure', { ok: false }], ['invalid JSON', { body: '{broken' }],
    ['unsafe local video', { body: JSON.stringify([{ ...video, file: '../private.mp4' }]) }]]) {
    await t.test(name, async () => {
      const result = await mount([{ image: 'first.jpg' }, { image: 'second.jpg' }], [trailer], response);
      assert.deepEqual(result.gallery.children.slice(0, 2), result.images);
      assert.deepEqual(result.sequence, ['first.jpg', 'second.jpg', 'gallery-embed-error']);
      assert.equal(result.gallery.children[2].attributes.role, 'status');
      assert.equal(result.errors.length, 1);
    });
  }
});

test('rejects invalid anchors, unsafe IDs, unsupported providers and duplicate viewers', () => {
  for (const patch of [{ after: undefined }, { after: '../first.jpg' }, { before: '' },
    { afterArtworkId: null }, { beforeArtworkId: '00000000-0000-0000-0000-000000000000' },
    { id: '../private' }, { type: 'constructor' },
    { type: 'iframe', id: 'https://other.example' }, { title: '' }, { caption: {} }]) {
    assert.throws(() => parse([{ ...model, ...patch }]));
  }
  assert.throws(() => parse([model, model]), /more than once/);
  assert.throws(() => parse([]));
  assert.throws(() => GalleryEmbeds.parse('{broken'), /valid JSON/);
});

test('publication validator requires an existing MP4 with its exact tracked filename', t => {
  const fixture = mkdtempSync(resolve(tmpdir(), 'gallery-embeds-'));
  t.after(() => {
    assert.ok(fixture.startsWith(resolve(tmpdir()) + sep));
    rmSync(fixture, { recursive: true, force: true });
  });
  for (const folder of ['galleries/example', '_data']) mkdirSync(resolve(fixture, folder), { recursive: true });
  const put = (path, text) => writeFileSync(resolve(fixture, path), text);
  put('galleries/gallery-data.js', data);
  put('galleries/gallery-embeds.js', source);
  put('_data/public-gallery-originals.json', JSON.stringify({ galleries: { example: { 'first.jpg': {} } } }));
  put('galleries/example/index.html', 'gallery_embeds: true\n');
  put('galleries/example/gallery-embeds.json', JSON.stringify([{ ...video, before: undefined }]));
  put('galleries/example/' + video.file, 'fixture MP4');
  const validator = readFileSync(resolve(root, '.github/scripts/validate-gallery-embeds.cjs'), 'utf8');
  const manifest = 'galleries/example/gallery-embeds.json';
  const trackedVideo = 'galleries/example/' + video.file;
  function validate(tracked) {
    return runInNewContext(validator, {
      __dirname: resolve(fixture, '.github/scripts'),
      require: name => name === 'node:child_process'
        ? { execFileSync: () => tracked.join('\0') + '\0' }
        : require(name),
      console: { log() {} },
    });
  }
  assert.doesNotThrow(() => validate([manifest, trackedVideo]));
  put(manifest, JSON.stringify([{ ...video, before: undefined, after: 'retired.jpg', afterArtworkId: anchoredId }]));
  assert.doesNotThrow(() => validate([manifest, trackedVideo]));
  put(manifest, JSON.stringify([{ ...video, before: undefined, after: undefined, afterArtworkId: anchoredId }]));
  assert.doesNotThrow(() => validate([manifest, trackedVideo]));
  put(manifest, JSON.stringify([{ ...video, before: undefined, after: 'retired.jpg' }]));
  assert.throws(() => validate([manifest, trackedVideo]), /Unknown image anchor retired\.jpg/);
  put(manifest, JSON.stringify([{ ...video, before: undefined }]));
  assert.throws(() => validate([manifest]), /exact tracked filename/);
  assert.throws(() => validate([manifest, trackedVideo.replace('.mp4', '.MP4')]), /exact tracked filename/);
  put(manifest, JSON.stringify([{ ...pair, before: undefined }]));
  const hdr = 'galleries/example/' + pair.hdrFile;
  assert.throws(() => validate([manifest, trackedVideo, hdr]), /exact tracked filename/);
  put(hdr, 'fixture');
  assert.throws(() => validate([manifest, trackedVideo]), /exact tracked filename/);
  assert.throws(() => validate([manifest, trackedVideo, hdr.toLowerCase()]), /exact tracked filename/);
  assert.doesNotThrow(() => validate([manifest, trackedVideo, hdr]));
  put(manifest, JSON.stringify([{ ...triple, before: undefined }]));
  const compat = 'galleries/example/' + triple.fallbackFile;
  assert.throws(() => validate([manifest, trackedVideo, hdr, compat]), /exact tracked filename/);
  put(compat, 'fixture');
  assert.throws(() => validate([manifest, trackedVideo, hdr]), /exact tracked filename/);
  assert.doesNotThrow(() => validate([manifest, trackedVideo, hdr, compat]));
  rmSync(resolve(fixture, trackedVideo));
  assert.throws(() => validate([manifest, trackedVideo, hdr, compat]), /exact tracked filename/);
});
