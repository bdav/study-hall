import { useSyncExternalStore } from 'react';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { keyboardRoom } from '@/lib/keyboardRoom';

function subscribe(onChange: () => void) {
  const viewport = window.visualViewport;
  viewport?.addEventListener('resize', onChange);
  window.addEventListener('resize', onChange);
  return () => {
    viewport?.removeEventListener('resize', onChange);
    window.removeEventListener('resize', onChange);
  };
}

/**
 * The height left visible above an on-screen keyboard while one is open,
 * or null (`keyboardRoom`), kept up to date as it opens and closes.
 */
export function useKeyboardRoom() {
  return useSyncExternalStore(
    subscribe,
    () =>
      keyboardRoom({
        layoutHeight: document.documentElement.clientHeight,
        viewport: window.visualViewport,
      }),
    () => null,
  );
}

/**
 * The height visible above a phone's keyboard while it's open, below sm
 * (`useKeyboardRoom`), or null, as on a tablet or a desktop.
 */
export function usePhoneKeyboardRoom() {
  const room = useKeyboardRoom();
  const isPhone = !useMediaQuery('(min-width: 40rem)');
  return isPhone ? room : null;
}
