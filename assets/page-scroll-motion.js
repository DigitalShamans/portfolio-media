'use strict';

(() => {
  const scroller = document.scrollingElement;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const hasGallerySmoother = Boolean(document.querySelector('#gallery-scroll-wrapper'));
  const about = document.querySelector('.portfolio-home #about-us');
  const aboutLink = document.querySelector('.portfolio-home [data-home-link="about"]');
  const aboutTakeoffDelay = .16;
  const elasticPeriod = .38;
  const elasticDuration = .98;
  let spring, sectionScroll;
  let previousTop, atBottom;

  function scrollLimit() {
    return Math.max(0, scroller.scrollHeight - scroller.clientHeight);
  }

  function scrollPosition() {
    const smoother = hasGallerySmoother ? window.ScrollSmoother?.get?.() : undefined;
    return smoother?.scrollTop() ?? scroller.scrollTop;
  }

  function isAtBottom(top) {
    const limit = scrollLimit();
    return limit > 1 && top >= limit - 1;
  }

  function syncBoundary() {
    previousTop = scrollPosition();
    atBottom = isAtBottom(previousTop);
  }

  function stopSpring() {
    spring?.cancel();
    spring = undefined;
  }

  function playSpring() {
    const content = document.querySelector('[data-page-scroll-motion]');
    if (!content?.animate) return;
    stopSpring();

    // Sample the elastic.out rebound for the bottom of the page.
    const pushTime = 140;
    const settleTime = elasticDuration * 1000;
    const duration = pushTime + settleTime;
    const frames = [{ offset: 0, translate: '0 0px', easing: 'ease-out' }];
    const samples = 80;
    for (let sample = 0; sample <= samples; sample++) {
      const progress = sample / samples;
      const remaining = progress === 1 ? 0 : 2 ** (-10 * progress) * Math.cos(progress * 2 * Math.PI / elasticPeriod);
      frames.push({ offset: (pushTime + settleTime * progress) / duration, translate: '0 ' + (-30 * remaining) + 'px' });
    }
    const animation = content.animate(frames, { duration });
    spring = animation;
    animation.onfinish = () => { if (spring === animation) spring = undefined; };
  }

  function observeBottom() {
    const top = scrollPosition();
    const reached = isAtBottom(top);
    const arrived = reached && !atBottom && top > previousTop;
    previousTop = top;
    atBottom = reached;

    if (!reached) stopSpring();
    if (arrived && !sectionScroll && !reducedMotion.matches && !document.fullscreenElement &&
        !document.querySelector('dialog[open]')) playSpring();
  }

  function stopSectionScroll() {
    if (!sectionScroll) return;
    sectionScroll.kill();
    sectionScroll = undefined;
    syncBoundary();
  }

  function resetMotion() {
    stopSpring();
    stopSectionScroll();
    syncBoundary();
  }

  function scrollToSection(section, { margin, onStart, onProgress, onComplete, onCancel } = {}) {
    resetMotion();
    const start = scroller.scrollTop;
    const offset = margin ?? (Number.parseFloat(window.getComputedStyle(section).scrollMarginTop) || 0);
    const destination = Math.max(0, Math.min(scrollLimit(), start + section.getBoundingClientRect().top - offset));
    const distance = Math.abs(destination - start);
    const gsap = window.gsap;
    onStart?.(destination);
    if (distance < 1 || !gsap || reducedMotion.matches) {
      window.scrollTo({ top: destination, behavior: 'instant' });
      syncBoundary();
      onComplete?.();
      return;
    }

    const position = { top: start };
    sectionScroll = gsap.to(position, {
      top: destination,
      duration: Math.max(.65, Math.min(1.2, Math.sqrt(distance) * .019)),
      ease: 'power4.out',
      onUpdate() {
        window.scrollTo({ top: position.top, behavior: 'instant' });
        onProgress?.(this.progress(), this.time());
      },
      onComplete() {
        sectionScroll = undefined;
        syncBoundary();
        onComplete?.();
      },
      onInterrupt: onCancel
    });
  }

  syncBoundary();
  window.addEventListener('scroll', observeBottom, { passive: true });
  if (hasGallerySmoother) document.addEventListener('gallery-scrollupdate', observeBottom);
  for (const event of ['pagehide', 'resize', 'popstate']) window.addEventListener(event, resetMotion);
  window.addEventListener('pageshow', event => {
    // Initial loading can finish during a scroll that the visitor already requested.
    if (!event.persisted && sectionScroll) return;
    resetMotion();
  });
  reducedMotion.addEventListener('change', resetMotion);
  window.addEventListener('wheel', event => {
    stopSectionScroll();
    if (event.deltaY < 0) stopSpring();
  }, { capture: true, passive: true });
  for (const event of ['pointerdown', 'keydown']) {
    window.addEventListener(event, () => {
      stopSectionScroll();
      stopSpring();
    }, { capture: true, passive: true });
  }

  if (document.getElementById('full-portfolio')) window.PortfolioPageScroll = scrollToSection;
  if (!about || !aboutLink) return;

  about.tabIndex = -1;
  aboutLink.addEventListener('click', event => {
    if (event.defaultPrevented || event.button ||
        event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;

    event.preventDefault();
    if (window.location.hash !== aboutLink.hash) {
      window.history.pushState(window.history.state, '', aboutLink.hash);
    }
    const navigation = new AbortController();
    let resolveTakeoff;
    const takeoff = new Promise(resolve => { resolveTakeoff = resolve; });
    scrollToSection(about, {
      onStart(scrollTop) {
        about.dispatchEvent(new CustomEvent('portfolio-sectionnavigate', {
          detail: { scrollTop, takeoff, signal: navigation.signal }
        }));
      },
      onProgress(_progress, elapsed) {
        if (elapsed >= aboutTakeoffDelay) resolveTakeoff(true);
      },
      onComplete() {
        about.focus({ preventScroll: true });
        resolveTakeoff(true);
      },
      onCancel() {
        navigation.abort();
        resolveTakeoff(false);
      }
    });
  });
})();
