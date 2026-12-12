import clsx from "clsx";
import { useEffect, useRef, useState } from "react";

import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";

import { setSlideNotes, slideNotes } from "./slides";

import "./SlideNotes.scss";

import type { Slide } from "./slides";

/**
 * A slide's speaker notes, edited in place: saved (one undo step) when the
 * box loses focus or on ⌘/Ctrl+Enter; Esc drops the edit. Mount it with
 * `key={slide.id}` so switching slides starts a fresh draft.
 */
export const SlideNotesEditor = ({
  api,
  slide,
  autoFocus = false,
  minRows = 3,
  maxRows = 12,
  className,
  onDone,
  onSaved,
}: {
  api: ExcalidrawImperativeAPI;
  slide: Slide;
  autoFocus?: boolean;
  /** the box grows with the text between these */
  minRows?: number;
  maxRows?: number;
  className?: string;
  /** after saving or cancelling */
  onDone?: () => void;
  /** after a save that changed the notes */
  onSaved?: () => void;
}) => {
  const notes = slideNotes(slide);
  const [draft, setDraft] = useState(notes);
  const ref = useRef<HTMLTextAreaElement>(null);
  const cancelled = useRef(false);

  // notes changed elsewhere (undo, Claude, a collaborator): follow them
  // unless the user is typing here
  useEffect(() => {
    if (document.activeElement !== ref.current) {
      setDraft(notes);
    }
  }, [notes]);

  return (
    <textarea
      ref={ref}
      className={clsx("slide-notes", className)}
      value={draft}
      autoFocus={autoFocus}
      placeholder="Speaker notes…"
      spellCheck
      rows={Math.min(maxRows, Math.max(minRows, draft.split("\n").length))}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        if (cancelled.current) {
          cancelled.current = false;
          setDraft(notes);
        } else if (setSlideNotes(api, slide.id, draft)) {
          onSaved?.();
        }
        onDone?.();
      }}
      onKeyDown={(event) => {
        // keep the editor's shortcuts out of the text box
        event.stopPropagation();
        if (event.key === "Escape") {
          cancelled.current = true;
          event.currentTarget.blur();
        } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
          event.currentTarget.blur();
        }
      }}
    />
  );
};
