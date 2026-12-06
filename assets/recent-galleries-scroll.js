'use strict';

(() => {
  const region = document.querySelector('.recent-galleries');
  if (!region) return;

  const page = document.scrollingElement;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const responseTime = 72;
  let motion;
  let scheduled = false;

  function readPosition() {
    return { inner: region.scrollTop, page: window.scrollY };
  }

  function samePosition(a, b) {
    return a.inner === b.inner && a.page === b.page;
  }

  function applyPosition(next, current) {
    if (next.inner !== current.inner) region.scrollTop = next.inner;
    if (next.page !== current.page) {
      window.scrollTo({ top: next.page, behavior: 'instant' });
    }
  }

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    window.requestAnimationFrame(advance);
  }

  function advance(time) {
    scheduled = false;
    if (!motion) return;

    const current = readPosition();
    if (!samePosition(current, motion.applied)) {
      // A native scroll took over, for example a scrollbar drag or keyboard input.
      motion = null;
      return;
    }

    const { first, second } = motion;
    const firstLeft = motion.target[first] - motion.position[first];
    const remaining = firstLeft + (motion.target[second] - motion.position[second]);
    if (Math.abs(remaining) <= .5 || reducedMotion.matches) {
      applyPosition(motion.target, current);
      motion = null;
      return;
    }

    const elapsed = Math.max(0, Math.min(time - motion.time, 32));
    const travel = remaining * (1 - Math.exp(-elapsed / responseTime));
    const firstTravel = Math.sign(travel) * Math.min(Math.abs(travel), Math.abs(firstLeft));
    // Continue into the other scroller as soon as the first reaches its edge.
    motion.position[first] += firstTravel;
    motion.position[second] += travel - firstTravel;
    applyPosition(motion.position, current);
    motion.applied = readPosition();
    motion.time = time;
    schedule();
  }

  document.addEventListener('wheel', event => {
    if (!event.cancelable || event.defaultPrevented || event.ctrlKey || event.metaKey) return;
    const { deltaMode, deltaX, deltaY } = event;
    if (!deltaY || Math.abs(deltaX) >= Math.abs(deltaY)) return;
    const inside = region.contains(event.target);
    if (!inside && (deltaY >= 0 || event.shiftKey || event.altKey)) return;

    const scroller = inside ? region : page;
    const unit = deltaMode === 1 ? 16 : deltaMode === 2 ? scroller.clientHeight : 1;
    const delta = deltaY * unit;
    if (!Number.isFinite(delta)) return;

    const current = readPosition();
    const direction = Math.sign(delta);
    const first = inside ? 'inner' : 'page';
    const second = inside ? 'page' : 'inner';
    const continues = !reducedMotion.matches && motion?.direction === direction && motion.first === first
      && samePosition(current, motion.applied);
    const from = continues ? motion.target : current;
    // Outside Recent Work, let native page scrolling handle the approach to the top.
    if (!inside && (current.inner <= 0 || current.page < 0 || from.page + delta >= 0)) return;

    const innerLimit = Math.max(0, region.scrollHeight - region.clientHeight);
    if (innerLimit < 1) return;
    const limits = { inner: innerLimit, page: Math.max(0, page.scrollHeight - page.clientHeight) };
    const target = { ...from };
    target[first] = Math.max(0, Math.min(limits[first], from[first] + delta));
    const remainder = delta - (target[first] - from[first]);
    target[second] = Math.max(0, Math.min(limits[second], from[second] + remainder));

    if (samePosition(current, target)) {
      motion = null;
      return;
    }

    event.preventDefault();
    if (reducedMotion.matches) {
      motion = null;
      applyPosition(target, current);
      return;
    }

    if (continues) {
      motion.target = target;
    } else {
      motion = {
        target, direction, first, second, applied: current, position: { ...current },
        time: window.performance.now()
      };
    }
    schedule();
  }, { passive: false });
})();
