(() => {
  'use strict';

  const dock = document.querySelector('.gallery-commentary');
  if (!dock) return;
  const trigger = dock.querySelector('.gallery-commentary__trigger');
  const launcher = dock.querySelector('.gallery-commentary__launcher') ?? trigger;
  const panel = dock.querySelector('.gallery-commentary__panel');
  const panelBody = panel.querySelector('.gallery-commentary__body');
  const panelToggle = panel.querySelector('.gallery-commentary__toggle');
  const heading = panel.querySelector('h2');
  const subject = panel.querySelector('.gallery-commentary__subject');
  const note = panel.querySelector('.gallery-commentary__note');
  const questions = panel.querySelector('.gallery-commentary__questions');
  const explore = panel.querySelector('.gallery-commentary__explore');
  const searchForm = panel.querySelector('.gallery-commentary__search');
  const searchInput = panel.querySelector('.gallery-commentary__search-input');
  const searchStatus = panel.querySelector('.gallery-commentary__search-status');
  const resultLink = panel.querySelector('.gallery-commentary__result-link');
  const searchBack = panel.querySelector('.gallery-commentary__search-back');
  const restore = document.querySelector('.gallery-commentary-restore');
  const galleryTitle = document.querySelector('.gallery-content .intro h1')?.textContent.trim();
  const voice = dock.dataset.voice;
  const back = panel.querySelector('.gallery-commentary__back');
  const restart = panel.querySelector('.gallery-commentary__restart');
  const dialogueEnabled = back && restart;
  const data = JSON.parse(dock.dataset.commentary);
  const project = data[voice];
  if (!project?.note) return;
  const staticPage = dock.hasAttribute('data-commentary-page');
  const about = dock.dataset.commentaryAbout ? JSON.parse(dock.dataset.commentaryAbout) : null;
  const placeDock = enableDockMovement();

  const notesById = new Map();
  const notesByFilename = new Map();
  for (const artwork of data.artworks ?? []) {
    if (!artwork[voice]?.note) continue;
    const text = { ...artwork[voice], label: artwork.label };
    if (artwork.artworkId) notesById.set(artwork.artworkId, text);
    else if (artwork.image) notesByFilename.set(artwork.image, text);
  }

  const desktop = matchMedia('(hover: hover) and (pointer: fine) and (min-width: 601px)');
  const visitKey = 'gallery-commentary:' + voice;
  const dismissalKey = 'gallery-commentary:hidden';
  let mode = 'collapsed';
  let introduced = Boolean(document.referrer && new URL(document.referrer).origin === location.origin);
  let activeProject = project;
  let timer;
  let displayed;
  let conversation;
  let topicCatalogue;
  let searchRequest = 0;

  function enableDockMovement() {
    const storageKey = 'gallery-commentary:position';
    const margin = 12;
    const viewport = window.visualViewport;
    const nudge = { ArrowLeft: [-24, 0], ArrowRight: [24, 0], ArrowUp: [0, -24], ArrowDown: [0, 24] };
    let position;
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

    function place() {
      const { left, top, width, height } = viewportBounds();
      const maxWidth = Math.max(1, width - margin * 2);
      const maxHeight = Math.max(1, height - margin * 2);
      dock.style.setProperty('--commentary-max-width', maxWidth + 'px');
      dock.style.setProperty('--commentary-max-height', maxHeight + 'px');
      dock.style.setProperty('--commentary-visible-bottom',
        Math.max(0, document.documentElement.clientHeight - top - height) + 'px');
      if (!position || !width || !height || !dock.offsetWidth) return;
      dock.dataset.positioned = '';
      const rect = dock.getBoundingClientRect();
      const x = left + Math.max(margin, Math.min(position.x * width, width - rect.width - margin));
      const y = top + Math.max(margin, Math.min(position.y * height, height - rect.height - margin));
      dock.style.setProperty('--commentary-left', x + 'px');
      dock.style.setProperty('--commentary-top', y + 'px');
      return { x: (x - left) / width, y: (y - top) / height };
    }

    function moveTo(x, y) {
      const { left, top, width, height } = viewportBounds();
      if (!width || !height) return;
      position = { x: (x - left) / width, y: (y - top) / height };
      position = place() ?? position;
    }

    function save() {
      try { localStorage.setItem(storageKey, JSON.stringify(position)); }
      catch { /* The position is still available on this page. */ }
    }

    function restorePosition() {
      try {
        const saved = JSON.parse(localStorage.getItem(storageKey));
        if (saved && [saved.x, saved.y].every(value => Number.isFinite(value) && value >= 0 && value <= 1)) {
          position = saved;
        }
      } catch { /* Use the default position when storage is unavailable. */ }
      place();
    }

    dock.addEventListener('pointerdown', event => {
      if (!event.isPrimary || event.button !== 0 || gesture) return;
      cancelAnimationFrame(pendingTap);
      handledTap = undefined;
      suppressPointerClick = false;
      if (event.target === searchInput) return;
      const { left, top } = dock.getBoundingClientRect();
      const touch = event.pointerType === 'touch';
      gesture = {
        id: event.pointerId, x: event.clientX, y: event.clientY, left, top,
        started: event.timeStamp,
        scrollTop: panelBody.scrollTop,
        scrollable: touch && panelBody.contains(event.target) && panelBody.scrollHeight > panelBody.clientHeight + 1,
        control: touch ? event.target.closest('button:not(:disabled), summary, a[href]') : null
      };
    });

    window.addEventListener('pointermove', event => {
      if (gesture?.id !== event.pointerId) return;
      const dx = event.clientX - gesture.x;
      const dy = event.clientY - gesture.y;
      if (!gesture.action) {
        if (Math.hypot(dx, dy) < 6) return;
        // A quick vertical swipe can scroll a long reply. A short hold or a sideways start moves the card.
        const scroll = gesture.scrollable && Math.abs(dy) > Math.abs(dx) &&
          event.timeStamp - gesture.started < 220 &&
          (dy > 0 ? gesture.scrollTop > 0 : gesture.scrollTop < panelBody.scrollHeight - panelBody.clientHeight - 1);
        gesture.action = scroll ? 'scroll' : 'drag';
        suppressPointerClick = true;
        dock.setPointerCapture(event.pointerId);
        if (!scroll) dock.dataset.dragging = '';
      }
      if (gesture.action === 'scroll') panelBody.scrollTop = gesture.scrollTop - dy;
      else moveTo(gesture.left + dx, gesture.top + dy);
    }, { passive: true });

    function finishGesture(event) {
      if (gesture?.id !== event.pointerId) return;
      const { action, control, x, y } = gesture;
      gesture = undefined;
      delete dock.dataset.dragging;
      if (action === 'drag') save();
      if (action || !control || event.type !== 'pointerup') return;
      if (Math.hypot(event.clientX - x, event.clientY - y) >= 6 ||
          !control.contains(document.elementFromPoint(event.clientX, event.clientY))) return;
      // Some touch browsers omit the click after a drag. A native click cancels the fallback.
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
      const rect = dock.getBoundingClientRect();
      moveTo(rect.left + step[0], rect.top + step[1]);
      save();
    });

    new ResizeObserver(place).observe(dock);
    window.addEventListener('resize', place);
    window.addEventListener('pageshow', restorePosition);
    viewport?.addEventListener('resize', place);
    viewport?.addEventListener('scroll', place);
    restorePosition();
    return place;
  }

  function visitState() {
    try {
      return sessionStorage.getItem(dismissalKey) ? 'dismissed' : sessionStorage.getItem(visitKey);
    } catch { return undefined; }
  }

  function remember(state) {
    introduced = true;
    try {
      if (state === 'dismissed') sessionStorage.setItem(dismissalKey, 'true');
      else sessionStorage.removeItem(dismissalKey);
      sessionStorage.setItem(visitKey, 'seen');
    } catch { /* The current page still keeps the visitor's choice. */ }
  }

  function setMode(next) {
    mode = next;
    const expanded = mode === 'preview' || mode === 'questions';
    if (!expanded) {
      searchRequest++;
      searchStatus.textContent = '';
    }
    dock.dataset.mode = mode;
    dock.hidden = mode === 'dismissed';
    launcher.hidden = expanded;
    trigger.setAttribute('aria-expanded', String(expanded));
    panel.hidden = !expanded;
    questions.hidden = mode !== 'questions';
    explore.hidden = mode === 'questions';
    if (restore) restore.hidden = mode !== 'dismissed';
    placeDock();
  }

  function showNote(context) {
    if (displayed === context && note.textContent === context.note) return;
    displayed = context;
    subject.textContent = context.label ?? galleryTitle;
    note.textContent = context.note;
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

  function showTurn(moveFocus = true) {
    const { turns, history, opening } = conversation;
    const turn = turns.get(history.at(-1));
    note.textContent = turn.reply ?? opening;
    const choices = (turn.choices ?? []).filter(choice => turns.has(choice.to)).map(({ label, to }) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'gallery-commentary__choice';
      button.textContent = label;
      button.addEventListener('click', () => {
        history.push(to);
        showTurn();
      });
      return button;
    });
    questions.replaceChildren(...choices);
    questions.hidden = choices.length === 0;
    back.hidden = history.length < 2;
    restart.hidden = history.length < 3;
    panelBody.scrollTop = 0;
    placeDock();
    if (moveFocus) note.focus({ preventScroll: true });
  }

  function showQuestions(context, match) {
    showNote(context);
    const prompts = context.questions ?? activeProject.questions ?? [];
    remember('seen');
    setMode('questions');
    let focusTarget = match ? note : panelToggle ?? heading;
    if (dialogueEnabled) {
      const turns = match?.turns ?? dialogueTurns(context, prompts, activeProject);
      const history = match?.reply ? ['start', match.reply.id] : ['start'];
      conversation = { turns, history, opening: context.note };
      questions.setAttribute('role', 'group');
      questions.setAttribute('aria-label', 'Dialogue choices');
      showTurn(false);
    } else {
      panelBody.scrollTop = 0;
      const answer = showQuestionList(match?.replies ?? prompts, match?.reply);
      if (answer) focusTarget = answer;
    }
    focusTarget.focus({ preventScroll: true });
    if (match && focusTarget !== note) focusTarget.scrollIntoView({ block: 'nearest' });
  }

  const searchStopWords = new Set(('a about an and are as at can did do does find for how i in is it me of on or our ' +
    'please see show tell the this to us was were what where which who with would you your').split(' '));

  function searchWords(text) {
    const normalized = text.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '')
      .replace(/\boptimization\b/g, 'optimisation');
    const words = normalized.match(/[\p{L}\p{N}]+/gu) ?? [];
    const terms = words.filter(word => !searchStopWords.has(word));
    if (!terms.length && words.includes('about')) return ['about'];
    return terms;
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

  function findTopic(query, entries, isCurrent) {
    const words = [...new Set(searchWords(query))];
    if (!words.length) return;
    const phrase = words.join(' ');
    const minimumMatches = Math.ceil(words.length * 2 / 3);
    let best;
    let bestScore = 0;

    function matchesWord(terms, word) {
      return terms.includes(word) || (word.length >= 4 && terms.some(term => term.startsWith(word)));
    }

    for (const entry of entries) {
      const names = [entry.title, entry.key, ...(entry.aliases ?? [])].filter(Boolean).map(searchWords);
      const nameWords = names.flat();
      const context = { ...entry.context, label: entry.title };
      const turns = dialogueTurns(context, context.questions ?? entry.parent?.questions ?? [], entry.parent);
      const replies = searchReplies(turns);

      function consider(reply, labels, text) {
        const labelWords = labels.flat();
        const textWords = searchWords(text);
        let score = isCurrent(entry) ? 1 : 0;
        let matched = 0;
        for (const word of words) {
          if (matchesWord(nameWords, word)) score += 9;
          else if (matchesWord(labelWords, word)) score += 6;
          else if (textWords.includes(word)) score += 2;
          else continue;
          matched++;
        }
        if (matched < minimumMatches) return;
        // Prefer a named project to passing references, and a matching prompt to general copy.
        if (!reply && names.some(name => name.join(' ') === phrase)) score += 20;
        if (reply && labels.some(label => label.join(' ') === phrase)) score += 12;
        if (score > bestScore) {
          best = { entry, context, turns, replies, reply };
          bestScore = score;
        }
      }

      consider(null, [], [context.note, entry.description].filter(Boolean).join(' '));
      for (const reply of replies) consider(reply, [reply.id, ...reply.labels].map(searchWords), reply.answer);
    }
    return best;
  }

  function loadTopics() {
    topicCatalogue ??= fetch(searchForm.dataset.topics).then(response => {
      if (!response.ok) throw new Error('Could not load portfolio topics');
      return response.json();
    }).then(catalogue => catalogue[voice] ?? []).catch(error => {
      topicCatalogue = undefined;
      throw error;
    });
    return topicCatalogue;
  }

  async function start() {
    const rendered = staticPage ? null : await window.GalleryViewer?.ready;
    if (!staticPage && !rendered?.items.length) return;
    const items = rendered?.items ?? [];
    const itemIndex = new Map(items.map((item, index) => [item.element, index]));
    const visible = new Set();
    const gallery = rendered ? document.querySelector('.gallery') : null;
    if (rendered) {
      const observer = new IntersectionObserver(records => {
        for (const { target, isIntersecting } of records) {
          if (isIntersecting) visible.add(target);
          else visible.delete(target);
        }
        schedulePreview();
      });
      for (const item of items) observer.observe(item.element);
    }

    function currentImage() {
      const height = document.documentElement.clientHeight;
      let closest;
      let distance = Infinity;
      for (const element of visible) {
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

    function commentaryFor(index) {
      if (index === undefined) return activeProject;
      const item = items[index];
      const variant = item.visibleVariant;
      const artworkId = rendered.entries[index].artworkIds?.[variant];
      return notesById.get(artworkId) ?? notesByFilename.get(item.filenames[variant]) ?? activeProject;
    }

    function updatePreview() {
      if (mode === 'questions' || mode === 'dismissed' || document.hidden ||
          document.querySelector('dialog[open]')) return;
      const index = currentImage();
      if (mode === 'preview') {
        showNote(commentaryFor(index));
      } else if (desktop.matches && !introduced && index !== undefined) {
        showNote(commentaryFor(index));
        remember('seen');
        setMode('preview');
      }
    }

    function schedulePreview() {
      if (staticPage) return;
      clearTimeout(timer);
      if (mode === 'preview' || (mode === 'collapsed' && desktop.matches && !introduced)) {
        timer = setTimeout(updatePreview, 420);
      }
    }

    function syncVisit() {
      const state = visitState();
      if (state === 'dismissed') {
        introduced = true;
        setMode('dismissed');
      } else {
        if (state === 'seen') introduced = true;
        if (mode === 'dismissed' && state !== undefined) setMode('collapsed');
      }
      schedulePreview();
    }

    function collapse() {
      setMode('collapsed');
      trigger.focus({ preventScroll: true });
    }

    function collapseForNavigation() {
      if (mode === 'preview' || mode === 'questions') setMode('collapsed');
    }

    if (about) {
      function selectSection(section) {
        const context = section === 'about' ? about : project;
        if (activeProject === context) return;
        activeProject = context;
        collapseForNavigation();
      }

      if (location.hash === '#about-us' || document.querySelector('[data-home-link="about"][aria-current]')) {
        activeProject = about;
      }
      document.querySelector('.portfolio-home .site-nav')?.addEventListener('click', event => {
        if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        const section = event.target.closest('[data-home-link]')?.dataset.homeLink;
        if (section) selectSection(section);
      });
      document.addEventListener('portfolio-sectionchange', event => selectSection(event.detail));
      window.addEventListener('hashchange', () => {
        if (location.hash === '#about-us') selectSection('about');
        else if (['', '#portfolio', '#recent-work'].includes(location.hash)) selectSection('portfolio');
      });
    }

    function openCurrent(context = commentaryFor(currentImage())) {
      searchRequest++;
      searchInput.value = '';
      searchStatus.textContent = '';
      resultLink.hidden = true;
      searchBack.hidden = true;
      showQuestions(context);
    }

    function isCurrent(entry) {
      const pageKey = about && activeProject === about ? 'about' : dock.dataset.commentaryPage;
      return pageKey ? entry.key === pageKey : entry.url === location.pathname;
    }

    const artworkTopics = [...notesById.values(), ...notesByFilename.values()]
      .filter(context => context.label).map(context => ({ title: context.label, context, parent: project }));
    searchForm.addEventListener('submit', async event => {
      event.preventDefault();
      const query = searchInput.value.trim();
      if (!query) return;
      const request = ++searchRequest;
      searchStatus.textContent = 'Finding a topic…';
      let topics;
      try {
        topics = await loadTopics();
      } catch {
        if (request === searchRequest) searchStatus.textContent = 'Could not load topics. Try again.';
        return;
      }
      if (request !== searchRequest) return;
      const candidates = [...topics, ...artworkTopics];
      if (!topics.some(isCurrent)) {
        const title = activeProject.label ?? galleryTitle;
        if (title) candidates.push({ title, context: activeProject });
      }
      const match = findTopic(query, candidates, entry => !entry.url || isCurrent(entry));
      if (!match) {
        searchStatus.textContent = 'No matching topic. Try a project name or a term like “lighting”.';
        return;
      }
      searchStatus.textContent = '';
      const { entry, context } = match;
      resultLink.hidden = !entry.url || isCurrent(entry);
      if (!resultLink.hidden) {
        resultLink.href = entry.url;
        resultLink.textContent = entry.linkLabel;
      }
      searchBack.hidden = false;
      showQuestions(context, match);
    });
    searchInput.addEventListener('input', () => {
      searchRequest++;
      searchStatus.textContent = '';
    });

    trigger.addEventListener('click', () => openCurrent());
    restore?.addEventListener('click', () => openCurrent());
    explore.addEventListener('click', () => openCurrent(displayed ?? activeProject));
    searchBack.addEventListener('click', () => openCurrent());
    back?.addEventListener('click', () => {
      conversation.history.pop();
      showTurn();
    });
    restart?.addEventListener('click', () => {
      conversation.history.length = 1;
      showTurn();
    });
    (panelToggle ?? panel.querySelector('.gallery-commentary__close'))?.addEventListener('click', collapse);
    function dismiss() {
      const focusTarget = items[currentImage()]?.link ?? restore;
      remember('dismissed');
      setMode('dismissed');
      focusTarget?.focus({ preventScroll: true });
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
    desktop.addEventListener('change', () => {
      if (!desktop.matches && mode === 'preview') setMode('collapsed');
      schedulePreview();
    });
    gallery?.addEventListener('gallery-artworkchange', schedulePreview);
    window.addEventListener('scroll', schedulePreview, { passive: true });
    window.addEventListener('resize', schedulePreview, { passive: true });
    window.addEventListener('pageshow', syncVisit);
    window.addEventListener('pagehide', () => {
      introduced = true;
      collapseForNavigation();
    });
    document.addEventListener('visibilitychange', schedulePreview);
    document.addEventListener('close', schedulePreview, true);
    if (performance.getEntriesByType('navigation')[0]?.type === 'reload' && visitState() === 'dismissed') {
      remember('seen');
    }
    setMode('collapsed');
    syncVisit();
  }

  void start();
})();
