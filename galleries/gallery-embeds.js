'use strict';

const GalleryEmbeds = (() => {
  const providers = {
    sketchfab: { id: /^[a-f0-9]{32}$/, origin: 'https://sketchfab.com/models/', suffix: '/embed' },
    youtube: { id: /^[A-Za-z0-9_-]{11}$/, origin: 'https://www.youtube-nocookie.com/embed/', suffix: '?rel=0' },
  };
  // Require the absolute end; $ alone also accepts a final newline.
  const videoFile = /^[A-Za-z0-9][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+)*\.mp4(?![\s\S])/;
  const isVideoFile = name => typeof name === 'string' && videoFile.test(name);
  const releaseTag = /^[A-Za-z0-9][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+)*(?![\s\S])/;
  const releaseBase = 'https://github.com/DigitalShamans/portfolio-media/releases/download/';

  function anchorIndex(entries, filename, artworkId) {
    return entries.findIndex(entry => artworkId === undefined
      ? GalleryData.images(entry).includes(filename)
      : entry.artworkIds?.includes(artworkId));
  }

  function source(embed, file = embed.file) {
    if (embed.type === 'video') return embed.releaseTag
      ? releaseBase + embed.releaseTag + '/' + file : file;
    const provider = providers[embed.type];
    return provider.origin + embed.id + provider.suffix;
  }

  function parse(text) {
    let embeds;
    try { embeds = JSON.parse(text); }
    catch { throw new Error('gallery-embeds.json is not valid JSON.'); }
    if (!Array.isArray(embeds) || !embeds.length) {
      throw new Error('gallery-embeds.json must contain at least one viewer.');
    }
    const used = new Set();
    for (const embed of embeds) {
      const provider = embed && Object.hasOwn(providers, embed.type) && providers[embed.type];
      const alternates = [embed?.hdrFile, embed?.fallbackFile].filter(name => name !== undefined);
      const validRelease = embed?.releaseTag === undefined || (embed.type === 'video' &&
        typeof embed.releaseTag === 'string' && releaseTag.test(embed.releaseTag));
      const validSource = embed && (embed.type === 'video'
        ? isVideoFile(embed.file) && alternates.every(isVideoFile)
        : provider && !alternates.length && typeof embed.id === 'string' && provider.id.test(embed.id));
      if (!validSource || !validRelease ||
          typeof embed.title !== 'string' || !embed.title.trim() ||
          (embed.caption !== undefined && typeof embed.caption !== 'string') ||
          (embed.after === undefined && embed.before === undefined &&
            embed.afterArtworkId === undefined && embed.beforeArtworkId === undefined) ||
          (embed.after !== undefined && !GalleryData.isImageName(embed.after)) ||
          (embed.before !== undefined && !GalleryData.isImageName(embed.before)) ||
          (embed.afterArtworkId !== undefined && !GalleryData.isArtworkId(embed.afterArtworkId)) ||
          (embed.beforeArtworkId !== undefined && !GalleryData.isArtworkId(embed.beforeArtworkId))) {
        throw new Error('Each viewer needs a supported provider ID or local MP4 basename, title and artwork anchor.');
      }
      const ids = embed.type === 'video' ? [embed.file, ...alternates] : [embed.id];
      for (const id of ids) {
        const key = embed.type + ':' + (embed.type === 'video' ? id.toLowerCase() : id);
        if (used.has(key)) throw new Error('Embedded viewer appears more than once: ' + key);
        used.add(key);
      }
    }
    return embeds;
  }

  const preferenceKey = 'ds-portfolio-video-dynamic-range';
  const modes = ['auto', 'sdr', 'hdr'];
  let radioGroup = 0;

  function readMode(fallback = 'auto') {
    try {
      const saved = localStorage.getItem(preferenceKey);
      return modes.includes(saved) ? saved : 'auto';
    } catch { return fallback; }
  }

  function videoPreferences() {
    let mode = readMode();
    const players = [];
    const display = window.matchMedia?.('(dynamic-range: high)');
    const video = window.matchMedia?.('(video-dynamic-range: high)');
    const standardVideo = window.matchMedia?.('(video-dynamic-range: standard)');
    const videoSRGB = window.matchMedia?.('(video-color-gamut: srgb)');
    const videoP3 = window.matchMedia?.('(video-color-gamut: p3)');
    const displaySRGB = window.matchMedia?.('(color-gamut: srgb)');
    const displayP3 = window.matchMedia?.('(color-gamut: p3)');
    function update(next) {
      mode = next;
      for (const select of players) select(mode);
    }
    // A standard-only video plane vetoes HDR. Unrecognised features match
    // neither value, so browsers without video queries use the display signal.
    for (const query of [display, video, standardVideo, videoSRGB, videoP3, displaySRGB, displayP3]) {
      query?.addEventListener?.('change', () => {
        if (mode === 'auto') update(mode);
      });
    }
    window.addEventListener('storage', event => {
      if (event.key === preferenceKey || event.key === null) update(readMode(mode));
    });
    window.addEventListener('pageshow', event => {
      if (event.persisted) update(readMode(mode));
    });
    return {
      displayHDR() {
        if (!display?.matches || (standardVideo?.matches && !video?.matches)) return false;
        // Some systems keep advertising HDR hardware in SDR mode. Treat
        // explicit sRGB-only output as a veto, never wide gamut as proof.
        if (videoSRGB?.matches) return videoP3?.matches;
        return !displaySRGB?.matches || displayP3?.matches;
      },
      register(select) {
        players.push(select);
        select(mode);
      },
      choose(next) {
        try { localStorage.setItem(preferenceKey, next); }
        catch { /* Keep the choice in this gallery if storage is blocked. */ }
        update(next);
      },
    };
  }

  async function supportsHEVC(media, profile, autoHDR = false) {
    if (!profile) return false;
    const { codec, width, height, bitrate, framerate, bitDepth, chroma } = profile;
    // The full hvcC codec string distinguishes Main 10 from Range Extensions.
    // Never probe 4:4:4 with a more widely supported 4:2:0 configuration.
    if (bitDepth !== 10 || !['4:2:0', '4:4:4'].includes(chroma) ||
        ![width, height, bitrate, framerate].every(value => Number.isFinite(value) && value > 0)) return false;
    const contentType = 'video/mp4; codecs="' + codec + '"';
    if (!media.canPlayType?.(contentType)) return false;
    if (autoHDR && (profile.transferFunction !== 'pq' || profile.colorGamut !== 'rec2020')) return false;
    if (!navigator.mediaCapabilities?.decodingInfo) return !autoHDR;

    // Web IDL silently discards unknown dictionary members. A basic HEVC
    // answer is not evidence that the browser understood the HDR query.
    let readPQ = false;
    let readGamut = false;
    const video = { contentType, width, height, bitrate, framerate };
    if (autoHDR) {
      Object.defineProperties(video, {
        transferFunction: { enumerable: true, get() { readPQ = true; return 'pq'; } },
        colorGamut: { enumerable: true, get() { readGamut = true; return 'rec2020'; } },
      });
    }
    let timer;
    try {
      const result = await Promise.race([
        navigator.mediaCapabilities.decodingInfo({ type: 'file', video }),
        new Promise(resolve => { timer = setTimeout(() => resolve(null), 1500); }),
      ]);
      return result?.supported === true && (!autoHDR || (result.smooth === true && readPQ && readGamut));
    } finally { clearTimeout(timer); }
  }

  function rangeControls(section, preferences, title) {
    const bar = document.createElement('div');
    bar.className = 'gallery-video-range';
    const label = document.createElement('span');
    label.textContent = 'Dynamic range';
    const group = document.createElement('div');
    group.setAttribute('role', 'radiogroup');
    group.setAttribute('aria-label', 'Dynamic range for ' + title);
    const name = 'gallery-video-range-' + ++radioGroup;
    const inputs = modes.map(mode => {
      const option = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = name;
      input.value = mode;
      input.addEventListener('change', () => {
        if (input.checked) preferences.choose(mode);
      });
      const text = document.createElement('span');
      text.textContent = mode === 'auto' ? 'Auto' : mode.toUpperCase();
      option.append(input, text);
      group.append(option);
      return input;
    });
    const status = document.createElement('output');
    status.setAttribute('aria-live', 'polite');
    status.setAttribute('aria-atomic', 'true');
    bar.append(label, group, status);
    section.append(bar);
    return { inputs, status };
  }

  function videoSource(section, media, embed, assetUrl) {
    const link = document.createElement('a');
    link.className = 'gallery-video-download';
    link.setAttribute('download', '');
    section.append(link);
    return file => {
      const url = !embed.releaseTag && assetUrl ? assetUrl(file) : source(embed, file);
      const version = file === embed.hdrFile ? 'HDR' : file === embed.fallbackFile ? 'SDR (H.264)'
        : embed.hdrFile || embed.fallbackFile ? 'SDR' : '';
      link.href = url;
      link.textContent = 'Download MP4' + (version ? ' · ' + version : '');
      link.setAttribute('aria-label', link.textContent + ' — ' + embed.title);
      media.src = url;
    };
  }

  function mountVideoSources(section, media, embed, assetUrl, profiles, preferences) {
    const { inputs = [], status } = preferences ? rangeControls(section, preferences, embed.title) : {};
    const setSource = videoSource(section, media, embed, assetUrl);
    const files = { hdr: embed.hdrFile, sdr: embed.file, fallback: embed.fallbackFile };
    const failed = new Set();
    let mode;
    let decision = 0;
    let loadId = 0;
    let active;
    let restoring;
    let position = 0;
    let playRequested = false;
    let playing = false;
    let stallTimer;

    function describe() {
      if (!active || !status) return;
      const label = active === 'fallback' ? 'SDR (H.264)' : active.toUpperCase();
      const state = media.error ? label + ' unavailable' : restoring || !media.readyState ? 'Loading ' + label
        : playing ? 'Playing ' + label : playRequested ? 'Loading ' + label
        : media.currentTime && !media.ended ? 'Paused ' + label : label + ' ready';
      const message = state + (!media.error && mode === 'hdr' && active !== 'hdr' ? ' · HDR unavailable' : '');
      if (status.textContent !== message) status.textContent = message;
    }

    function canFallBack() {
      return active === 'hdr' || (active === 'sdr' && files.fallback);
    }

    function fallback() {
      clearStall();
      if (!canFallBack()) {
        playRequested = playing = false;
        describe();
        return;
      }
      if (failed.has(active)) return;
      failed.add(active);
      // Move only towards 04-SDR and then 03, even if play() and error
      // both report the same failure or a capability query is still pending.
      selectSDR(++decision);
    }

    function watchStall() {
      if (!canFallBack() || !playRequested || stallTimer) return;
      stallTimer = setTimeout(fallback, 15000);
    }

    function clearStall() {
      clearTimeout(stallTimer);
      stallTimer = undefined;
    }

    function switchTo(next) {
      if (active === next) {
        describe();
        return;
      }
      clearStall();
      // Reuse the native element (including its fullscreen session). Carry
      // the original seek through another switch/error before loadedmetadata.
      const id = ++loadId;
      const time = restoring?.time ?? (media.error && !media.currentTime ? position : media.currentTime);
      const resume = !media.ended && (!media.paused || (media.error && playRequested));
      const { volume, muted, playbackRate } = media;
      const file = files[next];
      active = next;
      playRequested = Boolean(resume);
      playing = false;
      restoring = { time, playbackRate };
      setSource(file);
      media.load();
      if (media.volume !== volume) media.volume = volume;
      if (media.muted !== muted) media.muted = muted;
      if (media.playbackRate !== playbackRate) media.playbackRate = playbackRate;
      describe();
      if (resume) {
        watchStall();
        media.play().catch(error => {
          if (id !== loadId || error.name === 'AbortError') return;
          if (error.name === 'NotAllowedError') {
            playRequested = false;
            clearStall();
            describe();
          } else fallback();
        });
      }
    }

    async function selectSDR(request) {
      // Old manifests can already have an AVC file. Probe the actual SDR
      // HEVC track only when the author supplied a separate compatibility file.
      const compatible = !files.fallback || (!failed.has('sdr') &&
        await supportsHEVC(media, profiles[files.sdr]).catch(() => false));
      if (request === decision) switchTo(compatible ? 'sdr' : 'fallback');
    }

    async function select(next) {
      const request = ++decision;
      if (next !== mode) failed.clear();
      mode = next;
      for (const input of inputs) input.checked = input.value === mode;
      const auto = mode === 'auto';
      const check = files.hdr && !failed.has('hdr') && (mode === 'hdr' || (auto && preferences.displayHDR()));
      if (!active && status) status.textContent = 'Checking playback';
      const hdr = check && await supportsHEVC(media, profiles[files.hdr], auto).catch(() => false);
      if (request !== decision) return;
      if (hdr) switchTo('hdr');
      else selectSDR(request);
    }

    media.addEventListener('loadedmetadata', () => {
      if (restoring) {
        const { time, playbackRate } = restoring;
        if (media.playbackRate !== playbackRate) media.playbackRate = playbackRate;
        if (time) {
          restoring.time = Number.isFinite(media.duration) ? Math.min(time, media.duration) : time;
          media.currentTime = restoring.time;
          restoring.seeking = media.seeking;
        }
        if (!restoring.seeking) restoring = undefined;
      }
      describe();
    });
    media.addEventListener('timeupdate', () => {
      if (!restoring && !media.error) position = media.currentTime;
    });
    media.addEventListener('seeked', () => {
      if (restoring?.seeking && !media.seeking && !media.error) {
        // WebKit can acknowledge the first seek and then land at the start
        // of a newly loaded timeline. Retry only this initial seek, once.
        if (!restoring.retried && restoring.time > 0.25 && media.currentTime < 0.1) {
          restoring.retried = true;
          media.currentTime = restoring.time;
          if (media.seeking) return;
        }
        restoring = undefined;
        position = media.currentTime;
      }
      describe();
    });
    media.addEventListener('play', () => {
      const starting = !playRequested;
      playRequested = true;
      watchStall();
      if (starting && mode === 'auto') select(mode);
    });
    media.addEventListener('playing', () => {
      clearStall();
      playing = true;
      describe();
    });
    media.addEventListener('waiting', watchStall);
    media.addEventListener('ended', () => {
      clearStall();
      playRequested = playing = false;
      describe();
    });
    media.addEventListener('pause', () => {
      // load() queues a pause event even if play() has already resumed.
      if (!media.paused || media.error) return;
      clearStall();
      playRequested = playing = false;
      describe();
    });
    media.addEventListener('error', fallback);
    if (preferences) preferences.register(select);
    else select('sdr');
  }

  function createPlayerPreview(frame, type) {
    const player = document.createElement('div');
    player.className = 'gallery-embed-frame';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'gallery-embed-activate';
    const sketchfab = type === 'sketchfab';
    button.setAttribute('aria-label', sketchfab ? 'Open ' + frame.title + ' in 3D' : 'Play ' + frame.title);
    // Let wheel input reach the gallery while the iframe shows its preview.
    frame.inert = true;
    player.append(frame, button);
    button.addEventListener('click', () => {
      const url = new URL(frame.src);
      url.searchParams.set(sketchfab ? 'autostart' : 'autoplay', '1');
      frame.src = url.href;
      frame.inert = false;
      button.remove();
      frame.focus({ preventScroll: true });
    }, { once: true });
    return player;
  }

  async function mount(gallery, entries, elements, url, assetUrl, videoProfiles = {}) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout?.(6000) });
      if (!response.ok) throw new Error('Embedded viewer list unavailable.');
      const embeds = parse(await response.text());
      const tails = new Map();
      let preferences;
      for (const embed of embeds) {
        const index = anchorIndex(entries, embed.after, embed.afterArtworkId);
        const section = document.createElement('section');
        section.className = 'gallery-embed';
        const heading = document.createElement('h2');
        heading.textContent = embed.title;
        const media = document.createElement(embed.type === 'video' ? 'video' : 'iframe');
        media.title = embed.title;
        media.width = 1280;
        media.height = 720;
        section.append(heading);
        if (embed.type === 'video') {
          media.controls = true;
          media.playsInline = true;
          media.preload = 'metadata';
          section.append(media);
          if (embed.hdrFile || embed.fallbackFile) {
            if (embed.hdrFile) preferences ??= videoPreferences();
            mountVideoSources(section, media, embed, assetUrl, videoProfiles, embed.hdrFile && preferences);
          } else {
            videoSource(section, media, embed, assetUrl)(embed.file);
          }
        } else {
          media.src = source(embed);
          media.loading = 'lazy';
          media.allow = embed.type === 'sketchfab'
            ? 'autoplay; fullscreen; xr-spatial-tracking'
            : 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';
          media.allowFullscreen = true;
          media.referrerPolicy = 'strict-origin-when-cross-origin';
          section.append(createPlayerPreview(media, embed.type));
        }
        if (embed.caption) {
          const caption = document.createElement('p');
          caption.textContent = embed.caption;
          section.append(caption);
        }
        if (index >= 0) {
          const anchor = tails.get(index) || elements[index];
          anchor.after(section);
          tails.set(index, section);
        } else {
          const hasAfter = embed.after !== undefined || embed.afterArtworkId !== undefined;
          const next = elements[anchorIndex(entries, embed.before, embed.beforeArtworkId)]
            ?? (!hasAfter ? elements[0] : undefined);
          if (next) next.before(section);
          else gallery.append(section);
        }
      }
    } catch (error) {
      console.error('Gallery embeds could not be loaded', error);
      const message = document.createElement('p');
      message.className = 'gallery-embed-error';
      message.setAttribute('role', 'status');
      message.textContent = 'The embedded viewers could not be loaded. Please refresh to try again.';
      gallery.append(message);
    }
  }

  return { parse, anchorIndex, source, mount };
})();
