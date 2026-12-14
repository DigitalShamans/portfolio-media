(() => {
  'use strict';

  if (window.frameElement?.hasAttribute('data-eve-gallery-frame')) return;
  const dock = document.querySelector('.gallery-commentary');
  if (!dock) return;
  const trigger = dock.querySelector('.gallery-commentary__trigger');
  const launcher = dock.querySelector('.gallery-commentary__launcher') ?? trigger;
  const panel = dock.querySelector('.gallery-commentary__panel');
  const panelBody = panel.querySelector('.gallery-commentary__body');
  const panelDialogue = panelBody.querySelector('.gallery-commentary__dialogue');
  const panelToggle = panel.querySelector('.gallery-commentary__toggle');
  const panelTitle = panelToggle?.querySelector('.gallery-commentary__title');
  const heading = panel.querySelector('h2');
  const invitation = panel.querySelector('.gallery-commentary__invitation');
  const fullPortfolio = invitation && document.getElementById('full-portfolio');
  const subject = panel.querySelector('.gallery-commentary__subject');
  const note = panelDialogue.querySelector('.gallery-commentary__note');
  const projectLinks = panelDialogue.querySelector('.gallery-commentary__project-links');
  const questions = panelDialogue.querySelector('.gallery-commentary__questions');
  const explore = panel.querySelector('.gallery-commentary__explore');
  const searchForm = panel.querySelector('.gallery-commentary__search');
  const fallbackGalleries = JSON.parse(searchForm.dataset.fallbackGalleries ?? '[]');
  const locationBack = searchForm.querySelector('.gallery-commentary__location-back');
  const searchInput = panel.querySelector('.gallery-commentary__search-input');
  const searchStatus = panel.querySelector('.gallery-commentary__search-status');
  const searchBack = panel.querySelector('.gallery-commentary__search-back');
  const initialRestore = document.querySelector('.gallery-commentary-restore');
  let restore = initialRestore;
  const voice = dock.dataset.voice;
  const restart = panel.querySelector('.gallery-commentary__restart');
  const initialPage = readPage(dock);
  let { galleryTitle, staticPage, about, project, dialogueEnabled, pageKey, localArtworks, notesById, notesByFilename } = initialPage;
  if (!project?.note) return;
  const commentaryScript = document.currentScript?.src;
  enableChristmasIcon(commentaryScript);
  const initialLogoRestore = attachLogoRestore();
  let logoRestore = initialLogoRestore;
  const galleryLanding = { x: 0, y: 0, belowGalleryHome: true };
  const navigationType = performance.getEntriesByType('navigation')[0]?.type;
  const reload = navigationType === 'reload';
  const { hide: hideGreeting, show: showGreeting, hideAfter: hideGreetingAfter,
    hasGreeted } = enableIconGreetings(reload, () => {
    if (mode === 'opening' && panelTitle.dataset.openingTitle) {
      updatePanelHeader();
      placeDock();
    }
  });
  const { place: placeDock, placeAt: placeDockAt, flyTo: flyDockTo, crossGallery, followArtwork, getPosition: dockPosition,
    flyBetweenDockAndLogo, flyToAbout, stopFlight, snapshotFlight: snapshotDockFlight, resumeFlight: resumeDockFlight,
    manualPlacement: manualDockPlacement, isMoving: dockIsMoving } = enableDockMovement();
  const watchMagneticHover = enableMagneticHover(commentaryScript);

  const visitKey = 'gallery-commentary:' + voice;
  const searchDraftKey = visitKey + ':search-draft';
  const fallbackKey = visitKey + ':last-fallback';
  const dismissalKey = 'gallery-commentary:dismissed';
  const arrivalKey = 'gallery-commentary:pending-arrival';
  const arrivalFlightKey = arrivalKey + ':flight';
  let mode = 'collapsed';
  let activeProject = project;
  let exploredPortfolio = false;
  let timer;
  let displayed;
  let conversation;
  let topicCatalogue;
  let searchDraft = '';
  const metadata = typeof PortfolioMetadata === 'undefined' ? undefined : PortfolioMetadata;
  const noArtworks = {};
  const noTopics = [];
  let searchRequest = 0;
  let lastFallback;
  try { lastFallback = sessionStorage.getItem(fallbackKey); }
  catch { /* The open page can still remember the last fallback. */ }

  function readPage(element) {
    const data = JSON.parse(element.dataset.commentary) ?? {};
    const context = data.context ?? data[voice];
    const notesById = new Map();
    const notesByFilename = new Map();
    const localArtworks = [];
    for (const artwork of data.artworks ?? []) {
      const artworkContext = artwork.context ?? artwork[voice];
      if (!artworkContext?.note) continue;
      const text = { ...artworkContext, label: artwork.label };
      if (artwork.artworkId) notesById.set(artwork.artworkId, text);
      else if (artwork.image) notesByFilename.set(artwork.image, text);
      const reference = artwork.artworkId ?? artwork.image;
      if (reference && artwork.label) localArtworks.push({ reference, title: artwork.label, context: text });
    }
    return {
      galleryTitle: element.ownerDocument.querySelector('.gallery-content .intro h1')?.textContent.trim(),
      staticPage: element.hasAttribute('data-commentary-page'),
      about: element.dataset.commentaryAbout ? JSON.parse(element.dataset.commentaryAbout) : null,
      dialogueEnabled: Boolean(restart) && element.hasAttribute('data-dialogue'),
      pageKey: element.dataset.commentaryPage,
      project: context?.note ? context : {
        label: element.dataset.galleryTitle,
        note: element.dataset.galleryDescription || element.dataset.galleryTitle,
      },
      localArtworks, notesById, notesByFilename
    };
  }

  function enableChristmasIcon(scriptUrl) {
    // Keep the Christmas icon through 12 January in Athens.
    const expiresAt = Date.parse('2027-01-13T00:00:00+02:00');
    if (!scriptUrl || Date.now() >= expiresAt) return;

    const icon = new Image();
    icon.addEventListener('load', () => {
      const root = document.documentElement;
      const maxTimerDelay = 2 ** 31 - 1;
      let expiryTimer;

      function updateIcon() {
        clearTimeout(expiryTimer);
        const remaining = expiresAt - Date.now();
        root.toggleAttribute('data-eve-christmas', remaining > 0);
        if (remaining > 0) expiryTimer = setTimeout(updateIcon, Math.min(remaining, maxTimerDelay));
      }

      updateIcon();
      window.addEventListener('pageshow', updateIcon);
      document.addEventListener('visibilitychange', updateIcon);
    }, { once: true });
    icon.src = new URL('eve-christmas-2026.webp', scriptUrl).href;
  }

  function enableMagneticHover(scriptUrl) {
    if (!scriptUrl || new URLSearchParams(location.search).get('eve-magnet') !== '1') return;
    const hover = window.matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)');
    if (!hover.matches) return;
    const radius = 62;
    const icons = [trigger, panelToggle].map(button => button?.querySelector('.gallery-commentary__robot'));
    let visual;
    let pulling = false;
    let frame;
    let pointer;

    if (!window.gsap) {
      const src = new URL('vendor/gsap/3.15.1/gsap.min.js', scriptUrl).href;
      if (![...document.scripts].some(script => script.src === src)) {
        const script = document.createElement('script');
        script.src = src;
        document.head.append(script);
      }
    }

    function release() {
      if (!pulling) return;
      pulling = false;
      window.gsap.to(visual, {
        x: 0, y: 0, rotation: 0, duration: .68, ease: 'elastic.out(1, .48)',
        overwrite: 'auto', clearProps: 'transform'
      });
    }

    function reset() {
      cancelAnimationFrame(frame);
      frame = undefined;
      if (!visual) return;
      window.gsap.killTweensOf(visual);
      window.gsap.set(visual, { clearProps: 'transform' });
      visual = undefined;
      pulling = false;
    }

    function move() {
      frame = undefined;
      if (!hover.matches || dock.hidden || dock.inert || dockIsMoving()) {
        reset();
        return;
      }
      const icon = icons[panel.hidden ? 0 : 1];
      const rect = icon?.getBoundingClientRect();
      if (!rect?.width || !rect.height) return reset();
      const dx = pointer.x - rect.left - rect.width / 2;
      const dy = pointer.y - rect.top - rect.height / 2;
      const distance = Math.hypot(dx, dy);
      if (distance >= radius) return release();

      const target = icon.querySelector('.gallery-commentary__robot-visual');
      if (!target) return;
      if (visual && visual !== target) reset();
      visual = target;
      pulling = true;
      const pull = .34 * (1 - (distance / radius) ** 2);
      window.gsap.to(visual, {
        x: dx * pull, y: dy * pull, rotation: dx * pull * .8, duration: .26,
        ease: 'power3.out', overwrite: 'auto'
      });
    }

    function watch(view, signal) {
      const options = { passive: true, signal };
      view.addEventListener('pointermove', event => {
        if (event.pointerType !== 'mouse' || event.buttons || !window.gsap) return;
        const bounds = view.frameElement?.getBoundingClientRect();
        pointer = { x: event.clientX + (bounds?.left ?? 0), y: event.clientY + (bounds?.top ?? 0) };
        frame ??= requestAnimationFrame(move);
      }, options);
      view.addEventListener('pointerout', event => {
        if (event.relatedTarget) return;
        cancelAnimationFrame(frame);
        frame = undefined;
        release();
      }, options);
      view.addEventListener('pointerdown', reset, { ...options, capture: true });
    }

    watch(window);
    window.addEventListener('blur', reset);
    window.addEventListener('pagehide', reset);
    hover.addEventListener('change', reset);
    new MutationObserver(reset).observe(dock, {
      attributeFilter: ['hidden', 'data-mode', 'data-flying', 'data-dragging', 'data-logo-flight']
    });
    return watch;
  }

  function attachLogoRestore(viewDocument = document, signal) {
    const brand = viewDocument.querySelector('.site-brand');
    const button = viewDocument.querySelector('.gallery-commentary-logo-restore');
    if (!brand || !button) return;
    const header = brand.parentElement;
    const navigation = header.querySelector('.site-nav');
    const studio = brand.classList.contains('site-brand--studio');
    brand.after(button);

    function placeLogoRestore() {
      // The studio mark has room under “Digital”, to the left of “Shamans”.
      let x = brand.offsetLeft + brand.offsetWidth * .18;
      let y = brand.offsetTop + (studio ? brand.offsetHeight * .78 : brand.offsetHeight + 14);
      const halfWidth = button.offsetWidth / 2;
      const halfHeight = button.offsetHeight / 2;
      if (navigation && x + halfWidth > navigation.offsetLeft &&
          x - halfWidth < navigation.offsetLeft + navigation.offsetWidth &&
          y + halfHeight > navigation.offsetTop && y - halfHeight < navigation.offsetTop + navigation.offsetHeight) {
        if (studio) y = navigation.offsetTop - halfHeight - 2;
        else x = navigation.offsetLeft - halfWidth - 4;
      }
      button.style.left = x + 'px';
      button.style.top = y + 'px';
    }

    placeLogoRestore();
    const resize = new ResizeObserver(placeLogoRestore);
    resize.observe(brand);
    resize.observe(header);
    if (navigation) resize.observe(navigation);
    signal?.addEventListener('abort', () => resize.disconnect(), { once: true });
    return button;
  }

  function galleryWindow() {
    return window.EveGalleryNavigation?.current?.window ?? window;
  }

  function enableDockMovement() {
    const storageKey = 'gallery-commentary:position';
    const margin = 12;
    const artworkInset = 8;
    const flickSampleWindow = 90;
    const viewport = window.visualViewport;
    const nudge = { ArrowLeft: [-24, 0], ArrowRight: [24, 0], ArrowUp: [0, -24], ArrowDown: [0, 24] };
    const flightColumns = [.06, .42, .76];
    const flightRows = [.18, .50, .87];
    // Takeoff and approach offsets in viewport units, ordered left to right and top to bottom.
    const flightProfiles = [
      [[.085, -.015, .07, .06], [-.035, -.16, .23, 0], [-.135, .17, .50, .455]],
      [[.18, -.055, .15, .144], [-.194, -.134, .112, .125], [-.136, -.428, .47, 0]],
      [[.265, -.05, .40, .26], [-.378, -.103, -.025, .32], [-.061, -.392, .40, 0]]
    ];
    let position;
    let lastManualPlacement;
    let flight;
    let glideFrame;
    let galleryAnchor;
    let galleryFlight;
    let galleryVerticalStep = 1;
    let gesture;
    let pendingTap;
    let handledTap;
    let suppressPointerClick = false;

    function viewportBounds() {
      const { clientWidth, clientHeight } = document.documentElement;
      return {
        left: viewport?.offsetLeft ?? 0,
        top: viewport?.offsetTop ?? 0,
        width: Math.min(clientWidth, viewport?.width ?? clientWidth),
        height: Math.min(clientHeight, viewport?.height ?? clientHeight)
      };
    }

    function fitDockPoint(point, rect, { left, top, width, height }) {
      return {
        x: Math.max(left + margin, Math.min(point.x, left + width - rect.width - margin)),
        y: Math.max(top + margin, Math.min(point.y, top + height - rect.height - margin)),
      };
    }

    function artworkPoint(anchor, panelWidth) {
      const { left, right, top, height } = anchor.element.getBoundingClientRect();
      return {
        x: anchor.right ? right - artworkInset - panelWidth : left + artworkInset,
        y: top + height * anchor.fraction,
      };
    }

    function galleryLandingBand(panel, bounds) {
      const room = Math.max(0, bounds.height - panel.height - margin * 2);
      const inset = Math.min(96, room * .15);
      const upper = bounds.top + margin + inset;
      return { upper, lower: upper + room - inset * 2 };
    }

    function place() {
      const bounds = viewportBounds();
      const { left, top, width, height } = bounds;
      const belowHome = position?.belowGalleryHome && !galleryAnchor && !galleryFlight;
      const home = belowHome ? galleryWindow().document?.querySelector('.gallery-home') : undefined;
      const topInset = belowHome ? Math.max(76, (home?.getBoundingClientRect().bottom ?? 0) - top + margin) : margin;
      const maxWidth = Math.max(1, width - margin * 2);
      const maxHeight = Math.max(1, height - topInset - margin);
      dock.style.setProperty('--commentary-max-width', maxWidth + 'px');
      dock.style.setProperty('--commentary-max-height', maxHeight + 'px');
      dock.style.setProperty('--commentary-visible-bottom',
        Math.max(0, document.documentElement.clientHeight - top - height) + 'px');
      if (!position || !width || !height || !dock.offsetWidth) return;
      dock.dataset.positioned = '';
      const rect = dock.getBoundingClientRect();
      const point = galleryFlight?.point ?? (galleryAnchor ? artworkPoint(galleryAnchor, rect.width) : {
        x: left + position.x * width,
        y: top + (belowHome ? topInset : position.y * (position.alignY ? height - rect.height : height)),
      });
      if (galleryAnchor && !galleryFlight) {
        const { upper, lower } = galleryLandingBand(rect, bounds);
        point.y = Math.max(upper, Math.min(point.y, lower));
      }
      const { x, y } = fitDockPoint(point, rect, bounds);
      dock.style.setProperty('--commentary-left', x + 'px');
      dock.style.setProperty('--commentary-top', y + 'px');
      return { x: (x - left) / width, y: (y - top) / height };
    }

    function moveTo(x, y) {
      const { left, top, width, height } = viewportBounds();
      if (!width || !height) return;
      flight?.animation.cancel();
      finishGalleryFlight(false);
      watchArtwork(undefined);
      position = { x: (x - left) / width, y: (y - top) / height };
      position = place() ?? position;
    }

    function placeAt(next) {
      stopGlide();
      flight?.animation.cancel();
      finishGalleryFlight(false);
      watchArtwork(undefined);
      position = next;
      if (!position) delete dock.dataset.positioned;
      return place();
    }

    function flightPath(from, to, { left, top, width, height }, distance) {
      const clamp = (value, min, max) => Math.max(min, Math.min(value, max));
      const mix = (start, end, amount) => start.map((value, i) => value + (end[i] - value) * amount);
      function blendAt(anchors, position) {
        const index = Number(position >= anchors[1]);
        const progress = clamp((position - anchors[index]) / (anchors[index + 1] - anchors[index]), 0, 1);
        return [index, progress * progress * (3 - 2 * progress)];
      }

      const [column, across] = blendAt(flightColumns, (from.left - left) / width);
      const [row, down] = blendAt(flightRows, (from.top - top) / height);
      const upper = mix(flightProfiles[row][column], flightProfiles[row][column + 1], across);
      const lower = mix(flightProfiles[row + 1][column], flightProfiles[row + 1][column + 1], across);
      const [launchX, launchY, approachX, approachY] = mix(upper, lower, down);
      const bend = Math.min(1, distance / (Math.min(width, height) * .32));
      const keepXVisible = x => clamp(x, left + margin, left + width - from.width - margin);
      const keepYVisible = y => clamp(y, top + margin, top + height - from.height - margin);
      const takeoffX = keepXVisible(from.left + launchX * width * bend) - to.left;
      const takeoffY = keepYVisible(from.top + launchY * height * bend) - to.top;
      const landingX = keepXVisible(to.left + approachX * width * bend) - to.left;
      const landingY = keepYVisible(to.top + approachY * height * bend) - to.top;
      const dx = from.left - to.left;
      const dy = from.top - to.top;
      const { samples, pathLength } = sampleFlightPath(
        { x: dx, y: dy }, { x: takeoffX, y: takeoffY }, { x: landingX, y: landingY }
      );
      const keyframes = samples.map(({ x, y, offset }) => ({ translate: `${x}px ${y}px`, offset }));
      return { keyframes, duration: Math.round(300 + 820 * pathLength / Math.hypot(width, height)) };
    }

    function sampleFlightPath(start, launch, approach, end = { x: 0, y: 0 }) {
      // Space the samples by distance so the easing controls speed along the curve.
      const segments = 24;
      let previousX = start.x;
      let previousY = start.y;
      let pathLength = 0;
      const samples = Array.from({ length: segments + 1 }, (_, index) => {
        const t = index / segments;
        const u = 1 - t;
        const origin = u ** 3;
        const takeoff = 3 * u ** 2 * t;
        const landing = 3 * u * t ** 2;
        const x = origin * start.x + takeoff * launch.x + landing * approach.x + t ** 3 * end.x;
        const y = origin * start.y + takeoff * launch.y + landing * approach.y + t ** 3 * end.y;
        pathLength += Math.hypot(x - previousX, y - previousY);
        previousX = x;
        previousY = y;
        return { x, y, distance: pathLength };
      });
      return {
        samples: samples.map(({ x, y, distance }) => ({ x, y, offset: distance / pathLength })),
        pathLength,
      };
    }

    function aboutFlightPath(from, to, { left, top, width, height }, distance) {
      const start = { x: from.left, y: from.top };
      const end = { x: to.left, y: to.top };
      const horizontal = start.x - end.x;
      const bow = Math.min(width * .059, distance * .31);
      const dy = end.y - start.y;
      const approach = { x: Math.max(left + margin, end.x - bow), y: end.y - dy * .06 };
      let curves = [[start, { x: Math.max(left + margin, start.x - bow * .55), y: start.y + dy * .28 }, approach, end]];
      if (start.x > left + width * .50 && horizontal > width * .25) {
        // Descend on the right, turn under the copy, then rise along the left gutter.
        const flightHeight = panel.hidden ? from.height : searchForm.getBoundingClientRect().bottom - end.y;
        const floor = Math.min(top + height * .88, top + height - flightHeight - margin);
        // Blend into an inward bank as the room to descend runs out.
        const descent = floor - start.y;
        const bank = 1 - Math.min(1, Math.max(0, descent) / (height * .14));
        const drop = descent - height * .05 * bank;
        const inward = horizontal * .18 * bank;
        const bend = { x: start.x - inward, y: start.y + drop * .56 };
        const bottom = { x: end.x + horizontal * .42, y: start.y + drop };
        const swing = Math.min(horizontal * .065, Math.max(0, left + width - from.width - margin - start.x)) * (1 - bank);
        const turn = swing + inward * .28;
        const across = horizontal * .22;
        curves = [
          [start, { x: start.x + swing - inward * .36, y: start.y + drop * .13 },
            { x: bend.x + turn, y: bend.y - drop * .20 }, bend],
          [bend, { x: bend.x - turn, y: bend.y + drop * .20 },
            { x: bottom.x + across, y: bottom.y }, bottom],
          [bottom, { x: bottom.x - across, y: bottom.y },
            { x: approach.x, y: end.y + (bottom.y - end.y) * .28 }, end],
        ];
      }

      const offsets = point => ({ x: point.x - end.x, y: point.y - end.y });
      const segments = curves.map(curve => sampleFlightPath(...curve.map(offsets))).filter(segment => segment.pathLength > 0);
      const length = segments.reduce((sum, segment) => sum + segment.pathLength, 0);
      let traveled = 0;
      const keyframes = segments.flatMap(({ samples, pathLength }, index) => {
        const frames = samples.slice(index ? 1 : 0).map(({ x, y, offset }) => ({
          translate: `${x}px ${y}px`, offset: (traveled + offset * pathLength) / length,
        }));
        traveled += pathLength;
        return frames;
      });
      return { keyframes, duration: Math.round(420 + 1120 * length / Math.hypot(width, height)) };
    }

    function canFly() {
      return dock.animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }

    function flyTo(destination, direction = 'normal', path = flightPath, from = dock.getBoundingClientRect()) {
      placeAt(destination);
      const to = dock.getBoundingClientRect();
      const bounds = viewportBounds();
      const distance = Math.hypot(from.left - to.left, from.top - to.top);
      if (distance < 1 || !bounds.width || !bounds.height || !canFly()) return true;

      // Move the layout to the destination first, then animate the visual offset in viewport pixels.
      return playFlight({ ...path(from, to, bounds, distance), direction });
    }

    function flyToAbout(section, scrollTop = window.scrollY ?? 0, from) {
      const heading = section.querySelector('#about-title').getBoundingClientRect();
      // Aim where the heading will be after scrolling and its entrance reveal.
      const content = section.querySelector('.about-content');
      const transform = content && window.getComputedStyle(content).transform;
      const revealOffset = transform && transform !== 'none' ? new DOMMatrixReadOnly(transform).m42 : 0;
      const headingTop = heading.top - revealOffset + (window.scrollY ?? 0) - scrollTop;
      const { left, top, width, height } = viewportBounds();
      const scale = dock.getBoundingClientRect().width / dock.offsetWidth;
      const panelWidth = Number.parseFloat(window.getComputedStyle(panel).inlineSize) * scale;
      const gutter = heading.left - panelWidth - 2 * margin;
      const sectionLeft = section.getBoundingClientRect().left;
      const beside = gutter >= left + margin;
      const x = beside ? Math.min(sectionLeft, gutter) : sectionLeft;
      const y = beside ? (headingTop + 6 - top) / height : 1;
      return flyTo({ x: (x - left) / width, y, alignY: !beside }, 'normal', aboutFlightPath, from);
    }

    function stopFlight() {
      if (!flight) return;
      const { left, top } = dock.getBoundingClientRect();
      moveTo(left, top);
    }

    async function flyBetweenDockAndLogo(direction) {
      const robot = trigger.querySelector('.gallery-commentary__robot');
      if (!logoRestore || !robot || !canFly()) return;
      const { left, top, width, height } = viewportBounds();
      const mark = logoRestore.getBoundingClientRect();
      if (!width || !height || !mark.width || !mark.height || mark.bottom <= top || mark.top >= top + height) return;
      const from = dock.getBoundingClientRect();
      const icon = robot.getBoundingClientRect();
      const x = mark.left + mark.width / 2;
      const y = mark.top + mark.height / 2;
      const previousPosition = position;
      const previousAnchor = galleryAnchor;
      try {
        return await flyTo({
          x: (from.left + x - icon.left - icon.width / 2 - left) / width,
          y: (from.top + y - icon.top - icon.height / 2 - top) / height,
        }, direction);
      } finally {
        position = previousPosition;
        watchArtwork(previousAnchor);
        if (!position) delete dock.dataset.positioned;
      }
    }

    function galleryCrossingPath(from, to, { top, width, height }, distance, jump) {
      const horizontal = to.left - from.left;
      const vertical = to.top - from.top;
      const bend = Math.sign(vertical) * Math.min(height * .18, Math.abs(vertical) * .48);
      const floor = top + height - Math.max(from.height, to.height) - margin;
      const visibleY = y => Math.max(top + margin, Math.min(y, floor)) - to.top;
      let launchY = jump ? from.top + vertical * .77 : from.top - bend;
      let approachY = jump ? to.top + bend : to.top - vertical * .30;
      if (Math.abs(vertical) < Math.min(100, height * .16)) {
        // A level target still gets a deliberate arc, toward the side with room.
        const above = Math.min(from.top, to.top) - top - margin;
        const below = floor - Math.max(from.top, to.top);
        const bow = Math.min(132, height * .21, Math.max(above, below)) * (above >= below ? -1 : 1);
        launchY = from.top + bow;
        approachY = to.top + bow;
      }
      // The hop springs vertically. The glide banks away from the destination before turning in.
      const launch = {
        x: (jump ? -.92 : -.42) * horizontal,
        y: visibleY(launchY),
      };
      const approach = {
        x: (jump ? -.32 : -.06) * horizontal,
        y: visibleY(approachY),
      };
      const { samples } = sampleFlightPath({ x: -horizontal, y: -vertical }, launch, approach);
      const duration = jump ? 340 + 340 * distance / width : 860 + 740 * distance / width;
      return { samples, duration: Math.round(duration) };
    }

    function landingOnArtwork(artworks, right, row, panel, bounds, lead, preferredY) {
      const { upper, lower } = galleryLandingBand(panel, bounds);
      const wantedY = preferredY ?? upper + (lower - upper) * (.14 + row * .36);
      let anchor;
      let distance = Infinity;
      for (const element of artworks) {
        const { top, bottom, height } = element.getBoundingClientRect();
        const inset = Math.min(artworkInset, height / 4);
        const first = Math.max(upper, top + inset - lead);
        const last = Math.min(lower, bottom - inset - lead);
        if (!height || first > last) continue;
        const y = Math.max(first, Math.min(wantedY, last));
        if (Math.abs(wantedY - y) >= distance) continue;
        distance = Math.abs(wantedY - y);
        anchor = { element, right, row, fraction: (y + lead - top) / height };
      }
      return anchor;
    }

    function watchArtwork(anchor) {
      if (anchor?.element !== galleryAnchor?.element) {
        if (galleryAnchor) dockResize.unobserve(galleryAnchor.element);
        if (anchor) dockResize.observe(anchor.element);
      }
      galleryAnchor = anchor;
    }

    function followArtwork() {
      if (galleryAnchor && !galleryFlight) place();
    }

    function updateFlightAppearance() {
      if (flight || galleryFlight) dock.dataset.flying = '';
      else delete dock.dataset.flying;
    }

    function finishGalleryFlight(landed) {
      if (!galleryFlight) return;
      cancelAnimationFrame(galleryFlight.frame);
      const { resolve } = galleryFlight;
      galleryFlight = undefined;
      updateFlightAppearance();
      if (landed) place();
      resolve(landed);
    }

    function crossGallery(jump, artworks, scrollLead = () => 0) {
      if (flight || galleryFlight || gesture || glideFrame !== undefined || !dock.offsetWidth ||
          document.activeElement === searchInput || !canFly()) return false;
      const bounds = viewportBounds();
      const { left, top, width, height } = bounds;
      const from = dock.getBoundingClientRect();
      if (width - from.width <= margin * 2 + 1 || height - from.height <= margin * 2 + 1) return false;
      const right = galleryAnchor ? !galleryAnchor.right : from.left + from.width / 2 <= left + width / 2;
      const travelY = Math.max(1, height - from.height - margin * 2);
      const row = galleryAnchor?.row ?? Math.max(0, Math.min(2, Math.round(2 * (from.top - top - margin) / travelY)));
      // Reverse vertical travel at the top and bottom, passing through the middle.
      if (row !== 1) galleryVerticalStep = 1 - row;
      const landingRow = row + galleryVerticalStep;
      let lead = scrollLead(jump ? 500 : 1200);
      const candidates = artworks();
      let anchor = landingOnArtwork(candidates, right, landingRow, from, bounds, lead);
      if (!anchor && lead) {
        lead = 0;
        anchor = landingOnArtwork(candidates, right, landingRow, from, bounds, lead);
      }
      if (!anchor) return false;
      const landing = artworkPoint(anchor, from.width);
      landing.y -= lead;
      landing.x = fitDockPoint(landing, from, bounds).x;
      const distance = Math.hypot(landing.x - from.left, landing.y - from.top);
      if (distance < 1) return false;
      const to = { left: landing.x, top: landing.y, height: from.height };
      const { samples, duration } = galleryCrossingPath(from, to, bounds, distance, jump);
      position = { x: Number(right), y: anchor.row / 2, alignY: true };
      watchArtwork(anchor);
      const started = performance.now();
      let lastTime = started;
      let lastScroll = galleryWindow().scrollY ?? 0;
      let nextTargetCheck = started;
      const aim = { ...landing };
      return new Promise(resolve => {
        const movement = { point: { x: from.left, y: from.top }, resolve };
        galleryFlight = movement;
        updateFlightAppearance();
        function advance(now) {
          if (!dock.offsetWidth) {
            finishGalleryFlight(false);
            return;
          }
          const elapsed = Math.max(0, now - started);
          const time = Math.min(1, elapsed / duration);
          const panel = dock.getBoundingClientRect();
          const view = viewportBounds();
          const { upper, lower } = galleryLandingBand(panel, view);
          const lead = scrollLead(Math.max(0, duration - elapsed));
          let target = artworkPoint(anchor, panel.width);
          target.y -= lead;
          if ((target.y < upper - 2 || target.y > lower + 2) && now >= nextTargetCheck) {
            nextTargetCheck = now + 90;
            const replacement = landingOnArtwork(artworks(), right, landingRow, panel, view, lead);
            if (replacement) {
              anchor = replacement;
              watchArtwork(anchor);
              target = artworkPoint(anchor, panel.width);
              target.y -= lead;
            }
          }
          target = fitDockPoint(target, panel, view);
          target.y = Math.max(upper, Math.min(target.y, lower));
          // Carry the aim with scroll immediately and ease changes of destination.
          const scroll = galleryWindow().scrollY ?? 0;
          const blend = 1 - Math.exp(-(now - lastTime) / 72);
          aim.y -= scroll - lastScroll;
          aim.x += (target.x - aim.x) * blend;
          aim.y += (target.y - aim.y) * blend;
          aim.y = Math.max(upper, Math.min(aim.y, lower));
          lastTime = now;
          lastScroll = scroll;
          const close = Math.hypot(target.x - aim.x, target.y - aim.y) <= 3;
          if (time === 1 && (close || elapsed >= duration + 260)) {
            if (!close) {
              const nearby = landingOnArtwork(artworks(), right, landingRow, panel, view, 0, aim.y);
              if (nearby) watchArtwork(nearby);
            }
            finishGalleryFlight(true);
            return;
          }
          const progress = time * time * (3 - 2 * time);
          const next = samples.findIndex((sample, index) => index > 0 && sample.offset >= progress);
          const [a, b] = [samples[next - 1], samples[next]];
          const t = (progress - a.offset) / (b.offset - a.offset);
          // Keep the takeoff arc while blending toward the incoming artwork.
          movement.point = {
            x: landing.x + a.x + (b.x - a.x) * t + (aim.x - landing.x) * progress ** 2,
            y: landing.y + a.y + (b.y - a.y) * t + (aim.y - landing.y) * progress ** 2,
          };
          place();
          movement.frame = requestAnimationFrame(advance);
        }
        movement.frame = requestAnimationFrame(advance);
      });
    }

    async function playFlight({ keyframes, duration, elapsed = 0, direction = 'normal' }) {
      const animation = dock.animate(keyframes, { duration, easing: 'ease-in-out', direction });
      if (elapsed) animation.currentTime = elapsed;
      flight = { animation, keyframes, duration, direction };
      updateFlightAppearance();
      try {
        await animation.finished;
        return true;
      } catch {
        return false;
      } finally {
        if (flight?.animation === animation) {
          flight = undefined;
          updateFlightAppearance();
        }
      }
    }

    function snapshotFlight() {
      if (flight?.animation.playState !== 'running') return;
      const { animation, keyframes, duration, direction } = flight;
      const elapsed = animation.currentTime ?? 0;
      if (elapsed < duration) return { keyframes, duration, elapsed, direction };
    }

    function resumeFlight(snapshot) {
      if (!snapshot) return;
      const { keyframes, duration, elapsed } = snapshot;
      if (Array.isArray(keyframes) && Number.isFinite(duration) && elapsed >= 0 && elapsed < duration && canFly()) {
        return playFlight(snapshot);
      }
    }

    function manualPlacement() {
      try {
        const saved = JSON.parse(localStorage.getItem(storageKey));
        if (saved && [saved.x, saved.y].every(value => Number.isFinite(value) && value >= 0 && value <= 1) &&
            (saved.revision ?? 0) >= (lastManualPlacement?.revision ?? 0)) return saved;
      } catch { /* Use the latest placement known to this page. */ }
      return lastManualPlacement;
    }

    function save() {
      const previousRevision = manualPlacement()?.revision ?? 0;
      lastManualPlacement = { ...position, revision: Math.max(Date.now(), previousRevision + 1) };
      try { localStorage.setItem(storageKey, JSON.stringify(lastManualPlacement)); }
      catch { /* The position is still available on this page. */ }
    }

    function stopGlide() {
      if (glideFrame === undefined) return;
      cancelAnimationFrame(glideFrame);
      glideFrame = undefined;
      save();
    }

    function measureFlick(first, last, releasedAt, minDistance, minSpeed) {
      const dx = last.x - first.x;
      const dy = last.y - first.y;
      const distance = Math.hypot(dx, dy);
      // Include time spent slowing down before release in the speed estimate.
      const speed = distance / Math.max(12, releasedAt - first.time);
      if (distance >= minDistance && speed >= minSpeed) return { dx, dy, distance, speed };
    }

    function glideFromRelease(samples, { clientX, clientY, timeStamp: releasedAt, pointerType }) {
      const last = samples.at(-1);
      const releaseDelay = releasedAt - last.time;
      if (!position || releaseDelay > 65 ||
          window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;

      const desktop = pointerType !== 'touch' && window.matchMedia('(hover: hover) and (pointer: fine)').matches;
      let motion = measureFlick(samples[0], last, releasedAt, 16, .7);
      if (!motion && desktop && releaseDelay <= 32) {
        // A brief burst can happen after the pointer has been moving slowly, including on the release itself.
        const end = clientX === last.x && clientY === last.y ? last : { x: clientX, y: clientY, time: releasedAt };
        const first = samples.find(sample => sample.time >= last.time - 60 && sample.time < end.time) ?? end;
        motion = measureFlick(first, end, releasedAt, 6, .4);
      }
      if (!motion) return false;

      const { dx, dy, distance, speed } = motion;
      const launchSpeed = Math.min(2.4, speed);
      const duration = 300 + 110 * launchSpeed;
      const travel = launchSpeed * duration / 3 * (desktop ? .125 : 1);
      const { left, top } = dock.getBoundingClientRect();
      const started = performance.now();
      function glide(now) {
        if (!dock.offsetWidth) {
          stopGlide();
          return;
        }
        const progress = Math.max(0, Math.min(1, (now - started) / duration));
        const offset = travel * (1 - (1 - progress) ** 3);
        const previous = position;
        moveTo(left + offset * dx / distance, top + offset * dy / distance);
        if (progress === 1 || (progress > 0 && position.x === previous.x && position.y === previous.y)) stopGlide();
        else glideFrame = requestAnimationFrame(glide);
      }
      glideFrame = requestAnimationFrame(glide);
      return true;
    }

    function restorePosition() {
      const saved = manualPlacement();
      if (saved) {
        watchArtwork(undefined);
        position = { x: saved.x, y: saved.y };
      }
      place();
    }

    dock.addEventListener('pointerdown', event => {
      if (!event.isPrimary || event.button !== 0 || gesture) return;
      stopGlide();
      cancelAnimationFrame(pendingTap);
      handledTap = undefined;
      suppressPointerClick = false;
      if (event.target === searchInput) return;
      const { left, top, height } = dock.getBoundingClientRect();
      const touch = event.pointerType === 'touch';
      const control = touch ? event.target.closest('button:not(:disabled), summary') : null;
      const touchToggle = !!control && (control === trigger || control === panelToggle);
      const icon = touchToggle ? event.target.closest('.gallery-commentary__robot') : null;
      gesture = {
        id: event.pointerId, x: event.clientX, y: event.clientY, left, top,
        started: event.timeStamp,
        scrollTop: panelBody.scrollTop,
        scrollScale: dock.offsetHeight && height ? dock.offsetHeight / height : 1,
        scrollable: touch && panelBody.contains(event.target) && panelBody.scrollHeight > panelBody.clientHeight + 1,
        control, touchToggle, dragDistance: touchToggle ? 10 : 6
      };
      if (icon) {
        gesture.greetingTimer = setTimeout(() => {
          if (!showGreeting(icon)) return;
          const { left, top } = dock.getBoundingClientRect();
          Object.assign(gesture, { action: 'greeting', left, top });
          suppressPointerClick = true;
        }, 450);
      }
    });

    dock.addEventListener('contextmenu', event => {
      if (gesture?.greetingTimer !== undefined && event.target.closest('.gallery-commentary__robot')) {
        event.preventDefault();
      }
    });

    window.addEventListener('pointermove', event => {
      if (gesture?.id !== event.pointerId) return;
      const dx = event.clientX - gesture.x;
      const dy = event.clientY - gesture.y;
      if (!gesture.action || gesture.action === 'greeting') {
        if (Math.hypot(dx, dy) < gesture.dragDistance) return;
        clearTimeout(gesture.greetingTimer);
        if (gesture.action === 'greeting') hideGreeting();
        // A quick vertical swipe can scroll a long reply. A short hold or a sideways start moves the card.
        const scroll = gesture.scrollable && Math.abs(dy) > Math.abs(dx) &&
          event.timeStamp - gesture.started < 220 &&
          (dy > 0 ? gesture.scrollTop > 0 : gesture.scrollTop < panelBody.scrollHeight - panelBody.clientHeight - 1);
        gesture.action = scroll ? 'scroll' : 'drag';
        suppressPointerClick = true;
        dock.setPointerCapture(event.pointerId);
        if (!scroll) dock.dataset.dragging = '';
      }
      if (gesture.action === 'scroll') {
        panelBody.scrollTop = gesture.scrollTop - dy * gesture.scrollScale;
        return;
      }

      const { clientX: x, clientY: y, timeStamp: time } = event;
      const samples = gesture.samples ??= [{ x: gesture.x, y: gesture.y, time: gesture.started }];
      const last = samples.at(-1);
      if (x !== last.x || y !== last.y) {
        while (samples.length && time - samples[0].time > flickSampleWindow) samples.shift();
        samples.push({ x, y, time });
      }
      moveTo(gesture.left + dx, gesture.top + dy);
    }, { passive: true });

    function finishGesture(event) {
      if (gesture?.id !== event.pointerId) return;
      const { action, control, touchToggle, dragDistance, x, y, samples, greetingTimer } = gesture;
      clearTimeout(greetingTimer);
      gesture = undefined;
      delete dock.dataset.dragging;
      if (action === 'greeting') {
        if (event.type === 'pointerup') hideGreetingAfter(3000);
        else hideGreeting();
        return;
      }
      if (action === 'drag' && (event.type !== 'pointerup' || !glideFromRelease(samples, event))) save();
      if (action || !control || event.type !== 'pointerup') return;
      if (Math.hypot(event.clientX - x, event.clientY - y) >= dragDistance) {
        if (touchToggle) suppressPointerClick = true;
        return;
      }
      if (!touchToggle && !control.contains(document.elementFromPoint(event.clientX, event.clientY))) return;
      // Small touch movements can suppress the browser's click. A native click cancels the fallback.
      pendingTap = requestAnimationFrame(() => {
        if (!control.getClientRects().length) return;
        handledTap = control;
        control.click();
      });
    }

    window.addEventListener('pointerup', finishGesture);
    window.addEventListener('pointercancel', finishGesture);
    dock.addEventListener('lostpointercapture', event => {
      if (event.target === dock) finishGesture(event);
    });
    dock.addEventListener('click', event => {
      cancelAnimationFrame(pendingTap);
      if (event.detail > 0 && (suppressPointerClick || handledTap?.contains(event.target))) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    }, true);

    dock.addEventListener('keydown', event => {
      const step = nudge[event.key];
      if (!step || (event.target !== trigger && event.target !== panelToggle)) return;
      event.preventDefault();
      stopGlide();
      const rect = dock.getBoundingClientRect();
      moveTo(rect.left + step[0], rect.top + step[1]);
      save();
    });

    const dockResize = new ResizeObserver(place);
    dockResize.observe(dock);
    window.addEventListener('resize', place);
    window.addEventListener('blur', () => clearTimeout(gesture?.greetingTimer));
    window.addEventListener('pagehide', () => {
      clearTimeout(gesture?.greetingTimer);
      stopGlide();
      finishGalleryFlight(false);
      if (dock.dataset.logoFlight !== undefined) flight?.animation.cancel();
    });
    window.addEventListener('pageshow', event => { if (event.persisted) restorePosition(); });
    viewport?.addEventListener('resize', place);
    viewport?.addEventListener('scroll', place);
    restorePosition();
    if (dock.dataset.commentaryPage === 'resume') {
      const start = position;
      let flightPosition = position;
      dock.addEventListener('career-eve-position', ({ detail }) => {
        // A drag, keyboard move or history restore takes ownership of the dock.
        if (position !== flightPosition || gesture) return;
        if (detail && dock.offsetWidth) moveTo(detail.x, detail.y);
        else if (!detail && position !== start) placeAt(start);
        flightPosition = position;
      });
    }
    return { place, placeAt, flyTo, flyBetweenDockAndLogo, flyToAbout, stopFlight, crossGallery, followArtwork, snapshotFlight, resumeFlight, manualPlacement,
      isMoving: () => Boolean(gesture || glideFrame !== undefined || flight || galleryFlight),
      getPosition: () => (galleryAnchor ? place() : position) ?? null };
  }

  function enableIconGreetings(reload, onFirstGreeting) {
    const tooltip = dock.querySelector('.gallery-commentary__greeting');
    if (!tooltip) return { hide: () => {}, show: () => false, hideAfter: () => {}, hasGreeted: () => false };
    const storageKey = 'gallery-commentary:icon-greeting';
    let personality;
    try { personality = JSON.parse(dock.dataset?.evePersonality ?? 'null'); } catch {}
    // Older cached markup may not contain the new content payload.
    if (!personality?.openingLines?.length || !personality?.repeatSets?.length) {
      return { hide: () => {}, show: () => false, hideAfter: () => {}, hasGreeted: () => false };
    }
    const { openingLines, repeatSets, openingPrefix } = personality;
    const followUps = new Map(Object.entries(personality.followUps));
    const knownLines = new Set([...openingLines, ...repeatSets.flat(), ...followUps.values()]);
    const hoversPerSet = 5;
    const finalSet = repeatSets.length - 1;
    let greetingStorage;
    try {
      greetingStorage = sessionStorage;
      if (reload) greetingStorage.removeItem(storageKey);
    } catch { greetingStorage = undefined; }
    let lastGreeting;
    let activeIcon;
    let timedGreeting = false;
    let timer;

    function hide() {
      clearTimeout(timer);
      tooltip.hidden = true;
      activeIcon?.parentElement.removeAttribute('aria-describedby');
      activeIcon = undefined;
      timedGreeting = false;
    }

    function readGreeting() {
      try {
        const saved = greetingStorage?.getItem(storageKey);
        if (saved !== undefined) {
          const previous = JSON.parse(saved);
          lastGreeting = undefined;
          if (previous === 0 || previous === 1) {
            lastGreeting = { phrase: openingLines[previous], repeats: 0 };
          } else if (knownLines.has(previous?.phrase) && Number.isSafeInteger(previous.repeats) && previous.repeats >= 0) {
            lastGreeting = previous;
          }
        }
      } catch { greetingStorage = undefined; }
      return lastGreeting;
    }

    function nextGreeting() {
      const previous = readGreeting();
      const first = !previous;
      const repeats = previous?.repeats ?? 0;
      const setIndex = Math.min(Math.floor(repeats / hoversPerSet), finalSet);
      // Start a two-line exchange only if its reply fits in the same set.
      const lastInSet = setIndex < finalSet && repeats % hoversPerSet === hoversPerSet - 1;
      const pool = first ? openingLines : repeatSets[setIndex];
      const choices = pool.filter(phrase => phrase !== previous?.phrase && (!lastInSet || !followUps.has(phrase)));
      const phrase = followUps.get(previous?.phrase) ?? choices[Math.floor(Math.random() * choices.length)];
      lastGreeting = { phrase, repeats: first ? 0 : Math.min(finalSet * hoversPerSet, repeats + 1) };
      try { greetingStorage?.setItem(storageKey, JSON.stringify(lastGreeting)); }
      catch { greetingStorage = undefined; }
      return { first, text: first ? `${openingPrefix}${phrase}` : phrase };
    }

    function positionGreeting(icon) {
      tooltip.style.insetBlockStart = '';
      tooltip.style.insetBlockEnd = '';
      tooltip.style.insetInlineStart = '';
      const box = tooltip.getBoundingClientRect();
      if (dock.dataset?.iconOnly !== undefined) {
        const view = window.visualViewport;
        const left = view?.offsetLeft ?? 0;
        const right = left + (view?.width ?? document.documentElement.clientWidth);
        const shift = Math.max(left + 4 - box.left, Math.min(0, right - 4 - box.right));
        if (shift) tooltip.style.insetInlineStart = shift * dock.offsetWidth / dock.getBoundingClientRect().width + 'px';
      }
      if (box.top < (window.visualViewport?.offsetTop ?? 0) + 4) {
        const rect = dock.getBoundingClientRect();
        const bottom = (icon.getBoundingClientRect().bottom - rect.top) * dock.offsetWidth / rect.width;
        tooltip.style.insetBlockStart = bottom + 4 + 'px';
        tooltip.style.insetBlockEnd = 'auto';
      }
    }

    function show(icon, duration) {
      if (!icon?.getClientRects().length || (duration !== undefined && activeIcon && !timedGreeting)) return false;
      clearTimeout(timer);
      timedGreeting = duration !== undefined;
      const { first, text } = nextGreeting();
      if (first) onFirstGreeting();
      tooltip.textContent = text;
      tooltip.style.pointerEvents = timedGreeting ? 'none' : '';
      tooltip.hidden = false;
      positionGreeting(icon);
      activeIcon = icon;
      icon.parentElement.setAttribute('aria-describedby', tooltip.id);
      if (timedGreeting) hideAfter(duration);
      return true;
    }

    function hideAfter(delay) {
      clearTimeout(timer);
      timer = setTimeout(hide, delay);
    }

    function hideAfterLeaving(event) {
      if (!timedGreeting && event.pointerType !== 'touch') hideAfter(180);
    }

    for (const icon of dock.querySelectorAll('.gallery-commentary__robot')) {
      icon.addEventListener('pointerenter', event => {
        if (timedGreeting || event.pointerType === 'touch' || event.buttons) return;
        clearTimeout(timer);
        if (activeIcon === icon && tooltip.contains(event.relatedTarget)) return;
        hide();
        timer = setTimeout(() => show(icon), 180);
      });
      icon.addEventListener('pointerleave', hideAfterLeaving);
    }
    tooltip.addEventListener('pointerenter', event => {
      if (!timedGreeting && event.pointerType !== 'touch') clearTimeout(timer);
    });
    tooltip.addEventListener('pointerleave', hideAfterLeaving);
    dock.addEventListener('pointerdown', hide);
    document.addEventListener('pointerdown', event => {
      if (!timedGreeting && event.pointerType === 'touch' && !dock.contains(event.target)) hide();
    });
    window.addEventListener('blur', hide);
    window.addEventListener('resize', () => {
      if (timedGreeting && activeIcon) positionGreeting(activeIcon);
      else hide();
    });
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || tooltip.hidden) return;
      if (tooltip.getClientRects().length) event.preventDefault();
      hide();
    });
    return { hide, show, hideAfter, hasGreeted: () => Boolean(readGreeting()) };
  }

  function visitState() {
    try {
      sessionStorage.removeItem('gallery-commentary:hidden');
      return sessionStorage.getItem(visitKey);
    } catch { return undefined; }
  }

  function rememberVisit() {
    try {
      sessionStorage.setItem(visitKey, 'seen');
    } catch { /* The current page still keeps the visitor's choice. */ }
  }

  function isDismissed() {
    try { return sessionStorage.getItem(dismissalKey) === '1'; }
    catch { return mode === 'dismissed'; }
  }

  function rememberDismissal(dismissed) {
    try {
      if (dismissed) sessionStorage.setItem(dismissalKey, '1');
      else sessionStorage.removeItem(dismissalKey);
    } catch { /* The current page still keeps the visitor's choice. */ }
  }

  function rememberSearchDraft() {
    searchDraft = searchInput.value;
    try { sessionStorage.setItem(searchDraftKey, searchDraft); }
    catch { /* The current page still retains the draft. */ }
  }

  function homeSearchDraft() {
    try { return sessionStorage.getItem(searchDraftKey) ?? searchDraft; }
    catch { return searchDraft; }
  }

  function historyLocation() {
    const entry = history.state?.portfolioAssistant;
    return entry?.href === location.href ? entry : undefined;
  }

  function updateLocationBack() {
    if (locationBack) locationBack.hidden = !historyLocation()?.destination;
  }

  function captureHistorySource() {
    return { top: Math.max(0, galleryWindow().scrollY), mode, about: activeProject === about, dockPosition: dockPosition(),
      dockPlacementRevision: manualDockPlacement()?.revision ?? 0 };
  }

  function historyDockPosition(entry) {
    const manual = manualDockPlacement();
    if (manual?.revision > (entry.dockPlacementRevision ?? 0)) return { x: manual.x, y: manual.y };
    return entry.dockPosition;
  }

  function rememberHistorySource(source) {
    history.replaceState({
      ...history.state,
      portfolioAssistant: { ...historyLocation(), href: location.href, ...source }
    }, '');
  }

  function pushHistoryLocation(href, destination, source) {
    rememberHistorySource(source);
    history.pushState({
      ...history.state, portfolioAssistant: { href, dockPlacementRevision: source.dockPlacementRevision, ...destination }
    }, '', href);
    updateLocationBack();
  }

  function claimHistoryArrival(position) {
    let href;
    let flight;
    try {
      href = sessionStorage.getItem(arrivalKey);
      const snapshot = sessionStorage.getItem(arrivalFlightKey);
      sessionStorage.removeItem(arrivalKey);
      sessionStorage.removeItem(arrivalFlightKey);
      if (href === location.href && snapshot) flight = JSON.parse(snapshot);
    } catch { /* A search link still opens without session storage. */ }
    if (href === location.href) {
      history.replaceState({
        ...history.state,
        portfolioAssistant: { href, destination: 'search', dockPosition: position,
          dockPlacementRevision: manualDockPlacement()?.revision ?? 0 }
      }, '');
    }
    updateLocationBack();
    return href === location.href ? { flight } : undefined;
  }

  function rememberCrossPageArrival(url, source, flying) {
    rememberHistorySource(source);
    if (url.origin !== location.origin) return;
    try {
      sessionStorage.setItem(arrivalKey, url.href);
      sessionStorage.removeItem(arrivalFlightKey);
    }
    catch { /* The browser still navigates to the result. */ }
    if (!flying) return;
    // Keep the last flight frame when the browser swaps documents before EVE lands.
    let captured = false;
    function captureFlight() {
      if (captured) return;
      const snapshot = snapshotDockFlight();
      if (!snapshot) return;
      try {
        if (sessionStorage.getItem(arrivalKey) === url.href) {
          sessionStorage.setItem(arrivalFlightKey, JSON.stringify(snapshot));
          captured = true;
        }
      } catch { /* The gallery still opens with EVE in the corner. */ }
    }
    window.addEventListener('pageswap', event => {
      if (event.viewTransition?.types?.has('eve-gallery')) captureFlight();
    }, { once: true });
    window.addEventListener('pagehide', captureFlight, { once: true });
  }

  function updatePanelHeader() {
    const aboutTitle = activeProject === about ? 'About Us' : undefined;
    const openingTitle = mode === 'opening' && !hasGreeted() ? panelTitle.dataset.openingTitle : undefined;
    const visibleTitle = aboutTitle ?? openingTitle;
    const panelName = aboutTitle ?? 'Behind the Work';
    const robotTab = !panel.hidden && !visibleTitle;
    dock.toggleAttribute('data-robot-tab', robotTab);
    panelTitle.textContent = visibleTitle ?? panelName;
    panel.setAttribute('aria-label', panelName);
    if (aboutTitle) heading.setAttribute('aria-label', aboutTitle);
    else heading.removeAttribute('aria-label');
    if (aboutTitle || robotTab) panelToggle.setAttribute('aria-label', 'Collapse ' + panelName);
    else panelToggle.removeAttribute('aria-label');
  }

  function setMode(next) {
    if (mode !== next) hideGreeting();
    mode = next;
    if (mode !== 'collapsed') delete dock.dataset.iconOnly;
    const opening = mode === 'opening';
    const expanded = opening || mode === 'preview' || mode === 'questions';
    if (!expanded) {
      delete dock.dataset.searchArrival;
      searchRequest++;
      searchStatus.textContent = '';
    }
    dock.dataset.mode = mode;
    dock.hidden = mode === 'dismissed';
    launcher.hidden = expanded;
    trigger.setAttribute('aria-expanded', String(expanded));
    panel.hidden = !expanded;
    updatePanelHeader();
    if (fullPortfolio) {
      invitation.hidden = !opening;
      panelDialogue.hidden = opening;
    }
    questions.hidden = mode !== 'questions';
    explore.hidden = mode === 'questions';
    if (restore) restore.hidden = mode !== 'dismissed';
    if (logoRestore) logoRestore.hidden = mode !== 'dismissed';
    updateLocationBack();
    placeDock();
  }

  function showNote(context) {
    if (displayed === context && note.textContent === context.note) return;
    displayed = context;
    subject.textContent = context.label ?? galleryTitle;
    note.textContent = context.note;
    if (projectLinks) {
      const links = Array.isArray(context.projectLinks) ? context.projectLinks : [];
      const entries = links.flatMap(link => {
        const anchor = metadata?.createProjectLink(link);
        if (!anchor) return [];
        const item = document.createElement('li');
        item.append(anchor);
        return [item];
      });
      projectLinks.replaceChildren(...entries);
      projectLinks.hidden = entries.length === 0;
    }
  }

  function showQuestionList(prompts, openedPrompt) {
    let openedAnswer;
    const entries = prompts.map(entry => {
      const details = document.createElement('details');
      details.setAttribute('name', 'gallery-commentary-question');
      const prompt = document.createElement('summary');
      prompt.textContent = entry.question;
      const response = document.createElement('p');
      response.textContent = entry.answer;
      if (entry === openedPrompt) {
        details.open = true;
        response.tabIndex = -1;
        openedAnswer = response;
      }
      details.append(prompt, response);
      return details;
    });
    questions.replaceChildren(...entries);
    return openedAnswer;
  }

  function dialogueTurns(context, prompts, parent = context) {
    if (context.dialogue?.start) {
      return new Map(Object.entries({ ...parent.dialogue, ...context.dialogue }));
    }

    const choices = prompts.map(({ question }, index) => ({ label: question, to: String(index) }));
    const turns = new Map([['start', { choices }]]);
    for (const [index, { answer }] of prompts.entries()) {
      const id = String(index);
      turns.set(id, { reply: answer, choices: choices.filter(choice => choice.to !== id) });
    }
    return turns;
  }

  function makeDialogueBack() {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'gallery-commentary__arrow-back';
    button.title = 'Back one dialogue turn';
    button.setAttribute('aria-label', button.title);
    button.addEventListener('click', () => {
      conversation.history.pop();
      showTurn();
    });
    return button;
  }

  function showTurn(moveFocus = true) {
    const { turns, history, opening } = conversation;
    const turn = turns.get(history.at(-1));
    const canGoBack = history.length > 1;
    note.textContent = turn.reply ?? opening;
    const choices = (turn.choices ?? []).filter(choice => turns.has(choice.to)).map(({ label, to }) => {
      const row = document.createElement('div');
      row.className = 'gallery-commentary__dialogue-row';
      if (canGoBack) row.append(makeDialogueBack());
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'gallery-commentary__choice';
      button.textContent = label;
      button.addEventListener('click', () => {
        history.push(to);
        showTurn();
      });
      row.append(button);
      return row;
    });
    if (!choices.length && canGoBack) note.prepend(makeDialogueBack());
    questions.replaceChildren(...choices);
    questions.hidden = choices.length === 0;
    if (restart) restart.hidden = history.length < 3;
    panelBody.scrollTop = panelDialogue.offsetTop;
    placeDock();
    if (moveFocus) note.focus({ preventScroll: true });
  }

  function showQuestions(context, match, moveFocus = true, savedView) {
    if (staticPage && fullPortfolio && activeProject === project) exploredPortfolio = true;
    showNote(context);
    const prompts = context.questions ?? activeProject.questions ?? [];
    rememberVisit();
    setMode('questions');
    let focusTarget = match ? note : panelToggle ?? heading;
    if (dialogueEnabled) {
      conversation = savedView?.conversation ?? {
        turns: match?.turns ?? dialogueTurns(context, prompts, activeProject),
        history: match?.reply ? ['start', match.reply.id] : ['start'],
        opening: context.note,
      };
      questions.setAttribute('role', 'group');
      questions.setAttribute('aria-label', 'Dialogue choices');
      showTurn(false);
    } else {
      conversation = undefined;
      panelBody.scrollTop = panelDialogue.offsetTop;
      const entries = match?.replies ?? prompts;
      const answer = showQuestionList(entries, savedView ? entries[savedView.openQuestion] : match?.reply);
      if (answer) focusTarget = answer;
    }
    if (moveFocus) focusTarget.focus({ preventScroll: true });
    if (match && !savedView && focusTarget !== note) focusTarget.scrollIntoView({ block: 'nearest' });
  }

  const searchStopWords = new Set(('a about an and are as at can did do does find for how i in is it me of on or our ' +
    'please see show tell the this to us was were what where which who with would you your ' +
    'artwork artworks associated demonstrate demonstrating experience featuring game games project projects theme themed ' +
    'use used uses using work works').split(' '));
  const standaloneVR = 'standalone vr';
  const standaloneWording = /\bstand[\s-]*alone[\s-]+(?:(?:vr|virtual[\s-]+reality)(?:[\s-]+headsets?)?|headsets?)\b/i;
  const platformFacets = ['Work platforms', 'Platforms', 'Artwork platforms', 'Gallery platforms'];
  const technicalFacets = [['Engine'], ['Software'], platformFacets];
  const exclusionFacets = [...technicalFacets, ['Art style', 'Genre', 'Themes']];
  const creationPhrase = /\b(?:created|made|built|developed|produced)\s+(?:in|with|using)\b/gi;
  const workTargetPhrase = /\b(?:(?:created|made|built|designed|developed|produced)\s+for|(?:work|artworks?|environments?|projects?)\s+target(?:s|ed|ing))\b/i;
  const releasePlatformPhrase = /\breleased\s+(?:on|for)\b|\brelease\s+platforms?\b/i;

  function searchWords(text) {
    const normalized = text.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '')
      .replace(/\boptimization\b/g, 'optimisation')
      .replace(/\bvirtual reality\b/g, 'vr')
      .replace(/\bproduction tools?\b/g, 'software');
    const words = [...normalized.matchAll(/[\p{L}\p{N}]+/gu)];
    const terms = [];
    for (let index = 0; index < words.length; index++) {
      const token = words[index];
      const [word] = token;
      if (searchStopWords.has(word)) continue;
      // Product and project names such as Quest 3 or Sniper Elite 4 need the word and number together.
      const next = words[index + 1];
      if (next && /\p{L}/u.test(word) && /^[0-9]+$/.test(next[0]) &&
          /^[\s-]+$/.test(normalized.slice(token.index + word.length, next.index))) {
        terms.push(`${word} ${next[0]}`);
        index++;
      } else terms.push(word);
    }
    if (!terms.length && words.some(([word]) => word === 'about')) return ['about'];
    return terms;
  }

  const subjectPhrases = Object.entries({
    'aerial view': ['birds eye view', 'bird’s eye view', 'overhead view'],
    aircraft: ['airplane', 'airplanes', 'aeroplane', 'aeroplanes'],
    'aircraft cabin': ['airplane cabin', 'aeroplane cabin', 'plane cabin', 'passenger cabin'],
    arches: ['archway', 'archways'],
    cars: ['automobile', 'automobiles', 'motorcars'],
    columns: ['pillar', 'pillars'],
    'colour variants': ['color variants', 'color variations', 'colour variations', 'colorways', 'colourways'],
    'concept sheet': ['concept sketches', 'concept drawings'],
    corridor: ['hallway', 'hallways', 'passageway', 'passageways'],
    'crafting interface': ['crafting menu', 'crafting screen', 'crafting ui'],
    creature: ['monster', 'monsters', 'fantasy beast'],
    dockyard: ['dockyards', 'docks', 'quayside', 'seaport', 'shipping port', 'harbour docks', 'harbor docks'],
    foliage: ['greenery', 'plant life'],
    helipad: ['helicopter landing pad'],
    'low lighting': ['dimly lit', 'dim lighting', 'low light'],
    night: ['after dark', 'nighttime', 'night time'],
    parking: ['car park', 'parking lot'],
    'passenger jet': ['jetliner', 'jetliners'],
    'prop model': ['prop modelling', 'prop modeling', 'prop models'],
    'science fiction': ['sci-fi', 'scifi'],
    'shafts of light': ['god rays', 'light beams'],
    'shipping containers': ['cargo container', 'cargo containers', 'freight container', 'freight containers'],
    staircase: ['stairway', 'stairways', 'stairwell', 'stairwells', 'stairs'],
    stylised: ['stylized'],
    sunset: ['sundown'],
    'user interface': ['ui', 'game interface'],
    'vaulted interior': ['vaulted ceiling', 'vaulted ceilings'],
    wetlands: ['marshland', 'marshes', 'swampland'],
    woodland: ['woods', 'wooded area', 'wooded landscape'],
  }).flatMap(([subject, phrases]) => [subject, ...phrases]
    .map(phrase => ({ phrase: searchWords(phrase), terms: searchWords(subject) })))
    .sort((a, b) => b.phrase.length - a.phrase.length);
  const subjectsByFirstWord = new Map();
  for (const subject of subjectPhrases) {
    const word = subject.phrase[0];
    if (!subjectsByFirstWord.has(word)) subjectsByFirstWord.set(word, []);
    subjectsByFirstWord.get(word).push(subject);
  }
  const subjectFields = new Set(['Tags', 'Themes', 'Art style', 'Genre', 'Caption']);

  function recognizeSubjects(words) {
    const recognized = [];
    let matched = false;
    for (let index = 0; index < words.length;) {
      const subject = subjectsByFirstWord.get(words[index])?.find(({ phrase }) =>
        phrase.every((word, offset) => word === words[index + offset]));
      if (subject) {
        recognized.push(...subject.terms);
        index += subject.phrase.length;
        matched = true;
      } else {
        recognized.push(words[index++]);
      }
    }
    return matched ? [...new Set(recognized)] : words;
  }

  function queryWords(query) {
    const content = query.replace(creationPhrase, ' ').replace(releasePlatformPhrase, ' ').replace(workTargetPhrase, ' ')
      .replace(/\b(?:pictures?|images?|screenshots?|examples?)\s+(?:of|showing)\b/gi, ' ');
    const words = searchWords(content.replace(standaloneWording, ''));
    if (standaloneWording.test(content)) words.push(standaloneVR);
    return words;
  }

  function parseSearchQuery(query) {
    const [request, ...omissions] = query.split(/\b(?:but\s+not|without|excluding|except|not)\b/i);
    const words = [...new Set(queryWords(request))];
    const exclusions = omissions.map(clause => {
      const value = clause.trim().replace(/\b(?:and|but)\s*$/i, '').replace(creationPhrase, ' ')
        .trim().replace(/^(?:(?:the|an?|using)\s+)+/i, '').replace(/[.!?,;]+$/, '').trim()
        .replace(/\s+(?:game engine|engine|software|production tools?|platforms?|art styles?|genres?|themes?)$/i, '');
      return /\b(?:and|or|but|no|only|unless|with|using)\b/i.test(value) ? [] : searchWords(value);
    });
    const explicitWorkTarget = workTargetPhrase.test(request);
    const platformScope = releasePlatformPhrase.test(request) ? 'Platforms'
      : explicitWorkTarget || /\b(?:work|environments?)\b/i.test(request) ? 'Work platforms' : undefined;
    return { words, exclusions, platformScope, explicitWorkTarget, ambiguousExclusion: exclusions.some(clause => !clause.length) ||
      (exclusions.length > 0 && !words.length) };
  }

  function matchesWord(terms, word) {
    return terms.includes(word) || (!word.includes(' ') && word.length >= 4 &&
      terms.some(term => term.startsWith(word) || word === term + 's'));
  }

  function searchFields(entry) {
    const metadata = entry.metadataFields ?? [];
    const platforms = entry.artworkPlatforms ?? entry.galleryPlatforms;
    const roleFields = platforms ? [
      [entry.artworkPlatforms ? 'Artwork platforms' : 'Gallery platforms', platforms.values],
      ['Platforms', platforms.release], ['Work platforms', platforms.work],
    ].filter(([, values]) => values.length).map(([label, values]) => ({
      label, value: values.join(', '), values: values.map(searchWords).filter(words => words.length),
    })) : [];
    const fields = platforms ? [...metadata.filter(field => field.label !== 'Platforms'), ...roleFields] : metadata;
    return fields.map(field => ({
      label: field.label, terms: searchWords(`${field.label} ${field.value}`),
      values: field.values ?? field.value.split(',').map(searchWords).filter(terms => terms.length),
    }));
  }

  function matchesValue(field, words) {
    return field.values.some(terms => words.every(word => terms.includes(word)));
  }

  function mayMatchUnspecifiedVersion(field, words) {
    const versioned = words.some(word => / [0-9]+$/.test(word));
    if (!versioned) return false;
    const product = words.map(word => word.replace(/ [0-9]+$/, '')).filter(word => word !== 'engine');
    return field.values.some(terms => !terms.some(term => / [0-9]+$/.test(term)) &&
      product.every(word => terms.includes(word)));
  }

  function requiredPlatformRole(words, labels, platformScope, explicitWorkTarget, artwork) {
    if (platformScope === 'Platforms' || explicitWorkTarget) return platformScope;
    if (artwork) return 'Artwork platforms';
    if (platformScope === 'Work platforms' && words.some(word => word.includes(' ')) &&
        labels.some(label => label === 'Platforms' || label === 'Work platforms')) return platformScope;
  }

  function technicalRequirements(words, fields, platformScope, explicitWorkTarget, artwork) {
    const grouped = new Map();
    for (const word of words) {
      if (['engine', 'software', 'platform', 'platforms'].includes(word)) continue;
      const facet = technicalFacets.find(labels =>
        fields.some(field => labels.includes(field.label) && matchesValue(field, [word])));
      if (!facet) continue;
      const available = facet === platformFacets
        ? facet.filter(label => fields.some(field => field.label === label && matchesValue(field, [word]))) : [];
      const scoped = facet === platformFacets
        ? requiredPlatformRole([word], available, platformScope, explicitWorkTarget, artwork) : undefined;
      const labels = scoped ? [scoped] : facet;
      const key = labels.join('|');
      if (!grouped.has(key)) grouped.set(key, { labels, words: [] });
      grouped.get(key).words.push(word);
    }
    return [...grouped.values()];
  }

  function documentedExclusion(words, fields, platformScope, explicitWorkTarget, artwork) {
    for (const facet of exclusionFacets) {
      const labels = facet.filter(label => fields.some(field => field.label === label && matchesValue(field, words)));
      if (!labels.length) continue;
      const scoped = facet === platformFacets
        ? requiredPlatformRole(words, labels, platformScope, explicitWorkTarget, artwork) : undefined;
      if (scoped === 'Artwork platforms') return [scoped];
      return scoped ? labels.filter(label => label === scoped) : labels;
    }
    return [];
  }

  function standalonePlatforms(entry) {
    const workPlatforms = entry.artworkPlatforms?.work ?? entry.galleryPlatforms?.work ??
      entry.metadataFields?.find(field => field.label === 'Work platforms')?.value.split(',').map(value => value.trim()) ?? [];
    const platforms = entry.artworkPlatforms?.values ?? workPlatforms;
    if (!platforms.length) return [];
    const textSources = entry.reference
      ? [entry.artworkEvidence ?? '', entry.metadataFields?.find(field => field.label === 'Caption')?.value ?? '']
      : entry.authoredGalleryEvidence ?? [];
    const targets = platforms.map(value => {
      const name = searchWords(value).filter(word => !['pc', 'vr', 'headset', 'headsets'].includes(word));
      const numbered = name.filter(word => /[0-9]/.test(word));
      return { value, identity: numbered.length ? numbered : name };
    });
    const documented = new Set();
    const production = /\b(?:built|created|designed|developed|made|optimi[sz]ed|produced|targets?|targeted)\b/i;
    const conflicting = /\b(?:not|never|without|pc[\s-]+vr|instead|separately)\b|n['’]t\b/i;
    const newSubject = /\s+(?:while|whereas|but|however)\s+|,?\s+and\s+(?=(?:then\s+)?(?:(?:we|they)\s+)?(?:test(?:ed|ing)|compar(?:ed|ing)|used|profil(?:ed|ing))\b)/i;
    function namedTargets(clause) {
      const terms = searchWords(clause);
      return targets.filter(({ identity }) => identity.length && identity.every(word => terms.includes(word)));
    }
    for (const text of textSources) {
      const statements = text.split(/(?<=[.!?])\s+|[;\r\n]+/);
      for (const [index, statement] of statements.entries()) {
        const match = standaloneWording.exec(statement);
        if (!match) continue;
        const lead = statement.slice(0, match.index);
        if (!production.test(lead) || !/\b(?:for|targets?|targeted)\s+(?:(?:an?|the)\s+)?$/i.test(lead)) continue;
        const target = statement.slice(match.index + match[0].length).split(newSubject, 1)[0];
        if (conflicting.test(lead) || conflicting.test(target)) continue;
        const named = /^\s+(?:on|for|using)\s+/i.test(target) ? namedTargets(target) : [];
        for (const { value } of named) documented.add(value);

        // An unnamed standalone target can be clarified by adjacent production evidence
        // for its recorded work platform. A named target already settles the association.
        if (!/^[\s.!?]*$/.test(target)) continue;
        const next = statements[index + 1] ?? '';
        if (conflicting.test(next) || !/\b(?:built|developed|profil(?:ed|ing)|optimi[sz](?:ed|ing))\b/i.test(next)) continue;
        for (const { value } of namedTargets(next)) if (workPlatforms.includes(value)) documented.add(value);
      }
    }
    return platforms.filter(value => documented.has(value));
  }

  function searchReplies(turns) {
    const labelsByTurn = new Map();
    for (const turn of turns.values()) {
      for (const { label, to } of turn.choices ?? []) {
        if (!labelsByTurn.has(to)) labelsByTurn.set(to, []);
        labelsByTurn.get(to).push(label);
      }
    }
    const replies = [];
    for (const [id, turn] of turns) {
      const labels = labelsByTurn.get(id);
      if (id !== 'start' && turn.reply && labels?.length) {
        replies.push({ id, labels, question: labels[0], answer: turn.reply });
      }
    }
    return replies;
  }

  function searchTopic(entry, evidence) {
    const context = { ...entry.context, label: entry.title };
    if (evidence) context.note = [context.note, evidence].filter(Boolean).join('\n\n');
    const turns = dialogueTurns(context, context.questions ?? entry.parent?.questions ?? [], entry.parent);
    return { entry, context, turns, replies: searchReplies(turns) };
  }

  function searchCandidate(entry, trace) {
    const artwork = Boolean(entry.reference);
    const names = (artwork ? [entry.searchTitle ?? entry.title] : [entry.title, entry.key, ...(entry.aliases ?? [])])
      .filter(Boolean).map(searchWords);
    const commentaryWords = !artwork ? searchWords(entry.context.note ?? '') : undefined;
    const contextWords = artwork ? searchWords(entry.artworkEvidence ?? entry.context?.note ?? '')
      : [...commentaryWords, ...searchWords(entry.description ?? '')];
    const replies = artwork
      ? searchReplies(dialogueTurns(entry.context, entry.context.questions ?? []))
      : searchTopic(entry).replies;
    return {
      entry, fields: searchFields(entry), names, nameWords: names.flat(), contextWords,
      commentaryWords: trace ? commentaryWords : undefined,
      replies: replies.map(reply => ({
        reply, labels: [reply.id, ...reply.labels].map(searchWords), answerWords: searchWords(reply.answer),
      })),
    };
  }

  function withSubjectEvidence(candidate) {
    return {
      ...candidate,
      nameWords: [...candidate.nameWords, ...candidate.names.flatMap(recognizeSubjects)],
      contextWords: [...candidate.contextWords, ...recognizeSubjects(candidate.contextWords)],
      commentaryWords: candidate.commentaryWords &&
        [...candidate.commentaryWords, ...recognizeSubjects(candidate.commentaryWords)],
      fields: candidate.fields.map(field => subjectFields.has(field.label)
        ? { ...field, terms: [...field.terms, ...field.values.flatMap(recognizeSubjects)] }
        : field),
    };
  }

  function spellingDistance(source, target) {
    const guard = source.length + target.length;
    const rows = [[guard, ...Array(target.length + 1).fill(guard)]];
    for (let i = 0; i <= source.length; i++) rows.push([guard, i]);
    for (let j = 1; j <= target.length; j++) rows[1][j + 1] = j;

    // Remember earlier matches so swapping adjacent letters counts as one edit.
    const lastRow = new Map();
    for (let i = 1; i <= source.length; i++) {
      let lastColumn = 0;
      for (let j = 1; j <= target.length; j++) {
        const matchingRow = lastRow.get(target[j - 1]) ?? 0;
        const matchingColumn = lastColumn;
        const sameLetter = source[i - 1] === target[j - 1];
        if (sameLetter) lastColumn = j;
        rows[i + 1][j + 1] = Math.min(
          rows[i][j] + (sameLetter ? 0 : 1),
          rows[i + 1][j] + 1,
          rows[i][j + 1] + 1,
          rows[matchingRow][matchingColumn] + (i - matchingRow - 1) + 1 + (j - matchingColumn - 1),
        );
      }
      lastRow.set(source[i - 1], i);
    }
    return rows[source.length + 1][target.length + 1];
  }

  function spellingOptions(word, vocabulary, limit) {
    // Short terms include acronyms such as VR and PC, and numbered product names retain their version.
    const termPattern = /^(\p{L}{4,})(?: ([0-9]+))?$/u;
    const original = termPattern.exec(word);
    if (!original) return [];
    const letters = Array.from(original[1]);
    const options = [];
    for (const term of vocabulary) {
      const candidate = termPattern.exec(term);
      if (!candidate || candidate[2] !== original[2]) continue;
      const target = Array.from(candidate[1]);
      if (Math.abs(letters.length - target.length) > limit) continue;
      const edits = spellingDistance(letters, target);
      if (edits <= limit) options.push({ term, edits });
    }
    return options;
  }

  function* spellingAlternatives(words, candidates) {
    const vocabulary = [...new Set(candidates.flatMap(({ fields, nameWords, contextWords, replies }) => [
      ...fields.flatMap(field => field.terms), ...nameWords, ...contextWords,
      ...replies.flatMap(({ labels, answerWords }) => [...labels.flat(), ...answerWords]),
    ]))];
    for (const { phrase, terms } of subjectPhrases) {
      if (phrase.length === 1 && terms.every(term => matchesWord(vocabulary, term)) && !vocabulary.includes(phrase[0])) {
        vocabulary.push(phrase[0]);
      }
    }
    const unknown = words.filter(word => word !== standaloneVR && !matchesWord(vocabulary, word));
    if (!unknown.length || unknown.length > 2) return;

    const [first, second = [null]] = unknown.map(word => spellingOptions(word, vocabulary, 3 - unknown.length));
    for (const a of first) {
      for (const b of second) {
        const corrections = new Map([[unknown[0], a.term]]);
        if (b) corrections.set(unknown[1], b.term);
        yield { corrections, edits: a.edits + (b?.edits ?? 0) };
      }
    }
  }

  function findBestTopic({ words, exclusions, platformScope, explicitWorkTarget }, candidates, availableFields, isCurrent, trace) {
    const phrase = words.join(' ');
    const standaloneQuery = words.includes(standaloneVR);
    const [galleryRequirements, artworkRequirements] = [false, true].map(artwork => {
      const exclusionsByFacet = exclusions.map(terms => ({
        terms, labels: documentedExclusion(terms, availableFields, platformScope, explicitWorkTarget, artwork),
      }));
      const technical = technicalRequirements(words, availableFields, platformScope, explicitWorkTarget, artwork);
      if (exclusionsByFacet.some(scope => !scope.labels.length) ||
          ((platformScope === 'Platforms' || explicitWorkTarget) && !standaloneQuery &&
           !technical.some(requirement => requirement.labels.includes(platformScope)))) return;
      return { technical, exclusionsByFacet };
    });
    let best;
    let bestScore = 0;
    const ranked = trace ? new Map() : undefined;
    const identity = entry => entry.catalogueArtwork && entry.reference
      ? 'artwork:' + entry.reference : JSON.stringify([entry.url, entry.reference, entry.key ?? entry.title]);

    for (const { entry, fields, names, nameWords, contextWords, commentaryWords, replies } of candidates) {
      const artwork = Boolean(entry.reference);
      const requirement = artwork ? artworkRequirements : galleryRequirements;
      if (!requirement) continue;
      const { technical, exclusionsByFacet } = requirement;
      if (standaloneQuery) {
        const standalone = standalonePlatforms(entry).map(searchWords);
        if (!standalone.length || technical.some(({ labels, words }) => labels.some(label => platformFacets.includes(label)) &&
            !standalone.some(terms => words.every(word => terms.includes(word))))) continue;
      }
      if (technical.some(requirement => !fields.some(field =>
        requirement.labels.includes(field.label) && matchesValue(field, requirement.words)))) continue;
      // A gallery with several engines does not say which one belongs to a separately listed platform or tool.
      if (!entry.reference && technical.length > 1 && technical.some(requirement => requirement.labels.includes('Engine')) &&
          fields.some(field => field.label === 'Engine' && field.values.length > 1)) continue;
      const supportingFields = exclusionsByFacet.map(({ terms, labels }) => {
        if (fields.some(field => matchesValue(field, terms))) return undefined;
        const inScope = fields.filter(field => labels.includes(field.label) && field.values.length);
        if (inScope.some(field => mayMatchUnspecifiedVersion(field, terms))) return undefined;
        return inScope[0]?.label;
      });
      if (supportingFields.some(label => !label)) continue;
      const currentScore = isCurrent(entry) ? 1 : 0;
      const fieldOrigin = label => entry.evidenceOrigins?.[platformFacets.includes(label) ? 'Platforms' : label];

      function consider(reply, labels, replyWords) {
        const labelWords = labels.flat();
        const sources = trace ? new Map() : undefined;
        const points = trace ? new Map() : undefined;
        let score = currentScore;
        const add = (label, value, origin, kind) => {
          score += value;
          if (points) {
            const key = label + ':' + (origin ?? '');
            points.set(key, { label, origin, kind, points: (points.get(key)?.points ?? 0) + value });
          }
        };
        if (currentScore && points) {
          points.set('Current page bonus', { label: 'Current page bonus', kind: 'bonus', points: currentScore });
        }
        for (const word of words) {
          const field = fields.find(({ terms }) => matchesWord(terms, word));
          if (word === standaloneVR) {
            sources?.set('Standalone VR platform evidence', fieldOrigin('Platforms'));
            add('Standalone VR platform evidence', 8, fieldOrigin('Platforms'));
          } else if (matchesWord(nameWords, word)) {
            sources?.set(artwork ? 'Artwork title' : 'Page or gallery title / alias', entry.evidenceOrigins?.Title);
            add(artwork ? 'Artwork title' : 'Page or gallery title / alias', 9, entry.evidenceOrigins?.Title);
          } else if (matchesWord(labelWords, word)) {
            sources?.set('Dialogue question', 'commentary');
            add('Dialogue question', 6, 'commentary');
          } else if (field) {
            sources?.set(`${artwork ? 'Artwork' : 'Gallery'} metadata · ${field.label}`, fieldOrigin(field.label));
            add(`${artwork ? 'Artwork' : 'Gallery'} metadata · ${field.label}`, 8, fieldOrigin(field.label));
          } else if (matchesWord(replyWords, word)) {
            sources?.set('Dialogue answer', 'commentary');
            add('Dialogue answer', 2, 'commentary');
          } else if (matchesWord(contextWords, word)) {
            const commentary = commentaryWords && matchesWord(commentaryWords, word);
            const label = artwork ? 'Artwork description / caption'
              : commentary ? 'Page or gallery commentary' : 'Page or gallery description';
            const origin = commentary ? 'commentary' : entry.evidenceOrigins?.Description;
            sources?.set(label, origin);
            add(label, 2, origin);
          } else return;
        }
        // Prefer a named project to passing references, and a matching prompt to general copy.
        if (!reply && names.some(name => name.join(' ') === phrase)) add('Exact title bonus', 20, undefined, 'bonus');
        if (reply && labels.some(label => label.join(' ') === phrase)) add('Exact dialogue question bonus', 12, undefined, 'bonus');
        if (ranked) {
          const key = identity(entry);
          if (score > (ranked.get(key)?.score ?? 0)) {
            ranked.set(key, { title: entry.title, galleryTitle: entry.galleryTitle, reference: entry.reference, url: entry.url, score });
          }
        }
        if (score > bestScore) {
          let checks;
          if (sources) {
            checks = standaloneQuery
              ? [{ kind: 'required', field: 'Standalone VR production target', origin: artwork ? undefined : 'commentary' }]
              : [];
            for (const { labels, words } of technical) {
              const field = fields.find(item => labels.includes(item.label) && matchesValue(item, words));
              sources.set(`Required metadata · ${field.label}`, fieldOrigin(field.label));
              checks.push({ kind: 'required', field: field.label, terms: words, origin: fieldOrigin(field.label) });
            }
            for (const [index, label] of supportingFields.entries()) {
              sources.set(`Exclusion checked · ${label}`, fieldOrigin(label));
              checks.push({ kind: 'excluded', field: label, terms: exclusionsByFacet[index].terms, origin: fieldOrigin(label) });
            }
          }
          best = { entry, reply, supportingFields, score, checks, sources: sources && [...sources], contributions: points && [...points.values()] };
          bestScore = score;
        }
      }

      consider(null, [], []);
      for (const { reply, labels, answerWords } of replies) consider(reply, labels, answerWords);
    }
    if (best && ranked) best.competitors = [...ranked.entries()].filter(([key]) => key !== identity(best.entry))
      .map(([, candidate]) => candidate).sort((a, b) => b.score - a.score).slice(0, 3);
    return best;
  }

  function findTopic(query, entries, isCurrent, trace = false) {
    const conditions = typeof query === 'string' ? parseSearchQuery(query) : query;
    if (!conditions.words.length || conditions.ambiguousExclusion) return;
    const candidates = entries.map(entry => searchCandidate(entry, trace));
    const fields = candidates.flatMap(candidate => candidate.fields);
    let subjectCandidates;

    function findForWords(words) {
      const direct = findBestTopic({ ...conditions, words }, candidates, fields, isCurrent, trace);
      if (direct) return { ...direct, words };
      const subjectWords = recognizeSubjects(words);
      if (subjectWords === words) return;
      subjectCandidates ??= candidates.map(withSubjectEvidence);
      const related = findBestTopic({ ...conditions, words: subjectWords }, subjectCandidates, fields, isCurrent, trace);
      if (related) return { ...related, words: subjectWords, recognizedSubject: true };
    }

    let best = findForWords(conditions.words);
    let corrections;
    if (!best) {
      let fewestEdits = 2;
      const alternatives = [...spellingAlternatives(conditions.words, candidates)].sort((a, b) => a.edits - b.edits);
      for (const option of alternatives) {
        if (option.edits > fewestEdits) break;
        const correctedWords = [...new Set(conditions.words.map(word => option.corrections.get(word) ?? word))];
        const result = findForWords(correctedWords);
        if (!result || (best && result.score <= best.score)) continue;
        best = result;
        corrections = option.corrections;
        fewestEdits = option.edits;
      }
    }
    if (!best) return;
    const { entry, reply, supportingFields, words, recognizedSubject, sources, score, contributions, competitors, checks } = best;
    const evidence = metadataEvidence(entry, words, supportingFields, conditions.platformScope, conditions.explicitWorkTarget);
    return { ...searchTopic(entry, evidence), reply, supportingFields, corrections, recognizedSubject, sources,
      ...(trace ? { score, contributions, competitors, checks } : {}) };
  }

  function metadataEvidence(entry, words, supportingFields = [], platformScope, explicitWorkTarget) {
    const standalone = words.includes(standaloneVR) ? standalonePlatforms(entry) : [];
    let fields = entry.metadataFields ?? [];
    const platforms = entry.artworkPlatforms ?? entry.galleryPlatforms;
    if (platforms && standalone.length) {
      fields = fields.filter(field => field.label !== 'Platforms');
    } else if (platforms && platformScope) {
      const scopes = technicalRequirements(words, searchFields(entry), platformScope, explicitWorkTarget, Boolean(entry.artworkPlatforms));
      if (scopes.some(requirement => requirement.labels.length === 1 && requirement.labels[0] === platformScope)) {
        const values = platformScope === 'Platforms' ? platforms.release : platforms.work;
        fields = fields.map(field => field.label === 'Platforms' ? { ...field, value: values.join(', ') } : field);
      }
    }
    const relevant = fields
      .filter(field => field.label !== 'Caption' || field.value !== entry.context?.note)
      .filter(field => {
        const terms = searchWords(`${field.label} ${field.value}`);
        if (subjectFields.has(field.label)) terms.push(...field.value.split(',').flatMap(value => recognizeSubjects(searchWords(value))));
        return words.some(word => matchesWord(terms, word));
      })
      .slice(0, 3);
    const supporting = fields.filter(field => supportingFields.includes(field.label) ||
      (platforms && field.label === 'Platforms' && supportingFields.some(label => platformFacets.includes(label))));
    const direct = [...new Set([...relevant, ...supporting])]
      .filter(field => field.label !== 'Project links' || !entry.context?.projectLinks?.length)
      .map(field => `${field.label}: ${field.value}`).join(' · ');
    const standaloneSource = entry.reference ? 'artwork documentation' : 'project commentary';
    return [standalone.length && `Platforms: ${standalone.join(', ')}. The ${standaloneSource} documents work for a standalone VR headset.`,
      direct && (entry.reference ? `Artwork metadata — ${direct}` : direct)].filter(Boolean).join('\n');
  }

  function chooseFallbackArtwork(topics, selection, lastReference, filters) {
    const start = selection.findIndex(pick => pick.artwork === lastReference) + 1;
    for (let offset = 0; offset < selection.length; offset++) {
      const { gallery: key, artwork: reference } = selection[(start + offset) % selection.length];
      const gallery = topics.find(topic => topic.key === key && topic.manifest);
      if (!gallery || (filters?.active && !filters.matchesTopic({ url: gallery.url, reference }))) continue;
      const artwork = gallery.artworks?.find(item => item.reference === reference);
      return { ...(artwork ?? gallery), url: gallery.url, reference, parent: gallery.context, galleryTitle: gallery.title };
    }
  }

  function rememberFallback(entry) {
    if (!entry) return;
    lastFallback = entry.reference;
    try { sessionStorage.setItem(fallbackKey, lastFallback); }
    catch { /* Keep the position in memory when storage is unavailable. */ }
  }

  function loadTopics() {
    if (metadata) return metadata.loadTopics(searchForm.dataset.topics, voice);
    topicCatalogue ??= fetch(searchForm.dataset.topics).then(response => {
      if (!response.ok) throw new Error('Could not load portfolio topics');
      return response.json();
    }).then(catalogue => catalogue[voice] ?? []).catch(error => {
      topicCatalogue = undefined;
      throw error;
    });
    return topicCatalogue;
  }

  function enableFilterControls(filters) {
    const controls = panel.querySelector('.gallery-commentary__filters');
    if (!filters || !controls) return;
    const facets = Array.from(controls.querySelectorAll('[data-eve-filter]'), toggle => {
      const options = document.getElementById(toggle.getAttribute('aria-controls'));
      return { toggle, options, choices: options.querySelectorAll('[data-eve-filter-value]') };
    });

    function showOptions(open) {
      for (const { toggle, options } of facets) {
        const expanded = options === open;
        options.hidden = !expanded;
        toggle.setAttribute('aria-expanded', String(expanded));
      }
    }

    function updateChoices() {
      for (const { toggle, choices } of facets) {
        const value = filters.state[toggle.dataset.eveFilter];
        for (const choice of choices) choice.setAttribute('aria-pressed', String(choice.dataset.eveFilterValue === value));
      }
      placeDock();
    }

    for (const { toggle, options, choices } of facets) {
      toggle.addEventListener('click', () => {
        const opening = options.hidden;
        showOptions(opening ? options : undefined);
        if (opening) panelBody.scrollTop = 0;
        placeDock();
      });
      for (const choice of choices) {
        choice.addEventListener('click', async () => {
          choice.disabled = true;
          if (!await filters.select(toggle.dataset.eveFilter, choice.dataset.eveFilterValue)) {
            searchStatus.textContent = 'Could not apply the filters. Try again.';
          }
          choice.disabled = false;
        });
      }
    }
    controls.querySelector('[data-eve-remove-filters]').addEventListener('click', async () => {
      if (!await filters.select()) searchStatus.textContent = 'Could not clear the filters. Try again.';
    });
    document.addEventListener('portfolio-filterschange', updateChoices);
    controls.hidden = false;
    updateChoices();
    return () => showOptions();
  }

  async function start() {
    const rendererReady = staticPage ? undefined : window.GalleryViewer?.ready;
    const initialArtworkReady = window.EveGalleryNavigation?.initialArtworkReady;
    const initialGalleryReady = initialArtworkReady ? initialArtworkReady.then(() => rendererReady) : rendererReady;
    let galleryReady = initialGalleryReady;
    const protectedAccess = staticPage ? undefined : window.galleryAccess;
    const filters = globalThis.window?.PortfolioFilters;
    const closeFilterOptions = enableFilterControls(filters);
    let searchIndex;
    let catalogue;
    let rendered;
    let items = [];
    let shownArtwork;
    let galleryMatch;
    let pageNotesResult;
    let artworkApproach;
    let lastCrossingArtwork;
    let crossingFrame;
    let galleryScrollSample;
    let galleryScrollSpeed = 0;
    let crossingsReady = false;
    let crossingInProgress = false;
    let jumpNext = true;
    let galleryIconSession;
    let galleryEvents;
    let pendingGallery;
    let galleryNavigationRequest;
    const crossingInterval = 7;
    const itemIndex = new Map();
    const visible = new Set();

    async function loadArtworks() {
      if (!metadata || !searchForm.dataset.artworks) return noArtworks;
      const loaded = await metadata.loadArtworkCatalogue(searchForm.dataset.artworks).catch(() => noArtworks);
      if (!protectedAccess) useCurrentCatalogue(loaded);
      return loaded;
    }

    function useCurrentCatalogue(loaded) {
      if (loaded !== catalogue) {
        catalogue = loaded;
        schedulePreview();
      }
    }

    async function loadCurrentArtworks() {
      if (!protectedAccess || !metadata) return loadArtworks();
      const loaded = await metadata.loadProtectedArtworkCatalogue(protectedAccess, galleryReady).catch(() => noArtworks);
      useCurrentCatalogue(loaded);
      return loaded;
    }

    function currentImage(candidates = visible) {
      const height = document.documentElement.clientHeight;
      let closest;
      let distance = Infinity;
      for (const element of candidates) {
        const rect = element.getBoundingClientRect();
        const visibleHeight = Math.min(height, rect.bottom) - Math.max(0, rect.top);
        if (!rect.height || visibleHeight < Math.min(80, rect.height * .45)) continue;
        const offset = Math.abs(rect.top + rect.height / 2 - height / 2);
        if (offset >= distance) continue;
        closest = itemIndex.get(element);
        distance = offset;
      }
      return closest;
    }

    function nearbyGalleryArtworks() {
      const index = currentImage() ?? Math.max(0, (lastCrossingArtwork ?? 1) - 1);
      const range = crossingInterval * 2;
      return items.slice(Math.max(0, index - range), index + range + 1).map(item => item.link);
    }

    function galleryScrollLead(remaining) {
      if (!galleryScrollSample) return 0;
      const recency = Math.max(0, 1 - (performance.now() - galleryScrollSample.time) / 140);
      const limit = document.documentElement.clientHeight * 1.6;
      const distance = galleryScrollSpeed * Math.min(520, remaining * .72) * recency;
      return Math.max(-limit, Math.min(distance, limit));
    }

    function trackGalleryScroll() {
      if (mode === 'collapsed' && !dock.hasAttribute('data-icon-only') && !document.hidden &&
          !document.querySelector('dialog[open]')) {
        hideGreeting();
        dock.dataset.iconOnly = '';
        galleryIconSession = { landings: 0 };
        placeDock();
      }
      const time = performance.now();
      const top = galleryWindow().scrollY;
      if (galleryScrollSample) {
        const elapsed = time - galleryScrollSample.time;
        const distance = top - galleryScrollSample.top;
        const continuous = elapsed > 0 && elapsed < 140 && Math.abs(distance) < document.documentElement.clientHeight;
        const speed = continuous ? distance / elapsed : 0;
        galleryScrollSpeed = Math.sign(speed) === Math.sign(galleryScrollSpeed)
          ? galleryScrollSpeed * .4 + speed * .6 : speed;
      }
      galleryScrollSample = { top, time };
      scheduleGalleryCrossing();
    }

    function scheduleGalleryCrossing() {
      if (!crossingsReady || galleryNavigationRequest !== undefined || artworkApproach ||
          crossingInProgress || crossingFrame !== undefined) return;
      crossingFrame = requestAnimationFrame(() => {
        crossingFrame = undefined;
        if (galleryNavigationRequest !== undefined || artworkApproach || document.hidden ||
            document.querySelector('dialog[open]')) return;
        followArtwork();
        const index = currentImage();
        if (index === undefined) return;
        const artwork = index + 1;
        if (lastCrossingArtwork === undefined) {
          lastCrossingArtwork = Math.floor(artwork / crossingInterval) * crossingInterval;
          return;
        }
        // A fresh crossing needs a full interval in either scroll direction.
        const steps = Math.trunc((artwork - lastCrossingArtwork) / crossingInterval);
        if (!steps) return;
        lastCrossingArtwork += steps * crossingInterval;
        const crossing = crossGallery(jumpNext, nearbyGalleryArtworks, galleryScrollLead);
        if (!crossing) return;
        const iconSession = dock.hasAttribute('data-icon-only') ? galleryIconSession : undefined;
        jumpNext = !jumpNext;
        crossingInProgress = true;
        void crossing.then(landed => {
          crossingInProgress = false;
          if (!landed) return;
          if (iconSession && iconSession === galleryIconSession && dock.hasAttribute('data-icon-only') &&
              ++iconSession.landings % 2 === 0) {
            showGreeting(trigger.querySelector('.gallery-commentary__robot'), 1000);
          }
          scheduleGalleryCrossing();
        });
      });
    }

    function artworkInView() {
      const index = currentImage();
      if (index === undefined) return;
      const { visibleVariant: variant, filenames, image } = items[index];
      const artworkId = rendered.entries[index].artworkIds?.[variant];
      return { index, variant, artworkId, filename: filenames[variant], label: image.alt, catalogue };
    }

    function commentaryFor(artwork) {
      if (!artwork || (artwork.catalogue === undefined && metadata && (protectedAccess || searchForm.dataset.artworks)))
        return activeProject;
      const { artworkId, filename, label, variant } = artwork;
      const fallback = notesById.get(artworkId) ?? notesByFilename.get(filename);
      const context = metadata?.artworkContext(artwork.catalogue?.[artworkId], fallback) ?? fallback;
      if (context?.label !== undefined && context.note !== undefined) return context;
      return {
        ...context,
        label: context?.label ?? (variant ? `${label}, view ${variant + 1}` : label),
        note: context ? context.note ?? '' : activeProject.note,
      };
    }

    function followsGallery() {
      return !staticPage && (mode === 'preview' || mode === 'questions');
    }

    function updatePreview() {
      if (artworkApproach || !followsGallery() || document.hidden || document.querySelector('dialog[open]')) return;
      const artwork = artworkInView();
      if (mode === 'questions' && !artwork) return;
      const sameView = artwork?.index === shownArtwork?.index && artwork?.variant === shownArtwork?.variant;
      // Keep a search result and its dialogue until the visitor settles on another artwork.
      if (galleryMatch && (!shownArtwork || sameView || (galleryMatch.reference &&
          (artwork?.artworkId === galleryMatch.reference || artwork?.filename === galleryMatch.reference)))) {
        shownArtwork = artwork;
        return;
      }
      if (mode === 'questions' && sameView && artwork.catalogue === shownArtwork.catalogue) return;
      shownArtwork = artwork;
      galleryMatch = undefined;
      const context = commentaryFor(artwork);
      if (mode === 'preview') showNote(context);
      else {
        setPageNotesResult();
        showQuestions(context, undefined, false);
      }
    }

    function schedulePreview() {
      clearTimeout(timer);
      if (followsGallery()) timer = setTimeout(updatePreview, 420);
    }

    function collapse(event) {
      setMode('collapsed');
      // Escape and native keyboard activation return focus to the launcher.
      if (!event || (event.detail === 0 && event.isTrusted)) trigger.focus({ preventScroll: true });
    }

    let aboutFlight;
    const currentSection = () => document.querySelector(
      '.portfolio-home .site-nav[data-home-indicator] [data-home-link][aria-current]'
    )?.dataset.homeLink;

    function selectSection(section) {
      if (!staticPage) return;
      const context = section === 'about' ? about : project;
      if (!context || activeProject === context) return;
      if (section !== 'about' && aboutFlight && !aboutFlight.pending) stopFlight();
      activeProject = context;
      if (panel.hidden) return;
      setPageNotesResult();
      galleryMatch = undefined;
      showCurrentContext(context, false);
    }

    if (about) {
      selectSection(currentSection() ?? (location.hash === '#about-us' ? 'about' : 'portfolio'));
      document.addEventListener('portfolio-sectionchange', event => {
        // Avoid opening the About Us dialogue for a frame before takeoff hides it.
        if (event.detail !== 'about' || !aboutFlight?.pending) selectSection(event.detail);
      });
      document.querySelector('.portfolio-home #about-us')?.addEventListener('portfolio-sectionnavigate', async event => {
        if (mode === 'dismissed' || dock.hasAttribute('data-logo-flight') || aboutFlight) return;
        const section = event.currentTarget;
        const { scrollTop, takeoff, signal } = event.detail;
        const navigation = { pending: true };
        aboutFlight = navigation;
        const cancel = () => {
          if (!navigation.pending) stopFlight();
          aboutFlight = undefined;
          selectSection(currentSection() ?? 'portfolio');
        };
        signal.addEventListener('abort', cancel, { once: true });
        try {
          const ready = await takeoff;
          if (!ready || signal.aborted || mode === 'dismissed' || dock.hasAttribute('data-logo-flight')) return;
          navigation.pending = false;
          const expandOnArrival = panel.hidden;
          const from = dock.getBoundingClientRect();
          hideGreeting();
          selectSection('about');
          const landed = await flyToAbout(section, scrollTop, from);
          if (!landed || signal.aborted || mode === 'dismissed' || !expandOnArrival || activeProject !== about || !panel.hidden) return;
          const landing = dock.getBoundingClientRect();
          openCurrent(about, false);
          if (window.matchMedia('(prefers-reduced-motion: no-preference)').matches) revealPanelFrom(landing);
        } finally {
          signal.removeEventListener('abort', cancel);
          if (aboutFlight === navigation) {
            aboutFlight = undefined;
            if (navigation.pending) selectSection(currentSection() ?? 'portfolio');
          }
        }
      });
    }

    function showCurrentContext(context, moveFocus) {
      if (staticPage && fullPortfolio && activeProject === project && !exploredPortfolio) {
        rememberVisit();
        setMode('opening');
        if (moveFocus) panelToggle.focus({ preventScroll: true });
      } else {
        showQuestions(context ?? commentaryFor(shownArtwork), undefined, moveFocus);
      }
    }

    function openCurrent(context, moveFocus = true) {
      if (panel.hidden) closeFilterOptions?.();
      searchRequest++;
      searchInput.value = staticPage && fullPortfolio ? homeSearchDraft() : '';
      searchStatus.textContent = '';
      setPageNotesResult();
      galleryMatch = undefined;
      shownArtwork = artworkInView();
      showCurrentContext(context, moveFocus);
    }

    invitation?.querySelector('button').addEventListener('click', () => {
      if (mode !== 'opening') return;
      const source = captureHistorySource();
      searchRequest++;
      searchStatus.textContent = '';
      const header = document.querySelector('.portfolio-page > .site-header');
      const margin = (header?.getBoundingClientRect().height ?? 0) + 10;
      if (voice === 'personal') {
        // Give the grid room to meet the header when its rows end inside the viewport.
        fullPortfolio.style.minBlockSize = `calc(100vh - ${margin}px)`;
        fullPortfolio.style.minBlockSize = `calc(100dvh - ${margin}px)`;
      }
      const lift = Math.min(42, Math.max(0, dock.getBoundingClientRect().top - 12));
      const stopLift = () => dock.style.removeProperty('translate');
      const finish = () => {
        stopLift();
        if (mode !== 'opening') return;
        pushHistoryLocation(location.href, { destination: 'grid', top: window.scrollY }, source);
        showQuestions(project);
      };
      if (window.PortfolioPageScroll) {
        window.PortfolioPageScroll(fullPortfolio, {
          margin,
          onProgress: progress => {
            dock.style.translate = '0 ' + (-lift * Math.sin(progress * Math.PI)) + 'px';
          },
          onComplete: finish,
          onCancel: stopLift
        });
      } else {
        window.scrollBy({ top: fullPortfolio.getBoundingClientRect().top - margin, behavior: 'instant' });
        finish();
      }
    });

    function isCurrent(entry) {
      const key = about && activeProject === about ? 'about' : pageKey;
      return key ? entry.key === key : entry.url === location.pathname;
    }

    function currentTopic() {
      const title = activeProject.label ?? galleryTitle;
      return { title, context: activeProject, url: location.pathname, artworks: localArtworks };
    }

    async function loadSearchIndex() {
      const diagnostics = globalThis.window?.PortfolioDiagnostics;
      const audit = diagnostics && metadata?.createAudit?.();
      const [topics, artworks] = await Promise.all([loadTopics().catch(() => noTopics), loadArtworks()]);
      if (searchIndex?.topics === topics && searchIndex.artworks === artworks) {
        if (searchIndex.coverage) diagnostics?.state('eve-search', 'Last search', undefined, searchIndex.coverage);
        return searchIndex.entries;
      }
      const entries = metadata
        ? await metadata.enrichTopics(topics, artworks, { url: location.pathname, ready: galleryReady }, { audit })
        : [...topics];
      if (!protectedAccess && !entries.some(isCurrent)) {
        const topic = currentTopic();
        if (topic.title) entries.push(metadata?.addGalleryMetadata(topic, await galleryReady, artworks) ?? topic);
      }
      let coverage;
      if (audit) {
        try {
          coverage = metadata.coverageReport({ voice, topics, catalogue: artworks, entries, audit,
            topicsUrl: searchForm.dataset.topics, artworksUrl: searchForm.dataset.artworks });
          diagnostics.state('eve-search', 'Last search', undefined, coverage);
        } catch {
          diagnostics.state('eve-search', 'Unavailable', 'Search completed, but its diagnostic snapshot failed.');
        }
      }
      if (entries.every(topic => !topic.manifest || topic.metadataFields)) searchIndex = { topics, artworks, entries, coverage };
      return entries;
    }

    function setPageNotesResult(result) {
      pageNotesResult = result;
      searchBack.hidden = !result;
      if (!result) return;
      searchBack.textContent = result.view ? '>>' : 'Page notes';
      searchBack.setAttribute('aria-label', result.view ? 'Return to search result' : 'Back to page notes');
    }

    function showMatch(match, query, moveFocus, jump = true, scrollTop, approach = moveFocus) {
      const { entry, context, reply } = match;
      galleryMatch = { reference: entry.reference };
      shownArtwork = jump && !entry.reference ? undefined : artworkInView();
      searchInput.value = query ?? reply?.question ?? entry.title;
      searchStatus.textContent = match.corrections?.size
        ? `Matched “${[...match.corrections.values()].join('” and “')}”.` : '';
      setPageNotesResult(entry.title && (reply || entry.reference) ? { match, status: searchStatus.textContent } : undefined);
      if (about) activeProject = project;
      showQuestions(context, match, moveFocus);
      if (jump) {
        revealMatch(entry, scrollTop, approach);
        schedulePreview();
      }
    }

    function revealMatch(entry, scrollTop, approach) {
      if (!entry.reference) {
        lastCrossingArtwork = undefined;
        galleryWindow().scrollTo({ top: scrollTop ?? 0, behavior: 'instant' });
        return;
      }
      const hash = location.hash;
      void Promise.resolve(galleryReady).then(gallery => {
        if (location.hash !== hash) return;
        const revealed = gallery?.revealImage?.(entry.reference, scrollTop, { approach });
        if (revealed) {
          lastCrossingArtwork = undefined;
          if (revealed.then) {
            artworkApproach = revealed;
            void revealed.then(() => {
              if (artworkApproach !== revealed) return;
              artworkApproach = undefined;
              shownArtwork = undefined;
              schedulePreview();
            });
          }
        } else {
          searchStatus.textContent = 'This artwork is unavailable in the gallery.';
        }
      });
    }

    function openMatchFromUrl(jump = true, scrollTop, approach = false) {
      const selection = new URLSearchParams(location.hash.slice(1));
      if (selection.get('show-work') !== '1') return false;
      if (selection.get('from-tile') === '1' && galleryReady) {
        const href = location.href;
        const request = searchRequest;
        void Promise.resolve(galleryReady).then(gallery => {
          if (href !== location.href || request !== searchRequest) return;
          const first = gallery?.entries[0];
          const reference = selection.get('artwork');
          // A filter can hide the tile's usual preview. Use an artwork that is in this view.
          if (first && !gallery.entries.some(entry =>
            entry.artworkIds?.includes(reference) || GalleryData.images(entry).includes(reference))) {
            selection.set('artwork', first.artworkIds?.[0] ?? first.image);
            const url = new URL(href);
            url.hash = selection;
            const entry = historyLocation();
            const state = entry ? { ...history.state, portfolioAssistant: { ...entry, href: url.href } } : history.state;
            history.replaceState(state, '', url.href);
          }
          showMatchFromSelection(selection, jump, scrollTop, approach);
        });
      } else showMatchFromSelection(selection, jump, scrollTop, approach);
      return true;
    }

    function showMatchFromSelection(selection, jump, scrollTop, approach) {
      const reference = selection.get('artwork');
      if (mode === 'dismissed' || (mode === 'collapsed' && selection.get('from-tile') === '1' &&
          historyLocation()?.destination === 'tile')) {
        if (jump) revealMatch({ reference }, scrollTop, approach);
        return;
      }
      const artwork = localArtworks.find(item => item.reference === reference);
      const fallback = artwork ? { ...artwork, parent: project } : {
        title: project.label ?? galleryTitle,
        context: project,
        reference
      };
      const query = selection.get('query');
      const { words, exclusions, platformScope, explicitWorkTarget } = query ? parseSearchQuery(query) : { words: [], exclusions: [] };
      const corrections = new Map(selection.getAll('spelling').map(value => value.split(':', 2))
        .filter(([from, to]) => words.includes(from) && to));
      const matchedWords = [...new Set(words.map(word => corrections.get(word) ?? word))];
      const evidenceWords = selection.get('subject') === '1' ? recognizeSubjects(matchedWords) : matchedWords;
      const supportingFields = exclusions.length ? selection.getAll('evidence').filter(label =>
        exclusionFacets.some(group => group.includes(label))) : [];
      function showArrival(entry, jumpToImage) {
        const evidence = evidenceWords.length && metadataEvidence(entry, evidenceWords, supportingFields, platformScope, explicitWorkTarget);
        const match = searchTopic(entry, evidence);
        match.corrections = corrections;
        match.reply = match.replies.find(reply => reply.id === selection.get('answer'));
        showMatch(match, query, false, jumpToImage, scrollTop, approach);
      }

      if ((!query && !reference) || !metadata || !galleryReady) {
        showArrival(fallback, jump);
        return;
      }

      // Open the panel without restoring older artwork text that may have been cleared online.
      const pending = { title: '', context: { note: '', questions: [] }, reference };
      showMatch(searchTopic(pending), query ?? '', false, false);
      searchStatus.textContent = 'Loading artwork information…';
      if (jump) revealMatch(fallback, scrollTop, approach);
      const hash = location.hash;
      const request = searchRequest;
      const galleryEvidence = words.includes(standaloneVR)
        ? loadTopics().then(topics => topics.find(topic => topic.url === location.pathname)?.authoredGalleryEvidence)
          .catch(() => undefined)
        : undefined;
      void Promise.all([galleryReady, loadCurrentArtworks(), galleryEvidence]).then(([manifest, artworks, authoredGalleryEvidence]) => {
        if (hash !== location.hash || request !== searchRequest) return;
        const selected = metadata.addGalleryMetadata({ ...currentTopic(), authoredGalleryEvidence }, manifest, artworks);
        const candidate = reference
          ? selected.artworks?.find(item => item.reference === reference) : selected;
        showArrival(candidate ? { ...candidate, parent: project } : fallback, false);
      });
    }

    searchForm.addEventListener('submit', async event => {
      event.preventDefault();
      const query = searchInput.value.trim();
      const request = ++searchRequest;
      const diagnostics = globalThis.window?.PortfolioDiagnostics;
      const trace = Boolean(diagnostics) && !protectedAccess;
      if (!query) {
        diagnostics?.state('eve-result', 'Last search result', undefined, { voice, method: 'No result' });
        return;
      }
      diagnostics?.state('eve-result', 'Last search result', undefined, { voice, method: 'Search pending' });
      const conditions = parseSearchQuery(query);
      if (conditions.ambiguousExclusion) {
        diagnostics?.state('eve-result', 'Last search result', undefined, { voice, method: 'No result' });
        searchStatus.textContent = 'Name what you want to find and state each exclusion separately.';
        return;
      }
      searchStatus.textContent = 'Finding a topic…';
      let topics;
      try {
        topics = await loadSearchIndex();
        if (filters?.pending) await filters.ready;
      } catch {
        if (request === searchRequest) {
          diagnostics?.state('eve-result', 'Last search result', undefined, { voice, method: 'Search unavailable' });
          searchStatus.textContent = 'Could not load topics. Try again.';
        }
        return;
      }
      if (request !== searchRequest) return;
      if (filters?.active) topics = topics.filter(filters.matchesTopic);
      const candidates = [...topics];
      if (protectedAccess && metadata) {
        const [manifest, records] = await Promise.all([galleryReady, loadCurrentArtworks()]);
        if (request !== searchRequest || !protectedAccess.isActive()) return;
        const current = metadata.addGalleryMetadata(currentTopic(), manifest, records);
        if (!filters?.active || filters.matchesTopic(current)) candidates.push(current);
      }
      for (const topic of [...candidates]) {
        for (const artwork of topic.artworks ?? []) {
          const entry = { ...artwork, url: topic.url, parent: topic.context, ...(trace ? { galleryTitle: topic.title } : {}) };
          if (!filters?.active || filters.matchesTopic(entry)) candidates.push(entry);
        }
      }
      const result = findTopic(conditions, candidates, isCurrent, trace);
      if (protectedAccess) {
        // The protected index can influence eligibility and spelling even when a public entry wins.
        const protectedMatch = result?.entry.url === location.pathname;
        const method = protectedMatch ? 'Protected match — evidence not persisted' : 'Restricted gallery search';
        diagnostics?.state('eve-result', 'Last search result', undefined, { voice, method });
        if (protectedMatch) {
          if (protectedAccess.isActive()) showMatch(result, query, true);
          return;
        }
      }
      const curated = result ? undefined : chooseFallbackArtwork(topics, fallbackGalleries, lastFallback, filters);
      const fallback = curated ?? (!result && filters?.active ? topics.find(topic => topic.manifest && topic.url !== location.pathname) ??
          topics.find(topic => topic.manifest) : undefined);
      if (trace) {
        const method = !result ? fallback ? 'Gallery fallback' : 'No result'
          : result.corrections?.size ? result.recognizedSubject ? 'Spelling correction and subject recognition' : 'Spelling correction'
            : result.recognizedSubject ? 'Subject recognition' : 'Direct match';
        diagnostics.state('eve-result', 'Last search result', undefined, {
          voice, title: (result?.entry ?? fallback)?.title,
          method,
          corrections: result?.corrections && [...result.corrections.values()], sources: result?.sources,
          score: result?.score, contributions: result?.contributions, checks: result?.checks,
          galleryTitle: (result?.entry ?? fallback)?.galleryTitle, competitors: result?.competitors,
        });
      }
      if (!result && !fallback) {
        searchStatus.textContent = filters?.active ? 'Try another search or show all work.' :
          'Could not load gallery suggestions. Try again.';
        return;
      }
      const match = result ?? searchTopic(fallback);
      const shownQuery = result || curated ? query : undefined;
      const { entry, reply } = match;
      const url = new URL(entry.url, location.href);
      const selection = new URLSearchParams({ 'show-work': '1' });
      if (entry.reference) selection.set('artwork', entry.reference);
      if (reply) selection.set('answer', reply.id);
      if (result && (entry.catalogueArtwork || entry.metadataFields?.length || match.corrections?.size || match.recognizedSubject)) {
        selection.set('query', query);
      }
      if (match.recognizedSubject) selection.set('subject', '1');
      for (const [from, to] of match.corrections ?? []) selection.append('spelling', `${from}:${to}`);
      for (const field of new Set(match.supportingFields)) selection.append('evidence', field);
      url.hash = selection.toString();
      const crossPage = url.origin !== location.origin || url.pathname !== location.pathname || url.search !== location.search;
      const galleryJump = Boolean(entry.reference || entry.manifest || (!staticPage && !crossPage));
      const source = captureHistorySource();
      if (crossPage) {
        const navigation = globalThis.window?.EveGalleryNavigation;
        if (!protectedAccess && navigation?.supports(url)) {
          if (await showGalleryResult(url, source, request, match, shownQuery)) rememberFallback(curated);
          return;
        }
        if (galleryJump) void flyDockTo(galleryLanding);
        rememberCrossPageArrival(url, source, galleryJump);
        rememberFallback(curated);
        location.assign(url.href);
        return;
      }
      if (galleryJump) {
        const href = location.href;
        const landed = await flyDockTo(galleryLanding);
        if (request !== searchRequest || href !== location.href) return;
        if (!landed) {
          searchStatus.textContent = '';
          return;
        }
      }
      if (location.hash !== url.hash || (!entry.reference && galleryWindow().scrollY > 1)) {
        pushHistoryLocation(url.href, { destination: 'search', dockPosition: dockPosition() }, source);
      }
      showMatch(match, shownQuery, true);
      rememberFallback(curated);
    });
    searchInput.addEventListener('input', () => {
      if (!protectedAccess) rememberSearchDraft();
      pendingGallery?.abort();
      searchRequest++;
      searchStatus.textContent = '';
    });

    document.getElementById('full-portfolio')?.addEventListener('click', event => {
      if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey ||
          event.shiftKey || event.altKey) return;
      const link = event.target.closest?.('a.portfolio-card[data-gallery-preview]');
      if (!link || (link.target && link.target !== '_self') || link.hasAttribute('download')) return;
      const url = new URL(link.href);
      if (!window.EveGalleryNavigation?.supports(url) ||
          new URLSearchParams(url.hash.slice(1)).get('from-tile') !== '1') return;

      event.preventDefault();
      const request = ++searchRequest;
      const href = location.href;
      void showGalleryResult(url, captureHistorySource(), request).then(opened => {
        if (!opened && request === searchRequest && href === location.href) location.assign(url.href);
      });
    });

    trigger.addEventListener('click', () => openCurrent());
    function reopen() {
      rememberDismissal(false);
      openCurrent();
    }

    async function reopenFromLogo() {
      if (mode !== 'dismissed' || dock.hasAttribute('data-logo-flight')) return;
      rememberDismissal(false);
      dock.dataset.logoFlight = '';
      dock.hidden = false;
      logoRestore.hidden = true;
      if (restore) restore.hidden = true;
      placeDock();
      const landing = dock.getBoundingClientRect();
      let landed;
      try {
        landed = await flyBetweenDockAndLogo('reverse');
      } finally {
        delete dock.dataset.logoFlight;
        if (mode === 'dismissed') openCurrent();
      }
      if (landed && !panel.hidden) revealPanelFrom(landing);
    }

    function revealPanelFrom(landing) {
      // The bottom-docked panel grows upward when it opens. Start its reveal at the landing point.
      const opened = dock.getBoundingClientRect();
      const dx = landing.left - opened.left;
      const dy = landing.top - opened.top;
      if (Math.hypot(dx, dy) <= 6) return;
      const reveal = panel.getAnimations().find(animation => animation.animationName === 'gallery-commentary-in');
      const scale = opened.width / dock.offsetWidth;
      reveal?.effect.setKeyframes([
        { opacity: 0, transform: `translate(${dx / scale}px, ${dy / scale}px)` },
        { opacity: 1, transform: 'none' },
      ]);
    }

    restore?.addEventListener('click', reopen);
    logoRestore?.addEventListener('click', reopenFromLogo);
    explore.addEventListener('click', () => openCurrent());
    searchBack.addEventListener('click', () => {
      if (!pageNotesResult) return;
      const { match, status, view } = pageNotesResult;
      searchRequest++;
      shownArtwork = artworkInView();
      if (view) {
        setPageNotesResult({ match, status });
        searchStatus.textContent = status;
        galleryMatch = { reference: match.entry.reference };
        showQuestions(match.context, match, false, view);
        panelBody.scrollTop = view.scrollTop;
      } else {
        setPageNotesResult({ match, status, view: {
          conversation,
          openQuestion: Array.from(questions.children).findIndex(question => question.open),
          scrollTop: panelBody.scrollTop,
        } });
        searchStatus.textContent = '';
        // Keep the overview until the visitor settles on another artwork.
        galleryMatch = {};
        showCurrentContext(activeProject, false);
      }
      searchBack.focus({ preventScroll: true });
    });
    if (restart) {
      document.addEventListener('click', event => {
        if (!dialogueEnabled || panel.hidden || dock.hasAttribute('data-flying') || !event.detail ||
            event.defaultPrevented || event.button !== 0 ||
            event.ctrlKey || event.metaKey || event.shiftKey || event.altKey ||
            event.target.closest?.('button, input, select, textarea, summary, a:not(.shot)')) return;
        const { clientX: x, clientY: y } = event;
        const body = panelBody.getBoundingClientRect();
        if (y < body.top || y >= body.bottom) return;
        // The scrollable body clips CSS hit areas. Add one button width on the outside.
        const back = Array.from(panelBody.querySelectorAll('.gallery-commentary__arrow-back')).find(button => {
          const { left, width, top, bottom } = button.getBoundingClientRect();
          return x >= left - width && x < left && y >= top && y < bottom;
        });
        if (!back) return;
        event.preventDefault();
        event.stopPropagation();
        back.click();
      }, { capture: true });
    }
    locationBack?.addEventListener('click', () => {
      if (historyLocation()?.destination) history.back();
    });
    restart?.addEventListener('click', () => {
      conversation.history.length = 1;
      showTurn();
    });
    (panelToggle ?? panel.querySelector('.gallery-commentary__close'))?.addEventListener('click', collapse);
    async function dismiss() {
      if (dock.hasAttribute('data-logo-flight')) return;
      const focusTarget = items[currentImage()]?.link ?? restore;
      rememberVisit();
      rememberDismissal(true);
      hideGreeting();
      dock.dataset.logoFlight = '';
      let landed;
      try {
        landed = await flyBetweenDockAndLogo();
      } finally {
        setMode('dismissed');
        delete dock.dataset.logoFlight;
        if (dock.contains(document.activeElement) || document.activeElement === document.body) {
          (landed ? logoRestore : focusTarget)?.focus({ preventScroll: true });
        }
      }
    }

    dock.querySelector('[data-commentary-dismiss], .gallery-commentary__dismiss')?.addEventListener('click', dismiss);
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.defaultPrevented || panel.hidden ||
          event.target.closest?.('dialog') || document.querySelector('dialog[open]')) return;
      if (panel.contains(document.activeElement)) collapse();
      else setMode('collapsed');
    });
    // Let wheel input scroll the answer sheet independently of the gallery.
    panel.addEventListener('wheel', event => event.stopPropagation(), { passive: true });
    window.addEventListener('scroll', schedulePreview, { passive: true });
    window.addEventListener('resize', schedulePreview, { passive: true });

    function canUseOriginalPage(url) {
      const { initialUrl } = window.EveGalleryNavigation;
      return url.pathname === initialUrl.pathname && url.search === initialUrl.search;
    }

    async function prepareGallery(url, stageArtwork = false) {
      pendingGallery?.abort();
      const pending = new AbortController();
      pendingGallery = pending;
      const view = await window.EveGalleryNavigation.prepare(url, pending.signal, { stageArtwork });
      if (pendingGallery === pending) pendingGallery = undefined;
      return view;
    }

    async function showGalleryResult(url, source, request, match, query) {
      const href = location.href;
      const original = canUseOriginalPage(url);
      const fromTile = !match;
      galleryNavigationRequest = request;
      searchStatus.textContent = 'Loading gallery…';
      const [view] = await Promise.all([
        original ? undefined : prepareGallery(url, true),
        fromTile && panel.hidden ? undefined : flyDockTo(galleryLanding),
      ]);
      if (galleryNavigationRequest === request) galleryNavigationRequest = undefined;
      if (request !== searchRequest || href !== location.href) {
        view?.frame.remove();
        return;
      }
      if (!original && !view) {
        searchStatus.textContent = 'Could not load this gallery. Try again.';
        return;
      }
      const destination = fromTile ? 'tile' : 'search';
      pushHistoryLocation(url.href, { destination, dockPosition: dockPosition() }, source);
      mountGallery(view);
      if (fromTile) {
        view?.frame.focus({ preventScroll: true });
        openMatchFromUrl(true, undefined, true);
      } else showMatch(match, query, true);
      return true;
    }

    function mountGallery(view) {
      galleryEvents?.abort();
      const navigation = window.EveGalleryNavigation;
      if (view) navigation.show(view);
      else navigation.close();
      const page = view ? readPage(view.commentary) : initialPage;
      ({ galleryTitle, staticPage, about, project, dialogueEnabled, pageKey, localArtworks, notesById, notesByFilename } = page);
      activeProject = project;
      displayed = shownArtwork = galleryMatch = conversation = artworkApproach = galleryScrollSample = undefined;
      setPageNotesResult();
      galleryScrollSpeed = 0;
      galleryReady = view ? Promise.resolve(view.gallery) : initialGalleryReady;
      stopFlight();
      if (restart) restart.hidden = true;
      const signal = bindGallery();
      if (view) {
        restore = view.document.querySelector('.gallery-commentary-restore');
        logoRestore = attachLogoRestore(view.document, signal);
        restore?.addEventListener('click', reopen, { signal });
        logoRestore?.addEventListener('click', reopenFromLogo, { signal });
        view.document.documentElement.toggleAttribute('data-eve-christmas',
          document.documentElement.hasAttribute('data-eve-christmas'));
      } else {
        restore = initialRestore;
        logoRestore = initialLogoRestore;
      }
      if (restore) restore.hidden = mode !== 'dismissed';
      if (logoRestore) logoRestore.hidden = mode !== 'dismissed';
    }

    function bindGallery() {
      const events = new AbortController();
      galleryEvents = events;
      const { signal } = events;
      const view = galleryWindow();
      if (view !== window) watchMagneticHover?.(view, signal);
      rendered = undefined;
      items = [];
      visible.clear();
      itemIndex.clear();
      crossingsReady = false;
      lastCrossingArtwork = undefined;
      if (crossingFrame !== undefined) cancelAnimationFrame(crossingFrame);
      crossingFrame = undefined;
      void galleryReady?.then(async gallery => {
        if (signal.aborted || !gallery?.items.length) return;
        rendered = gallery;
        items = gallery.items;
        const observer = new view.IntersectionObserver(records => {
          if (signal.aborted) return;
          for (const { target, isIntersecting } of records) {
            if (isIntersecting) visible.add(target);
            else visible.delete(target);
          }
          schedulePreview();
          scheduleGalleryCrossing();
        });
        signal.addEventListener('abort', () => observer.disconnect(), { once: true });
        for (const [index, item] of items.entries()) {
          itemIndex.set(item.element, index);
          observer.observe(item.element);
        }
        view.document.querySelector('.gallery')?.addEventListener('gallery-artworkchange', schedulePreview, { signal });
        await gallery.firstReady;
        if (signal.aborted) return;
        if (items.length >= crossingInterval) {
          const initialArtwork = (currentImage(itemIndex.keys()) ?? -1) + 1;
          lastCrossingArtwork = Math.floor(initialArtwork / crossingInterval) * crossingInterval;
          crossingsReady = true;
        }
        view.addEventListener('scroll', trackGalleryScroll, { passive: true, signal });
      });
      return signal;
    }

    if (window.EveGalleryNavigation) window.EveGalleryNavigation.refreshForFilters = async url => {
      if (!window.EveGalleryNavigation.supports(url)) {
        if (canUseOriginalPage(url)) {
          pushHistoryLocation(url.href, { destination: 'filters', dockPosition: dockPosition() }, captureHistorySource());
          mountGallery();
          openCurrent(activeProject, false);
        } else location.assign(url.href);
        return true;
      }
      const href = location.href;
      const request = ++searchRequest;
      const view = await prepareGallery(url);
      if (href !== location.href || request !== searchRequest || !view) {
        view?.frame.remove();
        return false;
      }
      const entry = historyLocation();
      history.replaceState({ ...history.state, portfolioAssistant: { ...entry, href: url.href } }, '', url.href);
      mountGallery(view);
      if (!openMatchFromUrl() && mode !== 'dismissed') openCurrent(activeProject, false);
      return true;
    };

    function restoreHistoryLocation() {
      const entry = historyLocation();
      updateLocationBack();
      if (staticPage && fullPortfolio) searchInput.value = homeSearchDraft();
      if (!entry) return false;
      if (mode === 'dismissed') return openMatchFromUrl(true, entry.top);
      searchRequest++;
      const position = historyDockPosition(entry);
      if (position !== undefined) placeDockAt(position);
      // Revisit a previous search match with its selected comparison, if any.
      if (openMatchFromUrl(true, entry.top)) return true;
      activeProject = entry.about && about ? about : project;
      const restoredMode = entry.mode ?? (entry.destination === 'grid' ? 'questions' : 'collapsed');
      if (restoredMode === 'opening' || restoredMode === 'questions') {
        exploredPortfolio = restoredMode === 'questions';
        openCurrent(activeProject, false);
      } else {
        if (restoredMode === 'preview') showNote(activeProject);
        setMode(restoredMode);
      }
      if (Number.isFinite(entry.top)) {
        const scroll = () => window.requestAnimationFrame(() => {
          if (historyLocation() !== entry) return;
          lastCrossingArtwork = undefined;
          galleryWindow().scrollTo({ top: entry.top, behavior: 'instant' });
        });
        if (galleryReady && !rendered) void galleryReady.then(gallery => gallery?.firstReady).then(scroll, scroll);
        else scroll();
      }
      return true;
    }

    async function restoreGalleryHistory() {
      pendingGallery?.abort();
      const navigation = window.EveGalleryNavigation;
      const url = new URL(location.href);
      if (navigation?.current && canUseOriginalPage(url)) mountGallery();
      else if (navigation?.supports(url) && !canUseOriginalPage(url) &&
          (navigation.current?.url.pathname !== url.pathname || navigation.current.url.search !== url.search)) {
        const request = ++searchRequest;
        const view = await prepareGallery(url);
        if (request !== searchRequest || url.href !== location.href) {
          view?.frame.remove();
          return;
        }
        if (!view) {
          location.reload();
          return;
        }
        mountGallery(view);
      }
      restoreHistoryLocation();
    }

    window.addEventListener('popstate', restoreGalleryHistory);
    window.addEventListener('pageshow', event => {
      if (!event.persisted) return;
      lastCrossingArtwork = undefined;
      if (isDismissed()) {
        setMode('dismissed');
        restoreHistoryLocation();
        return;
      }
      if (mode === 'dismissed') setMode('collapsed');
      if (!restoreHistoryLocation() && !openMatchFromUrl(false)) setMode('collapsed');
    });
    window.addEventListener('pagehide', () => {
      pendingGallery?.abort();
      searchRequest++;
    });
    window.addEventListener('hashchange', () => {
      updateLocationBack();
      if (!historyLocation()) openMatchFromUrl();
    });
    document.addEventListener('visibilitychange', schedulePreview);
    document.addEventListener('close', schedulePreview, true);
    const sameSite = document.referrer && new URL(document.referrer).origin === location.origin;
    const arrivalPosition = staticPage ? undefined : galleryLanding;
    const arrival = claimHistoryArrival(arrivalPosition);
    if (arrival && arrivalPosition) {
      dock.dataset.searchArrival = '';
      placeDockAt(arrivalPosition);
    }
    const state = visitState();
    const tileArrival = navigationType === 'navigate' &&
      new URLSearchParams(location.hash.slice(1)).get('from-tile') === '1';
    if (staticPage && fullPortfolio) searchInput.value = homeSearchDraft();
    if (reload) rememberDismissal(false);
    if (isDismissed()) {
      setMode('dismissed');
      openMatchFromUrl(true, historyLocation()?.top, tileArrival);
    } else if (!(navigationType === 'back_forward' && restoreHistoryLocation()) &&
        !openMatchFromUrl(true, undefined, Boolean(arrival) || tileArrival)) {
      if (reload || (navigationType !== 'back_forward' && (!sameSite || !state))) {
        if (staticPage) openCurrent(activeProject, false);
        else {
          showNote(activeProject);
          rememberVisit();
          setMode('preview');
        }
      } else setMode('collapsed');
    }
    dock.inert = false;
    delete document.documentElement.dataset.eveGalleryArrival;
    if (arrivalPosition && mode !== 'dismissed') void resumeDockFlight(arrival?.flight);

    // Register the on-demand diagnostic on pages with EVE. It uses a separate fresh
    // request store and never changes the visitor's search index or offline cache.
    if (window.PortfolioDiagnostics && metadata?.validateCoverage) {
      const diagnostic = window.PortfolioDiagnostics;
      diagnostic.runEveValidation = (portfolio = voice) => metadata.validateCoverage({ voice: portfolio,
        topicsUrl: searchForm.dataset.topics, artworksUrl: searchForm.dataset.artworks });
      diagnostic.state('eve-validation', 'Ready', 'Run full validation to measure coverage for this portfolio.');
    }

    // Let the gallery and its visible artwork take priority over background data.
    if (metadata && (protectedAccess || searchForm.dataset.artworks)) {
      const prefetch = () => setTimeout(() => { void loadCurrentArtworks(); }, 0);
      if (document.readyState === 'complete') prefetch();
      else window.addEventListener('load', prefetch, { once: true });
    }

    bindGallery();
  }

  void start();
})();
