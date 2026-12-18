export const SCROLLBAR_HIT_SIZE = 7;
const SCROLLBAR_HOVER_SIZE = 12;

export const thinScrollbarStyles = (selector: string): string => `
  ${selector} { scrollbar-width: auto; scrollbar-color: auto; }
  ${selector}::-webkit-scrollbar { width: ${SCROLLBAR_HIT_SIZE}px; height: ${SCROLLBAR_HIT_SIZE}px; }
  ${selector}::-webkit-scrollbar-button { display: none; }
  ${selector}::-webkit-scrollbar-track { background: transparent; }
  ${selector}::-webkit-scrollbar-thumb {
    border: 2px solid transparent;
    border-radius: 999px;
    background-color: transparent;
    background-clip: padding-box;
  }
  ${selector}::-webkit-scrollbar-thumb:horizontal { border-inline-width: 8px; min-width: 26px; }
  ${selector}:not([data-code-codex-overlay-scrollbar])[data-code-codex-scrolling]::-webkit-scrollbar-thumb:vertical,
  ${selector}:not([data-code-codex-overlay-scrollbar])[data-code-codex-scroll-hover-y]::-webkit-scrollbar-thumb:vertical,
  ${selector}[data-code-codex-scroll-hover-x]::-webkit-scrollbar-thumb:horizontal,
  ${selector}:not([data-code-codex-overlay-scrollbar])::-webkit-scrollbar-thumb:hover,
  ${selector}:not([data-code-codex-overlay-scrollbar])::-webkit-scrollbar-thumb:active {
    background-color: var(--code-codex-scroll-thumb, #9d9d9d);
  }
`;

// The native track still reserves its gutter. A separate, shorter thumb makes
// paint length independent of Chromium's hit testing and minimum thumb size.
export function attachVerticalScrollbar(scroller: HTMLElement, pane: 'explorer' | 'editor' | 'conversation') {
  const document = scroller.ownerDocument;
  const win = document.defaultView!;
  const lifetime = new AbortController();
  const options = { signal: lifetime.signal };
  const rail = document.createElement('div');
  const thumb = document.createElement('div');
  rail.dataset.codeCodexScrollRail = pane;
  rail.setAttribute('aria-hidden', 'true');
  Object.assign(rail.style, { position: 'fixed', zIndex: '34', width: '10px', cursor: 'default', touchAction: 'none' });
  Object.assign(thumb.style, {
    position: 'absolute', right: '2px', width: '3px', borderRadius: '999px', opacity: '0',
    backgroundColor: 'var(--code-codex-scroll-thumb, #9d9d9d)', pointerEvents: 'none',
  });
  rail.append(thumb);
  document.body.append(rail);
  scroller.setAttribute('data-code-codex-overlay-scrollbar', '');

  let range = 0, travel = 0, thumbSize = 0, frame = 0, timer = 0;
  let hovered = false;
  let paused = false;
  let drag: { pointer: number; start: number; scroll: number } | undefined;
  const syncOpacity = () => { thumb.style.opacity = hovered || drag || timer ? '1' : '0'; };
  const reveal = () => {
    win.clearTimeout(timer);
    timer = win.setTimeout(() => { timer = 0; syncOpacity(); }, 1100);
    syncOpacity();
  };
  const render = () => {
    frame = 0;
    const bounds = scroller.getBoundingClientRect();
    range = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    const height = scroller.clientHeight - 4;
    rail.hidden = paused || !scroller.isConnected || bounds.width <= 0 || height <= 0 || range <= 0;
    if (rail.hidden) return;
    thumbSize = Math.min(height, 62, Math.max(15, height * scroller.clientHeight / scroller.scrollHeight * .42));
    travel = height - thumbSize;
    rail.style.left = `${bounds.right - 10}px`;
    rail.style.top = `${bounds.top + 2}px`;
    rail.style.height = `${height}px`;
    thumb.style.height = `${thumbSize}px`;
    thumb.style.transform = `translateY(${travel * Math.min(1, Math.max(0, scroller.scrollTop / range))}px)`;
  };
  const refresh = () => { if (!frame) frame = win.requestAnimationFrame(render); };
  const metrics = new ResizeObserver(refresh);
  metrics.observe(scroller);
  if (scroller.firstElementChild) metrics.observe(scroller.firstElementChild);
  scroller.addEventListener('scroll', () => { reveal(); refresh(); }, { ...options, passive: true });
  win.addEventListener('resize', refresh, options);
  rail.addEventListener('pointerenter', () => { hovered = true; syncOpacity(); }, options);
  rail.addEventListener('pointerleave', () => { hovered = false; syncOpacity(); }, options);
  rail.addEventListener('wheel', event => {
    event.preventDefault();
    const factor = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? scroller.clientHeight : 1;
    scroller.scrollTop += event.deltaY * factor;
  }, { ...options, passive: false });
  rail.addEventListener('pointerdown', event => {
    if (event.button !== 0 || travel <= 0) return;
    event.preventDefault();
    const offset = event.clientY - rail.getBoundingClientRect().top;
    const position = travel * scroller.scrollTop / range;
    if (offset < position - 3 || offset > position + thumbSize + 3) {
      scroller.scrollTop = range * (offset - thumbSize / 2) / travel;
    }
    drag = { pointer: event.pointerId, start: event.clientY, scroll: scroller.scrollTop };
    rail.setPointerCapture(event.pointerId);
    syncOpacity();
  }, options);
  rail.addEventListener('pointermove', event => {
    if (drag?.pointer === event.pointerId && travel > 0) {
      scroller.scrollTop = drag.scroll + (event.clientY - drag.start) * range / travel;
    }
  }, options);
  rail.addEventListener('lostpointercapture', () => { drag = undefined; reveal(); }, options);
  refresh();
  return {
    refresh,
    reveal,
    pause(suspended: boolean) { paused = suspended; refresh(); },
    dispose() {
      lifetime.abort();
      metrics.disconnect();
      win.clearTimeout(timer);
      win.cancelAnimationFrame(frame);
      scroller.removeAttribute('data-code-codex-overlay-scrollbar');
      rail.remove();
    },
  };
}

