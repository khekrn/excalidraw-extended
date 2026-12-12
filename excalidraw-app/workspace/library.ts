/**
 * Where the library lives: in the workspace folder (`library.excalidrawlib`,
 * next to the pages) when there is a workspace, else in the browser
 * (IndexedDB). The first load from a workspace without a library file copies
 * the browser's library into it, so nothing is lost; the browser copy is left
 * as it was.
 */
import { serializeLibraryAsJSON } from "@excalidraw/excalidraw";

import type {
  LibraryPersistedData,
  LibraryPersistenceAdapter,
} from "@excalidraw/excalidraw/data/library";

import { LibraryIndexedDBAdapter } from "../data/LocalData";

import { workspaceApi } from "./api";
import { workspace } from "./workspace";

const writeToDisk = (data: LibraryPersistedData) =>
  workspaceApi.writeLibrary(serializeLibraryAsJSON(data.libraryItems));

export const AppLibraryAdapter: LibraryPersistenceAdapter = {
  async load() {
    if (!(await workspace.init())) {
      return LibraryIndexedDBAdapter.load();
    }
    const file = await workspaceApi.readLibrary();
    if (file) {
      // `library` is the v1 file format
      return { libraryItems: file.libraryItems ?? file.library ?? [] };
    }
    const browser = await LibraryIndexedDBAdapter.load();
    if (browser?.libraryItems?.length) {
      await writeToDisk(browser);
    }
    return browser;
  },

  async save(data) {
    if (await workspace.init()) {
      await writeToDisk(data);
    } else {
      await LibraryIndexedDBAdapter.save(data);
    }
  },
};
