import clsx from "clsx";
import { useEffect, useReducer, useRef, useState } from "react";
import { useExcalidrawAPI } from "@excalidraw/excalidraw";

import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";

import { appJotaiStore, useAtomValue, useSetAtom } from "../app-jotai";
import { currentPageAtom } from "../workspace/workspace";

import {
  exitSlideFocus,
  focusSlide,
  focusSlideAt,
  getSlideFocus,
  slideFocusAtom,
  stepSlide,
} from "./focus";
import { presentationAtom } from "./Presenter";
import { SlideNotesEditor } from "./SlideNotes";
import { getSlides, slideName, slideNotes } from "./slides";

import "./SlideFocusBar.scss";

const isTypingTarget = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT");

/**
 * Slide keys, in the capture phase so they win over the editor's own:
 * PageDown/PageUp focus the slide you're on, then step through the slides
 * (on a page without slides they scroll, as usual). While focused and with
 * nothing selected, the arrow keys step too, Home/End jump to the ends and
 * Esc leaves. Shifted, modified or typed keys are left alone.
 */
const useSlideKeys = (api: ExcalidrawImperativeAPI | null) => {
  useEffect(() => {
    if (!api) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.shiftKey ||
        isTypingTarget(event.target) ||
        appJotaiStore.get(presentationAtom)
      ) {
        return;
      }
      const appState = api.getAppState();
      if (
        appState.editingTextElement ||
        appState.newElement ||
        appState.multiElement ||
        appState.openDialog ||
        appState.openMenu ||
        appState.openPopup ||
        appState.contextMenu
      ) {
        return;
      }
      const focused = !!getSlideFocus();
      const idle =
        focused && !Object.values(appState.selectedElementIds).some(Boolean);

      let handled = false;
      switch (event.key) {
        case "PageDown":
          handled = stepSlide(api, 1);
          break;
        case "PageUp":
          handled = stepSlide(api, -1);
          break;
        case "ArrowRight":
        case "ArrowDown":
          handled = idle && stepSlide(api, 1);
          break;
        case "ArrowLeft":
        case "ArrowUp":
          handled = idle && stepSlide(api, -1);
          break;
        case "Home":
          handled = idle && focusSlideAt(api, 0);
          break;
        case "End":
          handled = idle && focusSlideAt(api, Infinity);
          break;
        case "Escape":
          // a tool in hand: Esc puts it down first, as usual
          if (
            idle &&
            appState.activeTool.type === appState.preferredSelectionTool.type
          ) {
            exitSlideFocus(api);
            handled = true;
          }
          break;
      }
      if (handled) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [api]);
};

/**
 * Re-renders when the slides change (debounced), and keeps focus on a slide
 * that exists: if the focused slide is deleted, the one now in its place is
 * focused; with no slides left, focus ends. Opening another page ends it too.
 */
const useFocusedSlides = (
  api: ExcalidrawImperativeAPI | null,
  focused: boolean,
) => {
  const [, rerender] = useReducer((n: number) => n + 1, 0);

  useEffect(() => {
    if (!api) {
      return;
    }
    return appJotaiStore.sub(currentPageAtom, () => exitSlideFocus(api));
  }, [api]);

  useEffect(() => {
    if (!api || !focused) {
      return;
    }
    let timer: ReturnType<typeof setTimeout> | null = null;
    let lastSignature = "";
    const check = () => {
      timer = null;
      const focus = getSlideFocus();
      if (!focus) {
        return;
      }
      const slides = getSlides(api.getSceneElements());
      if (!slides.some((slide) => slide.id === focus.slideId)) {
        if (slides.length) {
          focusSlideAt(api, focus.index);
        } else {
          exitSlideFocus(api);
        }
        return;
      }
      const signature = slides
        .map((slide) => `${slide.id}:${slide.name}:${slideNotes(slide)}`)
        .join("|");
      if (signature !== lastSignature) {
        lastSignature = signature;
        rerender();
      }
    };
    const unsubscribe = api.onChange(() => {
      if (!timer) {
        timer = setTimeout(check, 300);
      }
    });
    return () => {
      unsubscribe();
      if (timer) {
        clearTimeout(timer);
      }
    };
  }, [api, focused]);
};

/** the bar shown while a slide is focused, in the editor's footer */
export const SlideFocusBar = () => {
  const api = useExcalidrawAPI();
  const focus = useAtomValue(slideFocusAtom);
  const setPresentation = useSetAtom(presentationAtom);
  const [showNotes, setShowNotes] = useState(false);

  useSlideKeys(api);
  useFocusedSlides(api, !!focus);

  // re-fit when the notes drawer opens or closes, so the slide clears it
  const drawerShown = useRef(showNotes);
  useEffect(() => {
    if (drawerShown.current === showNotes) {
      return;
    }
    drawerShown.current = showNotes;
    const current = getSlideFocus();
    if (api && current) {
      focusSlide(api, current.slideId);
    }
  }, [api, showNotes]);

  if (!api || !focus) {
    return null;
  }
  // read fresh on each render: renders follow focus moves and slide changes
  const slides = getSlides(api.getSceneElements());
  const index = slides.findIndex((slide) => slide.id === focus.slideId);
  const slide = slides[index];
  if (!slide) {
    return null;
  }
  const hasNotes = !!slideNotes(slide).trim();

  return (
    <div className="slide-focus">
      {showNotes && (
        <div className="slide-focus__notes" data-viewport-ui="bottom">
          <SlideNotesEditor
            key={slide.id}
            api={api}
            slide={slide}
            minRows={2}
            maxRows={5}
          />
        </div>
      )}
      <div className="slide-focus__bar" data-viewport-ui="bottom">
        <button
          onClick={() => stepSlide(api, -1)}
          disabled={index === 0}
          title="Previous slide (Page Up, or ← with nothing selected)"
          aria-label="Previous slide"
        >
          ‹
        </button>
        <span className="slide-focus__counter" title={slideName(slide, index)}>
          <strong>
            {index + 1} / {slides.length}
          </strong>
          <span className="slide-focus__title">{slideName(slide, index)}</span>
        </span>
        <button
          onClick={() => stepSlide(api, 1)}
          disabled={index === slides.length - 1}
          title="Next slide (Page Down, or → with nothing selected)"
          aria-label="Next slide"
        >
          ›
        </button>
        <span className="slide-focus__divider" />
        <button
          className={clsx("slide-focus__text", { "is-active": showNotes })}
          onClick={() => setShowNotes((show) => !show)}
          title="Speaker notes for this slide"
        >
          Notes
          {hasNotes && <span className="slide-focus__dot" />}
        </button>
        <button
          className="slide-focus__text"
          onClick={() => focusSlide(api, slide.id)}
          title="Fit the slide to the screen again"
        >
          Fit
        </button>
        <button
          onClick={() => setPresentation({ startIndex: index })}
          title="Present from this slide"
          aria-label="Present from this slide"
        >
          ▶
        </button>
        <button
          onClick={() => exitSlideFocus(api)}
          title="Leave slide focus (Esc)"
          aria-label="Leave slide focus"
        >
          ✕
        </button>
      </div>
    </div>
  );
};
