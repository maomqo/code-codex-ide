// Lucian UX/UI Prompt #101 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#101
export const paneDividerStyles = `
  .pane-divider {
    position: absolute;
    inset-block: 0;
    z-index: 10;
    width: var(--code-codex-pane-gap, 8px);
    padding: 0;
    border: 0;
    background: transparent;
    cursor: col-resize;
    touch-action: none;
    pointer-events: auto;
  }
  .pane-divider::before {
    content: "";
    position: absolute;
    inset-block-start: calc(50% - 14px);
    inset-inline-start: calc(50% - 1.5px);
    width: 3px;
    height: 28px;
    border-radius: 999px;
    background: var(--code-codex-grab-idle, GrayText);
  }
  .pane-divider:is(:hover, :focus-visible, [data-dragging])::before {
    background: var(--code-codex-grab-active, GrayText);
  }
  .pane-divider:focus-visible { outline: none; }
`;

interface DividerWidths {
  current: number;
  minimum: number;
  maximum: number;
  initial: number;
}

export function attachPaneDivider(
  divider: HTMLElement,
  widths: () => DividerWidths,
  apply: (width: number) => void,
): () => void {
  let drag: { id: number; x: number; width: number } | undefined;
  const sync = (): void => {
    const { current, minimum, maximum } = widths();
    divider.setAttribute('aria-valuenow', String(Math.round(current)));
    divider.setAttribute('aria-valuemin', String(minimum));
    divider.setAttribute('aria-valuemax', String(maximum));
  };
  const set = (width: number): void => {
    const { minimum, maximum } = widths();
    apply(Math.round(Math.max(minimum, Math.min(maximum, width))));
    sync();
  };
  divider.addEventListener('keydown', event => {
    const { current, minimum, maximum, initial } = widths();
    const step = event.shiftKey ? 32 : 8;
    const targets: Record<string, number> = {
      ArrowLeft: current - step, ArrowRight: current + step, Home: minimum, End: maximum, Escape: initial,
    };
    if (!Object.hasOwn(targets, event.key)) return;
    event.preventDefault();
    set(targets[event.key]!);
  });
  divider.addEventListener('pointerdown', event => {
    if (event.button !== 0 || drag) return;
    divider.focus({ preventScroll: true });
    divider.setPointerCapture(event.pointerId);
    divider.setAttribute('data-dragging', '');
    drag = { id: event.pointerId, x: event.clientX, width: widths().current };
    event.preventDefault();
  });
  divider.addEventListener('pointermove', event => {
    if (drag?.id === event.pointerId && divider.hasPointerCapture(event.pointerId)) {
      set(drag.width + event.clientX - drag.x);
    }
  });
  divider.addEventListener('lostpointercapture', () => {
    drag = undefined;
    divider.removeAttribute('data-dragging');
  });
  return sync;
}
