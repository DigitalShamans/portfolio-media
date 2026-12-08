(() => {
  'use strict';

  const owner = window.frameElement;
  if (owner?.hasAttribute('data-eve-gallery-frame')) {
    window.PortfolioDiagnostics = window.parent.PortfolioDiagnostics;
    document.addEventListener('DOMContentLoaded', async () => {
      const base = document.querySelector('base') ?? document.head.appendChild(document.createElement('base'));
      base.target = '_top';
      const gallery = await window.GalleryViewer?.ready;
      owner.dispatchEvent(new CustomEvent('eve-gallery-ready', { detail: gallery }));
    }, { once: true });
    return;
  }

  const initialUrl = new URL(location.href);
  const base = document.documentElement.dataset.galleryBaseUrl ?? '';
  const galleryPath = /^\/(?:artur\/)?galleries\/[a-z0-9-]+\/$/;
  let current;
  let initialTitle;
  let background = [];
  let fullscreenObserver;

  function syncViewer() {
    const viewer = current?.document.querySelector('#viewer');
    const fullscreen = Boolean(current && document.fullscreenElement === current.frame);
    document.documentElement.toggleAttribute('data-eve-gallery-viewer-open', viewer?.open === true || fullscreen);
  }

  function supports(url) {
    return url.origin === initialUrl.origin && url.pathname.startsWith(base + '/') &&
      galleryPath.test(url.pathname.slice(base.length));
  }

  function artworkSelection(url) {
    const selection = new URLSearchParams(url.hash.slice(1));
    const reference = selection.get('artwork');
    if (selection.get('show-work') === '1' && reference) {
      return { reference, useFirst: selection.get('from-tile') === '1' };
    }
  }

  function prepareInitialArtwork() {
    const selection = artworkSelection(initialUrl);
    const navigationType = performance.getEntriesByType('navigation')[0]?.type;
    if (!document.currentScript?.hasAttribute('data-eve-gallery-navigation') || !supports(initialUrl) ||
        !selection || navigationType === 'back_forward') return;
    let fromSearch = false;
    try { fromSearch = sessionStorage.getItem('gallery-commentary:pending-arrival') === initialUrl.href; }
    catch { /* A shared artwork link can open without session storage. */ }
    const approach = navigationType === 'navigate' && (selection.useFirst || fromSearch);
    const pending = new AbortController();
    const root = document.documentElement;
    root.dataset.galleryArtworkPending = '';
    return new Promise(resolve => {
      const deadline = setTimeout(finish, 7500);
      function finish() {
        clearTimeout(deadline);
        pending.abort();
        delete root.dataset.galleryArtworkPending;
        resolve();
      }
      document.addEventListener('DOMContentLoaded', () => {
        void Promise.resolve(window.GalleryViewer?.ready).then(gallery => {
          if (initialUrl.href !== location.href) return;
          return gallery?.stageArtworkArrival?.(selection.reference, {
            approach, useFirst: selection.useFirst, signal: pending.signal,
          });
        }).then(finish, finish);
      }, { once: true, signal: pending.signal });
    });
  }

  const initialArtworkReady = prepareInitialArtwork();

  function prepare(url, signal, { stageArtwork = false } = {}) {
    if (!supports(url) || signal.aborted) return Promise.resolve(null);
    const selection = stageArtwork ? artworkSelection(url) : undefined;
    const source = new URL(url.href);
    source.hash = '';
    const frame = document.createElement('iframe');
    frame.dataset.eveGalleryFrame = '';
    if (selection) frame.dataset.eveArtworkArrival = '';
    frame.title = 'Portfolio gallery';
    frame.allowFullscreen = true;
    frame.inert = true;
    frame.setAttribute('aria-hidden', 'true');
    frame.src = source.href;

    return new Promise(resolve => {
      const timeout = setTimeout(cancel, 15000);
      function finish(view) {
        clearTimeout(timeout);
        signal.removeEventListener('abort', cancel);
        frame.removeEventListener('eve-gallery-ready', ready);
        frame.removeEventListener('load', checkDocument);
        if (!view) frame.remove();
        resolve(view);
      }

      function cancel() { finish(null); }

      async function ready(event) {
        const viewDocument = frame.contentDocument;
        const commentary = viewDocument?.querySelector('.gallery-commentary');
        const gallery = event.detail;
        if (!commentary || !gallery || viewDocument.URL !== source.href) {
          cancel();
          return;
        }
        if (selection) {
          try {
            await gallery.stageArtworkArrival?.(selection.reference, { approach: true, useFirst: selection.useFirst, signal });
          } catch { /* The gallery can still open and scroll to the artwork. */ }
          if (signal.aborted || !frame.isConnected) return;
        }
        frame.title = viewDocument.title;
        finish({ frame, document: viewDocument, window: frame.contentWindow, gallery, commentary, url: source });
      }

      function checkDocument() {
        // A missing route or a locked gallery has no embedded public renderer.
        if (!frame.contentDocument?.querySelector('script[data-eve-gallery-navigation]')) cancel();
      }

      frame.addEventListener('eve-gallery-ready', ready);
      frame.addEventListener('load', checkDocument);
      signal.addEventListener('abort', cancel, { once: true });
      document.body.append(frame);
    });
  }

  function show(view) {
    fullscreenObserver?.disconnect();
    if (!current) {
      initialTitle = document.title;
      background = [...document.body.children].filter(element => !element.inert && !element.matches(
        '.gallery-commentary-layer, .portfolio-diagnostics, [data-eve-gallery-frame]'
      ));
      for (const element of background) element.inert = true;
    }
    current?.frame.remove();
    current = view;
    document.title = view.document.title;
    document.documentElement.dataset.eveGalleryOpen = '';
    view.frame.removeAttribute('aria-hidden');
    view.frame.inert = false;
    const viewer = view.document.querySelector('#viewer');
    syncViewer();
    if (viewer) {
      fullscreenObserver = new MutationObserver(syncViewer);
      fullscreenObserver.observe(viewer, { attributes: true, attributeFilter: ['open'] });
    }
  }

  function close() {
    if (!current) return;
    fullscreenObserver?.disconnect();
    current?.frame.remove();
    current = undefined;
    for (const element of background) element.inert = false;
    background = [];
    document.title = initialTitle;
    delete document.documentElement.dataset.eveGalleryOpen;
    delete document.documentElement.dataset.eveGalleryViewerOpen;
  }

  document.addEventListener('fullscreenchange', syncViewer);
  window.EveGalleryNavigation = { supports, prepare, show, close, initialUrl, initialArtworkReady,
    get current() { return current; } };
})();
