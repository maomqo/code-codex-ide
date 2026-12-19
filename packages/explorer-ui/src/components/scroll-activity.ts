export const SCROLLBAR_HIT_SIZE = 7;
export const SCROLLBAR_HIDE_DELAY = 1100;
const SCROLLBAR_HOVER_SIZE = 12;

export const thinScrollbarStyles = (selector: string): string => `
  ${selector} { scrollbar-width: auto; scrollbar-color: auto; }
  ${selector}::-webkit-scrollbar {
    width: calc(${SCROLLBAR_HIT_SIZE}px / var(--cle-scrollbar-scale, 1));
    height: calc(${SCROLLBAR_HIT_SIZE}px / var(--cle-scrollbar-scale, 1));
  }
  ${selector}::-webkit-scrollbar-button { display: none; width: 0; height: 0; }
  ${selector}::-webkit-scrollbar-track,
  ${selector}::-webkit-scrollbar-corner { background: transparent; }
  ${selector}::-webkit-scrollbar-thumb {
    border: calc(2px / var(--cle-scrollbar-scale, 1)) solid transparent;
    border-radius: 999px;
    background-clip: padding-box;
    background-color: transparent;
    background-position: center;
    background-repeat: no-repeat;
  }
  ${selector}::-webkit-scrollbar-thumb:vertical { background-size: 100% min(calc(62px / var(--cle-scrollbar-scale, 1)), 65%); min-height: 26px; }
  ${selector}::-webkit-scrollbar-thumb:horizontal { background-size: min(calc(62px / var(--cle-scrollbar-scale, 1)), 65%) 100%; min-width: 26px; }
  ${selector}:not([data-code-codex-overlay-scrollbar])[data-code-codex-scrolling]::-webkit-scrollbar-thumb:vertical,
  ${selector}:not([data-code-codex-overlay-scrollbar])[data-code-codex-scroll-hover-y]::-webkit-scrollbar-thumb:vertical,
  ${selector}[data-code-codex-scrolling-x]::-webkit-scrollbar-thumb:horizontal,
  ${selector}[data-code-codex-scroll-hover-x]::-webkit-scrollbar-thumb:horizontal,
  ${selector}::-webkit-scrollbar-thumb:horizontal:hover,
  ${selector}::-webkit-scrollbar-thumb:horizontal:active,
  ${selector}:not([data-code-codex-overlay-scrollbar])::-webkit-scrollbar-thumb:hover,
  ${selector}:not([data-code-codex-overlay-scrollbar])::-webkit-scrollbar-thumb:active {
    background-image: linear-gradient(var(--code-codex-scroll-thumb, #9d9d9d), var(--code-codex-scroll-thumb, #9d9d9d));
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
    timer = win.setTimeout(() => { timer = 0; syncOpacity(); }, SCROLLBAR_HIDE_DELAY);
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
    if (pane === 'editor' && event.ctrlKey) {
      scroller.dispatchEvent(new WheelEvent('wheel', {
        ctrlKey: true, deltaY: event.deltaY, deltaMode: event.deltaMode,
        clientX: event.clientX, clientY: event.clientY, bubbles: true, cancelable: true,
      }));
      return;
    }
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
  const timersX = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();
  const timersY = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();
  const positions = new WeakMap<HTMLElement, { left: number; top: number }>();
  let hoverX: HTMLElement | undefined;
  let hoverY: HTMLElement | undefined;
  const show = (element: HTMLElement, attribute: string, timers: typeof timersX): void => {
    element.setAttribute(attribute, '');
    clearTimeout(timers.get(element));
    timers.set(element, setTimeout(() => {
      element.removeAttribute(attribute);
      timers.delete(element);
    }, SCROLLBAR_HIDE_DELAY));
  };
  root.addEventListener('scroll', event => {
    const element = event.target;
    if (!(element instanceof HTMLElement) || !element.matches(selector)) return;
    const { scrollLeft: left, scrollTop: top } = element;
    const previous = positions.get(element);
    positions.set(element, { left, top });
    if (element.scrollHeight > element.clientHeight && top !== (previous?.top ?? 0)) {
      show(element, 'data-code-codex-scrolling', timersY);
    }
    if (element.scrollWidth > element.clientWidth && left !== (previous?.left ?? 0)) {
      show(element, 'data-code-codex-scrolling-x', timersX);
    }
  }, { capture: true, passive: true });
  const setHover = (x?: HTMLElement, y?: HTMLElement): void => {
    if (x !== hoverX) {
      hoverX?.removeAttribute('data-code-codex-scroll-hover-x');
      x?.setAttribute('data-code-codex-scroll-hover-x', '');
      hoverX = x;
    }
    if (y !== hoverY) {
      hoverY?.removeAttribute('data-code-codex-scroll-hover-y');
      y?.setAttribute('data-code-codex-scroll-hover-y', '');
      hoverY = y;
    }
  };
  root.addEventListener('pointermove', event => {
    if (!(event instanceof PointerEvent) || !(event.target instanceof Element)) return;
    let x: HTMLElement | undefined, y: HTMLElement | undefined;
    for (let el = event.target.closest(selector); el && !(x && y); el = el.parentElement?.closest(selector) ?? null) {
      if (!(el instanceof HTMLElement)) continue;
      const box = el.getBoundingClientRect();
      const nearRight = !y && event.clientX >= box.right - SCROLLBAR_HOVER_SIZE && event.clientX <= box.right;
      const nearBottom = !x && event.clientY >= box.bottom - SCROLLBAR_HOVER_SIZE && event.clientY <= box.bottom;
      if (!nearRight && !nearBottom) continue;
      const style = getComputedStyle(el);
      if (nearRight && /^(auto|scroll|overlay)$/.test(style.overflowY) && el.scrollHeight > el.clientHeight) y = el;
      if (nearBottom && /^(auto|scroll|overlay)$/.test(style.overflowX) && el.scrollWidth > el.clientWidth) x = el;
    }
    setHover(x, y);
  }, { passive: true });
  root.addEventListener('pointerout', event => {
    if (!(event instanceof PointerEvent)) return;
    const next = event.relatedTarget;
    setHover(next instanceof Node && hoverX?.contains(next) ? hoverX : undefined,
      next instanceof Node && hoverY?.contains(next) ? hoverY : undefined);
  }, { passive: true });
}