export function watchScrollActivity(root: Document | ShadowRoot, selector: string): void {
  const timers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();
  const scrollTops = new WeakMap<HTMLElement, number>();
  let hovered: HTMLElement | undefined;
  const show = (element: HTMLElement): void => {
    element.setAttribute('data-code-codex-scrolling', '');
    clearTimeout(timers.get(element));
    timers.set(element, setTimeout(() => {
      element.removeAttribute('data-code-codex-scrolling');
      timers.delete(element);
    }, 1100));
  };
  root.addEventListener('scroll', event => {
    if (!(event.target instanceof HTMLElement) || !event.target.matches(selector)) return;
    const element = event.target;
    const previous = scrollTops.get(element);
    scrollTops.set(element, element.scrollTop);
    if (element.scrollHeight > element.clientHeight && element.scrollTop !== previous) show(element);
  }, { capture: true, passive: true });
  const clearHover = (): void => {
    hovered?.removeAttribute('data-code-codex-scroll-hover-x');
    hovered?.removeAttribute('data-code-codex-scroll-hover-y');
    hovered = undefined;
  };
  root.addEventListener('pointermove', event => {
    if (!(event instanceof PointerEvent) || !(event.target instanceof HTMLElement)) return;
    const element = event.target.closest<HTMLElement>(selector);
    if (element !== hovered) clearHover();
    if (!element) return;
    hovered = element;
    const box = element.getBoundingClientRect();
    element.toggleAttribute('data-code-codex-scroll-hover-y',
      element.scrollHeight > element.clientHeight && event.clientX >= box.right - SCROLLBAR_HOVER_SIZE);
    element.toggleAttribute('data-code-codex-scroll-hover-x',
      element.scrollWidth > element.clientWidth && event.clientY >= box.bottom - SCROLLBAR_HOVER_SIZE);
  }, { passive: true });
  root.addEventListener('pointerout', event => {
    if (!(event instanceof PointerEvent) || !hovered) return;
    if (!(event.relatedTarget instanceof Node) || !hovered.contains(event.relatedTarget)) clearHover();
  }, { passive: true });
}
