/**
 * Slide focus: the canvas fits one slide and keeps the view on it, while
 * everything stays editable. Panning is held to the slide and zooming out
 * stops at the fit, so zooming in to read and back out always lands on the
 * slide. PageUp/PageDown (and the arrow keys, with nothing selected) step
 * through the slides; Esc or the bar's ✕ leaves.
 *
 * The hold is the editor's own viewport lock (`setViewport({ lock })` →
 * `appState.scrollConstraints`), so wheel, pinch, scrollbars and the zoom
 * shortcuts all respect it. Any later `setViewport` without a lock (opening
 * another page, for one) releases it.
 */
import { flushSync } from "react-dom";

import type { ExcalidrawElement } from "@excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";

import { appJotaiStore, atom } from "../app-jotai";

import { getSlides } from "./order";

import type { Slide } from "./order";

export type SlideFocus = {
  slideId: string;
  /** position when focused: where to land if the slide is deleted */
  index: number;
};

export const slideFocusAtom = atom<SlideFocus | null>(null);

export const getSlideFocus = () => appJotaiStore.get(slideFocusAtom);

type Point = { x: number; y: number };

const viewportCenter = (api: ExcalidrawImperativeAPI): Point => {
  const { scrollX, scrollY, zoom, width, height } = api.getAppState();
  return {
    x: -scrollX + width / zoom.value / 2,
    y: -scrollY + height / zoom.value / 2,
  };
};

/**
 * The slide the user is on: a selected slide, or the slide holding the
 * selection; else the slide under the viewport center, else the nearest one.
 */
export const pickSlide = (
  slides: readonly Slide[],
  opts: { selected: readonly ExcalidrawElement[]; center: Point },
): Slide | null => {
  const byId = new Map(slides.map((slide) => [slide.id, slide]));
  for (const el of opts.selected) {
    const slide = byId.get(el.id) ?? (el.frameId && byId.get(el.frameId));
    if (slide) {
      return slide;
    }
  }
  let nearest: Slide | null = null;
  let nearestDistance = Infinity;
  for (const slide of slides) {
    // 0 inside the slide
    const dx = Math.max(
      slide.x - opts.center.x,
      0,
      opts.center.x - (slide.x + slide.width),
    );
    const dy = Math.max(
      slide.y - opts.center.y,
      0,
      opts.center.y - (slide.y + slide.height),
    );
    const distance = Math.hypot(dx, dy);
    if (distance < nearestDistance) {
      nearest = slide;
      nearestDistance = distance;
    }
  }
  return nearest;
};

/** the focused slide, else the one the selection or viewport is on */
export const currentSlide = (api: ExcalidrawImperativeAPI) => {
  const elements = api.getSceneElements();
  const slides = getSlides(elements);
  const focus = getSlideFocus();
  const focused = focus && slides.find((slide) => slide.id === focus.slideId);
  if (focused) {
    return focused;
  }
  const { selectedElementIds } = api.getAppState();
  return pickSlide(slides, {
    selected: elements.filter((el) => selectedElementIds[el.id]),
    center: viewportCenter(api),
  });
};

type ShowOptions = { animation?: boolean };

/** fits the slide to the canvas, clear of the toolbars and open panels */
const fitSlide = (
  api: ExcalidrawImperativeAPI,
  slide: Slide,
  opts: ShowOptions & { lock: boolean },
) =>
  api.setViewport({
    target: slide,
    fit: "contain",
    offsets: { ui: true },
    animation: opts.animation ?? true,
    ...(opts.lock ? { lock: { scroll: true, zoom: true } } : {}),
  });

/** focuses the slide; false when there's no such slide */
export const focusSlide = (
  api: ExcalidrawImperativeAPI,
  slideId: string,
  opts: ShowOptions = {},
) => {
  const slides = getSlides(api.getSceneElements());
  const index = slides.findIndex((slide) => slide.id === slideId);
  if (index === -1) {
    return false;
  }
  const focus = { slideId, index };
  if (getSlideFocus()) {
    appJotaiStore.set(slideFocusAtom, focus);
  } else {
    // entering: render the focus bar now, so the fit below measures it and
    // leaves the slide clear of it
    flushSync(() => appJotaiStore.set(slideFocusAtom, focus));
  }
  fitSlide(api, slides[index], { ...opts, lock: true });
  return true;
};

/** leaves focus, keeping the view where it is */
export const exitSlideFocus = (api: ExcalidrawImperativeAPI) => {
  if (!getSlideFocus()) {
    return;
  }
  appJotaiStore.set(slideFocusAtom, null);
  api.setViewport(null);
};

/** focuses the current slide (entering focus), or the slide at `index` */
export const focusSlideAt = (
  api: ExcalidrawImperativeAPI,
  index: number,
  opts: ShowOptions = {},
) => {
  const slides = getSlides(api.getSceneElements());
  if (!slides.length) {
    return false;
  }
  const slide = slides[Math.max(0, Math.min(slides.length - 1, index))];
  return focusSlide(api, slide.id, opts);
};

/** focuses the slide the user is on; false when the page has no slides */
export const focusCurrentSlide = (api: ExcalidrawImperativeAPI) => {
  const slide = currentSlide(api);
  return slide ? focusSlide(api, slide.id) : false;
};

/**
 * Moves `delta` slides from the focused one (staying put, zoom and all, at
 * either end). Out of focus, focuses the slide the user is on instead: the
 * first step only enters focus. False when the page has no slides.
 */
export const stepSlide = (api: ExcalidrawImperativeAPI, delta: number) => {
  const slides = getSlides(api.getSceneElements());
  const focus = getSlideFocus();
  const from = focus
    ? slides.findIndex((slide) => slide.id === focus.slideId)
    : -1;
  if (from === -1) {
    return focusCurrentSlide(api);
  }
  const to = Math.max(0, Math.min(slides.length - 1, from + delta));
  return to === from ? true : focusSlide(api, slides[to].id);
};

/** brings a slide into view: focused when focus is on, else just fitted */
export const showSlide = (
  api: ExcalidrawImperativeAPI,
  slide: Slide,
  opts: ShowOptions = {},
) => {
  if (getSlideFocus()) {
    focusSlide(api, slide.id, opts);
  } else {
    fitSlide(api, slide, { ...opts, lock: false });
  }
};
