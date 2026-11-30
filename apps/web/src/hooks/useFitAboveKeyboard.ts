import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useState,
  type CSSProperties,
} from 'react';
import { usePhoneKeyboardRoom } from '@/hooks/useKeyboardRoom';
import { lineUpAsViewportSettles } from '@/lib/viewportSettle';

/**
 * Fits a dialog or drawer fixed to the window in what's visible above a
 * phone's keyboard while it's open, below sm (#144): a phone's browser
 * keeps the window its full height, so the overlay would otherwise run on
 * behind the keyboard, or be moved up by the browser out of view. The
 * overlay takes `ref` and `fit`, which marks it `data-keyboard-fit` and
 * gives the room left as `--keyboard-room`, for its classes to size and
 * place it by. As the keyboard opens, and as a field in it takes focus with
 * the keyboard open, the browser brings the focused field into view within
 * the overlay, then the overlay's top to the top of what's visible
 * (`scrollIntoView`), and does so again once Safari stops scrolling: only
 * it knows where what's visible starts (#140). A tablet's and a desktop's
 * are left as they are.
 */
export function useFitAboveKeyboard() {
  const room = usePhoneKeyboardRoom();
  const isFitted = room !== null;
  const [overlay, setOverlay] = useState<HTMLElement | null>(null);

  const lineUp = useCallback(() => {
    if (!overlay) return;
    const focused = document.activeElement;
    if (focused !== overlay && focused && overlay.contains(focused)) {
      focused.scrollIntoView({ block: 'nearest' });
    }
    overlay.scrollIntoView({ block: 'start' });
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
            style: { '--keyboard-room': `${room}px` } as CSSProperties,
          },
  };
}
