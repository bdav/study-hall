import { act } from '@testing-library/react';
import { vi } from 'vitest';

/** jsdom's window height, the layout viewport's. */
const LAYOUT_HEIGHT = 768;

/**
 * A phone's visual viewport, as its browser gives one (#140): the
 * keyboard shrinks it, leaving the layout viewport its full height, and
 * Safari pans it down the layout viewport (`offsetTop`) to show the field,
 * taking what's fixed to the window up with it (#144). Call `restore`
 * after each test.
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
  const resize = (height: number, offsetTop: number) =>
    act(() => {
      Object.assign(viewport, { height, offsetTop });
      viewport.dispatchEvent(new Event('resize'));
    });
  return {
    /** The keyboard open, `room` left visible above it, panned `offsetTop`. */
    open: (room: number, offsetTop = 0) => resize(room, offsetTop),
    close: () => resize(LAYOUT_HEIGHT, 0),
    /** Safari panning what's visible, as it does while its keyboard moves. */
    scroll: (offsetTop = viewport.offsetTop) =>
      act(() => {
        viewport.offsetTop = offsetTop;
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

/**
 * Gives an element a box where Safari measures it, and a scroll position
 * of its own, as jsdom lays nothing out.
 */
export function stubBox(
  element: Element,
  box: { top: number; bottom: number },
) {
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(box as DOMRect);
  let scrollTop = 0;
  Object.defineProperty(element, 'scrollTop', {
    configurable: true,
    get: () => scrollTop,
    set: (value: number) => (scrollTop = value),
  });
  return element;
}
