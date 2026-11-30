import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from 'react';
import { usePhoneKeyboardRoom } from '@/hooks/useKeyboardRoom';
import { lineUpAsViewportSettles } from '@/lib/viewportSettle';

/** Room kept between a focused field and the overlay's edge: a dialog's padding. */
const FIELD_MARGIN = 16;

function subscribeToViewport(onChange: () => void) {
  const viewport = window.visualViewport;
  viewport?.addEventListener('resize', onChange);
  viewport?.addEventListener('scroll', onChange);
  return () => {
    viewport?.removeEventListener('resize', onChange);
    viewport?.removeEventListener('scroll', onChange);
  };
}

/** How far down the layout viewport what's visible starts. */
function useViewportTop() {
  return useSyncExternalStore(
    subscribeToViewport,
    () => Math.max(0, window.visualViewport?.offsetTop ?? 0),
    () => 0,
  );
}

/**
 * Scrolls `overlay` by as much as the focused field in it lies beyond its
 * top or bottom. By the difference of their rects, which holds wherever
 * Safari measures them from, and not with `scrollIntoView`, which would
 * scroll the page too.
 */
function bringFocusedFieldIntoView(overlay: HTMLElement) {
  const field = document.activeElement;
  if (!field || field === overlay || !overlay.contains(field)) return;
  const fieldBox = field.getBoundingClientRect();
  const box = overlay.getBoundingClientRect();
  const below = fieldBox.bottom + FIELD_MARGIN - box.bottom;
  const above = box.top + FIELD_MARGIN - fieldBox.top;
  if (below > 0) overlay.scrollTop += below;
  else if (above > 0) overlay.scrollTop -= above;
}

/**
 * Fits a dialog or drawer fixed to the window in what's visible above a
 * phone's keyboard while it's open, below sm (#144). A phone's browser
 * keeps the window its full height as its keyboard opens, and iOS 26's
 * Safari pans what's visible down it to show the focused field, taking
 * whatever is fixed to the window up out of view, which `scrollIntoView`
 * doesn't bring back. So the overlay follows: it takes `ref` and `fit`,
 * which marks it `data-keyboard-fit`, with the room left as
 * `--keyboard-room` and how far down the window what's visible starts as
 * `--keyboard-top` (the visual viewport's `offsetTop`, which Safari keeps
 * in step with where it draws what's fixed, as measured on an iPhone), for
 * its classes to size and place it by. As the keyboard opens, and as a
 * field in it takes focus with it open, the overlay scrolls the field into
 * view, and again once Safari stops scrolling. A tablet's and a desktop's
 * are left as they are.
 */
export function useFitAboveKeyboard() {
  const room = usePhoneKeyboardRoom();
  const viewportTop = useViewportTop();
  const isFitted = room !== null;
  const [overlay, setOverlay] = useState<HTMLElement | null>(null);

  const lineUp = useCallback(() => {
    if (overlay) bringFocusedFieldIntoView(overlay);
  }, [overlay]);

  useLayoutEffect(() => {
    if (isFitted) lineUp();
  }, [isFitted, lineUp]);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!isFitted || !viewport || !overlay) return;
    const settle = () => lineUpAsViewportSettles(viewport, lineUp);
    let stopSettling = settle();
    function onFocusIn() {
      lineUp();
      stopSettling();
      stopSettling = settle();
    }
    overlay.addEventListener('focusin', onFocusIn);
    return () => {
      overlay.removeEventListener('focusin', onFocusIn);
      stopSettling();
    };
  }, [isFitted, overlay, lineUp]);

  return {
    ref: setOverlay,
    fit:
      room === null
        ? undefined
        : {
            'data-keyboard-fit': '',
            style: {
              '--keyboard-room': `${room}px`,
              '--keyboard-top': `${viewportTop}px`,
            } as CSSProperties,
          },
  };
}
