import { join } from "node:path";
import {
  LibraryListResponseSchema,
  type PublicGameSummary,
  type RegisteredGame,
} from "@playhost/contract";
import {
  isOverlappingPath,
  readJsonFile,
  resolveDataDir,
  resolveLibraryFilePath,
  writeJsonFile,
} from "../runtime";
import { detectGameEngine } from "./detect";
import { extractFingerprint, InvalidSystemJsonError } from "./fingerprint";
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

  let writeChain = Promise.resolve();

  function enqueueWrite<T>(task: () => Promise<T>): Promise<T> {
    const next = writeChain.then(task, task);
    writeChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  return {
    listGames: () => [...games],
    getGame: (gameId) => games.find((game) => game.id === gameId),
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

        const systemJsonPath = join(
          detected.contentRootPath,
          "data",
          "System.json",
        );
        let systemJson: unknown;
        try {
          systemJson = await readJsonFile<unknown>(systemJsonPath);
        } catch {
          throw new InvalidSystemJsonError("System.json is not valid JSON");
        }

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
        games.push(registered);
        return registered;
      }),
  };
}
