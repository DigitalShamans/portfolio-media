'use strict';

(() => {
  const currentPath = window.location.pathname;
  const portfolioHome = currentPath === '/' || currentPath === '/artur/';
  const galleryPath = /^(\/(?:artur\/)?)galleries\/hb-[a-z0-9-]+\/$/;
  const eveGalleryPath = /^\/(?:artur\/)?galleries\/[a-z0-9-]+\/$/;
  const bannerList = '#recent-work .recent-galleries';
  const transitionType = 'portfolio-gallery';
  const eveTransitionType = 'eve-gallery';
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let releaseEveFade;
  const artworkDeadlineMs = 8000;

  function supportsTypedTransition(viewTransition) {
    return typeof viewTransition.types?.add === 'function' &&
      window.CSS?.supports?.('selector(:active-view-transition-type(eve-gallery))') === true;
  }

  function hasEveTarget(url) {
    return Boolean(url && eveGalleryPath.test(url.pathname) &&
      new URLSearchParams(url.hash.slice(1)).get('show-work') === '1');
  }

  function localURL(href) {
    if (!href) return null;
    const url = new URL(href, window.location.href);
    return url.origin === window.location.origin ? url : null;
  }

  function recentGalleryHome(url) {
    if (!url || url.search || url.hash) return null;
    return galleryPath.exec(url.pathname)?.[1] ?? null;
  }

  function isEveArrival(url) {
    if (!hasEveTarget(url)) return false;
    try { return window.sessionStorage.getItem('gallery-commentary:pending-arrival') === url.href; }
    catch { return false; }
  }

  function isNewVisit() {
    const activation = window.navigation?.activation;
    return activation ? activation.navigationType === 'push'
      : window.performance.getEntriesByType('navigation')[0]?.type === 'navigate';
  }

  const eveArrival = isNewVisit() && isEveArrival(localURL(window.location.href));
  const homePath = recentGalleryHome(localURL(window.location.href));

  function fromPortfolio() {
    const from = localURL(window.navigation?.activation?.from?.url ?? document.referrer);
    return Boolean(homePath && isNewVisit() && from?.pathname === homePath);
  }

  function startEveFade(viewTransition) {
    if (!supportsTypedTransition(viewTransition) || !window.navigation?.activation) {
      viewTransition.skipTransition();
      return;
    }
    viewTransition.types.add(eveTransitionType);
    const root = document.documentElement;
    if (root.dataset.eveGalleryArtwork === 'ready') {
      // The page fade can reveal artwork that is already decoded.
      root.dataset.eveGalleryArtwork = 'visible';
    } else if (root.dataset.eveGalleryArtwork === 'loading') {
      // Give a quick image load one shared reveal, with a bounded wait for slow arrivals.
      root.dataset.eveGalleryFadeWaiting = '';
      const release = () => {
        if (releaseEveFade !== release) return;
        window.clearTimeout(deadline);
        delete root.dataset.eveGalleryFadeWaiting;
        releaseEveFade = undefined;
      };
      const deadline = window.setTimeout(release, 160);
      releaseEveFade = release;
      viewTransition.finished?.then(release, release);
    }
  }

  window.addEventListener('pageswap', ({ activation, viewTransition }) => {
    if (!viewTransition) return;
    const destination = localURL(activation?.entry?.url);
    const movingForward = activation?.navigationType === 'push' && !reducedMotion.matches;
    if (isEveArrival(destination) || hasEveTarget(destination)) {
      if (movingForward && isEveArrival(destination) && supportsTypedTransition(viewTransition)) {
        viewTransition.types.add(eveTransitionType);
      } else viewTransition.skipTransition();
    } else if (!activation && (portfolioHome || hasEveTarget(localURL(window.location.href)))) {
      viewTransition.skipTransition();
    } else if (portfolioHome) {
      if (movingForward && supportsTypedTransition(viewTransition) && recentGalleryHome(destination) === currentPath) {
        viewTransition.types?.add(transitionType);
      } else {
        viewTransition.skipTransition();
      }
    }
  });

  window.addEventListener('pagereveal', ({ viewTransition }) => {
    if (!viewTransition) return;
    if (eveArrival && isNewVisit()) {
      if (reducedMotion.matches) viewTransition.skipTransition();
      else startEveFade(viewTransition);
    } else if (portfolioHome || hasEveTarget(localURL(window.location.href))) {
      viewTransition.skipTransition();
    } else if (fromPortfolio()) {
      if (reducedMotion.matches || !supportsTypedTransition(viewTransition) || !window.navigation?.activation) viewTransition.skipTransition();
      else viewTransition.types.add(transitionType);
    }
  });

  // Keep the first screenshot prioritised and disarm any stationary edge pointer.
  if (fromPortfolio() || eveArrival) window.__galleryDesktopEdgeArrived = true;

  if (eveArrival && !reducedMotion.matches) {
    const root = document.documentElement;
    // Let Chrome capture a complete gallery shell even when HTML arrives in chunks.
    document.querySelector('link[data-eve-gallery-shell]')?.setAttribute('blocking', 'render');
    root.dataset.eveGalleryArtwork = 'loading';
    let artworkReleased = false;
    const revealArtwork = () => {
      if (artworkReleased) return;
      artworkReleased = true;
      window.clearTimeout(artworkDeadline);
      root.dataset.eveGalleryArtwork = releaseEveFade ? 'visible' : 'ready';
      releaseEveFade?.();
    };
    const artworkDeadline = window.setTimeout(revealArtwork, artworkDeadlineMs);
    window.addEventListener('pageshow', event => {
      if (event.persisted) revealArtwork();
    });
    document.addEventListener('DOMContentLoaded', async () => {
      try {
        const gallery = await window.GalleryViewer?.ready;
        await gallery?.firstReady;
        if (gallery?.arrivalImage?.naturalWidth) await gallery.arrivalImage.decode?.();
      } catch { /* The gallery can still display its fallback or error status. */ }
      revealArtwork();
    }, { once: true });
  }

  if (portfolioHome) {
    // Let the link navigate on its own. Only remember the nested scroller.
    document.addEventListener('click', event => {
      if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey ||
          event.shiftKey || event.altKey) return;
      const link = event.target.closest?.(bannerList + ' a.recent-gallery');
      if (!link || (link.target && link.target !== '_self') || link.hasAttribute('download') ||
          recentGalleryHome(localURL(link.href)) !== currentPath) return;
      const scrollTop = link.closest(bannerList).scrollTop;
      try {
        window.history.replaceState({
          ...window.history.state, portfolioRecentWorkScrollTop: scrollTop
        }, '');
      } catch { /* The link remains usable if history state is restricted. */ }
    });

    window.addEventListener('pageshow', event => {
      const historyVisit = window.performance.getEntriesByType('navigation')[0]?.type === 'back_forward';
      if (!event.persisted && !historyVisit) return;
      const scrollTop = window.history.state?.portfolioRecentWorkScrollTop;
      const region = document.querySelector(bannerList);
      if (region && Number.isFinite(scrollTop) && scrollTop >= 0) {
        window.requestAnimationFrame(() => { region.scrollTop = scrollTop; });
      }
    });
  }
})();
