import { watchDirectory } from "../runtime";
import type { DropFolderScanResult, LibraryService } from "./store";

export interface DropFolderWatcherHandle {
  scanNow: () => Promise<DropFolderScanResult>;
  close: () => void;
}

export async function startDropFolderWatcher(options: {
  dropFolder: string;
  libraryService: LibraryService;
  debounceMs?: number;
}): Promise<DropFolderWatcherHandle> {
  const { dropFolder, libraryService, debounceMs } = options;

  // Initial scan on startup so pre-existing folders and missing games are reconciled immediately.
  await libraryService.scanDropFolder(dropFolder);

  const watcher = watchDirectory(
    dropFolder,
    () => {
      void libraryService.scanDropFolder(dropFolder);
    },
    { debounceMs },
  );

  return {
    scanNow: () => libraryService.scanDropFolder(dropFolder),
    close: () => {
      watcher.close();
    },
  };
}
