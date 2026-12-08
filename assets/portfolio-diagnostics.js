(() => {
  'use strict';

  const diagnostics = window.PortfolioDiagnostics;
  if (!diagnostics?.pending) return;
  const { pending, observer, enabledKey, reportKey, positionKey, viewKey, section, style, expandOnLoad } = diagnostics;
  const signal = observer.signal;
  const labels = {
    'resume-timeline': 'Résumé timeline',
    'resume-smoother': 'Résumé scroll smoothing',
    'resume-reveals': 'Résumé card reveals',
    'gallery-edge': 'Gallery edge transition',
    'gallery-wheel': 'Gallery wheel scrolling',
    'gallery-smoother': 'Gallery scroll smoothing',
    'gallery-map-preview': 'Map thumbnail animation',
    'gallery-touch': 'Gallery touch scrolling',
    'gallery-swipe': 'Gallery touch navigation',
    'portfolio-reveals': 'Portfolio card reveals',
    'portfolio-preview': 'Portfolio tile previews',
    'about-entry': 'About Us page reveal'
  };
  const expected = {
    resume: ['resume-timeline', 'resume-smoother', 'resume-reveals'],
    gallery: ['gallery-edge', 'gallery-wheel', 'gallery-touch', 'gallery-swipe'],
    portfolio: ['portfolio-reveals'],
    about: ['about-entry']
  };
  const features = {};
  const tallies = {};
  const motion = {};
  const events = [];
  const input = { wheel: 0, smallPixelWheel: 0, touchStarts: 0, mousePresses: 0, penPresses: 0, scrollEvents: 0 };
  const pageId = performance.timeOrigin;
  const portfolios = { studio: 'Studio portfolio', personal: 'Personal portfolio' };
  const resizeEdges = ['top', 'right', 'bottom', 'left', 'top left', 'top right', 'bottom left', 'bottom right'];
  const knowledgeComponents = {
    galleryCommentaryStudio: ['Studio Gallery Commentary', 'gallery_commentary_studio.json'],
    galleryCommentaryPersonal: ['Personal Gallery Commentary', 'gallery_commentary_personal.json'],
    pageCommentaryStudio: ['Studio Page Commentary', 'page_commentary_studio.json'],
    pageCommentaryPersonal: ['Personal Page Commentary', 'page_commentary_personal.json'],
    personality: ['Personality & Tooltips', 'eve_personality.json']
  };
  const knowledgeHistory = diagnostics.knowledgeVersions?.components ?? {};
  const knowledgeVersions = Object.fromEntries(Object.keys(knowledgeComponents).flatMap(key => {
    const current = knowledgeHistory[key]?.at(-1);
    return current ? [[key, { version: current.version, date: current.date, blob: current.blob }]] : [];
  }));
  const evidenceSources = {
    record: 'Production records', visual: 'Visual analysis', manual: 'Manual catalogue edits', commentary: 'Authored EVE commentary',
  };
  const sourceName = origin => origin === 'catalogue' ? 'Artwork catalogue' : evidenceSources[origin];
  let panel, results, summary, status, actions, manualCopy, stylesheet;
  let website, eve;
  let eveVoice = /^\/artur(?:\/|$)/.test(location.pathname) ? 'personal' : 'studio';
  let renderTimer, frameRequest;
  let activeTest, lastTest;
  let eveRunning = false;
  let renderedVoice, renderedSearch, renderedValidation, renderedResult;
  let movement = 0;
  let priorPages = readPriorPages();

  function readPriorPages() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(reportKey) || '[]');
      if (Array.isArray(saved)) return saved.slice(-6).filter(page => page?.id !== pageId);
    } catch {}
    return [];
  }

  const rounded = value => Math.round(value * 1000) / 1000;
  const matches = query => window.matchMedia(query).matches;

  function environment() {
    return {
      browser: navigator.userAgent.match(/\b(?:Edg|Chrome|Firefox|Version)\/[\d.]+/)?.[0] || 'Other',
      viewport: { width: window.innerWidth, height: window.innerHeight, pixelRatio: window.devicePixelRatio },
      primaryPointer: matches('(pointer: fine)') ? 'fine' : matches('(pointer: coarse)') ? 'coarse' : 'none',
      primaryHover: matches('(hover: hover)'),
      finePointerAvailable: matches('(any-pointer: fine)'),
      coarsePointerAvailable: matches('(any-pointer: coarse)'),
      hoverAvailable: matches('(any-hover: hover)'),
      touchPoints: navigator.maxTouchPoints || 0,
      reducedMotion: matches('(prefers-reduced-motion: reduce)')
    };
  }

  function libraries() {
    return Object.fromEntries(['gsap', 'Flip', 'ScrollTrigger', 'ScrollSmoother', 'DrawSVGPlugin', 'MotionPathPlugin']
      .map(name => [name, window[name]?.version || Boolean(window[name])]));
  }

  function resumeCards() {
    const track = document.querySelector('[data-career-timeline]');
    if (!track) return undefined;
    const images = [...track.querySelectorAll('.career-preview img')];
    return {
      layout: track.classList.contains('career-track--narrow') ? 'narrow' : 'wide',
      scroller: document.documentElement.classList.contains('career-local-scroll') ? 'local' : 'window',
      timelineState: track.dataset.timelineState || 'uninitialized',
      milestones: track.querySelectorAll('.career-milestone').length,
      waiting: track.querySelectorAll('.career-milestone--awaiting-reveal').length,
      images: images.length,
      imagesLoaded: images.filter(image => image.complete && image.naturalWidth > 0).length,
      scrollDistance: track.dataset.scrollDistance ? Number(track.dataset.scrollDistance) : undefined
    };
  }

  function page() {
    const loading = diagnostics.loadingLibraries();
    return {
      id: pageId, path: location.pathname, section, environment: environment(), libraries: libraries(),
      loadingLibraries: loading.length ? loading : undefined,
      knowledgeVersions, features, tallies, motion, input, resume: section === 'resume' ? resumeCards() : undefined, test: lastTest, events
    };
  }

  function report() {
    return { version: 1, pages: [...priorPages, page()] };
  }

  function refreshSoon() {
    if (!panel?.open || renderTimer || activeTest) return;
    renderTimer = window.setTimeout(() => {
      renderTimer = undefined;
      render();
    }, 350);
  }

  function state(feature, mode, reason, details) {
    const before = features[feature];
    if (before?.mode === mode && before.reason === reason && !details) return;
    features[feature] = { mode, reason, details };
    if (feature === 'eve-result' || feature === 'eve-search') {
      features[feature].recordedAt = pageId + performance.now();
    }
    refreshSoon();
  }

  function count(feature, activity, amount = 1) {
    const totals = tallies[feature] ||= {};
    totals[activity] = (totals[activity] || 0) + amount;
    refreshSoon();
  }

  function event(feature, activity, details) {
    count(feature, activity);
    if (events.length === 64) events.shift();
    events.push({ atMs: Math.round(performance.now()), feature, activity, details });
  }

  function sample(feature, position, nativePosition) {
    if (!Number.isFinite(position)) return;
    const sample = motion[feature] ||= { first: position, last: position, advances: 0, callbacks: 0 };
    sample.callbacks++;
    if (sample.last !== position) {
      sample.advances++;
      sample.last = position;
      sample.min = Math.min(sample.min ?? sample.first, position);
      sample.max = Math.max(sample.max ?? sample.first, position);
      movement++;
    }
    if (Number.isFinite(nativePosition)) {
      sample.maxNativeDifferencePx = Math.max(sample.maxNativeDifferencePx || 0, rounded(Math.abs(nativePosition - position)));
    }
    refreshSoon();
  }

  function outsidePanel(event) {
    return !panel || !(event.target instanceof Node) || !panel.contains(event.target);
  }

  function counters() {
    return {
      input: { ...input },
      advances: Object.fromEntries(Object.entries(motion).map(([key, value]) => [key, value.advances])),
      activities: Object.fromEntries(Object.entries(tallies).map(([key, value]) => [key, { ...value }]))
    };
  }

  function finishTest(reason) {
    if (!activeTest) return;
    const { started, intervals, movingIntervals, longMovingIntervals, worstMovingInterval, before, cardsAtStart } = activeTest;
    cancelAnimationFrame(frameRequest);
    activeTest = undefined;
    lastTest = {
      reason, durationMs: Math.round(performance.now() - started), intervals, movingIntervals,
      movingIntervalsOver34Ms: longMovingIntervals, worstMovingIntervalMs: rounded(worstMovingInterval),
      before, after: counters(), cardsAtStart, cardsAtEnd: section === 'resume' ? resumeCards() : undefined
    };
    if (actions) {
      actions.querySelector('[data-record]').textContent = 'Record 10 seconds';
      status.textContent = movingIntervals
        ? movingIntervals + ' frame intervals during motion. Longest: ' + lastTest.worstMovingIntervalMs + ' ms. Over 34 ms: ' + longMovingIntervals + '.'
        : 'The sample ended without observing motion.';
    }
    render();
  }

  function recordTest() {
    if (activeTest) { finishTest('Stopped by tester'); return; }
    activeTest = {
      started: performance.now(), before: counters(), cardsAtStart: section === 'resume' ? resumeCards() : undefined,
      intervals: 0, movingIntervals: 0,
      longMovingIntervals: 0, worstMovingInterval: 0, lastMovement: movement
    };
    summary.textContent = 'Diagnostics · recording';
    status.textContent = 'Scroll or animate the feature you want to test.';
    actions.querySelector('[data-record]').textContent = 'Stop recording';
    function frame(now) {
      const test = activeTest;
      if (!test) return;
      if (test.lastFrame !== undefined) {
        const elapsed = now - test.lastFrame;
        test.intervals++;
        if (test.lastMovement !== movement) {
          test.movingIntervals++;
          if (elapsed > 34) test.longMovingIntervals++;
          test.worstMovingInterval = Math.max(test.worstMovingInterval, elapsed);
        }
      }
      test.lastFrame = now;
      test.lastMovement = movement;
      if (now - test.started >= 10000) finishTest('Completed');
      else frameRequest = requestAnimationFrame(frame);
    }
    frameRequest = requestAnimationFrame(frame);
  }

  function savePage() {
    if (activeTest) finishTest('Page changed');
    try {
      sessionStorage.setItem(reportKey, JSON.stringify(report().pages.slice(-6)));
      if (panel) sessionStorage.setItem(viewKey, JSON.stringify({
        open: panel.open, website: website.open, eve: eve.open, voice: eveVoice,
      }));
    } catch {}
  }

  function restoreView(forceOpen = false) {
    let view;
    try { view = JSON.parse(sessionStorage.getItem(viewKey) || 'null'); } catch {}
    panel.open = forceOpen || view?.open === true;
    website.open = view?.website === true;
    eve.open = view?.eve === true;
    if (Object.hasOwn(portfolios, view?.voice)) eveVoice = view.voice;
  }

  async function copyReport() {
    if (activeTest) finishTest('Report copied');
    const text = JSON.stringify(report(), null, 2);
    try {
      await navigator.clipboard.writeText(text);
      manualCopy.hidden = true;
      status.textContent = 'Diagnostic report copied.';
    } catch {
      manualCopy.hidden = false;
      manualCopy.value = text;
      manualCopy.focus();
      manualCopy.select();
      status.textContent = 'Copy the selected report.';
    }
  }

  function exit() {
    if (activeTest) finishTest('Diagnostics closed');
    clearTimeout(renderTimer);
    observer.abort();
    try {
      sessionStorage.removeItem(enabledKey);
      sessionStorage.removeItem(reportKey);
      sessionStorage.removeItem(positionKey);
      sessionStorage.removeItem(viewKey);
    } catch {}
    const url = new URL(location.href);
    url.searchParams.delete('diagnostics');
    history.replaceState(history.state, '', url);
    panel.remove();
    stylesheet.remove();
    // Feature scripts may have obtained this handle during page initialization.
    for (const method of ['state', 'event', 'count', 'sample']) diagnostics[method] = () => {};
    delete diagnostics.runEveValidation;
    delete window.PortfolioDiagnostics;
  }

  async function runEveValidation() {
    if (eveRunning || !diagnostics.runEveValidation) return;
    const voice = eveVoice;
    const feature = 'eve-validation-' + voice;
    eveRunning = voice;
    state(feature, 'Running', 'Checking published topics, catalogue, sitemap and every gallery.');
    render();
    try {
      const result = await diagnostics.runEveValidation(voice);
      if (!signal.aborted) state(feature, 'Finished', undefined, result);
    } catch {
      if (!signal.aborted) state(feature, 'Failed', 'Validation could not finish. Retry.');
    } finally {
      eveRunning = false;
      if (!signal.aborted) render();
    }
  }

  const ratio = (value, total) => value == null ? 'Unknown' : total == null
    ? value + ' (total unknown)' : `${value}/${total}` + (total > 0 ? ' (' + (100 * value / total).toFixed(1) + '%)' : '');

  function coverageRow(list, label, value) {
    const dt = document.createElement('dt'), dd = document.createElement('dd');
    dt.textContent = label;
    dd.textContent = String(value);
    list.append(dt, dd);
  }

  function renderKnowledgeVersions(body) {
    for (const [key, [label, file]] of Object.entries(knowledgeComponents)) {
      const current = knowledgeHistory[key]?.at(-1);
      const item = document.createElement('details');
      const heading = document.createElement('summary');
      heading.textContent = current ? label + ' - v' + current.version : label + ' - unavailable';
      heading.setAttribute('aria-description', 'See the version date and what changed in this knowledge file.');
      item.append(heading);
      if (current) {
        const description = document.createElement('p');
        description.textContent = current.date + ' · ' + current.summary;
        item.append(description);
      }
      const history = document.createElement('a');
      history.href = 'https://github.com/DigitalShamans/portfolio-media/commits/main/_data/' + file;
      history.textContent = 'Source history';
      history.setAttribute('aria-description', 'Open this knowledge file’s revision history on GitHub.');
      history.target = '_blank';
      history.rel = 'noopener noreferrer';
      item.append(history);
      body.append(item);
    }
    const changelog = document.createElement('a');
    changelog.href = 'https://github.com/DigitalShamans/portfolio-media/blob/main/EVE_CHANGELOG.md';
    changelog.textContent = 'Full knowledge changelog';
    changelog.setAttribute('aria-description', 'Open the change history for all of EVE’s versioned knowledge.');
    changelog.target = '_blank';
    changelog.rel = 'noopener noreferrer';
    body.append(changelog);
  }

  function renderBars(body, rows, total, format = ratio) {
    for (const [label, value] of rows) {
      const item = document.createElement('div');
      item.className = 'portfolio-diagnostics__coverage-row';
      const name = document.createElement('span'), count = document.createElement('strong');
      name.textContent = label;
      count.textContent = format(value, total);
      item.append(name, count);
      const bar = document.createElement('progress');
      bar.setAttribute('aria-hidden', 'true');
      bar.max = total > 0 ? total : 1;
      bar.value = value != null && total > 0 ? value : 0;
      if (total > 0 && value === total) bar.dataset.complete = '';
      item.append(bar);
      body.append(item);
    }
  }

  const pointsShare = (value, total) => `${value} pts · ${(100 * value / total).toFixed(1)}%`;
  const identifyMatch = match => [match.title, match.galleryTitle ||
    (match.reference && match.url?.split('/').filter(Boolean).at(-1)?.replace(/-/g, ' '))]
    .filter(Boolean).join(' · ');

  function indexCounts(report) {
    const count = (value, total) => `${value ?? 'Unknown'}/${total ?? '?'}`;
    const { gallery, artwork } = report;
    return `${count(gallery.retrieved, gallery.expected)} galleries loaded · ` +
      `${count(artwork.indexedPlacements, artwork.expectedPlacements)} artwork placements indexed`;
  }

  function renderLastResult(body, result, search) {
    const heading = document.createElement('h4');
    heading.textContent = 'Used in last search';
    body.append(heading);
    const summary = document.createElement('p');
    summary.textContent = result ? [identifyMatch(result), result.method?.replaceAll(' \u2014 ', ' - '), ...(result.corrections ?? [])].filter(Boolean).join(' · ') :
      'Search with EVE to see what she used for the match.';
    body.append(summary);
    let checks;
    if (result?.contributions?.length && result.score > 0) {
      const evidence = document.createElement('h4');
      evidence.textContent = 'Evidence contribution';
      const total = document.createElement('p');
      total.textContent = `${result.score} ranking points. Shares use the selected match’s total, including bonuses.`;
      body.append(evidence, total);
      const isBonus = item => item.kind === 'bonus' || item.label.endsWith(' bonus');
      const rows = items => items.map(item => [
        [item.label, sourceName(item.origin)].filter(Boolean).join(' - '), item.points,
      ]);
      renderBars(body, rows(result.contributions.filter(item => !isBonus(item))), result.score, pointsShare);
      const bonuses = result.contributions.filter(isBonus);
      if (bonuses.length) {
        const label = document.createElement('h4');
        label.textContent = 'Ranking bonuses';
        body.append(label);
        renderBars(body, rows(bonuses), result.score, pointsShare);
      }

      const ranking = document.createElement('h4');
      ranking.textContent = 'Ranking strength';
      const comparison = document.createElement('p');
      comparison.textContent = result.competitors?.length
        ? 'Scores relative to the selected match in the same search pass.'
        : 'No competing scores recorded for this match.';
      body.append(ranking, comparison);
      if (result.competitors?.length) {
        renderBars(body, [[identifyMatch(result) + ' (selected)', result.score],
          ...result.competitors.map(item => [identifyMatch(item) + (item.score === result.score ? ' (tied)' : ''), item.score])],
        result.score, pointsShare);
      }
      const note = document.createElement('p');
      note.textContent = 'Calibrated confidence is unavailable.';
      body.append(note);
      checks = result.checks?.map(({ kind, field, terms, origin }) =>
        [[kind === 'required' ? 'Required' : 'Excluded', field, terms?.join(' ')].filter(Boolean).join(' · '), origin])
        ?? (result.sources ?? []).filter(([label]) => /^(Required metadata|Exclusion checked) · /.test(label));
    } else {
      checks = result?.sources;
    }
    if (checks?.length) {
      const label = document.createElement('p');
      label.textContent = result?.contributions?.length ? 'Eligibility checks (no additional points)' : 'Matching fields (legacy report)';
      body.append(label);
      const list = document.createElement('ul');
      for (const [label, origin] of checks) {
        const item = document.createElement('li');
        item.textContent = [label, sourceName(origin)].filter(Boolean).join(' - ');
        list.append(item);
      }
      body.append(list);
    } else if (result?.method === 'Gallery fallback') {
      const note = document.createElement('p');
      note.textContent = 'EVE selected a preset gallery because the search found no match.';
      body.append(note);
    }
    if (result && search && (result.title || result.score)) {
      const index = document.createElement('p');
      index.className = 'portfolio-diagnostics__coverage-source';
      index.textContent = 'Last search index · ' + indexCounts(search);
      body.append(index);
    }
  }

  function renderCoverage(body, report) {
    if (!report) return;
    const { gallery, artwork, knowledge } = report;
    const source = document.createElement('p');
    source.className = 'portfolio-diagnostics__coverage-source';
    source.textContent = report.mode === 'full validation' ? 'Full validation · ' + indexCounts(report) : 'Last search snapshot';
    body.append(source);
    if (!knowledge) return;
    const total = artwork.expectedPlacements;
    renderBars(body, [
      ['Titles', knowledge.titles],
      ['Descriptions and captions', knowledge.descriptions],
      ['Subjects and style', knowledge.subjects],
      ['Project names', knowledge.projects],
      ['Engines, tools and platforms', knowledge.production],
      ['Contributors and responsibilities', knowledge.credits],
    ], total);
    const sources = document.createElement('details');
    const label = document.createElement('summary');
    label.textContent = 'Information sources';
    label.setAttribute('aria-description', 'See which sources supply searchable information across the portfolio.');
    const note = document.createElement('p');
    note.textContent = 'An artwork can draw on more than one source.';
    sources.append(label, note);
    renderBars(sources, Object.entries(evidenceSources).map(([key, title]) => [title, knowledge.sources[key]]), total);
    const commentary = document.createElement('p');
    commentary.textContent = 'Galleries with authored commentary · ' + ratio(report.commentary.galleriesWithAuthoredNotes, gallery.expected);
    sources.append(commentary);
    body.append(sources);
  }

  function latestMeasurement(feature) {
    let latest, latestTime = -Infinity;
    for (const { id, features: measurements } of [...priorPages, { id: pageId, features }]) {
      const item = measurements?.[feature];
      const time = item?.recordedAt ?? id;
      if (item?.details?.voice === eveVoice && time >= latestTime) {
        latest = item;
        latestTime = time;
      }
    }
    return latest;
  }

  function renderEve() {
    const button = eve.querySelector('[data-eve-run]');
    button.disabled = Boolean(eveRunning) || !diagnostics.runEveValidation;
    button.textContent = eveRunning ? 'Validating…' : 'Run full validation';
    const feature = 'eve-validation-' + eveVoice;
    const validation = latestMeasurement(feature) ?? latestMeasurement('eve-validation');
    const lastSearch = latestMeasurement('eve-search');
    const lastResult = latestMeasurement('eve-result');
    const stateText = eve.querySelector('[data-eve-status]');
    stateText.textContent = (eveRunning && `Checking ${portfolios[eveRunning]}…`) || features[feature]?.reason ||
      (validation ? validation.details.status : diagnostics.runEveValidation
        ? 'Run full validation to measure this portfolio.' : 'EVE validation is unavailable on this page.');
    for (const choice of eve.querySelectorAll('[data-eve-voice]')) {
      choice.setAttribute('aria-pressed', String(choice.dataset.eveVoice === eveVoice));
    }
    if (renderedVoice === eveVoice && renderedSearch === lastSearch && renderedValidation === validation && renderedResult === lastResult) return;
    renderedVoice = eveVoice;
    renderedSearch = lastSearch;
    renderedValidation = validation;
    renderedResult = lastResult;
    const body = eve.querySelector('[data-eve-results]');
    const coverage = eve.querySelector('[data-eve-coverage]');
    body.replaceChildren();
    coverage.replaceChildren();
    const report = validation?.details ?? lastSearch?.details;
    renderLastResult(body, lastResult?.details, lastSearch?.details);
    renderCoverage(coverage, report);
    if (!report) return;
    const detailPanel = document.createElement('details');
    const detailTitle = document.createElement('summary');
    detailTitle.textContent = 'Technical details';
    detailTitle.setAttribute('aria-description', 'Compare the files and records loaded by the last search and the latest full validation.');
    detailPanel.append(detailTitle);
    coverage.append(detailPanel);
    const row = coverageRow;
    const request = result => [result?.state, result?.failure, result?.revision && 'revision ' + result.revision.slice(0, 12)]
      .filter(Boolean).join(' · ');
    function renderReport(title, report, reason) {
      const heading = document.createElement('h4');
      heading.textContent = title;
      detailPanel.append(heading);
      if (!report) {
        const message = document.createElement('p');
        message.textContent = reason || 'Not measured in this page session.';
        detailPanel.append(message);
        return;
      }
      const list = document.createElement('dl');
      const { gallery, artwork, commentary, fields } = report;
      row(list, 'Portfolio / status', report.voice + ' · ' + report.status);
      row(list, 'Topic catalogue', request(report.topics));
      row(list, 'Artwork catalogue', request(report.artworkCatalogue));
      if (report.sitemap) {
        row(list, 'Public gallery routes (sitemap)', report.sitemap.galleryPaths ?? 'Unknown');
        row(list, 'Sitemap routes missing from EVE', report.sitemap.missingTopicPaths?.join(', ') || (report.sitemap.state === 'retrieved' ? 'None' : 'Unknown'));
        row(list, 'EVE galleries absent from sitemap', report.sitemap.extraTopicPaths?.join(', ') || (report.sitemap.state === 'retrieved' ? 'None' : 'Unknown'));
      }
      row(list, 'Gallery manifests retrieved', ratio(gallery.retrieved, gallery.expected));
      row(list, 'Structured gallery metadata', ratio(gallery.structured, gallery.expected));
      row(list, 'Gallery metadata indexed', ratio(gallery.indexed, gallery.expected));
      row(list, 'Failed / unfinished gallery requests', gallery.failed + ' / ' + gallery.pendingOrNotRequested);
      row(list, 'Catalogue records loaded (both portfolios)', artwork.catalogueRecords ?? 'Unknown');
      row(list, 'Artwork placements inspected', ratio(artwork.inspectedPlacements, artwork.expectedPlacements));
      row(list, 'Artwork metadata resolved', ratio(artwork.resolvedPlacements, artwork.expectedPlacements));
      row(list, 'Artwork placements indexed', ratio(artwork.indexedPlacements, artwork.expectedPlacements));
      row(list, 'Unique artwork UUIDs indexed / known', ratio(artwork.indexedUniqueIds, artwork.knownUniqueIds) + (artwork.expectedPlacements == null ? ' (partial inventory)' : ''));
      row(list, 'Unresolved UUID placements', artwork.unresolvedIds ?? 'Unknown');
      row(list, 'Images without UUID / resolved but not indexed', artwork.unassignedImages + ' / ' + artwork.notIndexed);
      row(list, 'Commentary topics (pages / authored galleries)', (commentary.pageTopics ?? 'Unknown') + ' / ' + (commentary.galleriesWithAuthoredNotes ?? 'Unknown'));
      row(list, 'Duration / normal enrichment timeout', (report.durationMs / 1000).toFixed(2) + ' s / ' + (report.timedOut ? 'Yes' : 'No'));
      detailPanel.append(list);
      const details = document.createElement('details');
      const summary = document.createElement('summary');
      summary.textContent = 'Field coverage and gallery details';
      summary.setAttribute('aria-description', 'Inspect which metadata fields are indexed and see the results for individual galleries.');
      details.append(summary);
      const fieldList = document.createElement('dl');
      for (const [kind, counts] of Object.entries(fields)) {
        row(fieldList, kind === 'gallery' ? 'Gallery field projections' : 'Artwork field projections',
          Object.entries(counts).map(([field, count]) => field + ': ' + count).join(' · ') || 'None');
      }
      details.append(fieldList);
      for (const gallery of report.galleries) {
        const item = document.createElement('details');
        const name = document.createElement('summary');
        name.textContent = gallery.title + ' - ' + (gallery.retrieved
          ? ratio(gallery.indexedArtworks, gallery.expected) + ' artwork placements indexed'
          : gallery.request.state);
        name.setAttribute('aria-description', 'See this gallery’s request status, artwork counts and unresolved IDs.');
        item.append(name);
        const info = document.createElement('pre');
        info.textContent = JSON.stringify(gallery, null, 2);
        item.append(info);
        details.append(item);
      }
      detailPanel.append(details);
    }
    renderReport('Last normal EVE search', lastSearch?.details, lastSearch?.reason);
    renderReport('Full validation (fresh requests)', validation?.details, validation?.reason);
  }

  function render() {
    if (!panel) return;
    summary.textContent = activeTest ? 'Diagnostics · recording' : 'Diagnostics';
    if (!panel.open) return;
    const current = page();
    const env = current.environment;
    const loading = current.loadingLibraries || [];
    const allLibraries = Object.entries(current.libraries).filter(([, version]) => version)
      .map(([name, version]) => name + (typeof version === 'string' ? ' ' + version : ''));
    panel.querySelector('[data-environment]').textContent =
      env.viewport.width + ' × ' + env.viewport.height + ' CSS px · ' + env.primaryPointer + ' pointer' +
      (env.primaryHover ? ' with hover' : ' without hover') + ' · ' + env.touchPoints + ' touch points' +
      ' · Reduced motion ' + (env.reducedMotion ? 'on' : 'off');
    const libraryStatus = [];
    if (allLibraries.length || !loading.length) {
      libraryStatus.push('Loaded libraries - ' + (allLibraries.join(', ') || 'none'));
    }
    if (loading.length) libraryStatus.push('Loading libraries - ' + loading.join(', '));
    panel.querySelector('[data-libraries]').textContent = libraryStatus.join(' · ');
    results.replaceChildren();
    function row(label, text) {
      const title = document.createElement('dt');
      const details = document.createElement('dd');
      title.textContent = label;
      details.textContent = text;
      results.append(title, details);
    }
    const visibleFeatures = [...(expected[section] || [])];
    if (section === 'portfolio' && document.querySelector('.portfolio-card[data-gallery-preview]')) {
      visibleFeatures.push('portfolio-preview');
    }
    if (section === 'gallery' && document.querySelector('[data-about-entry-link]')) {
      visibleFeatures.push('about-entry');
    }
    if (section === 'gallery' && document.querySelector('#public-map')) {
      visibleFeatures.unshift('gallery-map-preview');
    }
    if (section === 'gallery' && document.querySelector('[data-gsap-gallery-scroll]')) {
      visibleFeatures.splice(visibleFeatures.indexOf('gallery-wheel') + 1, 0, 'gallery-smoother');
    }
    for (const feature of visibleFeatures) {
      const mode = features[feature];
      const activity = Object.entries(tallies[feature] || {}).map(([name, total]) => name + ' ' + total);
      if (motion[feature]?.advances) activity.unshift(motion[feature].advances + ' motion updates');
      if (feature.endsWith('-smoother') && motion[feature]?.maxNativeDifferencePx) {
        activity.push('max smoothing offset ' + motion[feature].maxNativeDifferencePx + ' px');
      }
      row(labels[feature], [
        mode?.mode || 'No initialization reported', mode?.reason, activity.join(' · ')
      ].filter(Boolean).join(' - '));
    }
    if (current.resume) row('Résumé image loading', current.resume.imagesLoaded + ' of ' + current.resume.images +
      ' thumbnails loaded · ' + current.resume.waiting + ' of ' + current.resume.milestones + ' cards awaiting reveal');
    const previousTransition = priorPages.flatMap(page => page?.events || []).reverse()
      .find(entry => entry.feature === 'gallery-edge' && entry.activity === 'navigation started');
    if (previousTransition) row('Last gallery transition', previousTransition.details?.engine || 'Mode unavailable');
    const errors = events.filter(entry => entry.feature === 'scripts');
    if (errors.length) row('Script errors', errors.slice(-5).map(entry => entry.details.file + ' ' + entry.activity).join(' · '));
    renderEve();
  }

  function installWindowMovement() {
    const viewport = window.visualViewport;
    const margin = 12;
    const sizeKey = 'portfolio-diagnostics-size-v1';
    const clamp = (value, min, max) => Math.max(min, Math.min(value, max));
    let position, gesture, suppressClick = false;
    try {
      const saved = JSON.parse(sessionStorage.getItem(positionKey) || 'null');
      if (Number.isFinite(saved?.x) && Number.isFinite(saved?.y)) position = saved;
    } catch {}

    function bounds() {
      return {
        left: viewport?.offsetLeft ?? 0, top: viewport?.offsetTop ?? 0,
        width: viewport?.width ?? window.innerWidth, height: viewport?.height ?? window.innerHeight
      };
    }

    function place() {
      const { left, top, width, height } = bounds();
      panel.style.setProperty('--diagnostics-viewport-width', width + 'px');
      panel.style.setProperty('--diagnostics-viewport-height', height + 'px');
      panel.style.setProperty('--diagnostics-header-height', summary.getBoundingClientRect().height + 'px');
      if (!position || width <= 0 || height <= 0) return;
      const rect = panel.getBoundingClientRect();
      const x = clamp(position.x, left + margin, left + width - rect.width - margin);
      const y = clamp(position.y, top + margin, top + height - rect.height - margin);
      panel.dataset.positioned = '';
      panel.style.setProperty('--diagnostics-x', x + 'px');
      panel.style.setProperty('--diagnostics-y', y + 'px');
    }

    function rememberPosition() {
      if (!position) return;
      const rect = panel.getBoundingClientRect();
      position = { x: rect.left, y: rect.top };
      try { sessionStorage.setItem(positionKey, JSON.stringify(position)); } catch {}
    }

    function setSize(width, height) {
      panel.dataset.resized = '';
      panel.style.setProperty('--diagnostics-width', width + 'px');
      panel.style.setProperty('--diagnostics-height', height + 'px');
    }

    function restoreSize() {
      let saved;
      try { saved = JSON.parse(localStorage.getItem(sizeKey) || 'null'); } catch { return; }
      if (Number.isFinite(saved?.width) && saved.width > 0 && Number.isFinite(saved.height) && saved.height > 0) {
        setSize(saved.width, saved.height);
      }
    }

    function rememberSize() {
      if (!panel.open) return;
      const { width, height } = panel.getBoundingClientRect();
      try { localStorage.setItem(sizeKey, JSON.stringify({ width, height })); } catch {}
    }

    function resizeAxis(origin, size, min, max, delta, leading, trailing, minimumSize) {
      const start = clamp(origin, min, max - 1);
      const end = clamp(origin + size, start + 1, max);
      const minimum = Math.min(minimumSize, end - start);
      // Move the active edge while keeping its opposite edge anchored.
      if (leading) {
        const next = clamp(start + delta, min, end - minimum);
        return { start: next, size: end - next };
      }
      return { start, size: (trailing ? clamp(end + delta, start + minimum, max) : end) - start };
    }

    function resizeWindow(rect, edges, dx, dy) {
      const { left, top, width, height } = bounds();
      if (width <= 2 * margin || height <= 2 * margin) return;
      const horizontal = resizeAxis(rect.left, rect.width, left + margin, left + width - margin,
        dx, edges.includes('left'), edges.includes('right'), 240);
      const vertical = resizeAxis(rect.top, rect.height, top + margin, top + height - margin,
        dy, edges.includes('top'), edges.includes('bottom'), 120);
      position = { x: horizontal.start, y: vertical.start };
      setSize(horizontal.size, vertical.size);
      place();
    }

    summary.setAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight ArrowUp ArrowDown Shift+ArrowLeft Shift+ArrowRight Shift+ArrowUp Shift+ArrowDown');
    function start(event) {
      if (event.button !== 0 || event.isPrimary === false || gesture) return;
      suppressClick = false;
      const edges = event.currentTarget.dataset.resizeEdge;
      gesture = { id: event.pointerId, x: event.clientX, y: event.clientY,
        rect: panel.getBoundingClientRect(), edges, moved: false };
      event.currentTarget.setPointerCapture?.(event.pointerId);
      if (edges) event.preventDefault();
      event.stopPropagation();
    }
    function move(event) {
      if (gesture?.id !== event.pointerId) return;
      const dx = event.clientX - gesture.x, dy = event.clientY - gesture.y;
      if (!gesture.moved && Math.hypot(dx, dy) < 5) return;
      gesture.moved = true;
      if (gesture.edges) {
        if (panel.open) resizeWindow(gesture.rect, gesture.edges, dx, dy);
      } else {
        suppressClick = true;
        panel.dataset.dragging = '';
        position = { x: gesture.rect.left + dx, y: gesture.rect.top + dy };
        place();
      }
      event.preventDefault();
      event.stopPropagation();
    }
    function finish(event) {
      if (gesture?.id !== event.pointerId) return;
      const { moved, edges } = gesture;
      gesture = undefined;
      delete panel.dataset.dragging;
      if (moved) {
        rememberPosition();
        if (edges) rememberSize();
      }
      if (event.type !== 'lostpointercapture') event.stopPropagation();
    }
    for (const handle of [summary, ...panel.querySelectorAll('[data-resize-edge]')]) {
      handle.addEventListener('pointerdown', start, { signal });
      handle.addEventListener('pointermove', move, { signal });
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
        handle.addEventListener(type, finish, { signal });
      }
    }
    summary.addEventListener('click', event => {
      if (suppressClick && (event.detail !== 0 || event.pointerType)) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
      suppressClick = false;
    }, { capture: true, signal });
    summary.addEventListener('keydown', event => {
      const delta = { ArrowLeft: [-24, 0], ArrowRight: [24, 0], ArrowUp: [0, -24], ArrowDown: [0, 24] }[event.key];
      if (!delta || event.altKey || event.ctrlKey || event.metaKey || (event.shiftKey && !panel.open)) return;
      event.preventDefault();
      event.stopPropagation();
      const rect = panel.getBoundingClientRect();
      if (event.shiftKey) {
        resizeWindow(rect, 'right bottom', ...delta);
        rememberSize();
      } else {
        position = { x: rect.left + delta[0], y: rect.top + delta[1] };
        place();
      }
      rememberPosition();
    }, { signal });
    panel.addEventListener('toggle', place, { signal });
    window.addEventListener('resize', place, { passive: true, signal });
    window.addEventListener('pageshow', event => {
      if (event.persisted) { restoreSize(); place(); }
    }, { signal });
    viewport?.addEventListener('resize', place, { passive: true, signal });
    viewport?.addEventListener('scroll', place, { passive: true, signal });
    if (typeof ResizeObserver !== 'undefined') {
      const resize = new ResizeObserver(place);
      resize.observe(panel);
      resize.observe(summary);
      signal.addEventListener('abort', () => resize.disconnect(), { once: true });
    }
    restoreSize();
    place();
  }

  function installOptionTooltips() {
    const tooltip = document.createElement('span');
    tooltip.className = 'portfolio-diagnostics__tooltip';
    tooltip.setAttribute('role', 'tooltip');
    let anchor, leaveTimer, press, heldControl;
    const controlFor = event => event.target.closest?.('[aria-description]');

    function hide() {
      clearTimeout(leaveTimer);
      tooltip.remove();
      anchor = undefined;
    }

    function placeTooltip() {
      if (!anchor) return;
      const rect = anchor.getBoundingClientRect();
      const clip = anchor.closest('.portfolio-diagnostics__body')?.getBoundingClientRect();
      if (!rect.width || !rect.height || (clip && (rect.bottom <= clip.top || rect.top >= clip.bottom))) {
        hide();
        return;
      }
      const viewport = window.visualViewport;
      const left = viewport?.offsetLeft ?? 0;
      const top = viewport?.offsetTop ?? 0;
      const width = viewport?.width ?? window.innerWidth;
      const bottom = top + (viewport?.height ?? window.innerHeight);
      const margin = 8;
      tooltip.style.maxWidth = `min(19rem, ${width - 2 * margin}px)`;
      if (!tooltip.isConnected) document.body.append(tooltip);
      const size = tooltip.getBoundingClientRect();
      const x = Math.max(left + margin, Math.min(rect.left, left + width - size.width - margin));
      const above = rect.top - size.height - margin;
      const y = above >= top + margin ? above : Math.min(rect.bottom + margin, bottom - size.height - margin);
      tooltip.style.left = x + 'px';
      tooltip.style.top = Math.max(top + margin, y) + 'px';
    }

    function show(control) {
      clearTimeout(leaveTimer);
      if (anchor === control) return;
      anchor = control;
      tooltip.textContent = control.getAttribute('aria-description');
      placeTooltip();
    }

    function cancelPress() {
      clearTimeout(press?.timer);
      press = undefined;
    }

    panel.addEventListener('pointerover', event => {
      const control = controlFor(event);
      if (control && event.pointerType !== 'touch' && !event.buttons) show(control);
    }, { signal });
    panel.addEventListener('pointerout', event => {
      if (event.pointerType === 'touch' || !anchor?.contains(event.target) ||
          anchor.contains(event.relatedTarget) || tooltip.contains(event.relatedTarget)) return;
      leaveTimer = setTimeout(hide, 180);
    }, { signal });
    tooltip.addEventListener('pointerenter', () => clearTimeout(leaveTimer), { signal });
    tooltip.addEventListener('pointerleave', hide, { signal });
    panel.addEventListener('focusin', event => {
      const control = controlFor(event);
      if (control?.matches(':focus-visible')) show(control);
    }, { signal });
    panel.addEventListener('focusout', event => {
      if (anchor === event.target) hide();
    }, { signal });
    document.addEventListener('pointerdown', event => {
      cancelPress();
      hide();
      heldControl = undefined;
      if (event.pointerType !== 'touch' || !event.isPrimary || !panel.contains(event.target)) return;
      const control = controlFor(event);
      if (!control) return;
      const { pointerId, clientX, clientY } = event;
      press = { pointerId, clientX, clientY, control, timer: setTimeout(() => {
        heldControl = control;
        show(control);
      }, 500) };
    }, { capture: true, signal });
    window.addEventListener('pointermove', event => {
      if (press?.pointerId !== event.pointerId ||
          Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY) < 10) return;
      cancelPress();
      hide();
    }, { passive: true, signal });
    for (const type of ['pointerup', 'pointercancel']) {
      window.addEventListener(type, event => {
        if (press?.pointerId === event.pointerId) cancelPress();
      }, { capture: true, signal });
    }
    panel.addEventListener('contextmenu', event => {
      if (press?.control && press.control === controlFor(event)) event.preventDefault();
    }, { signal });
    panel.addEventListener('click', event => {
      if (heldControl && event.detail && heldControl === controlFor(event)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        heldControl = undefined;
        return;
      }
      hide();
    }, { capture: true, signal });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') hide();
    }, { signal });
    window.addEventListener('scroll', placeTooltip, { capture: true, passive: true, signal });
    window.addEventListener('resize', placeTooltip, { passive: true, signal });
    panel.addEventListener('toggle', hide, { capture: true, signal });
    signal.addEventListener('abort', () => { cancelPress(); hide(); }, { once: true });
  }

  function mount() {
    if (section === 'gallery') {
      if (!document.querySelector('.gallery-navigation')) {
        state('gallery-edge', 'Unavailable', 'This gallery has no adjacent gallery navigation.');
        state('gallery-swipe', 'Unavailable', 'This gallery has no adjacent gallery navigation.');
      }
      if (document.querySelector('#gallery-access')) {
        state('gallery-wheel', 'Waiting for gallery unlock');
        state('gallery-touch', 'Waiting for gallery unlock');
      }
    }
    stylesheet = document.createElement('link');
    stylesheet.rel = 'stylesheet';
    stylesheet.href = style;
    document.head.append(stylesheet);
    panel = document.createElement('details');
    panel.className = 'portfolio-diagnostics';
    panel.innerHTML = '<summary aria-description="Expand or collapse diagnostics. Drag the title to move it. Drag an edge or hold Shift with the arrow keys to resize.">Diagnostics</summary>' +
      '<div class="portfolio-diagnostics__body">' +
      '<details class="portfolio-diagnostics__website" data-website-diagnostics><summary aria-description="See browser input, motion libraries, scroll behavior and script errors on this page.">Website diagnostics</summary>' +
      '<p data-environment></p><p data-libraries></p><dl></dl>' +
      '<div class="portfolio-diagnostics__actions"><button type="button" data-record aria-description="Measure input and frame timing for up to 10 seconds while you scroll or interact. Press again to stop early.">Record 10 seconds</button></div></details>' +
      '<details class="portfolio-diagnostics__eve" data-eve-diagnostics><summary aria-description="See EVE’s last search, her published knowledge versions and how much of each portfolio she can search.">EVE diagnostics</summary>' +
      '<div class="portfolio-diagnostics__portfolios" role="group" aria-label="Portfolio coverage">' +
      '<button type="button" data-eve-voice="studio" aria-pressed="false" aria-description="Show search evidence and knowledge coverage for Digital Shamans.">Studio portfolio</button>' +
      '<button type="button" data-eve-voice="personal" aria-pressed="false" aria-description="Show search evidence and knowledge coverage for Artur’s personal portfolio.">Personal portfolio</button></div>' +
      '<h4>Knowledge Versions</h4><p>Content versions in this page build.</p><div data-eve-knowledge-versions></div>' +
      '<div data-eve-results></div><h4>Knowledge coverage</h4>' +
      '<p data-eve-status role="status">Not measured.</p><div class="portfolio-diagnostics__actions">' +
      '<button type="button" data-eve-run disabled aria-description="Request the published catalogues, sitemap and gallery manifests again for the selected portfolio. See what EVE can load and index.">Run full validation</button></div>' +
      '<div data-eve-coverage></div></details>' +
      '<div class="portfolio-diagnostics__actions"><button type="button" data-copy aria-description="Copy a JSON report for this page and recent pages visited in this tab.">Copy report</button>' +
      '<button type="button" data-exit aria-description="Close diagnostics and clear this tab’s saved report and panel position.">Exit diagnostics</button></div>' +
      '<div class="portfolio-diagnostics__status" role="status"></div>' +
      '<textarea aria-label="Diagnostic report" rows="7" readonly hidden></textarea></div>' +
      resizeEdges.map(edge => `<span class="portfolio-diagnostics__resize" data-resize-edge="${edge}" aria-hidden="true"></span>`).join('');
    summary = panel.querySelector('summary');
    website = panel.querySelector('[data-website-diagnostics]');
    eve = panel.querySelector('[data-eve-diagnostics]');
    renderKnowledgeVersions(eve.querySelector('[data-eve-knowledge-versions]'));
    results = panel.querySelector('[data-website-diagnostics] dl');
    status = panel.querySelector('.portfolio-diagnostics__status');
    actions = panel.querySelector('[data-record]').parentElement;
    manualCopy = panel.querySelector('textarea');
    panel.addEventListener('toggle', render, { signal });
    for (const choice of eve.querySelectorAll('[data-eve-voice]')) {
      choice.addEventListener('click', () => {
        eveVoice = choice.dataset.eveVoice;
        renderEve();
      }, { signal });
    }
    panel.querySelector('[data-eve-run]').addEventListener('click', runEveValidation);
    panel.addEventListener('wheel', event => event.stopPropagation(), { passive: true });
    actions.querySelector('[data-record]').addEventListener('click', recordTest);
    panel.querySelector('[data-copy]').addEventListener('click', copyReport);
    panel.querySelector('[data-exit]').addEventListener('click', exit);
    restoreView(expandOnLoad);
    document.body.append(panel);
    installWindowMovement();
    installOptionTooltips();
    render();
  }

  Object.assign(diagnostics, { state, count, event, sample, report });
  delete diagnostics.pending;
  for (const [method, args] of pending) diagnostics[method](...args);
  window.addEventListener('wheel', event => {
    if (!outsidePanel(event)) return;
    input.wheel++;
    if (event.deltaMode === 0 && Math.abs(event.deltaY) < 32) input.smallPixelWheel++;
  }, { passive: true, capture: true, signal });
  window.addEventListener('pointerdown', event => {
    if (!outsidePanel(event)) return;
    if (event.pointerType === 'mouse') input.mousePresses++;
    if (event.pointerType === 'pen') input.penPresses++;
  }, { passive: true, capture: true, signal });
  window.addEventListener('touchstart', event => {
    if (outsidePanel(event)) input.touchStarts++;
  }, { passive: true, capture: true, signal });
  window.addEventListener('scroll', event => {
    if (!outsidePanel(event)) return;
    input.scrollEvents++;
    movement++;
    refreshSoon();
  }, { passive: true, capture: true, signal });
  window.addEventListener('resize', refreshSoon, { passive: true, signal });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) finishTest('Tab hidden');
  }, { signal });
  window.addEventListener('pagehide', savePage, { signal });
  window.addEventListener('pageshow', event => {
    if (event.persisted) {
      if (panel) {
        try {
          if (sessionStorage.getItem(enabledKey) !== '1') { exit(); return; }
        } catch {}
        restoreView();
      }
      priorPages = readPriorPages();
      refreshSoon();
    }
  }, { signal });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true, signal });
  else mount();
})();
