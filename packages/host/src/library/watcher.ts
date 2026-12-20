import { watchDirectory } from "../runtime";
import type { DropFolderScanResult, LibraryService } from "./store";

const DEFAULT_POLL_INTERVAL_MS = 5000;

export interface DropFolderWatcherHandle {
  scanNow: () => Promise<DropFolderScanResult>;
  close: () => void;
}

export async function startDropFolderWatcher(options: {
  dropFolder: string;
  libraryService: LibraryService;
  debounceMs?: number;
  pollIntervalMs?: number;
}): Promise<DropFolderWatcherHandle> {
  const { dropFolder, libraryService, debounceMs, pollIntervalMs } = options;

  // Initial scan on startup so pre-existing folders and missing games are reconciled immediately.
  await libraryService.scanDropFolder(dropFolder);

  const watcher = watchDirectory(
    dropFolder,
    () => {
      libraryService.scanDropFolder(dropFolder).catch(() => {
        // Keep watching across transient I/O errors; next event or poll retries.
      });
    },
    {
      debounceMs,
      pollIntervalMs: pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS,
    },
  );

  return {
    scanNow: () => libraryService.scanDropFolder(dropFolder),
    close: () => {
      watcher.close();
    },
  };
}
