import { act } from '@testing-library/react';
import { vi } from 'vitest';

/** jsdom's window height, the layout viewport's. */
const LAYOUT_HEIGHT = 768;

/**
 * A phone's visual viewport, as its browser gives one (#140): the
 * keyboard shrinks it, leaving the layout viewport its full height. Call
 * `restore` after each test.
 */
export function phoneKeyboard() {
  const viewport = Object.assign(new EventTarget(), {
    height: LAYOUT_HEIGHT,
    offsetTop: 0,
    scale: 1,
  });
  Object.defineProperty(window, 'visualViewport', {
    configurable: true,
    value: viewport,
  });
  Object.defineProperty(document.documentElement, 'clientHeight', {
    configurable: true,
    value: LAYOUT_HEIGHT,
  });
  const resize = (height: number) =>
    act(() => {
      viewport.height = height;
      viewport.dispatchEvent(new Event('resize'));
    });
  return {
    /** The keyboard open, `room` left visible above it. */
    open: (room: number) => resize(room),
    close: () => resize(LAYOUT_HEIGHT),
    /** Safari scrolling the page, as it does while its keyboard moves. */
    scroll: () =>
      act(() => {
        viewport.dispatchEvent(new Event('scroll'));
      }),
    restore() {
      Reflect.deleteProperty(window, 'visualViewport');
      Reflect.deleteProperty(document.documentElement, 'clientHeight');
    },
  };
}

/** A tablet's or a desktop's screen, from sm: every media query matches. */
export function wideScreen() {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query) =>
      ({
        matches: true,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList,
  );
}

/** The elements `scrollIntoView` was called on, and how, in order. */
export function recordScrollsIntoView() {
  const spy = vi.spyOn(Element.prototype, 'scrollIntoView');
  return () =>
    spy.mock.contexts.map((element, i) => ({
      element: element as Element,
      options: spy.mock.calls[i][0],
    }));
}
