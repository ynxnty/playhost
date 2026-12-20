import { join } from "node:path";
import {
  LibraryListResponseSchema,
  type PublicGameSummary,
  type RegisteredGame,
  type RelinkCandidate,
} from "@playhost/contract";
import {
  isOverlappingPath,
  listSubdirectories,
  readJsonFile,
  resolveDataDir,
  resolveLibraryFilePath,
  writeJsonFile,
} from "../runtime";
import { detectGameEngine } from "./detect";
import {
  extractFingerprint,
  InvalidSystemJsonError,
  matchesFingerprint,
} from "./fingerprint";
import { generateGameId } from "./game-id";

export class AlreadyRegisteredError extends Error {
  constructor(folderPath: string) {
    super(`Game folder is already registered: "${folderPath}"`);
    this.name = "AlreadyRegisteredError";
  }
}

export class GameFolderOverlapError extends Error {
  constructor(folderPath: string, dataDir: string) {
    super(
      `Game folder "${folderPath}" must not overlap with data directory "${dataDir}"`,
    );
    this.name = "GameFolderOverlapError";
  }
}

export class GameNotFoundError extends Error {
  constructor(gameId: string) {
    super(`Game not found: "${gameId}"`);
    this.name = "GameNotFoundError";
  }
}

export interface DropFolderScanResult {
  registeredIds: string[];
  autoRelinkedIds: string[];
  markedMissingIds: string[];
  restoredIds: string[];
  pendingCandidates: RelinkCandidate[];
}

export function toPublicGameSummary(game: RegisteredGame): PublicGameSummary {
  return {
    id: game.id,
    title: game.title,
    engine: game.engine,
    status: game.status,
    registeredAt: game.registeredAt,
    lastPlayedAt: game.lastPlayedAt,
  };
}

export interface LibraryService {
  listGames: () => RegisteredGame[];
  getGame: (gameId: string) => RegisteredGame | undefined;
  registerByPath: (folderPath: string) => Promise<RegisteredGame>;
  markGamePlayed: (gameId: string) => Promise<RegisteredGame | undefined>;
  reconcileMissingGames: () => Promise<{
    markedMissingIds: string[];
    restoredIds: string[];
  }>;
  scanDropFolder: (dropFolderPath: string) => Promise<DropFolderScanResult>;
  getPendingRelinkCandidates: () => RelinkCandidate[];
  relinkGame: (options: {
    gameId: string;
    folderPath: string;
  }) => Promise<RegisteredGame>;
}

async function readSystemJson(contentRootPath: string): Promise<unknown> {
  const systemJsonPath = join(contentRootPath, "data", "System.json");
  try {
    return await readJsonFile<unknown>(systemJsonPath);
  } catch {
    throw new InvalidSystemJsonError("System.json is not valid JSON");
  }
}

