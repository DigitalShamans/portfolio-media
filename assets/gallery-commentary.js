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
      const { left, top } = dock.getBoundingClientRect();
      const touch = event.pointerType === 'touch';
      gesture = {
        id: event.pointerId, x: event.clientX, y: event.clientY, left, top,
        started: event.timeStamp,
        scrollTop: panelBody.scrollTop,
        scrollable: touch && panelBody.contains(event.target) && panelBody.scrollHeight > panelBody.clientHeight + 1,
        control: touch ? event.target.closest('button:not(:disabled), summary') : null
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

  function showQuestionList(prompts) {
    const entries = prompts.map(({ question, answer }) => {
      const details = document.createElement('details');
      details.setAttribute('name', 'gallery-commentary-question');
      const prompt = document.createElement('summary');
      prompt.textContent = question;
      const response = document.createElement('p');
      response.textContent = answer;
      details.append(prompt, response);
      return details;
    });
    questions.replaceChildren(...entries);
  }

  function dialogueTurns(context, prompts) {
    if (context.dialogue?.start) {
      return new Map(Object.entries({ ...activeProject.dialogue, ...context.dialogue }));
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

  function showQuestions(context) {
    showNote(context);
    const prompts = context.questions ?? activeProject.questions ?? [];
    remember('seen');
    setMode('questions');
    if (dialogueEnabled) {
      conversation = { turns: dialogueTurns(context, prompts), history: ['start'], opening: context.note };
      questions.setAttribute('role', 'group');
      questions.setAttribute('aria-label', 'Dialogue choices');
      showTurn(false);
    } else {
      showQuestionList(prompts);
    }
    (panelToggle ?? heading).focus({ preventScroll: true });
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

    trigger.addEventListener('click', () => showQuestions(commentaryFor(currentImage())));
    restore?.addEventListener('click', () => showQuestions(commentaryFor(currentImage())));
    explore.addEventListener('click', () => showQuestions(displayed ?? activeProject));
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
