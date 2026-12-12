import React from "react";

import { resolvablePromise } from "@excalidraw/common";
import {
  Excalidraw,
  ExcalidrawAPIProvider,
  convertToExcalidrawElements,
} from "@excalidraw/excalidraw";
import { Keyboard } from "@excalidraw/excalidraw/tests/helpers/ui";
import { act, render, screen } from "@excalidraw/excalidraw/tests/test-utils";

import type { ExcalidrawElement } from "@excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";

import { Provider, appJotaiStore } from "../app-jotai";
import { applyOps, describeScene } from "../ai/canvasOps";
import {
  exitSlideFocus,
  focusSlide,
  getSlideFocus,
  pickSlide,
  showSlide,
  slideFocusAtom,
  stepSlide,
} from "../slides/focus";
import { SlideFocusBar } from "../slides/SlideFocusBar";
import {
  addSlide,
  getSlides,
  setSlideNotes,
  slideNotes,
} from "../slides/slides";

import type { Slide } from "../slides/slides";

const mount = async (children?: React.ReactNode) => {
  const ready = resolvablePromise<ExcalidrawImperativeAPI>();
  // wrapped as the app wraps it
  await render(
    <Provider store={appJotaiStore}>
      <ExcalidrawAPIProvider>
        <Excalidraw
          // as the app does: keys reach the editor from anywhere on the page
          handleKeyboardGlobally
          onExcalidrawAPI={(a) => ready.resolve(a as any)}
        >
          {children}
        </Excalidraw>
      </ExcalidrawAPIProvider>
    </Provider>,
  );
  return ready;
};

/** three slides in a row, and a box inside the second */
const threeSlides = (api: ExcalidrawImperativeAPI) => {
  const slides: Slide[] = [];
  act(() => {
    slides.push(addSlide(api) as Slide);
    slides.push(addSlide(api) as Slide);
    slides.push(addSlide(api) as Slide);
  });
  act(() => {
    api.updateScene({
      elements: [
        ...api.getSceneElementsIncludingDeleted(),
        ...convertToExcalidrawElements(
          [
            {
              type: "rectangle",
              id: "inside-2",
              x: slides[1].x + 100,
              y: slides[1].y + 100,
              width: 200,
              height: 100,
              frameId: slides[1].id,
            },
          ],
          { regenerateIds: false },
        ),
      ],
    });
  });
  return slides;
};

const focusedId = () => getSlideFocus()?.slideId ?? null;

beforeEach(() => {
  appJotaiStore.set(slideFocusAtom, null);
});

describe("speaker notes", () => {
  let api: ExcalidrawImperativeAPI;

  beforeEach(async () => {
    api = await mount();
  });

  it("are stored on the slide's frame, and can be undone", () => {
    const [slide] = threeSlides(api);
    const byId = () => getSlides(api.getSceneElements())[0];

    act(() => {
      expect(setSlideNotes(api, slide.id, "Say hello.\n\nThen demo.  \n")).toBe(
        true,
      );
    });
    expect(slideNotes(byId())).toBe("Say hello.\n\nThen demo.");
    // the slide's order is untouched
    expect(byId().customData?.slideIndex).toBe(0);

    // unchanged → no new version, no history entry
    act(() => {
      expect(setSlideNotes(api, slide.id, "Say hello.\n\nThen demo.")).toBe(
        false,
      );
    });

    act(() => {
      setSlideNotes(api, slide.id, "   ");
    });
    expect(slideNotes(byId())).toBe("");
    expect(byId().customData).not.toHaveProperty("notes");

    act(() => Keyboard.undo());
    expect(slideNotes(byId())).toBe("Say hello.\n\nThen demo.");
  });

  it("are read and written by Claude's canvas ops", () => {
    const [first, second] = threeSlides(api);
    act(() => {
      setSlideNotes(api, first.id, "Intro");
    });
    const scene = JSON.parse(describeScene(api));
    expect(scene.slides[0].notes).toBe("Intro");
    expect(scene.slides[1]).not.toHaveProperty("notes");

    act(() => {
      applyOps(api, [
        {
          op: "update",
          updates: [{ id: second.id, notes: "  Why it works " }],
        },
        { op: "update", updates: [{ id: first.id, notes: "" }] },
        {
          op: "add",
          elements: [
            {
              id: "fresh",
              type: "frame",
              x: 0,
              y: 2000,
              width: 1280,
              height: 720,
              name: "Fresh",
              notes: "Closing words",
            },
          ],
        },
      ] as any);
    });
    const notesById = new Map(
      getSlides(api.getSceneElements()).map((s) => [s.id, slideNotes(s)]),
    );
    expect(notesById.get(first.id)).toBe("");
    expect(notesById.get(second.id)).toBe("Why it works");
    expect(notesById.get("fresh")).toBe("Closing words");
  });
});

