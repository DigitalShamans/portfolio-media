(function () {
  'use strict';

  // Desktop gallery rails. Mobile touch swipes use the same destinations.
  const diagnostics = window.PortfolioDiagnostics;
  const navigation = document.querySelector('.gallery-navigation');
  const desktop = window.matchMedia('(hover: hover) and (pointer: fine)');
  if (!navigation || !desktop.matches) {
    diagnostics?.state('gallery-edge', 'Unavailable', navigation
      ? 'No hovering primary fine pointer.' : 'This gallery has no adjacent gallery navigation.');
    return;
  }
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const scriptURL = document.currentScript?.src || window.location.href;
  const prefix = window.location.pathname.split('/galleries/')[0];
  const galleryLoop = navigation.dataset?.galleryLoop === 'full' ? 'full' : 'hard-bullet';
  const isFullPortfolio = galleryLoop === 'full';
  const interactive = 'a, button, input, textarea, select, label, iframe, video, audio, summary, '
    + '[contenteditable]:not([contenteditable="false"]), [role="button"], [role="link"], [role="slider"]';
  const scrollbarClearance = 24;
  const holdDelay = 500;
  const slideDuration = 420;
  const departureKey = 'gallery-desktop-edge-departure';
  const editable = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
  let direction = null;
  let fromHover = false;
  let navigating = false;
  let transitionEngine;
  let pressed = false;
  let armed = true;
  let startTimer, finishTimer, hideTimer;
  let animationId = 0;
  const railSource = window.history.state?.galleryRailSource;
  let restoredFromHistory = false;

  function destination(which) {
    const link = navigation.querySelector('.gallery-navigation__link--' + which);
    if (!link) return null;
    const url = new URL(link.href, window.location.href);
    // Never cross portfolio boundaries or the independent gallery loops.
    const localPath = url.pathname.slice(prefix.length);
    if (url.origin !== window.location.origin || url.search || url.hash ||
        url.pathname.split('/galleries/')[0] !== prefix ||
        (isFullPortfolio
          ? (prefix !== '' && prefix !== '/artur') || !/^\/galleries\/(?!hb-)[a-z0-9-]+\/$/.test(localPath)
          : !/^\/galleries\/hb-[a-z0-9-]+\/$/.test(localPath))) return null;
    return {
      link, href: url.href, pathname: url.pathname,
      title: link.dataset.galleryName || link.getAttribute('aria-label') || 'Gallery'
    };
  }

  const destinations = { next: destination('next'), previous: destination('previous') };
  if (!destinations.next || !destinations.previous) {
    diagnostics?.state('gallery-edge', 'Unavailable', 'Gallery destinations did not pass validation.');
    return;
  }
  diagnostics?.state('gallery-edge', 'Ready', 'Hover inside a framed rail or click it.');
  navigation.style.setProperty('--gallery-edge-hold', holdDelay + 'ms');

  const panel = document.createElement('div');
  panel.className = 'gallery-desktop-edge-panel';
  panel.hidden = true;
  panel.setAttribute('aria-hidden', 'true');
  const content = document.createElement('div');
  content.className = 'gallery-desktop-edge-panel__content';
  const eyebrow = document.createElement('p');
  eyebrow.textContent = isFullPortfolio ? 'Full Portfolio' : 'Hard Bullet';
  const heading = document.createElement('h2');
  content.append(eyebrow, heading);
  panel.append(content);
  document.body.append(panel);

  // Use the existing header, not a clone. Sticky positioning keeps it in
  // document flow while drawing the logo/nav/accent above the sliding panel.
  const siteHeader = document.querySelector('body > .site-header');

  function showHeaderDuringSlide() {
    if (!siteHeader) return;
    document.body.classList.add('gallery-edge-header-visible');
    panel.style.top = Math.ceil(siteHeader.getBoundingClientRect().height) + 'px';
  }

  function restoreHeader() {
    document.body.classList.remove('gallery-edge-header-visible');
    panel.style.top = '';
  }

  // Avoid chaining through multiple galleries while the pointer remains on the edge.
  // The early arrival cover consumes the marker before this deferred script runs.
  if (window.__galleryDesktopEdgeArrived) armed = false;
  try {
    const arrival = JSON.parse(window.sessionStorage.getItem('gallery-desktop-edge-arrival') || 'null');
    window.sessionStorage.removeItem('gallery-desktop-edge-arrival');
    if (arrival && arrival.pathname === window.location.pathname && Date.now() - arrival.at < 10000) {
      armed = false;
    }
  } catch { /* Session storage can be disabled. */ }

  function blocked(checkFocused = false) {
    return !desktop.matches || document.hidden || document.fullscreenElement ||
      document.querySelector('dialog[open]') || pressed ||
      Math.abs((window.visualViewport?.scale ?? 1) - 1) > .01 ||
      (checkFocused && document.activeElement?.closest?.(editable)) ||
      window.getSelection?.()?.isCollapsed === false;
  }

  function fitRailHeight() {
    if (navigation.hidden) return;
    const shots = document.querySelectorAll('.gallery-content .gallery .shot');
    const header = siteHeader?.getBoundingClientRect();
    const visibleTop = Math.max(0, header?.bottom ?? 0);
    const viewportBottom = window.innerHeight;
    const center = (visibleTop + viewportBottom) / 2;

    // Find the first artwork that reaches the middle of the visible gallery.
    let low = 0;
    let high = shots.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (shots[middle].getBoundingClientRect().bottom < center) low = middle + 1;
      else high = middle;
    }
    let artwork = shots[low]?.getBoundingClientRect();
    const previous = shots[low - 1]?.getBoundingClientRect();
    if (previous && (!artwork || artwork.top - center > center - previous.bottom)) artwork = previous;

    const top = Math.max(visibleTop, artwork?.top ?? viewportBottom);
    const bottom = Math.min(viewportBottom, artwork?.bottom ?? 0);
    const hasVisibleArtwork = bottom > top;
    navigation.style.setProperty('--gallery-edge-artwork-start',
      hasVisibleArtwork ? (top - (header?.height ?? 0)) + 'px' : '');
    navigation.style.setProperty('--gallery-edge-artwork-end',
      hasVisibleArtwork ? (viewportBottom - bottom) + 'px' : '');
  }

  let heightScheduled = false;
  function scheduleRailHeight() {
    if (heightScheduled) return;
    heightScheduled = true;
    window.requestAnimationFrame(() => {
      heightScheduled = false;
      fitRailHeight();
    });
  }

  function sizeRails() {
    const viewportWidth = document.documentElement.clientWidth;
    const right = Math.min(viewportWidth, window.innerWidth - scrollbarClearance);
    const gallery = document.querySelector('.gallery-content, .gallery-access')?.getBoundingClientRect();
    const gutter = gallery ? Math.floor(Math.min(gallery.left, right - gallery.right)) : 0;
    const width = Math.min(gutter - 8, Math.max(24, Math.min(33, Math.round(viewportWidth * .019))));
    navigation.hidden = !desktop.matches || width < 24;
    if (navigation.hidden) {
      if (fromHover) cancelTransition();
      return;
    }
    const inset = Math.min(gutter - width - 4, Math.max(7, Math.min(22, Math.round(viewportWidth * .0115))));
    navigation.style.setProperty('--gallery-edge-rail-width', width + 'px');
    navigation.style.setProperty('--gallery-edge-rail-available-width', (gutter - inset) + 'px');
    navigation.style.setProperty('--gallery-edge-left-inset', inset + 'px');
    navigation.style.setProperty('--gallery-edge-right-inset', (viewportWidth - right + inset) + 'px');
    navigation.style.setProperty('--gallery-edge-header-height', (siteHeader?.getBoundingClientRect().height ?? 0) + 'px');
    scheduleRailHeight();
  }

  function clearTimers() {
    clearTimeout(startTimer);
    clearTimeout(finishTimer);
    clearTimeout(hideTimer);
    startTimer = finishTimer = hideTimer = undefined;
  }

  function clear(animate = false) {
    animationId++;
    clearTimers();
    const old = direction;
    if (old) delete destinations[old].link.dataset.edgeState;
    direction = null;
    fromHover = false;
    if (navigating) return;
    if (transitionEngine) {
      diagnostics?.event('gallery-edge', 'cancelled', { engine: transitionEngine, direction: old });
      transitionEngine = undefined;
    }
    const id = animationId;
    window.gsap?.killTweensOf?.(panel);
    if (animate && old && !panel.hidden && !reducedMotion.matches) {
      if (window.gsap?.to) {
        window.gsap.to(panel, {
          xPercent: old === 'next' ? 100 : -100,
          duration: .18, ease: 'power1.out', overwrite: true,
          onComplete: () => {
            if (id === animationId) {
              panel.hidden = true;
              restoreHeader();
            }
          }
        });
      } else {
        panel.style.transition = 'transform 180ms ease-out';
        panel.style.transform = 'translate3d(' + (old === 'next' ? '100%' : '-100%') + ',0,0)';
        hideTimer = setTimeout(() => {
          if (id === animationId) {
            panel.hidden = true;
            restoreHeader();
          }
        }, 185);
      }
    } else {
      panel.hidden = true;
      restoreHeader();
    }
  }

  function canContinue(which) {
    return direction === which && !blocked() &&
      (!fromHover || (!navigation.hidden && !reducedMotion.matches && destinations[which].link.matches(':hover')));
  }

  function cancelTransition() {
    if (!direction || navigating) return false;
    clear(true);
    return true;
  }

  function currentVisit() {
    return {
      pathname: window.location.pathname,
      position: window.GalleryViewer?.getScrollPosition?.() ?? { top: window.scrollY }
    };
  }

  function rememberDeparture() {
    try {
      window.sessionStorage.setItem(departureKey, JSON.stringify(currentVisit()));
    } catch { /* Browser history works without session storage. */ }
  }

  function previousVisit() {
    if (!restoredFromHistory) return railSource;
    try {
      // The departing document may still be saving its position as pageshow runs.
      const visit = JSON.parse(window.sessionStorage.getItem(departureKey) || 'null');
      const fromUrl = window.navigation?.activation?.from?.url;
      const from = fromUrl ? new URL(fromUrl) : null;
      if (visit && (!from || (from.origin === window.location.origin && from.pathname === visit.pathname))) {
        return visit;
      }
    } catch { /* The destination can still open at the top. */ }
  }

  function navigate(which, id) {
    if (id !== animationId || navigating) return;
    if (!canContinue(which)) return clear(true);
    const target = destinations[which];
    navigating = true;
    diagnostics?.event('gallery-edge', 'navigation started', {
      engine: transitionEngine, direction: which, destination: target.pathname
    });
    try {
      const previous = previousVisit();
      window.sessionStorage.setItem('gallery-desktop-edge-arrival', JSON.stringify({
        direction: which, pathname: target.pathname, at: Date.now(),
        loop: galleryLoop, title: target.title,
        headerHeight: siteHeader ? Math.ceil(siteHeader.getBoundingClientRect().height) : 0,
        source: currentVisit(),
        position: previous?.pathname === target.pathname ? previous.position : undefined
      }));
    } catch { /* Page switching must still work without storage. */ }
    window.location.assign(target.href);
  }

  function animate(which) {
    if (!canContinue(which)) return clear(true);
    const id = ++animationId;
    const offset = which === 'next' ? 100 : -100;
    heading.textContent = destinations[which].title;
    destinations[which].link.dataset.edgeState = 'sliding';
    panel.dataset.direction = which;
    panel.hidden = false;
    if (diagnostics) {
      transitionEngine = reducedMotion.matches ? 'Reduced motion' : window.gsap?.fromTo ? 'GSAP' : 'CSS fallback';
      diagnostics.state('gallery-edge', transitionEngine, 'Last edge transition via ' + which + ' edge.');
      diagnostics.event('gallery-edge', 'transition started', { engine: transitionEngine, direction: which });
    }
    if (reducedMotion.matches) {
      panel.hidden = true;
      navigate(which, id);
    } else if (window.gsap?.fromTo) {
      showHeaderDuringSlide();
      window.gsap.killTweensOf(panel);
      window.gsap.fromTo(panel,
        { xPercent: offset, autoAlpha: 1 },
        { xPercent: 0, autoAlpha: 1, duration: slideDuration / 1000,
          ease: 'power2.inOut', overwrite: true,
          onUpdate: diagnostics ? function () { diagnostics.sample('gallery-edge', this.progress()); } : undefined,
          onComplete: () => navigate(which, id) });
    } else {
      // If GSAP fails to load, CSS still performs a timed slide and navigation.
      showHeaderDuringSlide();
      panel.style.transition = 'none';
      panel.style.transform = 'translate3d(' + offset + '%,0,0)';
      panel.style.opacity = '1';
      window.requestAnimationFrame(() => {
        if (id !== animationId || panel.hidden) return;
        window.requestAnimationFrame(() => {
          if (id !== animationId || panel.hidden) return;
          panel.style.transition = 'transform ' + slideDuration + 'ms cubic-bezier(.45,0,.55,1)';
          panel.style.transform = 'translate3d(0,0,0)';
        });
      });
      finishTimer = setTimeout(() => navigate(which, id), slideDuration + 40);
    }
  }

  function start(which, hover) {
    clear();
    direction = which;
    fromHover = hover;
    if (hover) {
      destinations[which].link.dataset.edgeState = 'counting';
      startTimer = setTimeout(() => animate(which), holdDelay);
    } else {
      animate(which);
    }
  }

  function pointerMove(event) {
    if (event.pointerType !== 'mouse' || navigating) return;
    const link = event.target?.closest?.('.gallery-navigation__link');
    const which = link === destinations.next.link ? 'next' : link === destinations.previous.link ? 'previous' : null;
    if (!which) {
      armed = true;
    }
    if (fromHover && (direction !== which || blocked())) cancelTransition();
    if (which && armed && !direction && !navigation.hidden && !reducedMotion.matches && !blocked()) {
      armed = false;
      start(which, true);
    }
  }

  function keyboard(event) {
    if (event.key === 'Escape' && cancelTransition()) {
      if (!document.fullscreenElement && !document.querySelector('dialog[open]')) event.preventDefault();
      return;
    }
    // Chromium can skip history entries created by hover-only navigation in its
    // Back/Forward browser buttons. Programmatic history traversal is not subject
    // to that intervention; preserve the standard shortcuts where the page sees them.
    if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
        (event.key === 'ArrowLeft' || event.key === 'ArrowRight') &&
        desktop.matches && !document.hidden && !document.fullscreenElement &&
        !document.querySelector('dialog[open]')) {
      event.preventDefault();
      if (!navigating) clear();
      if (event.key === 'ArrowLeft') window.history.back();
      else window.history.forward();
      return;
    }
    if (blocked(true) || navigating || event.ctrlKey || event.metaKey || event.altKey ||
        event.shiftKey || event.target?.closest?.(interactive)) return;
    const which = event.key === 'ArrowLeft' ? 'previous' : event.key === 'ArrowRight' ? 'next' : null;
    if (!which) return;
    event.preventDefault();
    start(which, false);
  }

  function interrupt() { if (!navigating) clear(); }

  for (const [which, { link }] of Object.entries(destinations)) {
    link.addEventListener('pointerleave', event => {
      if (event.pointerType !== 'mouse' || navigating) return;
      armed = true;
      if (direction === which && fromHover) cancelTransition();
    }, { passive: true });
    link.addEventListener('click', event => {
      if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      event.preventDefault();
      if (!navigating && !blocked()) start(which, false);
    });
  }

  window.addEventListener('pointermove', pointerMove, { passive: true });
  window.addEventListener('pointerout', event => {
    if (event.pointerType === 'mouse' && event.relatedTarget === null && fromHover) cancelTransition();
  }, { passive: true });
  window.addEventListener('pointerdown', () => { pressed = true; interrupt(); }, { passive: true });
  window.addEventListener('pointerup', () => { pressed = false; }, { passive: true });
  window.addEventListener('pointercancel', () => { pressed = false; interrupt(); });
  window.addEventListener('wheel', cancelTransition, { capture: true, passive: true });
  window.addEventListener('scroll', () => {
    cancelTransition();
    scheduleRailHeight();
  }, { passive: true });
  window.addEventListener('keydown', keyboard);
  window.addEventListener('blur', () => { pressed = false; interrupt(); });
  window.addEventListener('resize', () => {
    interrupt();
    sizeRails();
  });
  window.addEventListener('pagehide', () => {
    rememberDeparture();
    // Preserve the completed panel until Chrome captures the outgoing page.
    // pageshow will clear it if this document later returns from BFCache.
    if (!navigating) clear();
  });
  window.addEventListener('pageshow', event => {
    navigating = false;
    transitionEngine = undefined;
    clear();
    // History restorations may not rerun the script (BFCache). Keep the
    // stationary pointer from immediately forwarding the user again.
    const historyVisit = window.performance?.getEntriesByType?.('navigation')?.[0]?.type === 'back_forward';
    restoredFromHistory = event.persisted || historyVisit;
    if (restoredFromHistory) armed = false;
    scheduleRailHeight();
  });
  window.addEventListener('popstate', () => {
    navigating = false;
    clear();
    armed = false;
  });
  document.addEventListener('load', event => {
    if (event.target.matches?.('.shot-primary')) scheduleRailHeight();
  }, true);
  document.addEventListener('visibilitychange', interrupt);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) rememberDeparture();
  });
  document.addEventListener('fullscreenchange', interrupt);
  desktop.addEventListener?.('change', () => {
    interrupt();
    sizeRails();
    diagnostics?.state('gallery-edge', desktop.matches ? 'Ready' : 'Unavailable',
      desktop.matches ? 'Hover inside a framed rail or click it.' : 'The primary pointer changed.');
  });
  reducedMotion.addEventListener?.('change', interrupt);

  sizeRails();
  if (typeof ResizeObserver !== 'undefined') {
    // Covers header and gallery layout changes, including when the password
    // form is replaced by the unlocked gallery.
    const railLayout = new ResizeObserver(sizeRails);
    railLayout.observe(document.body);
    if (siteHeader) railLayout.observe(siteHeader);
  }

  // GSAP is used only for the edge panel; no ScrollTrigger/scroll-locking is installed.
  if (!window.gsap) {
    const script = document.createElement('script');
    script.src = new URL('../assets/vendor/gsap/3.15.1/gsap.min.js', scriptURL).href;
    script.async = true;
    document.head.append(script);
  }
}());
