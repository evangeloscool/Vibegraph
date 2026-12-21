/** Attach to the title strip directly inside a floating editor window. */
export function windowGrip(handle: HTMLElement) {
  const panel = handle.parentElement!;
  handle.classList.add('window-grip');
  panel.classList.add('editor-window');
  let x = 0,
    y = 0;
  let drag: { id: number; x: number; y: number } | undefined;
  function place(dx = 0, dy = 0) {
    const r = panel.getBoundingClientRect();
    if (!r.width) return;
    const left = Math.max(0, Math.min(innerWidth - r.width, r.left + dx));
    const top = Math.max(0, Math.min(innerHeight - Math.min(r.height, innerHeight), r.top + dy));
    x += left - r.left;
    y += top - r.top;
    panel.style.translate = x + 'px ' + y + 'px';
  }
  function down(e: PointerEvent) {
    if (e.button !== 0 || !e.isPrimary || (e.target as Element).closest('button,input,select,a,textarea')) return;
    e.preventDefault();
    // WebView can drop capture when focus moves from a form field.
    try {
      handle.setPointerCapture(e.pointerId);
    } catch {
      /* window listeners still track the drag */
    }
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
  }
  function move(e: PointerEvent) {
    if (!drag || drag.id !== e.pointerId) return;
    place(e.clientX - drag.x, e.clientY - drag.y);
    drag.x = e.clientX;
    drag.y = e.clientY;
  }
  function end() {
    drag = undefined;
  }
  function outside(e: PointerEvent) {
    if (drag && !handle.contains(e.target as Node)) move(e);
  }
  function resize() {
    place();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(panel);
  window.addEventListener('resize', resize);
  window.addEventListener('pointermove', outside, true);
  window.addEventListener('pointerup', end, true);
  window.addEventListener('pointercancel', end, true);
  window.addEventListener('blur', end);
  handle.addEventListener('pointerdown', down);
  handle.addEventListener('pointermove', move);

  return {
    destroy() {
      observer.disconnect();
      window.removeEventListener('resize', resize);
      handle.removeEventListener('pointerdown', down);
      handle.removeEventListener('pointermove', move);
      window.removeEventListener('pointermove', outside, true);
      window.removeEventListener('pointerup', end, true);
      window.removeEventListener('pointercancel', end, true);
      window.removeEventListener('blur', end);
    },
  };
}