describe("pickSlide", () => {
  const frame = (id: string, x: number) =>
    ({ id, type: "frame", x, y: 0, width: 100, height: 100 } as Slide);
  const slides = [frame("a", 0), frame("b", 200), frame("c", 400)];
  const child = (frameId: string) =>
    ({ id: "x", frameId } as unknown as ExcalidrawElement);

  it("prefers the selection: a slide, or the slide holding it", () => {
    const center = { x: 50, y: 50 };
    expect(pickSlide(slides, { selected: [slides[2]], center })?.id).toBe("c");
    expect(pickSlide(slides, { selected: [child("b")], center })?.id).toBe("b");
  });

  it("else takes the slide under the viewport center, or the nearest", () => {
    expect(
      pickSlide(slides, { selected: [], center: { x: 250, y: 50 } })?.id,
    ).toBe("b");
    expect(
      pickSlide(slides, { selected: [], center: { x: 380, y: 900 } })?.id,
    ).toBe("c");
    expect(pickSlide([], { selected: [], center: { x: 0, y: 0 } })).toBe(null);
  });
});

describe("slide focus", () => {
  let api: ExcalidrawImperativeAPI;

  beforeEach(async () => {
    api = await mount();
  });

  it("locks the view to the slide, and releases it on exit", () => {
    const [, second] = threeSlides(api);
    act(() => {
      focusSlide(api, second.id, { animation: false });
    });
    expect(focusedId()).toBe(second.id);
    expect(api.getAppState().scrollConstraints).toMatchObject({
      x: second.x,
      y: second.y,
      width: second.width,
      height: second.height,
      lockScroll: true,
      lockZoom: true,
    });

    act(() => exitSlideFocus(api));
    expect(focusedId()).toBe(null);
    expect(api.getAppState().scrollConstraints).toBe(null);
  });

  it("steps through the slides, staying put at either end", () => {
    const [first, second, third] = threeSlides(api);
    act(() => {
      focusSlide(api, first.id, { animation: false });
    });
    act(() => {
      expect(stepSlide(api, -1)).toBe(true);
    });
    expect(focusedId()).toBe(first.id);
    act(() => {
      stepSlide(api, 1);
    });
    expect(focusedId()).toBe(second.id);
    act(() => {
      stepSlide(api, 5);
    });
    expect(focusedId()).toBe(third.id);
  });

  it("first focuses the slide holding the selection", () => {
    const [, second] = threeSlides(api);
    act(() => {
      api.updateScene({
        appState: { selectedElementIds: { "inside-2": true } },
      });
    });
    act(() => {
      expect(stepSlide(api, 1)).toBe(true);
    });
    expect(focusedId()).toBe(second.id);
  });

  it("shows a slide without locking when focus is off", () => {
    const [first] = threeSlides(api);
    act(() => showSlide(api, first, { animation: false }));
    expect(focusedId()).toBe(null);
    expect(api.getAppState().scrollConstraints).toBe(null);
  });

  it("does nothing on a page without slides", () => {
    act(() => {
      expect(stepSlide(api, 1)).toBe(false);
    });
    expect(focusedId()).toBe(null);
  });
});

describe("slide focus keys and bar", () => {
  let api: ExcalidrawImperativeAPI;

  beforeEach(async () => {
    api = await mount(<SlideFocusBar />);
  });

  it("PageDown enters focus, then the keys step and Esc leaves", () => {
    const [first, second, third] = threeSlides(api);
    act(() => {
      api.updateScene({ appState: { selectedElementIds: {} } });
      focusSlide(api, first.id, { animation: false });
    });
    expect(screen.getByText("1 / 3")).toBeTruthy();

    act(() => Keyboard.keyPress("PageDown"));
    expect(focusedId()).toBe(second.id);
    expect(screen.getByText("2 / 3")).toBeTruthy();

    act(() => Keyboard.keyPress("ArrowRight"));
    expect(focusedId()).toBe(third.id);
    act(() => Keyboard.keyPress("Home"));
    expect(focusedId()).toBe(first.id);
    act(() => Keyboard.keyPress("PageUp"));
    expect(focusedId()).toBe(first.id);

    act(() => Keyboard.keyPress("Escape"));
    expect(focusedId()).toBe(null);
    expect(screen.queryByText("1 / 3")).toBe(null);

    act(() => Keyboard.keyPress("PageDown"));
    expect(focusedId()).not.toBe(null);
  });

  it("leaves the arrow keys to a selection", () => {
    const [, second] = threeSlides(api);
    act(() => {
      focusSlide(api, second.id, { animation: false });
    });
    act(() => {
      api.updateScene({
        appState: { selectedElementIds: { "inside-2": true } },
      });
    });
    const before = api.getSceneElements().find((el) => el.id === "inside-2")!.x;
    act(() => Keyboard.keyPress("ArrowRight"));
    expect(focusedId()).toBe(second.id);
    expect(
      api.getSceneElements().find((el) => el.id === "inside-2")!.x,
    ).toBeGreaterThan(before);
  });

  it("leaves PageDown to the canvas on a page without slides", () => {
    act(() => Keyboard.keyPress("PageDown"));
    expect(focusedId()).toBe(null);
  });
});
