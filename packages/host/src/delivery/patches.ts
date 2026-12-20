import { join } from "node:path";
import {
  type GamePatchConfig,
  GamePatchConfigSchema,
} from "@playhost/contract";
import {
  readJsonFile,
  resolveDataDir,
  resolveGamePatchDir,
  writeJsonFile,
} from "../runtime";

export const GAME_PATCH_FILENAME = "patch.json";

export class PatchGameNotFoundError extends Error {
  constructor(gameId: string) {
    super(`Game not found for patch: "${gameId}"`);
    this.name = "PatchGameNotFoundError";
  }
}

export class InvalidGamePatchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidGamePatchError";
  }
}

export interface GamePatchStore {
  getPatch: (gameId: string) => Promise<GamePatchConfig>;
  savePatch: (gameId: string, input: unknown) => Promise<GamePatchConfig>;
}

const EMPTY_PATCH: GamePatchConfig = {
  version: 1,
  operations: [],
};

export function createGamePatchStore(options: {
  dataDir?: string;
  isKnownGame: (gameId: string) => boolean;
}): GamePatchStore {
  const dataDir = resolveDataDir(
    options.dataDir !== undefined
      ? { overrideDir: options.dataDir }
      : undefined,
  );
  const { isKnownGame } = options;

  let writeChain = Promise.resolve();

  function enqueueWrite<T>(task: () => Promise<T>): Promise<T> {
    const next = writeChain.then(task, task);
    writeChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  function resolvePatchFile(gameId: string): string {
    if (!isKnownGame(gameId)) {
      throw new PatchGameNotFoundError(gameId);
    }
    // R0006-2, R0008-1: Store patches strictly under dataDir/patches/<gameId>/.
    return join(resolveGamePatchDir(gameId, dataDir), GAME_PATCH_FILENAME);
  }

  return {
    getPatch: async (gameId) => {
      const patchFile = resolvePatchFile(gameId);
      let raw: unknown;
      try {
        raw = await readJsonFile<unknown>(patchFile);
      } catch (error) {
        throw new InvalidGamePatchError(
          `Failed to read game patch JSON for "${gameId}": ${String(error)}`,
        );
      }
      if (raw === null) {
        return { version: EMPTY_PATCH.version, operations: [] };
      }
      // R0006-4: Validate strictly on load; reject unknown operations or invalid shape.
      const parsed = GamePatchConfigSchema.safeParse(raw);
      if (!parsed.success) {
        throw new InvalidGamePatchError(
          `Invalid game patch schema for "${gameId}": ${parsed.error.message}`,
        );
      }
      return parsed.data;
    },
    savePatch: (gameId, input) =>
      enqueueWrite(async () => {
        const patchFile = resolvePatchFile(gameId);
        // R0006-4: Validate strictly before persisting; reject unknown operations.
        const parsed = GamePatchConfigSchema.safeParse(input);
        if (!parsed.success) {
          throw new InvalidGamePatchError(
            `Invalid game patch schema for "${gameId}": ${parsed.error.message}`,
          );
        }
        await writeJsonFile(patchFile, parsed.data);
        return parsed.data;
      }),
  };
}
