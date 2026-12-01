(() => {
  'use strict';

  const dock = document.querySelector('.gallery-commentary');
  if (!dock) return;
  const trigger = dock.querySelector('.gallery-commentary__trigger');
  const panel = dock.querySelector('.gallery-commentary__panel');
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
  const dialogueEnabled = voice === 'studio' && back && restart;
  const data = JSON.parse(dock.dataset.commentary);
  const project = data[voice];
  if (!project?.note) return;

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
  let mode = 'collapsed';
  let introduced = false;
  let timer;
  let displayed;
  let conversation;

  function visitState() {
    try { return sessionStorage.getItem(visitKey); }
    catch { return null; }
  }

  function remember(state) {
    introduced = true;
    try { sessionStorage.setItem(visitKey, state); }
    catch { /* The current page still keeps the visitor's choice. */ }
  }

  function setMode(next) {
    mode = next;
    const expanded = mode === 'preview' || mode === 'questions';
    dock.dataset.mode = mode;
    dock.hidden = mode === 'dismissed';
    trigger.hidden = expanded;
    trigger.setAttribute('aria-expanded', String(expanded));
    panel.hidden = !expanded;
    questions.hidden = mode !== 'questions';
    explore.hidden = mode === 'questions';
    if (restore) restore.hidden = mode !== 'dismissed';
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
      return new Map(Object.entries({ ...project.dialogue, ...context.dialogue }));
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
    note.parentElement.scrollTop = 0;
    if (moveFocus) note.focus({ preventScroll: true });
  }

  function showQuestions(context) {
    showNote(context);
    const prompts = context.questions ?? project.questions ?? [];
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
    heading.focus({ preventScroll: true });
  }

  async function start() {
    const rendered = await window.GalleryViewer?.ready;
    if (!rendered?.items.length) return;
    const itemIndex = new Map(rendered.items.map((item, index) => [item.element, index]));
    const visible = new Set();
    const gallery = document.querySelector('.gallery');
    const observer = new IntersectionObserver(records => {
      for (const { target, isIntersecting } of records) {
        if (isIntersecting) visible.add(target);
        else visible.delete(target);
      }
      schedulePreview();
    });
    for (const item of rendered.items) observer.observe(item.element);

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
      if (index === undefined) return project;
      const item = rendered.items[index];
      const variant = item.visibleVariant;
      const artworkId = rendered.entries[index].artworkIds?.[variant];
      return notesById.get(artworkId) ?? notesByFilename.get(item.filenames[variant]) ?? project;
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
        if (mode === 'dismissed' && state === 'seen') setMode('collapsed');
      }
      schedulePreview();
    }

    function collapse() {
      setMode('collapsed');
      trigger.focus({ preventScroll: true });
    }

    trigger.addEventListener('click', () => showQuestions(commentaryFor(currentImage())));
    restore?.addEventListener('click', () => showQuestions(commentaryFor(currentImage())));
    explore.addEventListener('click', () => showQuestions(displayed ?? project));
    back?.addEventListener('click', () => {
      conversation.history.pop();
      showTurn();
    });
    restart?.addEventListener('click', () => {
      conversation.history.length = 1;
      showTurn();
    });
    panel.querySelector('.gallery-commentary__close').addEventListener('click', collapse);
    panel.querySelector('.gallery-commentary__dismiss').addEventListener('click', () => {
      const focusTarget = rendered.items[currentImage()]?.link ?? restore;
      remember('dismissed');
      setMode('dismissed');
      focusTarget?.focus({ preventScroll: true });
    });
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
    gallery.addEventListener('gallery-artworkchange', schedulePreview);
    window.addEventListener('scroll', schedulePreview, { passive: true });
    window.addEventListener('resize', schedulePreview, { passive: true });
    window.addEventListener('pageshow', syncVisit);
    document.addEventListener('visibilitychange', schedulePreview);
    document.addEventListener('close', schedulePreview, true);
    setMode('collapsed');
    syncVisit();
  }

  void start();
})();
