(() => {
  'use strict';

  const choices = { style: ['stylised', 'realistic'], platform: ['vr', 'pc'], engine: ['unreal', 'unity'] };
  const labels = { stylised: 'Stylised', realistic: 'Realistic', vr: 'VR', pc: 'PC', unreal: 'Unreal', unity: 'Unity' };
  const facets = Object.keys(choices);
  const emptyState = Object.fromEntries(facets.map(facet => [facet, '']));
  const storageKey = 'portfolio-filters-v1';
  const script = document.currentScript;
  if (!script?.dataset.index) return;
  const base = new URL(script.dataset.base, location.href).pathname.replace(/\/$/, '');
  const home = new URL(script.dataset.home, location.href);
  const here = route(location.href);
  const galleryPath = /^\/(?:artur\/)?galleries\/[^/]+\/$/;
  const galleryPage = galleryPath.test(here);
  const homepage = document.querySelector('.portfolio-main');
  const navigation = document.querySelector('.gallery-navigation');
  const galleryContent = document.querySelector('.gallery-content');
  const cards = [...document.querySelectorAll('.recent-gallery-list > li, .portfolio-grid > li')];
  let state = readState();
  let index, request, pending = active();
  let selection = 0;
  let status, notice, error;

  function route(url) {
    const target = new URL(url, location.href);
    if (target.origin === location.origin && target.pathname.startsWith(base + '/')) {
      return target.pathname.slice(base.length);
    }
    return '';
  }

  function readState() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(storageKey) || '{}');
      return Object.fromEntries(facets.map(facet =>
        [facet, choices[facet].includes(saved?.[facet]) ? saved[facet] : '']));
    } catch { return { ...emptyState }; }
  }

  function saveState(next) {
    try {
      if (active(next)) sessionStorage.setItem(storageKey, JSON.stringify(next));
      else sessionStorage.removeItem(storageKey);
      return true;
    } catch { return false; }
  }

  function active(filters = state) { return facets.some(facet => filters[facet]); }

  function sameSelection(next) { return facets.every(facet => state[facet] === next[facet]); }

  function matches(tags) {
    return !active() || Boolean(tags && facets.every(facet => !state[facet] || tags.includes(state[facet])));
  }

  function matchesGallery(path) {
    return !active() || Boolean(index?.routes[path]?.matches.some(matches));
  }

  function artworkLabels(path) {
    const route = index?.routes[path];
    return route ? index.artworks[route.artworkKey ?? route.folder] : undefined;
  }

  function matchesGalleryMedia() { return matches(index?.routes[here]?.galleryLabels); }

  function loadIndex() {
    request ??= fetch(script.dataset.index, { cache: 'force-cache', signal: AbortSignal.timeout?.(6000) })
      .then(response => {
        if (!response.ok) throw new Error('Portfolio filter index unavailable');
        return response.json();
      }).then(data => {
        if (!data.routes || !data.artworks) throw new Error('Invalid portfolio filter index');
        index = data;
      }).catch(failure => {
        request = undefined;
        throw failure;
      });
    return request;
  }

  function updateNavigation() {
    if (!active() || !navigation?.dataset.galleryOrder) return;
    const order = JSON.parse(navigation.dataset.galleryOrder);
    const current = order.findIndex(({ url }) => route(url) === here);
    const directions = [ ['previous', -1], ['next', 1] ];
    for (const [direction, delta] of directions) {
      const catalogue = order.slice(1).map((_, index) =>
        order[(current + (index + 1) * delta + order.length) % order.length]);
      const target = catalogue.find(({ url }) => route(url) !== here && matchesGallery(route(url)));
      if (!target) {
        navigation.dataset.filtersNoDestinations = '';
        return;
      }
      const link = navigation.querySelector('.gallery-navigation__link--' + direction);
      link.href = target.url;
      link.dataset.galleryName = target.title;
      link.setAttribute('aria-label', (delta < 0 ? 'Previous' : 'Next') + ' gallery: ' + target.title);
      link.querySelector('.gallery-navigation__destination').textContent = target.title;
    }
  }

  function notify(message) {
    const container = homepage ?? galleryContent ?? document.querySelector('main') ?? document.body;
    if (!status) {
      status = document.createElement('div');
      status.className = 'portfolio-filter-status';
      notice = document.createElement('p');
      notice.setAttribute('role', 'status');
      const clear = document.createElement('button');
      clear.type = 'button';
      clear.textContent = 'Show all work';
      clear.addEventListener('click', async () => {
        if (!await select()) notify('Could not clear the filters. Try again.');
      });
      status.append(notice, clear);
      const intro = galleryContent?.querySelector('.intro');
      if (intro) intro.after(status);
      else container.prepend(status);
    }
    status.hidden = !message;
    notice.textContent = message;
    status.querySelector('button').hidden = !active();
  }

  function apply() {
    const filtered = active();
    document.documentElement.toggleAttribute('data-portfolio-filtered', filtered);
    const heading = facets.map(facet => labels[state[facet]]).filter(Boolean).join(' · ');
    const visible = new Set();
    for (const card of cards) {
      const path = route(card.querySelector('a').href);
      card.hidden = (!filtered && card.hasAttribute('data-filter-only')) || !matchesGallery(path);
      if (!card.hidden) visible.add(path);
    }
    const recent = homepage?.querySelector('#recent-work');
    if (recent) recent.hidden = filtered && !recent.querySelector('li:not([hidden])');
    if (cards.length) window.ScrollTrigger?.refresh();
    updateNavigation();
    const video = document.querySelector('.gallery-video');
    if (video) video.hidden = !matchesGalleryMedia();
    const count = visible.size;
    notify(error || (filtered ? 'Showing ' + heading + (homepage ? ` · ${count} ${count === 1 ? 'gallery' : 'galleries'}` : '') : ''));
    document.dispatchEvent(new CustomEvent('portfolio-filterschange'));
  }

  function filterEntries(entries) {
    if (!active()) return entries;
    const lookup = artworkLabels(here) ?? {};
    return entries.flatMap(entry => {
      const names = GalleryData.images(entry);
      const keep = names.map((name, i) => matches(lookup[entry.artworkIds?.[i]] ?? lookup[name]));
      if (!keep.some(Boolean)) return [];
      if (keep.every(Boolean)) return [entry];
      const [image, compare, ...additionalImages] = names.filter((_, i) => keep[i]);
      const filtered = { ...entry, image };
      delete filtered.compare;
      delete filtered.additionalImages;
      if (compare) {
        filtered.compare = compare;
        if (additionalImages.length) filtered.additionalImages = additionalImages;
      }
      if (entry.artworkIds) filtered.artworkIds = entry.artworkIds.filter((_, i) => keep[i]);
      return [filtered];
    });
  }

  function matchesTopic(topic) {
    const path = route(topic.url);
    if (!active() || (!topic.reference && !galleryPath.test(path))) return true;
    return matchesGallery(path) && (!topic.reference || matches(artworkLabels(path)?.[topic.reference]));
  }

  async function select(facet, value = '') {
    if (window.frameElement?.hasAttribute('data-eve-gallery-frame')) {
      return window.parent.PortfolioFilters?.select(facet, value) ?? false;
    }
    if (facet !== undefined && (!Object.hasOwn(choices, facet) || (value && !choices[facet].includes(value)))) return false;
    const action = ++selection;
    let next = facet ? { ...state, [facet]: value } : { ...emptyState };
    if (sameSelection(next)) return true;
    if (active(next)) {
      try { await loadIndex(); }
      catch { return false; }
      if (action !== selection) return true;
      next = { ...state, [facet]: value };
    }
    if (!saveState(next) && !homepage) return false;
    const previous = state;
    state = next;
    error = undefined;
    const navigation = window.EveGalleryNavigation;
    if (navigation?.current && navigation.refreshForFilters) {
      apply();
      const url = new URL(location.href);
      const path = route(url.href);
      const selected = new URLSearchParams(url.hash.slice(1)).get('artwork');
      if (selected && !matches(artworkLabels(path)?.[selected])) url.hash = '';
      if (await navigation.refreshForFilters(matchesGallery(path) ? url : home)) return true;
      if (action === selection) {
        state = previous;
        saveState(previous);
        apply();
      }
      return false;
    } else if (homepage) {
      apply();
      if (location.hash === '#about-us' && active()) location.hash = '#portfolio';
    }
    else if (!galleryPage || (active() && !matchesGallery(here))) location.assign(home.href);
    else {
      // Rebuild the viewer from the matching variants so comparison, fullscreen and scroll use the same order.
      const selected = new URLSearchParams(location.hash.slice(1)).get('artwork');
      if (selected && !matches(artworkLabels(here)?.[selected])) {
        history.replaceState(history.state, '', location.pathname + location.search);
      }
      location.reload();
    }
    return true;
  }

  async function restore() {
    if (active()) {
      try { await loadIndex(); }
      catch {
        state = { ...emptyState };
        saveState(state);
        error = 'Portfolio filters could not load. Showing all work.';
      }
    }
    pending = false;
    apply();
  }

  const ready = pending ? restore() : Promise.resolve();
  window.PortfolioFilters = { ready, select, filterEntries, matchesTopic, matchesGalleryMedia,
    get active() { return active(); }, get pending() { return pending; }, get state() { return state; } };
  window.addEventListener('pageshow', event => {
    if (!event.persisted) return;
    const next = readState();
    if (sameSelection(next)) return;
    if (galleryPage) location.reload();
    else {
      state = next;
      void restore();
    }
  });
})();
