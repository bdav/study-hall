/**
 * How long Safari goes on scrolling the page after its keyboard opens or
 * closes, during which what's lined up is lined up again once it stops, and
 * how long it must have stopped for (#140).
 */
export const VIEWPORT_SETTLE_MS = 1000;
const VIEWPORT_QUIET_MS = 100;

/**
 * Calls `lineUp` once the visual viewport has been still for a moment, and
 * again each time it stops moving, until a second has passed; once the
 * learner drags the page, their own scrolling is left alone. Safari goes on
 * scrolling the page for a moment as its keyboard opens or closes, and as a
 * field takes focus with it open. Returns a function that stops it.
 */
export function lineUpAsViewportSettles(
  viewport: VisualViewport,
  lineUp: () => void,
): () => void {
  let settlesBy = performance.now() + VIEWPORT_SETTLE_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function schedule() {
    if (performance.now() > settlesBy) return;
    clearTimeout(timer);
    timer = setTimeout(lineUp, VIEWPORT_QUIET_MS);
  }
  function onDrag() {
    settlesBy = 0;
    clearTimeout(timer);
  }
  schedule();
  viewport.addEventListener('resize', schedule);
  viewport.addEventListener('scroll', schedule);
  window.addEventListener('touchmove', onDrag, { passive: true });
  return () => {
    viewport.removeEventListener('resize', schedule);
    viewport.removeEventListener('scroll', schedule);
    window.removeEventListener('touchmove', onDrag);
    clearTimeout(timer);
  };
}