export async function createLibraryService(options?: {
  dataDir?: string;
  now?: () => string;
}): Promise<LibraryService> {
  const dataDir = resolveDataDir(
    options?.dataDir !== undefined
      ? { overrideDir: options.dataDir }
      : undefined,
  );
  const libraryPath = resolveLibraryFilePath(dataDir);
  const now = options?.now ?? (() => new Date().toISOString());

  const existing = await readJsonFile<unknown>(libraryPath);
  const games: RegisteredGame[] = existing
    ? LibraryListResponseSchema.parse(existing).games
    : [];
  const pendingCandidates = new Map<string, RelinkCandidate>();

  let writeChain = Promise.resolve();

  function enqueueWrite<T>(task: () => Promise<T>): Promise<T> {
    const next = writeChain.then(task, task);
    writeChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  async function reconcileGamesSnapshot(): Promise<{
    nextGames: RegisteredGame[];
    markedMissingIds: string[];
    restoredIds: string[];
  }> {
    const markedMissingIds: string[] = [];
    const restoredIds: string[] = [];
    const nextGames: RegisteredGame[] = [];

    for (const game of games) {
      let matchesOriginal = false;
      try {
        const detected = detectGameEngine(game.folderPath);
        if (detected.engine === game.engine) {
          const sys = await readSystemJson(detected.contentRootPath);
          const fp = extractFingerprint(detected.engine, sys);
          matchesOriginal = matchesFingerprint(game.fingerprint, fp);
        }
      } catch {
        matchesOriginal = false;
      }

      if (!matchesOriginal && game.status === "available") {
        // R0004-4: Mark as missing only; never delete registration, saves, or patches.
        nextGames.push({ ...game, status: "missing" });
        markedMissingIds.push(game.id);
      } else if (matchesOriginal && game.status === "missing") {
        nextGames.push({ ...game, status: "available" });
        restoredIds.push(game.id);
      } else {
        nextGames.push({ ...game });
      }
    }
    return { nextGames, markedMissingIds, restoredIds };
  }

  function replaceGames(nextGames: RegisteredGame[]): void {
    games.length = 0;
    games.push(...nextGames);
  }

  function removeResolvedGameFromCandidates(
    resolvedGameId: string,
    resolvedFolderPath: string,
  ): void {
    pendingCandidates.delete(resolvedFolderPath);
    for (const [folderPath, candidate] of pendingCandidates.entries()) {
      const remainingIds = candidate.candidateGameIds.filter(
        (id) => id !== resolvedGameId,
      );
      if (remainingIds.length === 0) {
        pendingCandidates.delete(folderPath);
      } else if (remainingIds.length !== candidate.candidateGameIds.length) {
        pendingCandidates.set(folderPath, {
          ...candidate,
          candidateGameIds: remainingIds,
        });
      }
    }
  }

  return {
    listGames: () => games.map((game) => ({ ...game })),
    getGame: (gameId) => {
      const found = games.find((game) => game.id === gameId);
      return found ? { ...found } : undefined;
    },
    getPendingRelinkCandidates: () => [...pendingCandidates.values()],
    registerByPath: (folderPath) =>
      enqueueWrite(async () => {
        const detected = detectGameEngine(folderPath);
        if (isOverlappingPath(detected.folderPath, dataDir)) {
          throw new GameFolderOverlapError(detected.folderPath, dataDir);
        }
        if (
          games.some(
            (game) => game.contentRootPath === detected.contentRootPath,
          )
        ) {
          throw new AlreadyRegisteredError(detected.folderPath);
        }

        const systemJson = await readSystemJson(detected.contentRootPath);
        const fingerprint = extractFingerprint(detected.engine, systemJson);
        const registered: RegisteredGame = {
          id: generateGameId(),
          title: fingerprint.gameTitle,
          engine: detected.engine,
          folderPath: detected.folderPath,
          contentRootPath: detected.contentRootPath,
          status: "available",
          fingerprint,
          registeredAt: now(),
          lastPlayedAt: null,
        };

        const nextGames = [...games, registered];
        await writeJsonFile(libraryPath, { games: nextGames });
        replaceGames(nextGames);
        pendingCandidates.delete(detected.folderPath);
        return { ...registered };
      }),
    markGamePlayed: (gameId) =>
      enqueueWrite(async () => {
        const targetIndex = games.findIndex((game) => game.id === gameId);
        if (targetIndex === -1) {
          return undefined;
        }
        const existingGame = games[targetIndex];
        if (!existingGame) {
          return undefined;
        }
        const updated: RegisteredGame = {
          ...existingGame,
          lastPlayedAt: now(),
        };
        const nextGames = games.map((game, idx) =>
          idx === targetIndex ? updated : game,
        );
        await writeJsonFile(libraryPath, { games: nextGames });
        replaceGames(nextGames);
        return { ...updated };
      }),
    reconcileMissingGames: () =>
      enqueueWrite(async () => {
        const { nextGames, markedMissingIds, restoredIds } =
          await reconcileGamesSnapshot();
        if (markedMissingIds.length > 0 || restoredIds.length > 0) {
          await writeJsonFile(libraryPath, { games: nextGames });
          replaceGames(nextGames);
        }
        return { markedMissingIds, restoredIds };
      }),
    scanDropFolder: (dropFolderPath) =>
      enqueueWrite(async () => {
        const { nextGames, markedMissingIds, restoredIds } =
          await reconcileGamesSnapshot();
        const registeredIds: string[] = [];
        const autoRelinkedIds: string[] = [];
        const nextPending = new Map<string, RelinkCandidate>();

        let dirty = markedMissingIds.length > 0 || restoredIds.length > 0;
        const subdirs = listSubdirectories(dropFolderPath);

        // Phase 1: discover all valid unregistered game folders before matching.
        const discovered: {
          detected: ReturnType<typeof detectGameEngine>;
          fingerprint: ReturnType<typeof extractFingerprint>;
        }[] = [];

        for (const subdir of subdirs) {
          let detected: ReturnType<typeof detectGameEngine>;
          try {
            detected = detectGameEngine(subdir);
          } catch {
            continue;
          }
          if (isOverlappingPath(detected.folderPath, dataDir)) {
            continue;
          }
          if (
            nextGames.some(
              (game) => game.contentRootPath === detected.contentRootPath,
            )
          ) {
            continue;
          }
          try {
            const systemJson = await readSystemJson(detected.contentRootPath);
            const fingerprint = extractFingerprint(detected.engine, systemJson);
            discovered.push({ detected, fingerprint });
          } catch {}
        }

        // Phase 2: match against existing games AND sibling discoveries atomically.
        for (const { detected, fingerprint } of discovered) {
          const missingMatches = nextGames.filter(
            (game) =>
              game.status === "missing" &&
              matchesFingerprint(game.fingerprint, fingerprint),
          );
          const availableMatches = nextGames.filter(
            (game) =>
              game.status === "available" &&
              matchesFingerprint(game.fingerprint, fingerprint),
          );
          const siblingMatches = discovered.filter(
            (other) =>
              other.detected.contentRootPath !== detected.contentRootPath &&
              matchesFingerprint(other.fingerprint, fingerprint),
          );

          // R0008-3: Auto-relink ONLY when 1 missing game matches, 0 available match, and no ambiguous sibling folder appeared.
          if (
            missingMatches.length === 1 &&
            availableMatches.length === 0 &&
            siblingMatches.length === 0
          ) {
            const target = missingMatches[0];
            if (target) {
              target.folderPath = detected.folderPath;
              target.contentRootPath = detected.contentRootPath;
              target.status = "available";
              target.fingerprint = fingerprint;
              target.title = fingerprint.gameTitle;
              autoRelinkedIds.push(target.id);
              dirty = true;
              continue;
            }
          }

          if (availableMatches.length > 0) {
            nextPending.set(detected.folderPath, {
              folderPath: detected.folderPath,
              engine: detected.engine,
              title: fingerprint.gameTitle,
              candidateGameIds: [
                ...availableMatches.map((g) => g.id),
                ...missingMatches.map((g) => g.id),
              ],
              reason: "matched_available_game",
            });
            continue;
          }

          if (
            missingMatches.length > 1 ||
            (missingMatches.length === 1 && siblingMatches.length > 0)
          ) {
            nextPending.set(detected.folderPath, {
              folderPath: detected.folderPath,
              engine: detected.engine,
              title: fingerprint.gameTitle,
              candidateGameIds: missingMatches.map((g) => g.id),
              reason: "multiple_missing_matches",
            });
            continue;
          }

          const registered: RegisteredGame = {
            id: generateGameId(),
            title: fingerprint.gameTitle,
            engine: detected.engine,
            folderPath: detected.folderPath,
            contentRootPath: detected.contentRootPath,
            status: "available",
            fingerprint,
            registeredAt: now(),
            lastPlayedAt: null,
          };
          nextGames.push(registered);
          registeredIds.push(registered.id);
          dirty = true;
        }

        if (dirty) {
          await writeJsonFile(libraryPath, { games: nextGames });
        }
        replaceGames(nextGames);
        pendingCandidates.clear();
        for (const [key, value] of nextPending.entries()) {
          pendingCandidates.set(key, value);
        }

        return {
          registeredIds,
          autoRelinkedIds,
          markedMissingIds,
          restoredIds,
          pendingCandidates: [...pendingCandidates.values()],
        };
      }),
    relinkGame: ({ gameId, folderPath }) =>
      enqueueWrite(async () => {
        const targetIndex = games.findIndex((game) => game.id === gameId);
        if (targetIndex === -1) {
          throw new GameNotFoundError(gameId);
        }
        const detected = detectGameEngine(folderPath);
        if (isOverlappingPath(detected.folderPath, dataDir)) {
          throw new GameFolderOverlapError(detected.folderPath, dataDir);
        }
        if (
          games.some(
            (game) =>
              game.id !== gameId &&
              game.contentRootPath === detected.contentRootPath,
          )
        ) {
          throw new AlreadyRegisteredError(detected.folderPath);
        }

        const systemJson = await readSystemJson(detected.contentRootPath);
        const fingerprint = extractFingerprint(detected.engine, systemJson);
        const existingGame = games[targetIndex];
        if (!existingGame) {
          throw new GameNotFoundError(gameId);
        }
        const updated: RegisteredGame = {
          ...existingGame,
          title: fingerprint.gameTitle,
          engine: detected.engine,
          folderPath: detected.folderPath,
          contentRootPath: detected.contentRootPath,
          status: "available",
          fingerprint,
        };

        const nextGames = games.map((game, idx) =>
          idx === targetIndex ? updated : game,
        );
        await writeJsonFile(libraryPath, { games: nextGames });
        replaceGames(nextGames);
        removeResolvedGameFromCandidates(gameId, detected.folderPath);
        return { ...updated };
      }),
  };
}
