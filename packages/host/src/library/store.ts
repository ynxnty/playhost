import { join } from "node:path";
import {
  LibraryListResponseSchema,
  type RegisteredGame,
} from "@playhost/contract";
import {
  readJsonFile,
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

export interface LibraryService {
  listGames: () => RegisteredGame[];
  getGame: (gameId: string) => RegisteredGame | undefined;
  registerByPath: (folderPath: string) => Promise<RegisteredGame>;
}

export async function createLibraryService(options?: {
  dataDir?: string;
  now?: () => string;
}): Promise<LibraryService> {
  const libraryPath = resolveLibraryFilePath(options?.dataDir);
  const now = options?.now ?? (() => new Date().toISOString());

  const existing = await readJsonFile<unknown>(libraryPath);
  const games: RegisteredGame[] = existing
    ? LibraryListResponseSchema.parse(existing).games
    : [];

  async function persist(): Promise<void> {
    await writeJsonFile(libraryPath, { games });
  }

  return {
    listGames: () => [...games],
    getGame: (gameId) => games.find((game) => game.id === gameId),
    registerByPath: async (folderPath) => {
      const detected = detectGameEngine(folderPath);
      if (games.some((game) => game.folderPath === detected.folderPath)) {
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

      games.push(registered);
      await persist();
      return registered;
    },
  };
}
