/**
 * The note editor: a Notion-style block editor (BlockNote) for a note page,
 * a Markdown file in the workspace. Shown over the canvas while a note is the
 * open page; the workspace controller loads, saves and reloads the file.
 *
 * Loaded on demand (see App.tsx), so canvas-only sessions don't pay for it.
 */
import "@blocknote/core/fonts/inter.css";
import "@blocknote/mantine/style.css";

import { BlockNoteEditor } from "@blocknote/core";
import { BlockNoteView } from "@blocknote/mantine";
import { useCreateBlockNote } from "@blocknote/react";
import React, { useCallback, useEffect, useRef, useState } from "react";

import { appJotaiStore, useAtomValue } from "../app-jotai";
import { basename, dirname } from "../workspace/api";
import {
  noteToastAtom,
  setWorkspacePanelOpen,
  workspace,
  workspacePanelOpenAtom,
} from "../workspace/workspace";
import { sidebarToggleIcon } from "../workspace/WorkspacePanel";

import { joinFrontMatter, splitFrontMatter } from "./frontMatter";

import "./NoteView.scss";

import type { OpenNote } from "../workspace/workspace";

/** an editor that's never shown, only used to turn Markdown into blocks */
let parser: BlockNoteEditor | null = null;
const parseMarkdown = (markdown: string) => {
  parser ??= BlockNoteEditor.create();
  return parser.tryParseMarkdownToBlocks(markdown);
};

const showToast = (message: string) =>
  appJotaiStore.set(noteToastAtom, { message, id: Date.now() });

// -----------------------------------------------------------------------------

const NoteTitle = ({
  path,
  autoFocus,
  onEnter,
}: {
  path: string;
  autoFocus: boolean;
  onEnter: () => void;
}) => {
  const name = basename(path);
  const [value, setValue] = useState(name);
  useEffect(() => setValue(name), [name]);

  const commit = () => {
    const next = value.trim();
    if (!next || next === name) {
      setValue(name);
      return;
    }
    workspace.rename(path, next).catch((error: any) => {
      setValue(name);
      showToast(error?.message || "Couldn't rename the note");
    });
  };

  return (
    <input
      className="note-view__title"
      value={value}
      placeholder="Untitled"
      aria-label="Note title"
      spellCheck={false}
      autoFocus={autoFocus}
      onFocus={(event) => {
        if (autoFocus) {
          event.currentTarget.select();
        }
      }}
      onChange={(event) => setValue(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === "ArrowDown") {
          event.preventDefault();
          onEnter();
        } else if (event.key === "Escape") {
          setValue(name);
          event.currentTarget.blur();
        }
      }}
    />
  );
};

const NoteEditor = ({
  note,
  theme,
}: {
  note: OpenNote;
  theme: "light" | "dark";
}) => {
  // what this editor was opened with (a new note gets a new editor)
  const [initial] = useState(() => {
    const { frontMatter, body } = splitFrontMatter(note.text);
    const blocks = parseMarkdown(body);
    return { frontMatter, blocks: blocks.length ? blocks : undefined };
  });
  const editor = useCreateBlockNote({ initialContent: initial.blocks }, []);

  const pathRef = useRef(note.path);
  pathRef.current = note.path;
  const frontMatterRef = useRef(initial.frontMatter);
  /** set while the editor's content is replaced from the file */
  const applyingRef = useRef(false);
  /**
   * The Markdown the editor gave for the file's content as loaded. The editor
   * writes Markdown its own way, so until the note is really edited, the
   * file is left as it is.
   */
  const baselineRef = useRef<string | null>(null);
  const editedRef = useRef(false);

  const toMarkdown = useCallback(
    () => editor.blocksToMarkdownLossy(editor.document),
    [editor],
  );

  useEffect(() => {
    baselineRef.current = toMarkdown();
  }, [toMarkdown]);

  // the file changed on disk: show the new version
  const revisionRef = useRef(note.revision);
  useEffect(() => {
    if (note.revision === revisionRef.current) {
      return;
    }
    revisionRef.current = note.revision;
    const { frontMatter, body } = splitFrontMatter(note.text);
    frontMatterRef.current = frontMatter;
    const blocks = parseMarkdown(body);
    applyingRef.current = true;
    try {
      editor.replaceBlocks(
        editor.document,
        blocks.length ? blocks : [{ type: "paragraph" }],
      );
    } finally {
      applyingRef.current = false;
    }
    baselineRef.current = toMarkdown();
    editedRef.current = false;
  }, [note.revision, note.text, editor, toMarkdown]);

  const onChange = useCallback(() => {
    if (applyingRef.current) {
      return;
    }
    workspace.onNoteChange(pathRef.current, () => {
      const markdown = toMarkdown();
      if (!editedRef.current && markdown === baselineRef.current) {
        return null;
      }
      editedRef.current = true;
      return joinFrontMatter(frontMatterRef.current, markdown);
    });
  }, [toMarkdown]);

  const focusBody = () => {
    const first = editor.document[0];
    if (first) {
      editor.setTextCursorPosition(first, "start");
    }
    editor.focus();
  };

  return (
    <>
      <NoteTitle
        path={note.path}
        autoFocus={!note.text.trim()}
        onEnter={focusBody}
      />
      <BlockNoteView
        editor={editor}
        theme={theme}
        onChange={onChange}
        className="note-view__editor"
      />
    </>
  );
};

const NoteToast = () => {
  const toast = useAtomValue(noteToastAtom);
  useEffect(() => {
    if (!toast) {
      return;
    }
    const timer = setTimeout(() => {
      if (appJotaiStore.get(noteToastAtom)?.id === toast.id) {
        appJotaiStore.set(noteToastAtom, null);
      }
    }, 4000);
    return () => clearTimeout(timer);
  }, [toast]);
  if (!toast) {
    return null;
  }
  return (
    <div className="note-view__toast" role="status">
      <span>{toast.message}</span>
      <button
        className="note-view__toast-close"
        aria-label="Dismiss"
        onClick={() => appJotaiStore.set(noteToastAtom, null)}
      >
        ×
      </button>
    </div>
  );
};

const NoteView = ({
  note,
  theme,
}: {
  note: OpenNote;
  theme: "light" | "dark";
}) => {
  const panelOpen = useAtomValue(workspacePanelOpenAtom);
  const folder = dirname(note.path);

  return (
    <div
      className={`note-view note-view--${theme}`}
      onKeyDown={(event) => {
        // the note saves itself; ⌘S just makes sure it's written now
        if (
          (event.metaKey || event.ctrlKey) &&
          event.key.toLowerCase() === "s"
        ) {
          event.preventDefault();
          workspace.flush();
        }
      }}
    >
      <div className="note-view__bar">
        <button
          className="note-view__bar-btn"
          title={`${panelOpen ? "Hide" : "Show"} pages (⌘\\)`}
          aria-pressed={panelOpen}
          onClick={() => setWorkspacePanelOpen(!panelOpen)}
        >
          {sidebarToggleIcon}
        </button>
        <span className="note-view__crumbs" title={note.path}>
          {folder && (
            <span className="note-view__crumbs-folder">
              {folder.split("/").join(" / ")} /{" "}
            </span>
          )}
          {basename(note.path)}
        </span>
      </div>
      <div className="note-view__scroll">
        <div className="note-view__page">
          <NoteEditor key={note.session} note={note} theme={theme} />
        </div>
      </div>
      <NoteToast />
    </div>
  );
};

export default NoteView;
