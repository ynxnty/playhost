export {
  type DetectedGame,
  detectGameEngine,
  InvalidGameFolderError,
  UnsupportedEngineError,
} from "./detect";
export {
  extractFingerprint,
  InvalidSystemJsonError,
  matchesFingerprint,
} from "./fingerprint";
export { generateGameId } from "./game-id";
export {
  AlreadyRegisteredError,
  createLibraryService,
  type DropFolderScanResult,
  GameFolderOverlapError,
  GameNotFoundError,
  type LibraryService,
  toPublicGameSummary,
} from "./store";
export {
  type DropFolderWatcherHandle,
  startDropFolderWatcher,
} from "./watcher";
